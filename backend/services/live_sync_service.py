import datetime
import asyncio
import time
import threading
from typing import Dict, Any, List, Optional, Tuple
from sqlalchemy.orm import Session

from backend.database import SessionLocal
from backend.models import Student, LeetCodeProfileStats, SyncJob, SyncJobItem, WeeklySession, StudentStatSnapshot, StudentContestSnapshot, LeetCodeContestRatingHistory, GlobalSyncLock, LeetCodeLanguageStats, LeetCodeTopicStats, LeetCodeSubmission
from sqlalchemy import update, or_, and_
from backend.leetcode_fetcher import fetch_leetcode_profile
from backend.ranking import update_all_rankings_and_badges
from backend.logger import logger

# In-memory progress tracker for quick polling & live WebSocket push
class LiveSyncTracker:
    def __init__(self):
        self.current_job_id: Optional[str] = None
        self.is_running: bool = False
        self.status: str = "IDLE"
        self.triggered_by: Optional[str] = "admin"
        self.total_students: int = 0
        self.students_processed: int = 0
        self.profiles_synced: int = 0
        self.successful: int = 0
        self.partial: int = 0
        self.failed: int = 0
        self.pending_usernames: int = 0
        self.invalid: int = 0
        self.unknown: int = 0
        self.current_student: Optional[str] = None
        self.current_username: Optional[str] = None
        self.current_student_status: Optional[str] = None
        self.progress_percentage: float = 0.0
        self.started_at: Optional[str] = None
        self.last_progress_at: Optional[str] = None
        self.completed_at: Optional[str] = None
        self.last_successful_sync: Optional[str] = None
        self.recent_logs: List[str] = []
        self.recent_completed: List[Dict[str, Any]] = []
        self.error_summary: Optional[str] = None

    @property
    def total(self) -> int:
        return self.total_students

    @property
    def completed(self) -> int:
        return self.students_processed

    @property
    def processed(self) -> int:
        return self.students_processed

    @property
    def success(self) -> int:
        return self.successful

    @property
    def pending(self) -> int:
        return self.pending_usernames

    @property
    def progress_percent(self) -> float:
        return self.progress_percentage

    def start(self, job_id: str, total: int, triggered_by: Optional[str] = "admin"):
        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
        self.current_job_id = job_id
        self.is_running = True
        self.status = "RUNNING"
        self.triggered_by = triggered_by or "admin"
        self.total_students = total
        self.students_processed = 0
        self.profiles_synced = 0
        self.successful = 0
        self.partial = 0
        self.failed = 0
        self.pending_usernames = 0
        self.invalid = 0
        self.unknown = 0
        self.current_student = None
        self.current_username = None
        self.current_student_status = None
        self.progress_percentage = 0.0
        self.started_at = now_iso
        self.last_progress_at = now_iso
        self.completed_at = None
        self.error_summary = None
        self.recent_completed = []
        self.recent_logs = [f"[WORKER] Live sync worker started for {total} active students (Triggered by: {self.triggered_by})."]

    def set_current(self, student_name: str, username: Optional[str] = None):
        self.current_student = student_name
        self.current_username = username or ""
        self.last_progress_at = datetime.datetime.now(datetime.timezone.utc).isoformat()

    def record_student_completion(
        self,
        student_name: str,
        username: Optional[str],
        status: str,
        total_solved: Optional[int] = None,
        contest_rating: Optional[float] = None,
        reg_no: Optional[str] = None,
        error_msg: Optional[str] = None,
        student_id: Optional[int] = None
    ):
        """
        Invoked immediately when a single student reaches a terminal state.
        Monotonically advances processed count and updates classification metrics.
        """
        self.students_processed += 1
        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
        self.last_progress_at = now_iso
        self.current_student = student_name
        self.current_username = username or ""
        self.current_student_status = status.upper()

        if status.upper() in ("SUCCESS", "VERIFIED", "PROFILE_VERIFIED", "SYNCED"):
            self.successful += 1
            self.profiles_synced += 1
        elif status.upper() in ("PENDING_USERNAME", "MISSING_LINK", "PENDING"):
            self.pending_usernames += 1
        elif status.upper() in ("INVALID_USERNAME", "404_NOT_FOUND", "INVALID_LINK"):
            self.invalid += 1
        elif status.upper() in ("FETCH_FAILED", "NETWORK_ERROR", "FAILED", "ERROR"):
            self.failed += 1
        else:
            self.unknown += 1

        self.progress_percentage = round((self.students_processed / max(1, self.total_students)) * 100.0, 2)

        # Append to recent completed list (up to 15 items)
        completed_record = {
            "student_id": student_id,
            "student_name": student_name,
            "username": username or "",
            "reg_no": reg_no or "",
            "status": status.upper(),
            "total_solved": total_solved,
            "contest_rating": contest_rating,
            "error_msg": error_msg,
            "timestamp": now_iso
        }
        self.recent_completed.insert(0, completed_record)
        if len(self.recent_completed) > 15:
            self.recent_completed.pop()

        log_symbol = "" if status.upper() in ("SUCCESS", "VERIFIED", "PROFILE_VERIFIED", "SYNCED") else ""
        solved_str = f" — {total_solved} solved" if total_solved is not None else f" — {status.upper()}"
        self.recent_logs.append(f"{log_symbol} {student_name} ({username or 'no_user'}){solved_str}")
        if len(self.recent_logs) > 50:
            self.recent_logs.pop(0)

        # Broadcast sync_progress immediately on every student completion for hyper-responsive UI
        try:
            from backend.websocket_manager import manager
            manager.broadcast_sync({
                "type": "sync_progress",
                "job_id": self.current_job_id,
                "processed": self.students_processed,
                "total": self.total_students,
                "successful": self.successful,
                "failed": self.failed,
                "pending": self.pending_usernames,
                "invalid": self.invalid,
                "unknown": self.unknown,
                "current_student": student_name,
                "current_username": username or "",
                "current_status": status.upper(),
                "progress_percent": self.progress_percentage,
                "recent_completed": self.recent_completed,
                "timestamp": now_iso
            })
        except Exception:
            pass

    def update(self, success_inc=0, profiles_synced_inc=0, partial_inc=0, failed_inc=0, pending_inc=0, log_msg=""):
        self.students_processed += 1
        self.profiles_synced += profiles_synced_inc
        self.successful += success_inc
        self.partial += partial_inc
        self.failed += failed_inc
        self.pending_usernames += pending_inc
        self.last_progress_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
        self.progress_percentage = round((self.students_processed / max(1, self.total_students)) * 100.0, 2)
        if log_msg:
            self.recent_logs.append(log_msg)
            if len(self.recent_logs) > 50:
                self.recent_logs.pop(0)

    def finish(self, status: str = "COMPLETED", error_summary: Optional[str] = None):
        self.is_running = False
        self.status = status
        self.completed_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
        if status in ("COMPLETED", "PARTIAL"):
            self.last_successful_sync = self.completed_at
            self.progress_percentage = 100.0
            self.students_processed = self.total_students
        self.error_summary = error_summary
        self.current_student = None
        self.current_username = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "job_id": self.current_job_id,
            "is_running": self.is_running,
            "status": self.status,
            "operation": self.status,
            "total": self.total_students,
            "total_students": self.total_students,
            "processed": self.students_processed,
            "students_processed": self.students_processed,
            "completed": self.students_processed,
            "successful": self.successful,
            "success": self.successful,
            "profiles_synced": self.profiles_synced,
            "failed": self.failed,
            "pending": self.pending_usernames,
            "pending_usernames": self.pending_usernames,
            "invalid": self.invalid,
            "unknown": self.unknown,
            "current_student": self.current_student,
            "current_username": self.current_username,
            "current_student_status": self.current_student_status,
            "current_index": self.students_processed,
            "progress_percent": self.progress_percentage,
            "progress_percentage": self.progress_percentage,
            "started_at": self.started_at,
            "updated_at": self.last_progress_at,
            "last_progress_at": self.last_progress_at,
            "completed_at": self.completed_at,
            "last_successful_sync": self.last_successful_sync,
            "recent_completed": self.recent_completed,
            "recent_logs": self.recent_logs,
            "error_summary": self.error_summary
        }

sync_tracker = LiveSyncTracker()


async def broadcast_sync_event(event_data: Dict[str, Any]):
    """Broadcasts sync events over WebSocket safely and asynchronously."""
    try:
        from backend.websocket_manager import manager
        manager.broadcast_sync(event_data)
    except Exception as e:
        logger.warning(f"WebSocket broadcast error: {e}")


_ACTIVE_STUDENTS_CACHE = None
_ACTIVE_STUDENTS_CACHE_TIME = 0.0
_ACTIVE_STUDENTS_LOCK = threading.Lock()

def invalidate_active_students_cache():
    """Forces active student cache refresh on next access."""
    global _ACTIVE_STUDENTS_CACHE, _ACTIVE_STUDENTS_CACHE_TIME
    with _ACTIVE_STUDENTS_LOCK:
        _ACTIVE_STUDENTS_CACHE = None
        _ACTIVE_STUDENTS_CACHE_TIME = 0.0

def get_active_students(db: Optional[Session] = None, force_refresh: bool = False) -> List[Student]:
    """Returns active student roster from database dynamically with joinedload stats."""
    from sqlalchemy.orm import joinedload
    from backend.constants import get_test_student_exclusion_clauses
    owns_db = db is None
    s_db = SessionLocal() if owns_db else db
    try:
        students = s_db.query(Student).options(
            joinedload(Student.stats),
            joinedload(Student.department)
        ).filter(
            or_(Student.is_active == True, Student.is_active.is_(None)),
            *get_test_student_exclusion_clauses(Student),
        ).all()
        return students
    finally:
        if owns_db:
            s_db.close()


import threading

_background_tasks = set()

def dispatch_background_task(coro):
    """Dispatches async coroutine task reliably and non-blockingly (<10ms) across all execution contexts."""
    def _runner():
        try:
            asyncio.run(coro)
        except Exception as _e:
            logger.error(f"[BACKGROUND_TASK] Background coroutine error: {_e}", exc_info=True)
    t = threading.Thread(target=_runner, daemon=True)
    t.start()


from backend.config import Settings
settings = Settings()

def _acquire_global_lock(db: Optional[Session] = None, job_id: str = "", timeout_minutes: int = 120) -> bool:
    """Atomic acquisition of the global sync lock using a single short-lived transaction."""
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    for attempt in range(5):
        lock_db = SessionLocal()
        try:
            # Ensure a lock row exists (id=1)
            lock_row = lock_db.query(GlobalSyncLock).filter(GlobalSyncLock.id == 1).first()
            if not lock_row:
                try:
                    lock_row = GlobalSyncLock(id=1, is_locked=False)
                    lock_db.add(lock_row)
                    lock_db.commit()
                except Exception:
                    lock_db.rollback()

            # Clear expired or ghost locks atomically
            is_ghost_lock = False
            if lock_row and lock_row.is_locked and lock_row.locked_at:
                from backend.time_utils import ensure_utc
                now_utc = datetime.datetime.now(datetime.timezone.utc)
                lock_dt_val = getattr(lock_row, "locked_at", None)
                locked_utc = ensure_utc(lock_dt_val) if isinstance(lock_dt_val, datetime.datetime) else None
                locked_age = (now_utc - locked_utc).total_seconds() if locked_utc else 9999
                # If sync_tracker is not running and lock is either older than 15s or has negative age, it's a ghost lock
                if not sync_tracker.is_running and (locked_age > 15 or locked_age < -5):
                    is_ghost_lock = True
                    logger.info(f"[SYNC_LOCK] Clearing orphaned lock from dead process (locked_by={lock_row.locked_by_job_id}, age={locked_age:.1f}s)")

            stmt_clear = (
                update(GlobalSyncLock)
                .where(GlobalSyncLock.id == 1)
                .where(GlobalSyncLock.is_locked == True)
                .where((GlobalSyncLock.expires_at < now) | (is_ghost_lock == True))
                .values(is_locked=False, locked_by_job_id=None, locked_at=None, expires_at=None)
            )
            lock_db.execute(stmt_clear.execution_options(synchronize_session=False))

            # Attempt to acquire lock atomically
            stmt_lock = (
                update(GlobalSyncLock)
                .where(GlobalSyncLock.id == 1)
                .where(GlobalSyncLock.is_locked == False)
                .values(
                    is_locked=True,
                    locked_by_job_id=job_id,  # type: ignore
                    locked_at=now,
                    expires_at=now + datetime.timedelta(minutes=timeout_minutes)
                )
            )
            result = lock_db.execute(stmt_lock.execution_options(synchronize_session=False))
            lock_db.commit()
            return result.rowcount > 0  # type: ignore
        except Exception as e:
            try:
                lock_db.rollback()
            except Exception:
                pass
            exc_str = str(e).lower()
            is_transient = any(kw in exc_str for kw in (
                'ssl', 'operationalerror', 'connection', 'database is locked', 'locked', 'busy'
            ))
            if attempt < 4 and is_transient:
                import time
                backoff = 0.4 * (attempt + 1)
                logger.warning(f"[SYNC_LOCK] Transient DB lock notice on attempt {attempt + 1}/5 ({e}). Retrying in {backoff:.2f}s...")
                time.sleep(backoff)
                continue
            logger.error(f"[SYNC_LOCK] Error acquiring global lock: {e}")
            return False
        finally:
            try:
                lock_db.close()
            except Exception:
                pass
    return False

def _release_global_lock(db: Session = None, job_id: str = None):  # type: ignore
    """Release the global sync lock using an isolated short-lived session."""
    for attempt in range(3):
        lock_db = SessionLocal()
        try:
            lock = lock_db.query(GlobalSyncLock).filter(GlobalSyncLock.id == 1).first()
            if not lock or not lock.is_locked:
                return
            if job_id and lock.locked_by_job_id and lock.locked_by_job_id != job_id:
                return

            stmt = (
                update(GlobalSyncLock)
                .where(GlobalSyncLock.id == 1)
            )
            if job_id:
                stmt = stmt.where(GlobalSyncLock.locked_by_job_id == job_id)
            stmt = stmt.values(is_locked=False, locked_by_job_id=None, locked_at=None, expires_at=None)
            lock_db.execute(stmt)
            lock_db.commit()
            return
        except Exception as e:
            try:
                lock_db.rollback()
            except Exception:
                pass
            exc_str = str(e).lower()
            if attempt < 2 and any(kw in exc_str for kw in ('ssl', 'operationalerror', 'connection', 'locked', 'busy')):
                import time; time.sleep(0.3 * (attempt + 1))
                continue
            logger.warning(f"[SYNC_LOCK] Lock release note: {e}")
        finally:
            try:
                lock_db.close()
            except Exception:
                pass

def start_full_sync_job(db: Session, triggered_by: str = "admin") -> Dict[str, Any]:
    """
    Enforces DB-level single-job lock and starts an asynchronous full sync background worker.
    Returns existing job if one is already RUNNING.
    """
    job_id = f"SYNC-{datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S')}"

    if sync_tracker.is_running and sync_tracker.current_job_id:
        logger.info(f"[SYNC] Sync job {sync_tracker.current_job_id} is already RUNNING (tracker). Reusing active job.")
        return {
            "success": True,
            "status": "SYNC_ALREADY_RUNNING",
            "already_running": True,
            "job_id": sync_tracker.current_job_id,
            "message": "A synchronization job is already in progress.",
            "started_at": sync_tracker.started_at
        }

    # 1. DB-Level Single Job Lock Check
    if not _acquire_global_lock(db, job_id):
        s_lock_db = SessionLocal()
        try:
            active_lock = s_lock_db.query(GlobalSyncLock).filter(GlobalSyncLock.id == 1).first()
            active_job_id = active_lock.locked_by_job_id if active_lock else "UNKNOWN"
            logger.info(f"[SYNC] Sync job {active_job_id} is already RUNNING. Reusing active job.")
            return {
                "success": False,
                "status": "SYNC_ALREADY_RUNNING",
                "already_running": True,
                "job_id": active_job_id,
                "message": "A synchronization job is already in progress.",
                "started_at": active_lock.locked_at.isoformat() if active_lock and active_lock.locked_at else None
            }
        finally:
            s_lock_db.close()

    logger.info(f"[SYNC] Creating session: {job_id}")
    
    # Mark any stale running jobs as INTERRUPTED & create new SyncJob record cleanly
    s_job_db = db
    total_count: int = 0
    try:
        s_job_db.query(SyncJob).filter(SyncJob.status == "RUNNING").update({
            "status": "INTERRUPTED",
            "completed_at": datetime.datetime.now(datetime.timezone.utc)
        }, synchronize_session=False)

        students = get_active_students()
        total_count = len(students)
        new_job = SyncJob(
            job_id=job_id,
            job_type="FULL_SYNC",
            started_at=datetime.datetime.now(datetime.timezone.utc),
            status="RUNNING",
            total_records=total_count,
            success_count=0,
            partial_count=0,
            error_count=0,
            triggered_by=triggered_by
        )
        s_job_db.add(new_job)
        s_job_db.commit()
    except Exception as exc:
        logger.error(f"[SYNC_JOB_INIT_ERROR] {exc}")
        s_job_db.rollback()

    logger.info(f"[QUEUE] Job queued: {job_id}")
    sync_tracker.start(job_id, total_count, triggered_by=triggered_by)

    # Invalidate fast cache immediately on job start
    try:
        from backend.cache import cache
        cache.clear()
    except Exception:
        pass

    # 3. Launch background worker task reliably
    dispatch_background_task(_run_full_sync_worker(job_id))

    return {
        "success": True,
        "job_id": job_id,
        "status": "RUNNING",
        "total_records": total_count,
        "message": f"Started background live sync job for {total_count} active students."
    }


def start_stale_sync_job(db: Session, triggered_by: str = "admin", student_ids: Optional[List[int]] = None) -> Dict[str, Any]:
    """
    Synchronizes only stale student profiles (older than SYNC_FRESHNESS_HOURS) or never synced.
    Supports optional student_ids allowlist for RBAC-scoped Staff/HOD syncs.
    """
    job_id = f"SYNC-STALE-{datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S')}"
    
    if not _acquire_global_lock(db, job_id):
        active_lock = db.query(GlobalSyncLock).filter(GlobalSyncLock.id == 1).first()
        active_job_id = active_lock.locked_by_job_id if active_lock else "UNKNOWN"
        return {
            "success": False,
            "status": "SYNC_ALREADY_RUNNING",
            "job_id": active_job_id,
            "message": "A synchronization job is already in progress."
        }

    now = datetime.datetime.now(datetime.timezone.utc)
    freshness_seconds = settings.SYNC_FRESHNESS_HOURS * 3600
    threshold = now - datetime.timedelta(seconds=freshness_seconds)

    stale_query = db.query(Student).outerjoin(LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id).filter(
        ((Student.is_active == True) | (Student.is_active.is_(None))) &
        ((LeetCodeProfileStats.id.is_(None)) | 
         (LeetCodeProfileStats.last_successful_sync.is_(None)) | 
         (LeetCodeProfileStats.last_successful_sync < threshold) |
         (LeetCodeProfileStats.sync_status == "failed"))
    )
    if student_ids is not None:
        stale_query = stale_query.filter(Student.id.in_(student_ids)) if student_ids else stale_query.filter(Student.id == -1)
    stale_students = stale_query.all()

    if not stale_students:
        _release_global_lock(db, job_id)
        return {
            "success": True,
            "status": "FRESH",
            "job_id": None,
            "total_records": 0,
            "message": f"All student profiles are already fresh (synced within last {settings.SYNC_FRESHNESS_HOURS} hours)."
        }

    target_ids = [s.id for s in stale_students]
    total_count = len(target_ids)

    new_job = SyncJob(
        job_id=job_id,
        job_type="STALE_SYNC",
        started_at=datetime.datetime.now(datetime.timezone.utc),
        status="RUNNING",  # type: ignore
        total_records=total_count,
        success_count=0,
        partial_count=0,
        error_count=0,
        triggered_by=triggered_by
    )
    db.add(new_job)
    db.commit()

    sync_tracker.start(job_id, total_count, triggered_by=triggered_by)
    dispatch_background_task(_run_full_sync_worker(job_id, target_student_ids=target_ids, sync_mode="BACKGROUND_SYNC"))  # type: ignore

    return {
        "success": True,
        "job_id": job_id,
        "status": "SYNCING",
        "total_records": total_count,
        "message": f"Started targeted background sync for {total_count} stale student profiles."
    }


def start_targeted_sync_job(db: Session, student_ids: List[int], triggered_by: str = "admin") -> Dict[str, Any]:
    """
    Synchronizes only a specific allowlisted subset of student IDs (e.g. after username mapping update).
    """
    job_id = f"SYNC-TARGET-{datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S')}"
    if not _acquire_global_lock(db, job_id):
        active_lock = db.query(GlobalSyncLock).filter(GlobalSyncLock.id == 1).first()
        active_job_id = active_lock.locked_by_job_id if active_lock else "UNKNOWN"
        return {
            "success": False,
            "status": "SYNC_ALREADY_RUNNING",
            "job_id": active_job_id,
            "message": "A synchronization job is already in progress."
        }

    valid_students = db.query(Student).filter(Student.id.in_(student_ids)).all()
    if not valid_students:
        _release_global_lock(db, job_id)
        return {"success": False, "status": "ERROR", "message": "No valid matching students found for targeted sync."}

    total_count = len(valid_students)

    # Mark any stale running jobs as INTERRUPTED
    db.query(SyncJob).filter(SyncJob.status == "RUNNING").update({
        "status": "INTERRUPTED",
        "completed_at": datetime.datetime.now(datetime.timezone.utc)
    }, synchronize_session=False)

    new_job = SyncJob(
        job_id=job_id,
        job_type="TARGETED_SYNC",
        started_at=datetime.datetime.now(datetime.timezone.utc),
        status="RUNNING",  # type: ignore
        total_records=total_count,
        success_count=0,
        partial_count=0,
        error_count=0,
        triggered_by=triggered_by
    )
    db.add(new_job)
    db.commit()

    sync_tracker.start(job_id, total_count, triggered_by=triggered_by)

    # Invalidate fast cache immediately on job start
    try:
        from backend.cache import cache
        cache.clear()
    except Exception:
        pass

    dispatch_background_task(_run_full_sync_worker(job_id, target_student_ids=[s.id for s in valid_students], sync_mode="RECOVERY_SYNC"))  # type: ignore

    return {
        "success": True,
        "job_id": job_id,
        "status": "SYNCING",
        "total_records": total_count,
        "message": f"Started targeted sync for {total_count} specified students."
    }


from backend.leetcode_fetcher import extract_leetcode_username

async def _run_full_sync_worker(job_id: str, target_student_ids: Optional[List[int]] = None, sync_mode: str = "FULL_ADMIN_SYNC"):
    """
    Asynchronous background worker that delegates to the canonical sync pipeline.
    Runs batched multi-phase fetch, updates database, recalculates rankings, and broadcasts progress.
    """
    logger.info(f"[WORKER] Worker started for job: {job_id} in mode {sync_mode}")
    from backend.services.canonical_sync_pipeline import run_full_pipeline

    try:
        summary = await run_full_pipeline(
            job_id=job_id,
            student_ids=target_student_ids,
            progress_callback=sync_tracker,
            run_optional_phases=True,
            sync_mode=sync_mode
        )
  # type: ignore
        final_status = "COMPLETED" if summary.get("fetch_failed", 0) == 0 else "PARTIAL_SUCCESS"  # type: ignore

        # Use a fresh session for post-sync DB writes to avoid stale SSL connections
        def _update_job_record(final_status=final_status):
            for _attempt in range(3):
                _db = SessionLocal()  # type: ignore
                try:  # type: ignore
                    job_record = _db.query(SyncJob).filter(SyncJob.job_id == job_id).first()
                    if job_record:
                        now_t = datetime.datetime.now(datetime.timezone.utc)
                        job_record.completed_at = now_t  # type: ignore
                        job_record.last_synced_at = now_t  # type: ignore
                        job_record.success_count = summary.get("full_dataset_synced", 0)
                        job_record.partial_count = summary.get("partial_sync", 0) + summary.get("pending_username", 0)
                        job_record.error_count = summary.get("fetch_failed", 0) + summary.get("invalid_username", 0)
                        job_record.processed_count = job_record.total_records
                        job_record.progress = 100.0  # type: ignore
                        job_record.status = final_status  # type: ignore
                        _db.commit()
                    return
                except Exception as _e:
                    _db.rollback()
                    logger.warning(f"[WORKER] Post-sync DB write attempt {_attempt + 1}/3 failed: {_e}")
                    if _attempt < 2:
                        import time as _t; _t.sleep(0.5)
                finally:
                    _db.close()

        _update_job_record()

        # Invalidate all caches so dashboard and leaderboard immediately serve fresh data
        try:
            from backend.cache import cache
            cache.clear()
            logger.info("[SYNC] Application cache invalidated post-sync.")
        except Exception as _c_err:
            logger.warning(f"[SYNC] Cache clear failed post-sync: {_c_err}")
        # Emit sync completion notification to admins
        try:
            _db_notif = SessionLocal()
            try:
                from backend.services.automatic_notification_engine import AutomaticNotificationEngine
                AutomaticNotificationEngine.check_and_emit_sync_completed_summary(
                    db=_db_notif,
                    job_id=job_id,
                    summary_data=summary
                )
            finally:
                _db_notif.close()
        except Exception as n_err:
            logger.warning(f"[WORKER] Failed to emit sync completion notification: {n_err}")

        await broadcast_sync_event({
            "type": "SYNC_COMPLETED",
            "job_id": job_id,
            "status": final_status,  # type: ignore
            "summary": summary  # type: ignore
        })  # type: ignore

    except Exception as exc:
        logger.error(f"[WORKER] Job {job_id} failed: {exc}", exc_info=True)
        try:
            sync_tracker.finish("FAILED", str(exc))
        except Exception:
            pass
        # Emit sync failed notification to admins
        try:
            _db_err_notif = SessionLocal()
            try:
                from backend.services.automatic_notification_engine import AutomaticNotificationEngine
                AutomaticNotificationEngine.check_and_emit_sync_failed_summary(
                    db=_db_err_notif,
                    job_id=job_id,
                    error_message=str(exc),
                    affected_count=sync_tracker.total
                )
            finally:
                _db_err_notif.close()
        except Exception as nf_err:
            logger.warning(f"[WORKER] Failed to emit sync failed notification: {nf_err}")

        for _attempt in range(3):
            _db = SessionLocal()
            try:
                job_record = _db.query(SyncJob).filter(SyncJob.job_id == job_id).first()
                if job_record:
                    job_record.completed_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore
                    job_record.status = "FAILED"  # type: ignore
                    job_record.error_message = str(exc)  # type: ignore
                    _db.commit()
                break
            except Exception as _e2:
                _db.rollback()
                logger.warning(f"[WORKER] Failed to mark job FAILED (attempt {_attempt + 1}/3): {_e2}")
                import time as _t; _t.sleep(0.5)
            finally:
                _db.close()
    finally:
        sync_tracker.is_running = False
        # Release lock using a fresh resilient session
        for _attempt in range(3):
            _db = SessionLocal()
            try:
                _release_global_lock(_db, job_id)
                break
            except Exception as _le:
                logger.warning(f"[WORKER] Lock release attempt {_attempt + 1}/3 failed: {_le}")
                import time as _t; _t.sleep(0.3)
            finally:
                _db.close()


def _process_single_student_sync(db: Session, job_id: str, student: Student, res: Any) -> Tuple[bool, bool, bool]:
    """
    Performs field-level merger & data preservation rules for a single student.
    Enforces SINGLE SOURCE OF TRUTH & RACE CONDITION PROTECTION.
    Returns (is_success, is_partial, is_error).
    """
    # Race Condition & Deletion Protection 
    curr_student = db.query(Student).filter(Student.id == student.id).first()
    if not curr_student or not curr_student.is_active:
        logger.warning(f"[RACE_PROTECTION] Discarding sync result for student_id={student.id}: Student is inactive or deleted.")
        return (False, False, True)

    # If DB username changed while sync was running, discard old sync result
    fetched_u = (res.get("username") if isinstance(res, dict) else None)
    if curr_student.username and fetched_u:
        if curr_student.username.strip().lower() != fetched_u.strip().lower():
            logger.warning(f"[RACE_PROTECTION] Discarding stale sync result for student_id={student.id}: DB username is '{curr_student.username}' but sync fetched '{fetched_u}'.")
            return (False, False, True)

    student = curr_student
    st = student.stats
    if not st:
        st = LeetCodeProfileStats(student_id=student.id)
        db.add(st)

    old_total = st.total_solved
    now = datetime.datetime.now(datetime.timezone.utc)

    # Case A: Exception, Network Error, or explicit error-status dict - PRESERVE PREVIOUS VALID SNAPSHOT  # type: ignore
    if isinstance(res, Exception) or not isinstance(res, dict) or res.get("status") == "error":  # type: ignore
        if isinstance(res, Exception):
            err_msg = str(res)  # type: ignore
            err_code = "NETWORK_ERROR"  # type: ignore
        elif isinstance(res, dict):  # type: ignore
            err_msg = res.get("error_message") or "Fetch error"
            err_code = res.get("error_code") or "NETWORK_ERROR"
        else:
            err_msg = "Unknown fetch error"
            err_code = "NETWORK_ERROR"
        st.error_message = err_msg  # type: ignore
        st.error_code = err_code  # type: ignore
        has_prev_data = (old_total is not None and old_total > 0)
        st.sync_status = "stale" if has_prev_data else "failed"  # type: ignore
        st.validation_status = "verified" if has_prev_data else "failed"  # type: ignore
        st.last_attempt_at = now  # type: ignore

        item = SyncJobItem(  # type: ignore
            job_id=job_id,
            student_id=student.id,
            field="total_solved",
            status="LAST_VERIFIED" if has_prev_data else "FETCH_ERROR",
            old_value=str(old_total) if old_total is not None else None,  # type: ignore
            new_value=str(old_total) if old_total is not None else None,  # type: ignore
            error_code="NETWORK_ERROR"  # type: ignore
        )  # type: ignore
        db.add(item)  # type: ignore
        db.commit()  # type: ignore
        return (False, has_prev_data, not has_prev_data)  # type: ignore

    # Case B: Explicit Invalid Username (404 on LeetCode) — Preserve previous stats
    status_str = res.get("status", "pending")
    if status_str == "INVALID_USERNAME":
        st.status = "INVALID_USERNAME"  # type: ignore
        st.sync_status = "invalid_username"  # type: ignore
        st.validation_status = "invalid_username"  # type: ignore
        st.error_message = res.get("error_message") or "LeetCode username does not resolve (404)"  # type: ignore
        st.error_code = "INVALID_USERNAME"  # type: ignore
        st.last_attempt_at = now  # type: ignore

        item = SyncJobItem(  # type: ignore
            job_id=job_id,
            student_id=student.id,
            field="username",
            status="INVALID_USERNAME",  # type: ignore
            old_value=str(old_total) if old_total is not None else None,  # type: ignore
            new_value=None,  # type: ignore
            error_code="INVALID_USERNAME"  # type: ignore
        )  # type: ignore
        db.add(item)  # type: ignore
        db.commit()
        return (False, old_total is not None and old_total > 0, True)  # type: ignore

    # Case C: Identity Mismatch — Preserve previous stats
    if status_str in ("IDENTITY_MISMATCH", "USERNAME_MISMATCH"):
        st.status = "USERNAME_MISMATCH"  # type: ignore
        st.sync_status = "identity_mismatch"  # type: ignore
        st.validation_status = "identity_mismatch"  # type: ignore
        st.error_message = res.get("error_message") or "Returned LeetCode identity does not match requested identity"  # type: ignore
        st.error_code = "USERNAME_MISMATCH"  # type: ignore
        st.last_attempt_at = now  # type: ignore

        item = SyncJobItem(  # type: ignore
            job_id=job_id,
            student_id=student.id,
            field="username",
            status="IDENTITY_MISMATCH",
            old_value=str(old_total) if old_total is not None else None,
            new_value=None,
            error_code="IDENTITY_MISMATCH"
        )
        db.add(item)
        db.commit()
        return (False, old_total is not None and old_total > 0, True)  # type: ignore

    # Case D: Verified Profile Data
    total_solved = res.get("total_solved")
    easy_solved = res.get("easy_solved")
    medium_solved = res.get("medium_solved")
    hard_solved = res.get("hard_solved")
    contest_rating = res.get("contest_rating")
    global_ranking = res.get("contest_global_ranking")

    if status_str in ("OK", "success", "verified", "PROFILE_VERIFIED") and total_solved is not None:  # type: ignore
        # Rule 2: Save verified canonical username & URL  # type: ignore
        if res.get("username"):
            student.username = res.get("username")
        if res.get("profile_url"):
            student.leetcode_url = res.get("profile_url")
  # type: ignore
        # Calculate derived total
        derived_total = (easy_solved or 0) + (medium_solved or 0) + (hard_solved or 0)  # type: ignore
        source_total = total_solved
  # type: ignore
        st.source_total_solved = source_total  # type: ignore
        st.derived_total_solved = derived_total  # type: ignore

        # Institutional Total Solved Policy:  # type: ignore
        # Use derived_total if easy/medium/hard all successfully returned; otherwise source_total  # type: ignore
        if easy_solved is not None and medium_solved is not None and hard_solved is not None:
            st.total_solved = derived_total  # type: ignore
        else:
            st.total_solved = source_total  # type: ignore

        st.easy_solved = easy_solved if easy_solved is not None else st.easy_solved  # type: ignore
        st.medium_solved = medium_solved if medium_solved is not None else st.medium_solved  # type: ignore
        st.hard_solved = hard_solved if hard_solved is not None else st.hard_solved  # type: ignore

        st.recent_contest_name = res.get("recent_contest_name")  # type: ignore
        st.recent_contest_score = res.get("recent_contest_score")  # type: ignore
        if res.get("public_profile_ranking") is not None:
            st.public_profile_ranking = res.get("public_profile_ranking")  # type: ignore
        if contest_rating is not None:
            st.contest_rating = contest_rating  # type: ignore
        if global_ranking is not None:
            st.contest_global_ranking = global_ranking  # type: ignore

        streak_val = res.get("max_streak") or res.get("streak")
        active_days_val = res.get("active_days") or res.get("total_active_days")
        if streak_val is not None:
            st.max_streak = streak_val  # type: ignore
        if active_days_val is not None:  # type: ignore
            st.active_days = active_days_val  # type: ignore

        # Sync LeetCodeActivity model
        from backend.models import LeetCodeActivity
        lc_act = db.query(LeetCodeActivity).filter(LeetCodeActivity.student_id == student.id).first()  # type: ignore
        if not lc_act:
            lc_act = LeetCodeActivity(student_id=student.id)
            db.add(lc_act)
        if streak_val is not None:
            lc_act.current_streak = streak_val
            lc_act.longest_streak = max(lc_act.longest_streak or 0, streak_val)  # type: ignore
        if active_days_val is not None:
            lc_act.total_active_days = active_days_val
        if res.get("submission_calendar_json"):
            lc_act.submission_calendar_json = res.get("submission_calendar_json")
        lc_act.fetched_at = now  # type: ignore

        # Update / Insert official contest rating history records if available
        c_status_val = res.get("contest_status")
        if c_status_val in ("ok", "unrated"):
            st.contest_last_verified_at = now  # type: ignore
            st.contest_sync_status = c_status_val  # type: ignore

        participations = res.get("contest_participations") or []
        recent_contest_rank_val = None
        for p in participations:
            c_name = p.get("contest_name")
            if not c_name:
                continue
            is_att = (p.get("participation_type") == "OFFICIAL") or p.get("attended", False)
            if c_name == res.get("recent_contest_name"):
                recent_contest_rank_val = p.get("contest_rank")
            existing_hist = db.query(LeetCodeContestRatingHistory).filter(
                LeetCodeContestRatingHistory.student_id == student.id,
                LeetCodeContestRatingHistory.contest_name == c_name
            ).first()
            if not existing_hist:
                existing_hist = LeetCodeContestRatingHistory(
                    student_id=student.id,
                    contest_name=c_name,
                    attended=is_att
                )
                db.add(existing_hist)
            existing_hist.attended = is_att
            existing_hist.contest_type = "biweekly" if "Biweekly" in c_name else ("weekly" if "Weekly" in c_name else "other")
            if p.get("contest_date"):
                try:
                    c_date_dt = datetime.datetime.strptime(p.get("contest_date"), "%Y-%m-%d")
                    existing_hist.contest_start_time = c_date_dt  # type: ignore
                except Exception:
                    pass
            if not existing_hist.contest_start_time:
                try:
                    from backend.services.canonical_contest_engine import derive_contest_datetime
                    existing_hist.contest_start_time = derive_contest_datetime(c_name)  # type: ignore
                except Exception:
                    pass
            existing_hist.problems_solved = p.get("problems_solved", 0)
            existing_hist.total_problems = p.get("total_problems", 4)
            if p.get("contest_rank") is not None:
                existing_hist.contest_rank = p.get("contest_rank")
            if p.get("contest_rating_after") is not None:
                existing_hist.rating_after = p.get("contest_rating_after")

        # Sync live LeetCode contest summary, badges, languages, and DSA topics atomically
        from backend.services.badge_sync import (
            sync_student_badges,
            sync_student_contest_summary,
            sync_student_languages,
            sync_student_topics,
        )
        if c_status_val in ("ok", "unrated"):
            sync_student_contest_summary(
                db,
                student.id,
                contest_rating=contest_rating,
                contest_global_ranking=global_ranking,
                attended_count=res.get("attended_count"),
                recent_contest_name=res.get("recent_contest_name"),
                recent_contest_type=res.get("recent_contest_type"),
                now_dt=now,
            )

        if "badges" in res and isinstance(res.get("badges"), list):
            sync_student_badges(db, student.id, res["badges"])

        if isinstance(res.get("languages"), list):
            sync_student_languages(db, student.id, res["languages"], now_dt=now)

        raw_skills = res.get("skills") if res.get("skills") is not None else res.get("dsa_topics")
        if isinstance(raw_skills, list):
            sync_student_topics(db, student.id, raw_skills, now_dt=now)

        # Sync recent accepted LeetCode submissions when returned by live fetch
        raw_recent_subs = res.get("recent_submissions") or []
        if raw_recent_subs:
            upsert_recent_submissions_for_student(db, student.id, raw_recent_subs)

        # Create historical StudentContestSnapshot if contest data is present
        if res.get("recent_contest_name"):
            q_solved_int = 0
            q_total_int = 4
            if res.get("recent_contest_score") and " / " in res["recent_contest_score"]:
                try:
                    parts = res["recent_contest_score"].split(" / ")
                    q_solved_int = int(parts[0].strip())
                    q_total_int = int(parts[1].strip())
                except Exception:
                    pass
            contest_title = res.get("recent_contest_name")
            is_official_contest = (res.get("recent_contest_type") == "OFFICIAL")
            c_snap = (
                db.query(StudentContestSnapshot)
                .filter(
                    StudentContestSnapshot.student_id == student.id,
                    StudentContestSnapshot.contest_name == contest_title,
                )
                .first()
            )
            if c_snap:
                c_snap.questions_solved = q_solved_int  # type: ignore
                c_snap.questions_total = q_total_int  # type: ignore
                c_snap.contest_rank = recent_contest_rank_val  # type: ignore
                c_snap.contest_rating = st.contest_rating  # type: ignore
                c_snap.top_percentage = res.get("top_percentage")  # type: ignore
                c_snap.attended = is_official_contest  # type: ignore
                c_snap.status = "VERIFIED"  # type: ignore
                c_snap.captured_at = now  # type: ignore
            else:
                c_snap = StudentContestSnapshot(
                    student_id=student.id,
                    contest_name=contest_title,
                    questions_solved=q_solved_int,  # type: ignore
                    questions_total=q_total_int,  # type: ignore
                    contest_rank=recent_contest_rank_val,  # type: ignore
                    contest_rating=st.contest_rating,  # type: ignore
                    top_percentage=res.get("top_percentage"),  # type: ignore
                    attended=is_official_contest,  # type: ignore
                    status="VERIFIED",  # type: ignore
                    captured_at=now  # type: ignore
                )  # type: ignore
                db.add(c_snap)

        st.status = "verified"  # type: ignore
        st.sync_status = "success"  # type: ignore
        st.validation_status = "verified"  # type: ignore
        st.source = "leetcode_live_sync"  # type: ignore
        st.last_successful_sync = now  # type: ignore
        st.last_verified_at = now  # type: ignore
        st.last_attempt_at = now  # type: ignore
        st.error_message = None  # type: ignore
        st.error_code = None  # type: ignore

        # Check for data inconsistency between source and derived total
        is_mismatch = (source_total != derived_total) and (derived_total > 0)
        item_status = "DATA_INCONSISTENCY" if is_mismatch else "FRESH"

        item = SyncJobItem(
            job_id=job_id,
            student_id=student.id,
            field="total_solved",
            status=item_status,
            old_value=str(old_total) if old_total is not None else None,
            new_value=str(st.total_solved),
            error_code="MISMATCH_WARNING" if is_mismatch else None
        )
        db.add(item)

        # Store the change from the last successful snapshot, not just the current totals.
        previous_snapshot = db.query(StudentStatSnapshot).filter(
            StudentStatSnapshot.student_id == student.id
        ).order_by(StudentStatSnapshot.captured_at.desc()).first()  # type: ignore
        previous_total = previous_snapshot.total_solved or 0 if previous_snapshot else 0
        previous_easy = previous_snapshot.easy_solved or 0 if previous_snapshot else 0
        previous_medium = previous_snapshot.medium_solved or 0 if previous_snapshot else 0
        previous_hard = previous_snapshot.hard_solved or 0 if previous_snapshot else 0
        previous_rating = previous_snapshot.contest_rating or 0.0 if previous_snapshot else 0.0

        delta_total = max(0, (st.total_solved or 0) - previous_total)  # type: ignore
        delta_easy = max(0, (st.easy_solved or 0) - previous_easy)  # type: ignore
        delta_medium = max(0, (st.medium_solved or 0) - previous_medium)  # type: ignore
        delta_hard = max(0, (st.hard_solved or 0) - previous_hard)
        delta_rating = round((st.contest_rating or 0.0) - previous_rating, 1)  # type: ignore

        # Check and emit student milestone, growth, rating, and surge notifications
        try:
            from backend.services.automatic_notification_engine import AutomaticNotificationEngine
            # Student Growth (Type 1)
            if old_total > 0 and (st.total_solved or 0) != old_total:
                AutomaticNotificationEngine.check_and_emit_student_growth(
                    db=db,
                    student_id=student.id,  # type: ignore
                    old_total=old_total,  # type: ignore
                    new_total=st.total_solved or 0,  # type: ignore
                    old_timestamp=previous_snapshot.captured_at if previous_snapshot else None,  # type: ignore
                    delta_easy=delta_easy,  # type: ignore
                    delta_medium=delta_medium,  # type: ignore
                    delta_hard=delta_hard  # type: ignore
                )
            # Student Milestones (Type 9)
            AutomaticNotificationEngine.check_and_emit_student_milestones(
                db=db,
                student_id=student.id,  # type: ignore
                old_solved=old_total or 0,  # type: ignore
                new_solved=st.total_solved or 0  # type: ignore
            )
            # Single Day Surge 100+ (Type 2)
            AutomaticNotificationEngine.check_and_emit_single_day_surge(
                db=db,
                student_id=student.id,  # type: ignore
                current_total=st.total_solved or 0  # type: ignore
            )
            # Contest Rating Improvement (Type 10)
            if delta_rating > 0 and previous_snapshot and previous_snapshot.contest_rating:
                AutomaticNotificationEngine.check_and_emit_rating_improvement(
                    db=db,
                    student_id=student.id,  # type: ignore
                    old_rating=previous_snapshot.contest_rating,  # type: ignore
                    new_rating=st.contest_rating or 0.0  # type: ignore
                )
        except Exception as m_err:
            logger.warning(f"[MILESTONE_ENGINE] Notification check notice for student {student.id}: {m_err}")

        # Create a NEW immutable historical snapshot record for every successful fetch
        snapshot = StudentStatSnapshot(
            student_id=student.id,
            total_solved=st.total_solved,
            easy_solved=st.easy_solved,
            medium_solved=st.medium_solved,
            hard_solved=st.hard_solved,
            contest_rating=st.contest_rating,
            global_rank=st.contest_global_ranking,
            delta_total=delta_total,
            delta_easy=delta_easy,
            delta_medium=delta_medium,
            delta_hard=delta_hard,
            delta_rating=delta_rating,
            captured_at=now,
            sync_run_id=job_id,
            source="leetcode_live_sync"
        )
        db.add(snapshot)
        db.commit()

        # Update persistent stats in Cloud Firestore & Firebase Realtime Database
        try:
            from backend.services.firestore_service import update_firestore_doc
            fs_data = {
                "student_id": student.id,
                "register_no": student.reg_no,
                "username": student.username,
                "total_solved": st.total_solved,
                "easy_solved": st.easy_solved,  # type: ignore
                "medium_solved": st.medium_solved,
                "hard_solved": st.hard_solved,
                "contest_rating": st.contest_rating,
                "contest_global_ranking": st.contest_global_ranking,
                "public_profile_ranking": st.public_profile_ranking,
                "sync_status": "verified",
                "status": "verified",
                "source": "leetcode_live_sync",
                "last_verified_at": now.isoformat() + "Z"
            }
            update_firestore_doc("leetcode_stats", student.reg_no, fs_data)  # type: ignore
            logger.info(f"[SYNC_DATABASE_WRITE] Written Cloud Firestore profile stats for {student.reg_no}")
        except Exception as fs_err:
            logger.warning(f"[SYNC] Cloud Firestore stats update note for {student.reg_no}: {fs_err}")

        try:
            from backend.services.firebase_rtdb_service import get_rtdb_reference
            reg_key = str(student.reg_no).replace('.', '_').replace('#', '_').replace('$', '_').replace('[', '_').replace(']', '_')
            rtdb_stat = get_rtdb_reference(f"leetcode_stats/{reg_key}")
            if rtdb_stat:
                rtdb_stat.update({
                    "student_id": student.id,
                    "reg_no": student.reg_no,
                    "username": student.username,
                    "total_solved": st.total_solved,
                    "easy_solved": st.easy_solved,
                    "medium_solved": st.medium_solved,
                    "hard_solved": st.hard_solved,
                    "contest_rating": st.contest_rating,
                    "contest_global_ranking": st.contest_global_ranking,
                    "public_profile_ranking": st.public_profile_ranking,
                    "sync_status": "verified",
                    "status": "verified",  # type: ignore
                    "source": "leetcode_live_sync",  # type: ignore
                    "last_verified_at": now.isoformat() + "Z"  # type: ignore
                })  # type: ignore
        except Exception as rtdb_err:  # type: ignore
            logger.warning(f"[SYNC] RTDB stats update note for {student.reg_no}: {rtdb_err}")

        return (True, False, False)

    else:
        # Case E: Generic Fetch Error
        st.error_message = res.get("error_message") or "Profile fetch failed"  # type: ignore
        st.error_code = res.get("error_code") or "FETCH_ERROR"  # type: ignore
        st.last_attempt_at = now  # type: ignore
        st.sync_status = "failed"  # type: ignore
        st.status = "FETCH_FAILED"  # type: ignore

        item = SyncJobItem(
            job_id=job_id,
            student_id=student.id,
            field="total_solved",
            status="FETCH_ERROR",
            old_value=str(old_total) if old_total is not None else None,
            new_value=None,
            error_code=st.error_code
        )
        db.add(item)
        db.commit()
        return (False, False, True)  # type: ignore


def _sync_active_contest_data(db: Session):
    """Refreshes matrix performance data for current active weekly session if present."""
    active_session = db.query(WeeklySession).filter(WeeklySession.status == "LIVE").first()
    if not active_session:
        active_session = db.query(WeeklySession).order_by(WeeklySession.id.desc()).first()

    if active_session:
        from backend.routes.weekly_contests import get_session_matrix
        get_session_matrix(session_id=active_session.id, dept="ALL", year="ALL", db=db)  # type: ignore


_active_single_fetches: set = set()
_single_fetch_lock = threading.Lock()

def upsert_recent_submissions_for_student(db: Session, student_id: int, subs_raw: List[Dict[str, Any]]) -> int:
    """Upsert genuine accepted LeetCode submissions into LeetCodeSubmission without duplicates."""
    if not subs_raw:
        return 0
    now_dt = datetime.datetime.now(datetime.timezone.utc)
    stored = 0
    for sub in subs_raw:
        if not isinstance(sub, dict):
            continue
        tslug = sub.get("title_slug")
        if not tslug:
            continue
        raw_ts = sub.get("submission_timestamp") or sub.get("timestamp")
        try:
            ts_int = int(raw_ts) if raw_ts is not None else 0
        except (TypeError, ValueError):
            ts_int = 0
        dt_val = datetime.datetime.fromtimestamp(ts_int, tz=datetime.timezone.utc).replace(tzinfo=None) if ts_int > 0 else now_dt.replace(tzinfo=None)

        existing = db.query(LeetCodeSubmission).filter(
            LeetCodeSubmission.student_id == student_id,
            LeetCodeSubmission.title_slug == tslug,
            LeetCodeSubmission.submission_timestamp == dt_val,
        ).first()
        if not existing:
            db.add(LeetCodeSubmission(
                student_id=student_id,
                title_slug=tslug,
                title=sub.get("title"),
                lang=sub.get("lang"),
                status_display=sub.get("status_display") or "Accepted",
                runtime_display=sub.get("runtime_display"),
                memory_display=sub.get("memory_display"),
                submission_timestamp=dt_val,
            ))
            stored += 1
        else:
            if not existing.lang and sub.get("lang"):
                existing.lang = sub.get("lang")
            if not existing.runtime_display and sub.get("runtime_display"):
                existing.runtime_display = sub.get("runtime_display")
            if not existing.memory_display and sub.get("memory_display"):
                existing.memory_display = sub.get("memory_display")
            if not existing.title and sub.get("title"):
                existing.title = sub.get("title")
    return stored


def fetch_and_persist_recent_submissions_sync(db: Session, student_id: int, username: str, limit: int = 20) -> int:
    """Safely fetch live recent accepted submissions for a username and store in DB."""
    if not username:
        return 0
    import concurrent.futures
    import httpx
    from backend.leetcode_fetcher import fetch_recent_submissions

    async def _run_fetch():
        async with httpx.AsyncClient(timeout=4.5, follow_redirects=True) as client:
            return await fetch_recent_submissions(username, client=client, limit=limit, retries=1)

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
            res = executor.submit(lambda: asyncio.run(_run_fetch())).result(timeout=6.0)
        if isinstance(res, dict) and res.get("status") == "ok":
            subs_raw = (res.get("data") or {}).get("submissions") or []
            if subs_raw:
                stored = upsert_recent_submissions_for_student(db, student_id, subs_raw)
                db.commit()
                return stored
    except Exception as exc:
        logger.debug(f"[RECENT_SUBS] On-demand fetch skipped for student={student_id} @{username}: {exc}")
        try:
            db.rollback()
        except Exception:
            pass
    return 0


def fetch_and_persist_topic_stats_sync(db: Session, student_id: int, username: str) -> int:
    """Safely fetch live LeetCode tagProblemCounts for a username and reconcile lc_topic_stats."""
    if not username:
        return 0
    import concurrent.futures
    import httpx
    from backend.leetcode_fetcher import fetch_topic_stats
    from backend.services.badge_sync import sync_student_topics

    async def _run_fetch():
        async with httpx.AsyncClient(timeout=5.0, follow_redirects=True) as client:
            return await fetch_topic_stats(username, client=client, retries=1)

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
            res = executor.submit(lambda: asyncio.run(_run_fetch())).result(timeout=6.5)
        if isinstance(res, dict) and res.get("status") == "ok":
            topics_raw = (res.get("data") or {}).get("topics") or []
            if topics_raw:
                upserted, _ = sync_student_topics(db, student_id, topics_raw)
                db.commit()
                return upserted
    except Exception as exc:
        logger.debug(f"[TOPIC_SYNC] On-demand fetch skipped for student={student_id} @{username}: {exc}")
        try:
            db.rollback()
        except Exception:
            pass
    return 0


def sync_single_student(student_id: int, db: Session, force_refresh: bool = True) -> Dict[str, Any]:
    """
    Performs single-student instant live refresh directly reading the AUTHORITATIVE DATABASE URL.
    Updates DB, logs item audit, recalculates ranks, and broadcasts WebSocket update.
    Enforces thread-safe lock per student_id to prevent duplicate simultaneous fetches.
    """
    with _single_fetch_lock:
        if student_id in _active_single_fetches:
            logger.warning(f"[SINGLE_SYNC_LOCKED] Fetch already in progress for student_id={student_id}")
            student = db.query(Student).filter(Student.id == student_id).first()
            return {
                "status": "fetching",
                "sync_status": "FETCHING",
                "message": "Fetch already in progress for this student.",
                "student_id": student_id,
                "name": student.name if student else "",
                "reg_no": student.reg_no if student else ""
            }
        _active_single_fetches.add(student_id)

    try:
        # Re-query student directly from authoritative database session  # type: ignore
        student = db.query(Student).filter(Student.id == student_id).first()
        if not student:
            return {"status": "error", "message": f"Student ID {student_id} not found."}
            

        old_url = student.leetcode_url
        old_username = student.username  # type: ignore
        start_time_iso = datetime.datetime.now(datetime.timezone.utc).isoformat() + "Z"  # type: ignore
  # type: ignore
        # Validate URL from DB  # type: ignore
        parsed_username, canonical_url, url_status = extract_leetcode_username(student.leetcode_url)  # type: ignore
        if url_status != "OK" or not parsed_username:  # type: ignore
            # Mark URL_INVALID
            st = student.stats
            if not st:
                st = LeetCodeProfileStats(student_id=student.id)
                db.add(st)
            st.status = "URL_INVALID"  # type: ignore
            st.sync_status = "url_invalid"  # type: ignore
            st.validation_status = "url_invalid"  # type: ignore
            st.error_message = f"Invalid LeetCode URL format: '{student.leetcode_url}'"  # type: ignore
            st.error_code = "URL_INVALID"  # type: ignore
            st.last_attempt_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore
            db.commit()

            logger.info(
                f"[URL_CHANGE_FETCH] Student ID: {student.id} | Reg No: {student.reg_no} | "
                f"Old URL: '{old_url}' | New URL: '{student.leetcode_url}' | "
                f"Old Username: '{old_username}' | New Username: None | "
                f"Fetch Started: {start_time_iso} | Fetch Completed: {datetime.datetime.now(datetime.timezone.utc).isoformat()}Z | "
                f"Fetched Username: None | Result Status: URL_INVALID | "
                f"Error: '{st.error_message}' | Timestamp: {datetime.datetime.now(datetime.timezone.utc).isoformat()}Z"
            )

            return {
                "status": "error",
                "sync_status": "url_invalid",  # type: ignore
                "error_code": "URL_INVALID",
                "message": st.error_message,
                "student_id": student.id,
                "name": student.name,  # type: ignore
                "reg_no": student.reg_no
            }  # type: ignore

        # Clear in-memory cache for both old & new username
        from backend.leetcode_fetcher import clear_leetcode_cache
        if old_username:
            clear_leetcode_cache(old_username)  # type: ignore
        clear_leetcode_cache(parsed_username)

        # Update student record with normalized username & canonical URL if needed
        student.username = parsed_username.lower()  # type: ignore
        if canonical_url and student.leetcode_url != canonical_url:
            student.leetcode_url = canonical_url  # type: ignore
        db.commit()
        db.refresh(student)

        # Execute single fetch against LeetCode GraphQL with force_refresh=True
        try:
            loop = asyncio.get_event_loop()
        except RuntimeError:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)

        res = loop.run_until_complete(fetch_leetcode_profile(student.username, force_refresh=force_refresh, timeout=10.0))  # type: ignore

        job_id = f"SINGLE-{student_id}-{int(datetime.datetime.now(datetime.timezone.utc).timestamp())}"
        job = db.query(SyncJob).filter(SyncJob.job_id == job_id).first()
        if not job:
            job = SyncJob(
                job_id=job_id,
                job_type="SINGLE_STUDENT",
                triggered_by="single_sync",
                status="RUNNING",
                total_records=1,
                processed_count=0,
                success_count=0,
                error_count=0,
                started_at=datetime.datetime.now(datetime.timezone.utc)
            )
            db.add(job)
            db.commit()

        is_success, is_partial, is_error = _process_single_student_sync(db, job_id, student, res)

        update_all_rankings_and_badges(db)
        db.commit()  # type: ignore
        student = db.query(Student).filter(Student.id == student_id).first()  # type: ignore

        # Automatically sync Contest 523 for this student if available
        try:
            from backend.services.auto_contest_sync_service import sync_student_contest_523_sync
            if student:
                sync_student_contest_523_sync(student, db)
        except Exception as _ce:
            logger.warning(f"[AUTO_CONTEST_SYNC] single sync hook note: {_ce}")

        # Invalidate application level cache
        try:  # type: ignore
            from backend.cache import cache  # type: ignore
            cache.clear()  # type: ignore
        except Exception:
            pass
  # type: ignore
        end_time_iso = datetime.datetime.now(datetime.timezone.utc).isoformat() + "Z"
        result_status = "SUCCESS" if is_success else ("PARTIAL" if is_partial else (student.stats.sync_status.upper() if student.stats else "FAILED"))  # type: ignore
        fetched_uname = res.get("fetched_username") or res.get("username") or student.username  # type: ignore

        logger.info(
            f"[URL_CHANGE_FETCH] Student ID: {student.id} | Reg No: {student.reg_no} | "  # type: ignore
            f"Old URL: '{old_url}' | New URL: '{student.leetcode_url}' | "  # type: ignore
            f"Old Username: '{old_username}' | New Username: '{student.username}' | "  # type: ignore
            f"Fetch Started: {start_time_iso} | Fetch Completed: {end_time_iso} | "
            f"Fetched Username: '{fetched_uname}' | Result Status: {result_status} | "  # type: ignore
            f"Error: '{student.stats.error_message if student.stats else None}' | Timestamp: {end_time_iso}"  # type: ignore
        )  # type: ignore

        import typing
        student_obj: typing.Any = student

        # Invalidate runtime caches before broadcasting WebSocket update
        try:
            from backend.services.realtime_sync_service import invalidate_all_runtime_caches
            invalidate_all_runtime_caches()
        except Exception:
            pass

        # Broadcast WebSocket update  # type: ignore
        try:  # type: ignore
            dispatch_background_task(broadcast_sync_event({  # type: ignore
                "type": "STUDENT_UPDATED",  # type: ignore
                "student_id": student_obj.id,  # type: ignore
                "version": student_obj.version,  # type: ignore
                "changes": {
                    "reg_no": student_obj.reg_no,
                    "name": student_obj.name,
                    "username": student_obj.username,
                    "total_solved": student_obj.stats.total_solved if student_obj.stats else None,
                    "easy_solved": student_obj.stats.easy_solved if student_obj.stats else None,
                    "medium_solved": student_obj.stats.medium_solved if student_obj.stats else None,
                    "hard_solved": student_obj.stats.hard_solved if student_obj.stats else None,
                    "contest_rating": student_obj.stats.contest_rating if student_obj.stats else None,
                    "contest_global_ranking": student_obj.stats.contest_global_ranking if student_obj.stats else None,
                    "stats": {
                        "total_solved": student_obj.stats.total_solved if student_obj.stats else None,
                        "easy_solved": student_obj.stats.easy_solved if student_obj.stats else None,
                        "medium_solved": student_obj.stats.medium_solved if student_obj.stats else None,
                        "hard_solved": student_obj.stats.hard_solved if student_obj.stats else None,
                        "contest_rating": student_obj.stats.contest_rating if student_obj.stats else None,
                        "contest_global_ranking": student_obj.stats.contest_global_ranking if student_obj.stats else None,
                        "sync_status": student_obj.stats.sync_status if student_obj.stats else "failed",
                        "status": student_obj.stats.status if student_obj.stats else "pending",
                        "last_verified_at": student_obj.stats.last_verified_at.isoformat() if student_obj.stats and student_obj.stats.last_verified_at else None
                    }
                }
            }))
        except Exception:
            pass

        return {
            "status": "success" if is_success else "partial" if is_partial else "error",
            "student_id": student_obj.id,
            "name": student_obj.name,
            "reg_no": student_obj.reg_no,
            "username": student_obj.username,
            "leetcode_url": student_obj.leetcode_url,
            "total_solved": student_obj.stats.total_solved if student_obj.stats else None,
            "easy_solved": student_obj.stats.easy_solved if student_obj.stats else None,
            "medium_solved": student_obj.stats.medium_solved if student_obj.stats else None,
            "hard_solved": student_obj.stats.hard_solved if student_obj.stats else None,
            "contest_rating": student_obj.stats.contest_rating if student_obj.stats else None,
            "contest_global_ranking": student_obj.stats.contest_global_ranking if student_obj.stats else None,
            "sync_status": student_obj.stats.sync_status if student_obj.stats else "failed",
            "error_message": student_obj.stats.error_message if student_obj.stats else None,
            "last_verified_at": student_obj.stats.last_verified_at.isoformat() if (student_obj.stats and student_obj.stats.last_verified_at) else None,
            "stats": {
                "total_solved": student_obj.stats.total_solved if student_obj.stats else None,
                "easy_solved": student_obj.stats.easy_solved if student_obj.stats else None,
                "medium_solved": student_obj.stats.medium_solved if student_obj.stats else None,
                "hard_solved": student_obj.stats.hard_solved if student_obj.stats else None,
                "contest_rating": student_obj.stats.contest_rating if student_obj.stats else None,
                "contest_global_ranking": student_obj.stats.contest_global_ranking if student_obj.stats else None,
                "sync_status": student_obj.stats.sync_status if student_obj.stats else "failed",
                "status": student_obj.stats.status if student_obj.stats else "pending",
                "last_verified_at": student_obj.stats.last_verified_at.isoformat() if student_obj.stats and student_obj.stats.last_verified_at else None
            }
        }
    finally:
        with _single_fetch_lock:
            _active_single_fetches.discard(student_id)


_LAST_FRESHNESS_CACHE: Optional[Dict[str, Any]] = None
_LAST_FRESHNESS_CACHE_TIME: float = 0.0

def get_system_freshness(db: Session, student_ids: Optional[List[int]] = None) -> Dict[str, Any]:
    """Returns freshness metrics and verification summary (optionally scoped to allowed student_ids)."""
    global _LAST_FRESHNESS_CACHE, _LAST_FRESHNESS_CACHE_TIME

    current_db = db
    owns_current_db = False
    try:
        for attempt in range(2):
            try:
                from backend.cache import cache
                from backend.constants import get_test_student_exclusion_clauses

                bind_id = 0
                try:
                    bind_obj = current_db.get_bind() if hasattr(current_db, "get_bind") else None
                    bind_id = id(bind_obj) if bind_obj is not None else 0
                except Exception:
                    bind_id = 0

                if student_ids is None:
                    cached_fresh = cache.get(f"system_freshness_v2:{bind_id}")
                    if cached_fresh:
                        return cached_fresh

                if student_ids is not None and not student_ids:
                    rows = []
                else:
                    q = current_db.query(
                        LeetCodeProfileStats.sync_status,
                        LeetCodeProfileStats.total_solved,
                        LeetCodeProfileStats.last_successful_sync,
                    ).select_from(Student).outerjoin(
                        LeetCodeProfileStats,
                        LeetCodeProfileStats.student_id == Student.id,
                    )
                    if student_ids is not None:
                        q = q.filter(Student.id.in_(student_ids))
                    else:
                        q = q.filter(
                            or_(Student.is_active == True, Student.is_active.is_(None)),
                            *get_test_student_exclusion_clauses(Student),
                        )
                    rows = q.all()

                total_count = len(rows)

                verified_count = 0
                partial_count = 0
                stale_count = 0
                latest_sync: Optional[datetime.datetime] = None

                now = datetime.datetime.now(datetime.timezone.utc)
                freshness_seconds = settings.SYNC_FRESHNESS_HOURS * 3600

                def _to_utc(dt: Optional[datetime.datetime]) -> Optional[datetime.datetime]:
                    """Normalise any datetime to UTC-aware; return None if input is None."""
                    if dt is None:
                        return None
                    if dt.tzinfo is None:
                        return dt.replace(tzinfo=datetime.timezone.utc)
                    return dt.astimezone(datetime.timezone.utc)

                for sync_status, total_solved, last_successful_sync in rows:
                    if sync_status in ("success", "verified") and total_solved is not None:
                        verified_count += 1
                        sync_ts = _to_utc(last_successful_sync)
                        if sync_ts and (latest_sync is None or sync_ts > latest_sync):
                            latest_sync = sync_ts
                        if sync_ts and (now - sync_ts).total_seconds() > freshness_seconds:
                            stale_count += 1
                    elif total_solved is not None:
                        partial_count += 1
                    else:
                        stale_count += 1

                needs_attention = partial_count + stale_count
                running_job = current_db.query(SyncJob.job_id).filter(SyncJob.status == "RUNNING").first()

                data_freshness = "FRESH" if (latest_sync and (now - latest_sync).total_seconds() <= freshness_seconds) else "STALE"

                res = {
                    "total_students": total_count,
                    "verified_count": verified_count,
                    "partial_count": partial_count,
                    "stale_count": stale_count,
                    "needs_attention_count": needs_attention,
                    "data_freshness_status": data_freshness,
                    "freshness_hours_threshold": settings.SYNC_FRESHNESS_HOURS,
                    "last_successful_sync": latest_sync.isoformat() if latest_sync else None,
                    "is_sync_running": running_job is not None,
                    "running_job_id": running_job[0] if running_job else None,
                    "is_scoped": student_ids is not None,
                    "freshness_badge": f" {verified_count}/{total_count} Verified | {needs_attention} Need Attention"
                }
                if student_ids is None:
                    _LAST_FRESHNESS_CACHE = res
                    _LAST_FRESHNESS_CACHE_TIME = time.time()
                    cache.set(f"system_freshness_v2:{bind_id}", res, ttl_seconds=45, tags=["students", "sync"])
                return res
            except Exception as exc:
                try:
                    current_db.rollback()
                except Exception:
                    pass
                exc_str = str(exc).lower()
                if attempt == 0 and any(k in exc_str or k in type(exc).__name__.lower() for k in ("operationalerror", "connection", "closed", "timeout")):
                    if owns_current_db:
                        try:
                            current_db.close()  # close broken retry session cleanly
                        except Exception:
                            pass
                    try:
                        from backend.database import SessionLocal
                        current_db = SessionLocal()
                        owns_current_db = True
                        continue
                    except Exception:
                        pass

                logger.warning(f"[FRESHNESS] Database connection error in get_system_freshness: {exc}")
                if _LAST_FRESHNESS_CACHE:
                    return _LAST_FRESHNESS_CACHE
                return {
                    "total_students": 0,
                    "verified_count": 0,
                    "partial_count": 0,
                    "stale_count": 0,
                    "needs_attention_count": 0,
                    "data_freshness_status": "STALE",
                    "freshness_hours_threshold": settings.SYNC_FRESHNESS_HOURS,
                    "last_successful_sync": None,
                    "is_sync_running": False,
                    "running_job_id": None,
                    "freshness_badge": " Reconnecting DB"
                }
    finally:
        if owns_current_db and current_db is not None:
            try:
                current_db.close()
            except Exception:
                pass

    if _LAST_FRESHNESS_CACHE:
        return _LAST_FRESHNESS_CACHE
    return {
        "total_students": 0,
        "verified_count": 0,
        "partial_count": 0,
        "stale_count": 0,
        "needs_attention_count": 0,
        "data_freshness_status": "STALE",
        "freshness_hours_threshold": settings.SYNC_FRESHNESS_HOURS,
        "last_successful_sync": None,
        "is_sync_running": False,
        "running_job_id": None,
        "freshness_badge": " Reconnecting DB"
    }

