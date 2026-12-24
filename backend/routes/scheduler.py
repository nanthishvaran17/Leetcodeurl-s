from fastapi import APIRouter, Depends, HTTPException, Header
from sqlalchemy.orm import Session
import os

from backend.database import get_db
from backend.logger import logger
from backend.models import AuditLog

router = APIRouter(prefix="/api/cron", tags=["Cloud Scheduler Automation"])

def _get_cron_secret() -> str:
    val = (os.environ.get("CRON_SECRET") or "").strip()
    if val:
        return val
    # Fallback: read CRON_SECRET from .env if uvicorn did not export it into process environ
    try:
        from pathlib import Path
        env_path = Path(__file__).resolve().parents[2] / ".env"
        if env_path.exists():
            for line in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                if k.strip() == "CRON_SECRET":
                    return v.strip().strip('"').strip("'")
    except Exception:
        pass
    return ""

@router.post("/sunday-session")
async def trigger_sunday_session(
    authorization: str = Header(None),
    db: Session = Depends(get_db)
):
    """
    Secure webhook intended for Cloud Schedulers (e.g. Google Cloud Scheduler, GitHub Actions, AWS EventBridge).
    Runs the Sunday automation pipeline without relying on a local Windows Task Scheduler.
    """
    cron_secret = _get_cron_secret()
    if not cron_secret:
        raise HTTPException(status_code=503, detail="Service Unavailable: CRON_SECRET environment variable is not configured on the server.")
    if not authorization or authorization.replace("Bearer ", "").strip() != cron_secret:
        raise HTTPException(status_code=401, detail="Unauthorized: Invalid or missing CRON_SECRET")

    logger.info("[CLOUD CRON] Sunday session automation triggered via external webhook.")
    
    # We defer the actual heavy execution to a background task or run it here,
    # but for this endpoint we'll run the existing runner script logic safely.
    from backend.sunday_runner import execute_full_sunday_pipeline
    from sqlalchemy import text
    
    try:
        # Implement Distributed Locking (Idempotency) for Production PostgreSQL
        # This ensures that if the Cloud Scheduler fires twice concurrently, only one runs.
        # We use a transaction with a unique lock key (hash of 'sunday_pipeline_lock')
        lock_acquired = False
        try:
            # 13371337 is an arbitrary unique integer for the Postgres advisory lock
            result = db.execute(text("SELECT pg_try_advisory_lock(13371337)")).scalar()
            lock_acquired = bool(result)
        except Exception as e:
            # Fallback if not using postgres (e.g. local sqlite testing)
            logger.warning(f"Could not acquire Postgres advisory lock (perhaps running SQLite?): {e}")
            lock_acquired = True 
            
        if not lock_acquired:
            logger.warning("[CLOUD CRON] Duplicate webhook fired. Pipeline is already locked and running.")
            return {"status": "SKIPPED", "message": "Sunday automation pipeline is already actively running (Lock acquired by another process)."}

        # Run it asynchronously so the webhook doesn't timeout the cloud provider
        import asyncio
        
        # Define a wrapper to release the lock after completion
        def run_and_unlock():
            try:
                execute_full_sunday_pipeline()
            finally:
                try:
                    # Use a fresh session to release the advisory lock cleanly
                    from backend.database import get_db_session
                    with get_db_session() as lock_db:
                        lock_db.execute(text("SELECT pg_advisory_unlock(13371337)"))
                except Exception:
                    pass

        asyncio.create_task(asyncio.to_thread(run_and_unlock))
        
        audit = AuditLog(
            user_id=0,
            user_name="Cloud Scheduler",
            action="TRIGGER_SUNDAY_AUTOMATION",
            details="Triggered full Sunday pipeline via secure cloud webhook."
        )
        db.add(audit)
        db.commit()

        return {"status": "SUCCESS", "message": "Sunday automation pipeline successfully queued via Cloud Scheduler."}
    except Exception as e:
        logger.error(f"[CLOUD CRON] Failed to start pipeline: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/daily-full-sync")
async def trigger_daily_full_sync(
    authorization: str = Header(None),
    db: Session = Depends(get_db)
):
    """
    Secure webhook for Cloud Schedulers (GitHub Actions / Google Cloud Scheduler) at 02:00 AM IST.
    Runs a complete full sync of ALL student metrics: total solved (Easy/Med/Hard),
    contest ratings, global ranks, contest history, languages, DSA topics, recent submissions,
    daily stat snapshots, rankings/badges, and Firestore cache.
    """
    cron_secret = _get_cron_secret()
    if not cron_secret:
        raise HTTPException(status_code=503, detail="Service Unavailable: CRON_SECRET environment variable is not configured on the server.")
    if not authorization or authorization.replace("Bearer ", "").strip() != cron_secret:
        raise HTTPException(status_code=401, detail="Unauthorized: Invalid or missing CRON_SECRET")

    logger.info("[CLOUD CRON 02:00 IST] Daily full LeetCode sync triggered via external webhook.")
    from backend.services.live_sync_service import start_full_sync_job

    try:
        result = start_full_sync_job(db, triggered_by="cloud_cron_0200")
        audit = AuditLog(
            user_id=0,
            user_name="Cloud Scheduler",
            action="TRIGGER_DAILY_FULL_SYNC",
            details=f"02:00 AM IST full sync webhook triggered (already_running={result.get('already_running', False)})."
        )
        db.add(audit)
        db.commit()
        return {
            "status": "SKIPPED" if result.get("already_running") else "SUCCESS",
            "already_running": bool(result.get("already_running")),
            "job_id": result.get("job_id"),
            "message": result.get("message") or "Daily full LeetCode sync started (ratings, solved, ranks, topics, submissions)."
        }
    except Exception as e:
        logger.error(f"[CLOUD CRON 02:00 IST] Failed to start daily full sync: {e}")
        raise HTTPException(status_code=500, detail=str(e))
