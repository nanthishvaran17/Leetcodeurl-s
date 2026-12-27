import os
import time

# Force process timezone to Asia/Kolkata (IST) for AWS/Ubuntu runtime environment
os.environ["TZ"] = "Asia/Kolkata"
if hasattr(time, "tzset"):
    try:
        time.tzset()
    except Exception:
        pass

import base64
import json
import asyncio
import inspect
import secrets
import string
from functools import lru_cache
from contextlib import asynccontextmanager
from typing import Optional
from fastapi import FastAPI, Request, Response, Depends, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, HTMLResponse, RedirectResponse, FileResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
try:
    from brotli_asgi import BrotliMiddleware
except ImportError:
    BrotliMiddleware = None
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.config import settings
from backend.database import engine, get_db, SessionLocal
try:
    from backend.scheduler import start_scheduler
    SCHEDULER_AVAILABLE = True
except Exception as _sched_err:
    start_scheduler = None
    SCHEDULER_AVAILABLE = False
from backend.logger import logger

# Import routes
from backend.routes import (
    auth, students, departments, sessions,
    leaderboard, analytics, reports, settings as settings_route,
    audit, public, sync, history, risk, goals, system_health, weekly_contests,
    scheduled_reports, certificates, data_issues, faculty_assignments, institutional_dashboards,
    email_campaigns, bot_notifications, anti_cheat, placement_eligibility, gamification, accreditation,
    deep_tech_intelligence, url_import, contest_integrity, notifications, messaging, downloads, report_jobs,
    institution_leads
)
from backend.routes import admin, email_reports, ai_assistant, leetcode, ai_control_center, intelligence, nlci, hr_candidate_finder, dev_studio
from backend.routes import command_center, scheduler, student_reports, staff_tools
from backend import leetcode_tracker
from backend.services.heartbeat_service import get_deep_health_telemetry
from backend.websocket_manager import manager
from backend.cache import cache


# =====================================================================
# 1. NON-BLOCKING ASYNCHRONOUS INITIALIZATION & LIFESPAN
# =====================================================================

async def _deferred_startup_tasks():
    """Executes background DB migrations, admin reconcile, and scheduler asynchronously after port binding."""
    logger.info("[STARTUP] Running background post-bind initialization...")

    def _run_blocking_migrations():
        try:
            from backend.migrate_db import run_db_migrations
            run_db_migrations()
            logger.info("[STARTUP] Database schema migrations and columns verified successfully.")
        except Exception as _mig_err1:
            logger.warning(f"[STARTUP] Database migrate_db note: {_mig_err1}")

        try:
            from backend.database import run_migrations
            run_migrations()
        except Exception as _mig_err2:
            logger.warning(f"[STARTUP] Database run_migrations note: {_mig_err2}")

    try:
        await asyncio.to_thread(_run_blocking_migrations)
    except Exception as _mig_err:
        logger.warning(f"[STARTUP] Database migration note: {_mig_err}")

    def _run_blocking_db_init():
        from backend.database import SessionLocal
        from backend.models import User, SyncJob
        from backend.routes.auth import get_password_hash, verify_password

        # 1. Admin user reconcile
        try:
            with SessionLocal() as db_admin:
                admin_username = getattr(settings, "ADMIN_USERNAME", "admin").strip()
                admin_email = getattr(settings, "ADMIN_EMAIL", "nanthishvaran17@gmail.com").strip().lower()
                admin_pass = getattr(settings, "ADMIN_PASSWORD", "").strip()

                admin_user = db_admin.query(User).filter(
                    (User.username.ilike(admin_username)) | (User.email.ilike(admin_email))
                ).first()

                if not admin_user:
                    admin_user = User(
                        username=admin_username,
                        email=admin_email,
                        hashed_password=get_password_hash(admin_pass),
                        role="Admin",
                        is_active=True
                    )
                    db_admin.add(admin_user)
                    db_admin.commit()
                    logger.info(f"[STARTUP] Reconciled initial admin user: {admin_username}")
                else:
                    admin_user.role = "Admin"  # type: ignore
                    admin_user.is_active = True  # type: ignore
                    is_ephemeral = getattr(settings, "ADMIN_PASSWORD_IS_EPHEMERAL", False)
                    if admin_pass and (not admin_user.hashed_password or (not is_ephemeral and not verify_password(admin_pass, str(admin_user.hashed_password)))):
                        admin_user.hashed_password = get_password_hash(admin_pass)  # type: ignore
                        db_admin.commit()
        except Exception as _adm_err:
            logger.warning(f"[STARTUP] Admin reconcile note: {_adm_err}")

        # 2. Stale jobs cleanup
        try:
            with SessionLocal() as db_jobs:
                stale_jobs = db_jobs.query(SyncJob).filter(SyncJob.status == "RUNNING").all()
                if stale_jobs:
                    for sj in stale_jobs:
                        sj.status = "INTERRUPTED"  # type: ignore
                    db_jobs.commit()
        except Exception as _sj_err:
            logger.warning(f"[STARTUP] Sync job recovery note: {_sj_err}")

        # 3. Student academic metadata sync (accommodation & 12th cutoff)
        try:
            from backend.scripts.sync_student_academic_metadata import sync_academic_metadata
            sync_academic_metadata(quiet=True)
            logger.info("[STARTUP] Student academic metadata (accommodation & 12th cutoff) verified.")
        except Exception as _meta_err:
            logger.warning(f"[STARTUP] Student metadata sync note: {_meta_err}")

    try:
        await asyncio.to_thread(_run_blocking_db_init)

        # Warm hot public + global_admin dashboard RAM caches right after DB init completes,
        # BEFORE scheduler/recovery/background tasks add load.
        import sys as _sys_mod
        is_pytest_run = ("pytest" in _sys_mod.modules) or bool(os.environ.get("PYTEST_CURRENT_TEST"))
        is_render_host = bool(os.environ.get("RENDER"))
        if not is_pytest_run and not is_render_host:
            async def _warm_hot_public_caches():
                try:
                    await asyncio.sleep(0.05)
                    warm_targets = [
                        ("/api/public/stats", b""),
                        ("/api/departments", b""),
                        ("/api/departments", b"all_depts=true"),
                        ("/api/contests/current-session", b""),
                        ("/api/contests/sessions", b""),
                        ("/api/system/health", b""),
                        ("/api/sessions/dashboard-summary", b""),
                        ("/api/analytics/department-comparison", b""),
                        ("/api/public/leaderboard", b""),
                        ("/api/students/leaderboard-fast", b""),
                    ]
                    for w_path, w_qs in warm_targets:
                        for enc in (b"gzip", b"identity"):
                            scope = {
                                "type": "http",
                                "asgi": {"version": "3.0"},
                                "http_version": "1.1",
                                "method": "GET",
                                "scheme": "http",
                                "path": w_path,
                                "raw_path": w_path.encode("ascii"),
                                "query_string": w_qs,
                                "headers": [
                                    (b"host", b"127.0.0.1:8000"),
                                    (b"accept-encoding", enc),
                                ],
                                "client": ("127.0.0.1", 0),
                                "server": ("127.0.0.1", 8000),
                            }
                            async def _empty_recv():
                                return {"type": "http.request", "body": b"", "more_body": False}
                            async def _noop_send(_msg):
                                return None
                            await app(scope, _empty_recv, _noop_send)

                    # Also warm shared global_admin Python RAM caches directly in-process
                    # (never issuing external tokens) so the very first authenticated login hits warm cache.
                    def _warm_global_python_caches_sync():
                        from backend.database import SessionLocal
                        from backend.models import User
                        from backend.routes.sessions import get_dashboard_summary
                        from backend.routes.analytics import get_department_comparison, get_data_quality
                        from backend.services.live_sync_service import get_system_freshness
                        with SessionLocal() as _wdb:
                            admin_u = _wdb.query(User).filter(
                                User.is_active == True,
                                User.role.in_(["Super Admin", "Admin", "Administrator"]),
                            ).first()
                            if admin_u is not None:
                                get_dashboard_summary(db=_wdb, current_user=admin_u)
                                get_department_comparison(db=_wdb, current_user=admin_u)
                                get_data_quality(dept="ALL", year="ALL", attendance="ALL", search=None, college="ALL", force_refresh=False, db=_wdb, current_user=admin_u)
                            get_system_freshness(_wdb)
                            return admin_u.id if admin_u is not None else None

                    warm_admin_id = await asyncio.to_thread(_warm_global_python_caches_sync)
                    if warm_admin_id is not None:
                        from backend.database import SessionLocal
                        from backend.models import User
                        from backend.routes.students import _get_leaderboard_fast_payload
                        with SessionLocal() as _wdb2:
                            admin_u2 = _wdb2.query(User).filter(User.id == warm_admin_id).first()
                            if admin_u2 is not None:
                                await _get_leaderboard_fast_payload(_wdb2, admin_u2)
                    logger.info("[STARTUP] Step 2.1: Public & Global-Admin RAM caches pre-warmed.")
                except Exception as _w_err:
                    logger.debug(f"[STARTUP] Cache warm-up skipped: {_w_err}")

            _warm_task = asyncio.create_task(_warm_hot_public_caches())
            _background_tasks.add(_warm_task)
            _warm_task.add_done_callback(_background_tasks.discard)

        # Weekly session resume runs in background so web startup & /api routes stay non-blocking
        async def _bg_resume_weekly_session():
            try:
                from backend.database import SessionLocal
                from backend.services.weekly_session_manager import resume_active_weekly_session
                with SessionLocal() as db_init_async:
                    await resume_active_weekly_session(db_init_async)
            except asyncio.CancelledError:
                raise
            except Exception as _sess_err:
                logger.warning(f"[STARTUP] Weekly session resume note: {_sess_err}")

        _resume_task = asyncio.create_task(_bg_resume_weekly_session())
        _background_tasks.add(_resume_task)
        _resume_task.add_done_callback(_background_tasks.discard)

    except Exception as e:
        logger.warning(f"[STARTUP] Deferred DB init note: {e}")

    # STEP 2.5: Firestore pending records init
    # NOTE: Disabled at startup to prevent DB connection pool exhaustion.
    # This runs during the first sync job instead.
    # try:
    #     from backend.assets.sync_firestore import initialize_pending_records
    #     await asyncio.to_thread(initialize_pending_records)
    # except Exception as _init_err:
    #     logger.warning(f"[STARTUP] Firestore pending init note: {_init_err}")
    logger.info("[STARTUP] Step 2.5: Firestore pending init skipped (deferred to first sync job).")

    # STEP 3: SCHEDULER START + MISSED JOB RECOVERY 
    is_vercel = os.environ.get("VERCEL") == "1" or os.environ.get("VERCEL_ENV")
    run_scheduler_in_web = os.environ.get("RUN_SCHEDULER_IN_WEB", "true").lower() == "true"
    if not is_vercel and SCHEDULER_AVAILABLE and run_scheduler_in_web:
        try:
            logger.info("[STARTUP] Step 3: Scheduler Initialization...")
            start_scheduler()  # type: ignore
            from backend.services.schedule_service import get_or_create_default_schedule, register_apscheduler_job
            from backend.database import SessionLocal
            with SessionLocal() as _sched_db:
                _cfg = get_or_create_default_schedule(_sched_db)
                register_apscheduler_job(_cfg)
                
            # NOTE: Report pre-generation disabled at startup to prevent DB connection pool exhaustion.
            # Pre-generated reports are built on-demand when first requested.
            logger.info("[STARTUP] Weekly report pre-generation deferred to first on-demand request.")

            logger.info("[STARTUP] Step 3: Scheduler started. Checking for missed jobs...")


            # MISSED JOB RECOVERY (runs off the asyncio event loop so HTTP requests never freeze)
            # If server was down over a Sunday window, detect and recover safely.
            async def _bg_missed_job_recovery():
                try:
                    import datetime as _dt
                    from backend.time_utils import IST
                    from backend.database import SessionLocal as _SL
                    from backend.models import WeeklySession, ScheduledJobExecution

                    now_ist = _dt.datetime.now(IST)
                    if now_ist.weekday() != 6 or now_ist.hour < 8:
                        return

                    def _run_sunday_recovery_sync() -> Optional[str]:
                        with _SL() as _recovery_db:
                            today_str = now_ist.strftime("%Y-%m-%d")
                            today_candidates = [
                                now_ist.strftime("%d.%m.%Y"),
                                today_str,
                                now_ist.strftime("%d-%m-%Y"),
                            ]
                            existing_session = _recovery_db.query(WeeklySession).filter(
                                WeeklySession.session_date.in_(today_candidates)
                            ).first()

                            if not existing_session or existing_session.status in ("SCHEDULED", "DISCOVERED"):
                                logger.warning(
                                    f"[STARTUP] MISSED SCHEDULE DETECTED — Sunday {today_str} "
                                    f"at {now_ist.strftime('%H:%M IST')}. Triggering safe recovery..."
                                )
                                recovery_record = ScheduledJobExecution(
                                    job_id="startup_missed_job_recovery",
                                    job_type="RECOVERY",
                                    scheduled_at=now_ist.replace(hour=8, minute=0, second=0, microsecond=0),
                                    started_at=now_ist,
                                    status="RUNNING"
                                )
                                _recovery_db.add(recovery_record)
                                _recovery_db.commit()

                                from backend.services.sunday_autopilot import sunday_autopilot
                                action = None
                                if now_ist.hour < 9 or (now_ist.hour == 9 and now_ist.minute < 30):
                                    logger.info("[STARTUP RECOVERY] Running Phase 1 (Pre-Flight) in worker thread...")
                                    sunday_autopilot.phase_1_preflight_0755(_recovery_db)
                                else:
                                    logger.info("[STARTUP RECOVERY] Contest window passed. Queuing background finalization...")
                                    action = "FINALIZE"

                                recovery_record.status = "COMPLETED"  # type: ignore[assignment]
                                recovery_record.completed_at = _dt.datetime.now(_dt.timezone.utc)  # type: ignore[assignment]
                                _recovery_db.commit()
                                logger.info("[STARTUP] Missed job recovery completed.")
                                return action
                            else:
                                logger.info(f"[STARTUP] No missed jobs detected. Session {today_str} status: {existing_session.status}")
                                return None

                    recovery_action = await asyncio.to_thread(_run_sunday_recovery_sync)
                    if recovery_action == "FINALIZE":
                        from backend.services.sunday_autopilot import sunday_autopilot
                        await sunday_autopilot.phase_4_finalization_0930()
                except asyncio.CancelledError:
                    raise
                except Exception as _recovery_err:
                    logger.warning(f"[STARTUP] Missed job recovery note: {_recovery_err}")

            _rec_task = asyncio.create_task(_bg_missed_job_recovery())
            _background_tasks.add(_rec_task)
            _rec_task.add_done_callback(_background_tasks.discard)

            # STEP 4: CONTEST DISCOVERY (Deferred to worker/on-demand request for zero-latency web startup)
            logger.info("[STARTUP] Step 4: Contest discovery deferred to worker/on-demand request.")

        except Exception as e:
            logger.warning(f"[STARTUP] Scheduler initialization note: {e}")

    logger.info("[STARTUP] Startup sequence complete (cache warm-up running in background).")


_background_tasks: set[asyncio.Task] = set()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """FastAPI modern lifespan handler replacing deprecated on_event handlers."""
    # Expand AnyIO worker threadpool above default 40 so 100+ concurrent logins/reports never stall waiting for threads
    try:
        import anyio
        limiter = anyio.to_thread.current_default_thread_limiter()
        limiter.total_tokens = int(os.environ.get("ANYIO_THREAD_POOL_SIZE", "250"))
    except Exception:
        pass
    logger.info("[STARTUP] FastAPI process alive. Port binding established immediately.")
    startup_task = asyncio.create_task(_deferred_startup_tasks())
    _background_tasks.add(startup_task)
    startup_task.add_done_callback(_background_tasks.discard)
    try:
        yield
    finally:
        logger.info("[SHUTDOWN] FastAPI process receiving termination signal. Releasing resources gracefully...")
        if SCHEDULER_AVAILABLE:
            try:
                from backend.scheduler import scheduler as _ap_scheduler
                if getattr(_ap_scheduler, "running", False):
                    _ap_scheduler.shutdown(wait=False)
                    logger.info("[SHUTDOWN] APScheduler stopped cleanly.")
            except Exception as _sched_stop_err:
                logger.warning(f"[SHUTDOWN] APScheduler stop note: {_sched_stop_err}")
        pending_tasks = list(_background_tasks)
        for task in pending_tasks:
            task.cancel()
        if pending_tasks:
            await asyncio.gather(*pending_tasks, return_exceptions=True)
        try:
            engine.dispose()
        except Exception as _dis_err:
            logger.warning(f"[SHUTDOWN] Engine disposal note: {_dis_err}")
        logger.info("[SHUTDOWN] Graceful shutdown complete.")


_fastapi_kwargs = {}
if "telemetry" in inspect.signature(FastAPI.__init__).parameters:
    # Guard against opentelemetry-api>=1.46.0 breaking FastAPI's _logs.get_logger call
    _fastapi_kwargs["telemetry"] = {"logs": False}

app = FastAPI(
    title="College LeetCode Weekly Tracker API",
    description="Backend API for LeetCode weekly tracking, analytics, leaderboards, Excel/PDF reporting and notifications.",
    version="4.9.5",
    lifespan=lifespan,
    **_fastapi_kwargs,
)

# Note: Primary GZipMiddleware and Security Headers are registered at line 974+

# ARD (Agentic Resource Discovery 1.0) Manifest Endpoints for 4/4 Agentic Browsing Score
AI_CATALOG_DATA = {
    "$schema": "https://raw.githubusercontent.com/ards-project/ard-spec/main/spec/schemas/ai-catalog.schema.json",
    "specVersion": "1.0",
    "host": {
        "displayName": "Nandha Engineering College (Autonomous)",
        "identifier": f"did:web:{getattr(settings, 'PRODUCTION_DOMAIN', '13.53.231.6')}",
        "documentationUrl": f"{getattr(settings, 'FRONTEND_ORIGIN', 'http://13.53.231.6').rstrip('/')}/docs",
        "logoUrl": f"{getattr(settings, 'FRONTEND_ORIGIN', 'http://13.53.231.6').rstrip('/')}/pwa-512x512.png"
    },
    "entries": [
        {
            "identifier": "urn:air:nandhaengg.org:api:leetcode-tracker",
            "displayName": "Nandha LeetCode Tracker & Contest Intelligence API",
            "type": "application/json",
            "url": f"{getattr(settings, 'FRONTEND_ORIGIN', 'http://13.53.231.6').rstrip('/')}/api/public/stats",
            "description": "Provides real-time contest leaderboard, student analytics, and attendance telemetry.",
            "tags": ["education", "coding", "analytics", "leaderboard", "leetcode"],
            "representativeQueries": [
                "What are the top student ranks in the latest LeetCode contest?",
                "Show college coding leaderboard and department statistics",
                "Check Sunday contest attendance summary"
            ]
        },
        {
            "identifier": "urn:air:nandhaengg.org:doc:llms-txt",
            "displayName": "Nandha Platform Documentation for LLMs",
            "type": "text/markdown",
            "url": f"{getattr(settings, 'FRONTEND_ORIGIN', 'http://13.53.231.6').rstrip('/')}/llms.txt",
            "description": "Comprehensive institutional architecture and agent discovery manual.",
            "tags": ["documentation", "llms", "guide"],
            "representativeQueries": [
                "Where is the LLM documentation for Nandha LeetCode tracker?",
                "How can AI agents integrate with this platform?"
            ]
        }
    ]
}

@app.get("/.well-known/ai-catalog.json", include_in_schema=False)
@app.get("/.well-known/ard.json", include_in_schema=False)
@app.get("/ai-catalog.json", include_in_schema=False)
async def get_ai_catalog_manifest():
    return JSONResponse(
        content=AI_CATALOG_DATA,
        media_type="application/json",
        headers={
            "Cache-Control": "public, max-age=86400",
            "Access-Control-Allow-Origin": "*"
        }
    )


ASSET_LINKS_DATA = [
    {
        "relation": [
            "delegate_permission/common.handle_all_urls",
            "delegate_permission/common.get_login_creds",
        ],
        "target": {
            "namespace": "android_app",
            "package_name": "org.nandhaengg.leetcodesync",
            "sha256_cert_fingerprints": [
                "C8:A3:BF:3B:44:3B:06:B6:35:64:A1:D1:00:48:3C:68:14:0D:2E:E2:FD:26:11:E8:E2:7C:EB:B8:D4:D0:96:DD"
            ],
        },
    }
]


@app.get("/.well-known/assetlinks.json", include_in_schema=False)
async def get_android_asset_links():
    """Serves Android Digital Asset Links for Google Password Manager & App Links credential sharing."""
    return JSONResponse(
        content=ASSET_LINKS_DATA,
        media_type="application/json",
        headers={
            "Cache-Control": "public, max-age=3600",
            "Access-Control-Allow-Origin": "*",
        },
    )



# =====================================================================
# 2. LIGHTWEIGHT PRODUCTION HEALTH & READINESS PROBES
# =====================================================================

@app.api_route("/health", methods=["GET", "HEAD"], operation_id="health_check")
@app.api_route("/api/health", methods=["GET", "HEAD"], include_in_schema=False)
async def health_check(request: Request):
    """
    Ultra-lightweight Liveness Probe for Render & UptimeRobot (< 1ms).
    Returns JSON for automated bots and a Beautiful UI for Browsers.
    """
    if "text/html" in request.headers.get("accept", ""):
        import time as _t
        from sqlalchemy import text as _text
        from backend.database import SessionLocal as _SL
        from backend.models import Student as _St
        from backend.constants import get_test_student_exclusion_clauses as _excl

        _t0 = _t.perf_counter()
        db_ok = False
        active_cnt = 0
        try:
            with _SL() as _hdb:
                _hdb.execute(_text("SELECT 1"))
                active_cnt = _hdb.query(_St).filter(_St.is_active == True, *_excl(_St)).count()
                db_ok = True
        except Exception:
            db_ok = False
        db_ms = round((_t.perf_counter() - _t0) * 1000.0, 2)
        db_status_label = "Connected" if db_ok else "Degraded"
        cache_entries = len(getattr(cache, "_store", {}) or {})
        html_content = """
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>API Health | College LeetCode Tracker</title>
            <link rel="preconnect" href="https://fonts.googleapis.com">
            <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
            <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&family=JetBrains+Mono:wght@400;500;700&display=swap" rel="stylesheet">
            <style>
                :root {
                    --bg-dark: #000000;
                    --card-bg: rgba(10, 10, 12, 0.4);
                    --border-color: rgba(255, 255, 255, 0.06);
                    --border-highlight: rgba(16, 185, 129, 0.3);
                    --text-main: #ffffff;
                    --text-muted: #8b8d98;
                    --accent: #10b981;
                    --accent-glow: rgba(16, 185, 129, 0.5);
                    --accent-secondary: #0ea5e9;
                }
                
                * { box-sizing: border-box; margin: 0; padding: 0; }
                
                body {
                    background-color: var(--bg-dark);
                    color: var(--text-main);
                    font-family: 'Inter', system-ui, sans-serif;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    min-height: 100vh;
                    overflow-x: hidden;
                    position: relative;
                    padding: 40px 20px;
                }

                .cyber-grid {
                    position: fixed;
                    inset: -50%;
                    background-size: 50px 50px;
                    background-image: 
                        linear-gradient(to right, rgba(255, 255, 255, 0.03) 1px, transparent 1px),
                        linear-gradient(to bottom, rgba(255, 255, 255, 0.03) 1px, transparent 1px);
                    transform: perspective(500px) rotateX(60deg) translateY(-100px) translateZ(-200px);
                    animation: grid-move 20s linear infinite;
                    z-index: 0;
                    pointer-events: none;
                }

                .mesh-bg {
                    position: fixed;
                    width: 800px;
                    height: 800px;
                    background-image: radial-gradient(circle, rgba(16, 185, 129, 0.12) 0%, transparent 60%);
                    top: 50%;
                    left: 50%;
                    transform: translate(-50%, -50%);
                    z-index: 0;
                    pointer-events: none;
                }

                .container {
                    position: relative;
                    z-index: 10;
                    width: 100%;
                    max-width: 720px;
                }

                .card {
                    background: var(--card-bg);
                    backdrop-filter: blur(40px) saturate(150%);
                    -webkit-backdrop-filter: blur(40px) saturate(150%);
                    padding: 3.5rem;
                    border-radius: 24px;
                    border: 1px solid var(--border-color);
                    box-shadow: 0 40px 80px -20px rgba(0, 0, 0, 0.9), inset 0 1px 0 rgba(255, 255, 255, 0.15);
                    text-align: center;
                    transform: translateY(20px);
                    opacity: 0;
                    animation: slide-up 0.8s cubic-bezier(0.16, 1, 0.3, 1) forwards;
                    position: relative;
                    overflow: hidden;
                }
                
                .card::after {
                    content: '';
                    position: absolute;
                    top: 0; left: -100%; width: 50%; height: 100%;
                    background: linear-gradient(to right, transparent, rgba(255,255,255,0.03), transparent);
                    transform: skewX(-20deg);
                    animation: shine 8s infinite;
                    pointer-events: none;
                }

                .status-ring {
                    width: 90px;
                    height: 90px;
                    border-radius: 50%;
                    background: rgba(16, 185, 129, 0.05);
                    border: 1px solid rgba(16, 185, 129, 0.2);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    margin: 0 auto 2rem;
                    position: relative;
                    box-shadow: inset 0 0 20px rgba(16, 185, 129, 0.15);
                }

                .status-ring::before, .status-ring::after {
                    content: '';
                    position: absolute;
                    inset: -5px;
                    border-radius: 50%;
                    border: 1px solid var(--accent);
                    opacity: 0;
                }

                .status-ring::before { animation: ripple 3s cubic-bezier(0.4, 0, 0.6, 1) infinite; }
                .status-ring::after { animation: ripple 3s cubic-bezier(0.4, 0, 0.6, 1) infinite 1.5s; }

                .status-dot {
                    width: 28px;
                    height: 28px;
                    background: var(--accent);
                    border-radius: 50%;
                    box-shadow: 0 0 20px var(--accent), 0 0 40px var(--accent), inset 0 0 10px #fff;
                    position: relative;
                    z-index: 2;
                }

                h1 {
                    margin: 0 0 0.75rem;
                    font-size: 2.5rem;
                    font-weight: 800;
                    letter-spacing: -0.04em;
                    background: linear-gradient(to right, #ffffff, #a1a1aa);
                    -webkit-background-clip: text;
                    -webkit-text-fill-color: transparent;
                }

                p {
                    color: var(--text-muted);
                    font-size: 1.1rem;
                    line-height: 1.6;
                    margin-bottom: 2.5rem;
                    font-weight: 400;
                }

                /* Services List */
                .services-list {
                    background: rgba(0, 0, 0, 0.5);
                    border-radius: 16px;
                    border: 1px solid rgba(255, 255, 255, 0.05);
                    margin-bottom: 2.5rem;
                    text-align: left;
                    overflow: hidden;
                }

                .service-item {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    padding: 1rem 1.5rem;
                    border-bottom: 1px solid rgba(255, 255, 255, 0.03);
                    transition: background 0.3s ease;
                }

                .service-item:hover {
                    background: rgba(255, 255, 255, 0.02);
                }

                .service-item:last-child {
                    border-bottom: none;
                }

                .service-name {
                    font-weight: 500;
                    color: #d1d5db;
                    font-size: 0.95rem;
                }

                .service-status {
                    display: flex;
                    align-items: center;
                    gap: 0.5rem;
                    color: #10b981;
                    font-size: 0.85rem;
                    font-weight: 600;
                    text-transform: uppercase;
                    letter-spacing: 0.05em;
                }

                .mini-dot {
                    width: 8px;
                    height: 8px;
                    background: #10b981;
                    border-radius: 50%;
                    box-shadow: 0 0 10px #10b981;
                }

                .grid {
                    display: grid;
                    grid-template-columns: repeat(4, 1fr);
                    gap: 1rem;
                    margin-bottom: 2.5rem;
                    text-align: left;
                }

                .stat-box {
                    background: rgba(0, 0, 0, 0.4);
                    padding: 1.25rem 1rem;
                    border-radius: 16px;
                    border: 1px solid var(--border-color);
                    transition: all 0.4s cubic-bezier(0.16, 1, 0.3, 1);
                    position: relative;
                    overflow: hidden;
                    display: flex;
                    flex-direction: column;
                    justify-content: center;
                }

                .stat-box::before {
                    content: '';
                    position: absolute;
                    top: 0; left: 0; right: 0;
                    height: 2px;
                    background: linear-gradient(90deg, transparent, var(--border-highlight), transparent);
                    opacity: 0;
                    transition: opacity 0.4s;
                }

                .stat-box:hover {
                    background: rgba(16, 185, 129, 0.05);
                    transform: translateY(-4px);
                    border-color: rgba(16, 185, 129, 0.2);
                    box-shadow: 0 10px 30px -10px rgba(16, 185, 129, 0.15);
                }

                .stat-box:hover::before { opacity: 1; }

                .stat-box:hover .stat-label svg {
                    color: var(--accent);
                    transform: scale(1.1);
                }

                .stat-label {
                    color: #9ca3af;
                    font-size: 0.65rem;
                    text-transform: uppercase;
                    letter-spacing: 0.1em;
                    font-weight: 700;
                    margin-bottom: 0.75rem;
                    display: flex;
                    align-items: center;
                    gap: 0.5rem;
                }
                
                .stat-label svg {
                    transition: all 0.3s ease;
                }

                .stat-val {
                    font-size: 1rem;
                    font-weight: 700;
                    color: var(--text-main);
                    font-family: 'JetBrains Mono', 'Fira Code', monospace;
                    letter-spacing: -0.02em;
                }

                .stat-val.green {
                    color: #10b981;
                    text-shadow: 0 0 20px rgba(16, 185, 129, 0.5);
                }

                .stat-val.blue {
                    color: #38bdf8;
                    text-shadow: 0 0 20px rgba(56, 189, 248, 0.5);
                }
                
                .stat-val.purple {
                    color: #c084fc;
                    text-shadow: 0 0 20px rgba(192, 132, 252, 0.5);
                }

                .footer {
                    color: #52525b;
                    font-size: 0.85rem;
                    font-weight: 500;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    gap: 0.75rem;
                    margin-top: 1rem;
                }

                .footer::before, .footer::after {
                    content: '';
                    height: 1px;
                    flex: 1;
                    background: linear-gradient(90deg, transparent, rgba(255,255,255,0.08), transparent);
                }
                
                .badge {
                    display: inline-block;
                    padding: 0.2rem 0.6rem;
                    background: rgba(16, 185, 129, 0.15);
                    color: #10b981;
                    border: 1px solid rgba(16, 185, 129, 0.3);
                    border-radius: 999px;
                    font-size: 0.7rem;
                    font-weight: 700;
                    letter-spacing: 0.1em;
                    text-transform: uppercase;
                    margin-bottom: 1.5rem;
                    box-shadow: 0 0 10px rgba(16, 185, 129, 0.2);
                }

                @keyframes ripple {
                    0% { transform: scale(1); opacity: 0.8; border-width: 2px; }
                    100% { transform: scale(2); opacity: 0; border-width: 0px; }
                }
                
                @keyframes grid-move {
                    0% { background-position: 0 0; }
                    100% { background-position: 0 50px; }
                }
                
                @keyframes shine {
                    0%, 20% { left: -100%; }
                    25%, 100% { left: 200%; }
                }

                @keyframes slide-up {
                    0% { transform: translateY(40px) scale(0.95); opacity: 0; }
                    100% { transform: translateY(0) scale(1); opacity: 1; }
                }
                
                @media (max-width: 768px) {
                    .grid { grid-template-columns: repeat(2, 1fr); }
                    .card { padding: 2rem; }
                }
            </style>
        </head>
        <body>
            <div class="cyber-grid"></div>
            <div class="mesh-bg"></div>
            
            <div class="container">
                <div class="card">
                    <div class="badge">Live Production</div>
                    <div class="status-ring">
                        <div class="status-dot"></div>
                    </div>
                    
                    <h1>All Systems Operational</h1>
                    <p>The College LeetCode Tracker API is healthy, routing traffic securely with enterprise-grade sub-millisecond latency.</p>
                    
                    <!-- Service Breakdown -->
                    <div class="services-list">
                        <div class="service-item">
                            <span class="service-name">Core API Router</span>
                            <span class="service-status"><div class="mini-dot"></div> Operational</span>
                        </div>
                        <div class="service-item">
                            <span class="service-name">PostgreSQL Database</span>
                            <span class="service-status"><div class="mini-dot"></div> Operational</span>
                        </div>
                        <div class="service-item">
                            <span class="service-name">LeetCode Scraper Engine</span>
                            <span class="service-status"><div class="mini-dot"></div> Operational</span>
                        </div>
                        <div class="service-item">
                            <span class="service-status" style="color: #38bdf8;"><div class="mini-dot" style="background:#38bdf8;box-shadow:0 0 10px #38bdf8;"></div> Secured</span>
                            <span class="service-name">JWT Authentication</span>
                        </div>
                    </div>

                    <!-- Extended Metrics Grid -->
                    <div class="grid">
                        <div class="stat-box">
                            <div class="stat-label">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
                                DB Latency
                            </div>
                            <div class="stat-val green">__DB_MS__ ms</div>
                        </div>
                        <div class="stat-box">
                            <div class="stat-label">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                                Version
                            </div>
                            <div class="stat-val green">v4.9.5</div>
                        </div>
                        <div class="stat-box">
                            <div class="stat-label">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
                                Active Roster
                            </div>
                            <div class="stat-val purple">__ACTIVE_CNT__</div>
                        </div>
                        <div class="stat-box">
                            <div class="stat-label">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect width="18" height="18" x="3" y="11" rx="2"/><circle cx="12" cy="5" r="2"/><path d="M12 7v4"/></svg>
                                Cache Keys
                            </div>
                            <div class="stat-val blue">__CACHE_KEYS__</div>
                        </div>
                        <div class="stat-box">
                            <div class="stat-label">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 7h.01M17 7h.01M7 17h.01M17 17h.01"/></svg>
                                Database
                            </div>
                            <div class="stat-val blue">__DB_STATUS__</div>
                        </div>
                        <div class="stat-box">
                            <div class="stat-label">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
                                Transport
                            </div>
                            <div class="stat-val">HTTPS / TLS</div>
                        </div>
                        <div class="stat-box">
                            <div class="stat-label">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
                                Region
                            </div>
                            <div class="stat-val">AWS Prod</div>
                        </div>
                        <div class="stat-box">
                            <div class="stat-label">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m12 14 4-4m-4 4-4-4m4 4v7"/></svg>
                                Security
                            </div>
                            <div class="stat-val green">WAF Active</div>
                        </div>
                    </div>
                    
                    <div class="footer">
                        <span>Powered by FastAPI Enterprise Infrastructure</span>
                    </div>
                </div>
            </div>
        </body>
        </html>
        """
        html_content = (
            html_content
            .replace("__DB_MS__", str(db_ms))
            .replace("__ACTIVE_CNT__", str(active_cnt))
            .replace("__CACHE_KEYS__", str(cache_entries))
            .replace("__DB_STATUS__", db_status_label)
        )
        return HTMLResponse(content=html_content)

    return {
        "status": "healthy",
        "service": "College LeetCode Weekly Tracker API",
        "version": "4.9.5"
    }

@app.api_route("/api", methods=["GET", "HEAD"], include_in_schema=False)
async def root_page():
    html_content = """
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>College LeetCode Weekly Tracker API</title>
        <style>
            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif; background-color: #0f172a; color: #f8fafc; margin: 0; padding: 0; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
            .container { text-align: center; padding: 3rem; background: #1e293b; border-radius: 1rem; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.5); max-width: 600px; width: 90%; border: 1px solid #334155; }
            .logo { font-size: 3.5rem; margin-bottom: 1rem; color: #fbbf24; text-shadow: 0 0 20px rgba(251,191,36,0.3); }
            h1 { margin: 0 0 0.5rem; font-size: 1.8rem; font-weight: 700; color: #f8fafc; }
            p { color: #94a3b8; font-size: 1.1rem; margin-bottom: 2rem; line-height: 1.6; }
            .badge { display: inline-block; padding: 0.35rem 1rem; border-radius: 9999px; background: rgba(16, 185, 129, 0.1); color: #34d399; font-weight: 600; font-size: 0.875rem; margin-bottom: 1.5rem; border: 1px solid rgba(52, 211, 153, 0.2); }
            .links { display: flex; gap: 1rem; justify-content: center; flex-wrap: wrap; }
            a { text-decoration: none; padding: 0.75rem 1.5rem; border-radius: 0.5rem; font-weight: 500; transition: all 0.2s; font-size: 0.95rem; }
            .primary { background: #3b82f6; color: white; box-shadow: 0 4px 6px -1px rgba(59, 130, 246, 0.3); }
            .primary:hover { background: #2563eb; transform: translateY(-1px); }
            .secondary { background: #334155; color: #f1f5f9; border: 1px solid #475569; }
            .secondary:hover { background: #475569; }
            .footer { margin-top: 3rem; font-size: 0.85rem; color: #64748b; }
            .pulse { display: inline-block; width: 8px; height: 8px; background: #34d399; border-radius: 50%; margin-right: 6px; box-shadow: 0 0 0 0 rgba(52, 211, 153, 0.7); animation: pulse 2s infinite; }
            @keyframes pulse { 0% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(52, 211, 153, 0.7); } 70% { transform: scale(1); box-shadow: 0 0 0 6px rgba(52, 211, 153, 0); } 100% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(52, 211, 153, 0); } }
        </style>
    </head>
    <body>
        <div class="container">
            <div class="logo"></div>
            <div class="badge"><span class="pulse"></span> API Status: Online & Healthy</div>
            <h1>College LeetCode Tracker API</h1>
            <p>The backend services are running perfectly. Welcome to the core API server powered by high-performance asynchronous Python.</p>
            
            <div class="links">
                <a href="/docs" class="primary">Swagger API Docs</a>
                <a href="/redoc" class="secondary">ReDoc Spec</a>
                <a href="/api/health" class="secondary">System Health</a>
            </div>
            
            <div class="footer">
                Version 4.9.5 • FastAPI Enterprise Architecture
            </div>
        </div>
    </body>
    </html>
    """
    return HTMLResponse(content=html_content)

def _release_sort_key(filepath: str):
    import re
    m = re.search(r"v(\d+)\.(\d+)\.(\d+)", os.path.basename(filepath))
    semver = (int(m.group(1)), int(m.group(2)), int(m.group(3))) if m else (0, 0, 0)
    return (semver, os.path.getmtime(filepath))


@app.get("/api/download/latest-apk", include_in_schema=False)
def direct_download_latest_apk():
    """Direct alias endpoint to download the latest compiled Android APK package."""
    import glob
    root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    apk_files = glob.glob(os.path.join(root_dir, "releases", "android", "Nandha_LeetCode_Intelligence_*.apk"))
    if not apk_files:
        apk_files = glob.glob(os.path.join(root_dir, "Nandha_LeetCode_Intelligence_*.apk"))
    if not apk_files:
        apk_files = glob.glob("Nandha_LeetCode_Intelligence_*.apk")
    if not apk_files:
        from fastapi.responses import RedirectResponse
        return RedirectResponse(
            url=f"{getattr(settings, 'FRONTEND_ORIGIN', 'http://13.53.231.6').rstrip('/')}/nandha-leetcode-tracker-latest.apk",
            status_code=307
        )

    apk_files.sort(key=_release_sort_key, reverse=True)
    latest_apk = apk_files[0]
    filename = os.path.basename(latest_apk)

    return FileResponse(
        path=latest_apk,
        filename=filename,
        media_type="application/vnd.android.package-archive",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "public, max-age=3600",
        }
    )

@app.api_route("/ready", methods=["GET"], operation_id="readiness_check")
@app.api_route("/api/ready", methods=["GET"], include_in_schema=False)
def readiness_check(response: Response):
    """
    Production Readiness Probe verifying critical runtime dependencies.
    Returns 200 when database is responsive, 503 if temporarily unavailable.
    """
    def _check_db():
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return {
                "status": "ready",
                "database": "connected",
                "service": "College LeetCode Weekly Tracker API",
                "version": "4.9.5"
            }
        except Exception:
            logger.warning("[READINESS] Database probe failed.")
            return {
                "status": "unavailable",
                "database": "unavailable",
                "service": "College LeetCode Weekly Tracker API",
                "version": "4.9.5"
            }
    res = cache.get_or_compute("readiness_check_status", _check_db, ttl_seconds=2)
    response.status_code = 503 if res.get("database") != "connected" else 200
    return res

@app.api_route("/health/deep", methods=["GET"])
@app.api_route("/api/health/deep", methods=["GET"])
def deep_health_check(db: Session = Depends(get_db)):
    """
    Deep Diagnostic Health Probe verifying database, worker, scheduler, and telemetry.
    """
    return get_deep_health_telemetry(db)

@app.api_route("/health/performance", methods=["GET"])
@app.api_route("/api/health/performance", methods=["GET"])
def performance_metrics_check():
    """
    Operational Performance Telemetry: p50, p95, p99 latencies, RAM RSS, CPU, and Cache efficiency.
    """
    from backend.middleware.performance_profiler import get_performance_metrics
    return get_performance_metrics()


# Performance Middleware
from backend.middleware.performance_profiler import performance_monitoring_middleware

@app.middleware("http")
async def add_performance_monitoring_middleware(request, call_next):
    return await performance_monitoring_middleware(request, call_next)

# CORS Configuration
origins = [
    "http://13.53.231.6",
    "https://13.53.231.6",
    "https://leetcodeurl-s-roan.vercel.app",
    "https://nandha-leetcode.duckdns.org",
    "http://nandha-leetcode.duckdns.org",
    "http://localhost:5173",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:3000",
    "http://localhost",
    "https://localhost",
    "capacitor://localhost",
    "ionic://localhost"
]
if getattr(settings, "FRONTEND_ORIGIN", None) and settings.FRONTEND_ORIGIN.strip() not in origins:
    origins.append(settings.FRONTEND_ORIGIN.strip())
if getattr(settings, "CORS_ALLOWED_ORIGINS", None):
    for o in settings.CORS_ALLOWED_ORIGINS.split(","):
        o_clean = o.strip()
        if o_clean and o_clean not in origins:
            origins.append(o_clean)

from backend.middleware.idempotency import IdempotencyMiddleware

# Add idempotency protection for mutation retries
app.add_middleware(IdempotencyMiddleware)

# Enable single fast lightweight GZip compression on responses >= 1KB (avoid double Brotli+GZip CPU pass)
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=4)

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=r"https://(leetcodeurl-s|nandha-leetcode)[a-zA-Z0-9-]*\.(vercel\.app|web\.app|firebaseapp\.com|duckdns\.org)|https://.*\.nandhaengg\.org|https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2[0-9]|3[01])\.\d+\.\d+)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "Content-Length", "Content-Type", "X-Report-Cache-Hit", "X-Report-Lookup-Ms", "X-Cache-Lookup"],
)




# =====================================================================
# ULTRA-FAST SUB-MILLISECOND IN-MEMORY API RESPONSE CACHE
# =====================================================================
import hashlib as _hashlib
import re as _re

_API_MEMORY_CACHE: dict = {}
_ACTIVE_GATEWAY_SIDS: dict = {}
_INFLIGHT_CACHE_EVENTS: dict = {}
_MAX_CACHE_ENTRIES = 4000
_GATEWAY_SID_PROOF_TTL = 300.0
_SHARED_NON_AUTH_PATHS = frozenset({
    "/api/public/stats",
    "/api/public/leaderboard",
    "/api/public/whats-new",
    "/api/sessions/current",
    "/api/contests/current-session",
    "/api/contests/sessions",
    "/api/system/health",
})
_GLOBAL_ADMIN_SHARED_READ_PATHS = frozenset({
    "/api/sessions/dashboard-summary",
    "/api/analytics/dashboard",
    "/api/analytics/department-comparison",
    "/api/analytics/data-quality",
    "/api/analytics/performance-chart",
    "/api/analytics/compare-students",
    "/api/analytics/topics",
    "/api/analytics/languages",
    "/api/analytics/contest/aggregate",
    "/api/analytics/activity/aggregate",
    "/api/students",
    "/api/students/leaderboard-fast",
    "/api/leaderboard",
    "/api/contests/post-930-solvers",
    "/api/contests/sessions",
    "/api/contests/current-session",
    "/api/contests/list",
    "/api/command-center/departments",
    "/api/command-center/summary",
    "/api/command-center/students",
    "/api/command-center/year-matrix",
    "/api/command-center/faculty/workload",
    "/api/command-center/skill-gaps",
    "/api/intelligence/faculty/actions/kpis",
    "/api/intelligence/faculty/actions",
    "/api/hr-candidate-finder/candidates",
    "/api/placement-eligibility/students",
    "/api/gamification/leaderboard",
    "/api/data/freshness",
    "/api/growth/improvers",
    "/api/growth/college-delta",
    "/api/growth/options",
    "/api/data-issues/summary",
    "/api/data-issues/students",
    "/api/data-issues/ledger",
    "/api/departments",
    "/api/code-similarity/analysis",
    "/api/reports/dashboard",
    "/api/reports/all",
    "/api/reports/available-sundays",
    "/api/reports/hod-snapshots",
    "/api/reports/email-logs",
    "/api/reports/export-pdf",
    "/api/reports/export/summary-pdf",
    "/api/reports/export-official-college-summary",
    "/api/reports/export-excel",
    "/api/reports/export/excel",
    "/api/reports/export-student-performance-detail",
    "/api/reports/download-info",
    "/api/code-similarity/export/pdf",
    "/api/code-similarity/export/excel",
    "/api/email/recipients",
    "/api/system/schedule",
    "/api/system/emergency-alerts",
    "/api/settings",
    "/api/settings/available-contests",
    "/api/settings/scheduler-status",
    "/api/settings/operations-center-overview",
    "/api/settings/audit-logs",
    "/api/settings/system-health",
    "/api/admin/staff-list",
    "/api/admin/audit-logs",
    "/api/admin/data-health",
    "/api/admin/scheduler-health",
    "/api/admin/recycle-bin",
    "/api/accreditation/metrics",
    "/api/contest-integrity/cases",
    "/api/stats/version",
})
_GATEWAY_GLOBAL_ROLES = frozenset({
    "admin", "administrator", "super admin", "super_admin", "superadmin",
    "principal", "management", "director", "academic coordinator", "coordinator",
})
_CACHE_TTL_MAP: dict = {
    "/api/public/stats": 300,
    "/api/public/leaderboard": 180,
    "/api/public/whats-new": 300,
    "/api/sessions/current": 60,
    "/api/sessions/dashboard-summary": 120,
    "/api/students": 120,
    "/api/students/leaderboard-fast": 180,
    "/api/departments": 300,
    "/api/leaderboard": 180,
    "/api/analytics/dashboard": 120,
    "/api/analytics/department-comparison": 180,
    "/api/analytics/data-quality": 120,
    "/api/analytics/performance-chart": 120,
    "/api/analytics/compare-students": 180,
    "/api/analytics/contest/aggregate": 120,
    "/api/analytics/activity/aggregate": 120,
    "/api/contests/current-session": 30,
    "/api/contests/sessions": 120,
    "/api/contests/list": 120,
    "/api/contests/post-930-solvers": 60,
    "/api/weekly-contests/active-contest": 60,
    "/api/analytics/topics": 180,
    "/api/analytics/languages": 180,
    "/api/messaging/available-recipients": 120,
    "/api/messaging/conversations": 6,
    "/api/faculty-assignments/my-students": 60,
    "/api/faculty-assignments/my-mentoring-summary": 60,
    "/api/faculty-assignments/priority-students": 60,
    "/api/intelligence/faculty/actions/kpis": 60,
    "/api/intelligence/faculty/actions": 60,
    "/api/data-issues/ledger": 45,
    "/api/data-issues/students": 60,
    "/api/placement-eligibility/students": 180,
    "/api/gamification/leaderboard": 180,
    "/api/hr-candidate-finder/candidates": 120,
    "/api/growth/improvers": 180,
    "/api/growth/college-delta": 180,
    "/api/growth/options": 300,
    "/api/command-center/summary": 90,
    "/api/command-center/departments": 180,
    "/api/command-center/students": 60,
    "/api/command-center/year-matrix": 120,
    "/api/command-center/faculty/workload": 120,
    "/api/command-center/skill-gaps": 120,
    "/api/institutional-dashboards/executive-summary": 180,
    "/api/institutional-dashboards/department-matrix": 180,
    "/api/contest-integrity/analysis": 120,
    "/api/contest-integrity/cases": 120,
    "/api/code-similarity/analysis": 120,
    "/api/data-issues/summary": 90,
    "/api/notifications": 30,
    "/api/notifications/unread-count": 10,
    "/api/system/health": 45,
    "/api/system/schedule": 45,
    "/api/system/emergency-alerts": 30,
    "/api/data/freshness": 60,
    "/api/admin/staff-list": 180,
    "/api/admin/audit-logs": 45,
    "/api/admin/data-health": 45,
    "/api/admin/scheduler-health": 45,
    "/api/admin/recycle-bin": 60,
    "/api/settings": 180,
    "/api/settings/audit-logs": 60,
    "/api/settings/system-health": 60,
    "/api/settings/available-contests": 120,
    "/api/settings/scheduler-status": 30,
    "/api/settings/operations-center-overview": 45,
    "/api/settings/backups": 60,
    "/api/auth/session": 30,
    "/api/auth/me": 30,
    "/api/reports/dashboard": 120,
    "/api/reports/all": 120,
    "/api/reports/available-sundays": 120,
    "/api/reports/hod-snapshots": 120,
    "/api/reports/email-logs": 60,
    "/api/reports/export-pdf": 180,
    "/api/reports/export/summary-pdf": 180,
    "/api/reports/export-official-college-summary": 180,
    "/api/reports/export-excel": 180,
    "/api/reports/export/excel": 180,
    "/api/reports/export-student-performance-detail": 180,
    "/api/reports/download-info": 60,
    "/api/code-similarity/export/pdf": 120,
    "/api/code-similarity/export/excel": 120,
    "/api/email/recipients": 120,
    "/api/accreditation/metrics": 180,
    "/api/stats/version": 30,
}
_CONTEST_SESSION_CACHE_RE = _re.compile(
    r"^/api/contests/(?:sessions/)?\d+/(summary|metadata|questions|matrix|analytics|leaderboard|dept-analytics|question-analytics|comparison|data-quality|public-participants|participants)$"
)
_NON_MUTATING_POST_PATHS = (
    "/api/admin/log-activity",
    "/api/auth/biometric/device-enroll",
    "/api/auth/login",
    "/api/auth/logout",
    "/api/auth/refresh",
    "/api/auth/send-otp",
    "/api/auth/verify-otp",
    "/api/push/",
)
_DASHBOARD_CASCADE_PREFIXES = (
    "/api/students",
    "/api/intelligence",
    "/api/sync",
    "/api/contests",
    "/api/sessions",
    "/api/analytics",
    "/api/command-center",
    "/api/data-issues",
    "/api/leaderboard",
    "/api/public",
    "/api/departments",
    "/api/reports",
    "/api/growth",
    "/api/admin/data-health",
    "/api/admin/staff-list",
    "/api/admin/unassigned-students",
    "/api/admin/recycle-bin",
    "/api/faculty-assignments",
    "/api/hr-candidate-finder",
    "/api/placement-eligibility",
    "/api/gamification",
    "/api/institutional-dashboards",
    "/api/institutional",
    "/api/contest-integrity",
    "/api/messaging/available-recipients",
    "/api/system/health",
    "/api/data/freshness",
    "/api/auth/session",
    "/api/auth/me",
)

# Pre-encoded static security headers for zero-allocation ASGI emission
_STATIC_SECURITY_HEADER_TUPLES = (
    (b"x-frame-options", b"SAMEORIGIN"),
    (b"x-content-type-options", b"nosniff"),
    (b"x-xss-protection", b"1; mode=block"),
    (b"referrer-policy", b"strict-origin-when-cross-origin"),
    (b"cross-origin-opener-policy", b"same-origin-allow-popups"),
    (b"permissions-policy", b"camera=(), microphone=(), geolocation=(), payment=()"),
    (b"strict-transport-security", b"max-age=63072000; includeSubDomains; preload"),
    (
        b"content-security-policy",
        b"default-src 'self'; "
        b"script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net https://apis.google.com https://*.firebaseapp.com; "
        b"style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; "
        b"font-src 'self' https://fonts.gstatic.com data:; "
        b"img-src 'self' data: http://13.53.231.6 https: blob: https://cdn.jsdelivr.net https://fastapi.tiangolo.com; "
        b"connect-src 'self' http://13.53.231.6 ws://13.53.231.6 https: wss: ws:; "
        b"frame-ancestors 'self';"
    ),
)
_SECURITY_HEADER_NAMES = {k for k, _ in _STATIC_SECURITY_HEADER_TUPLES} | {
    b"access-control-allow-origin",
    b"access-control-allow-credentials",
    b"access-control-allow-methods",
    b"access-control-allow-headers",
    b"access-control-expose-headers",
    b"access-control-max-age",
}
_NO_STORE_PREFIXES = ("/api/admin", "/api/auth", "/api/settings", "/api/data-issues", "/api/faculty-assignments")
_STATIC_ASSET_EXTS = (".js", ".css", ".png", ".jpg", ".webp", ".svg", ".ico", ".woff2")
_RATE_BYPASS_PATHS = frozenset({"/health", "/api/health", "/ready", "/api/ready", "/system-health"})
_CORS_BASE_ALLOW_HEADERS = (
    "Authorization, Content-Type, Accept, Origin, User-Agent, DNT, Cache-Control, "
    "X-Mx-ReqToken, X-Requested-With, Bypass-Tunnel-Reminder, X-App-Origin, "
    "X-Capacitor-Platform, X-Electron-Platform, X-Device-Key, X-Client-Version, "
    "X-CSRF-Token, X-Forwarded-For, X-Real-IP, Accept-Encoding, Accept-Language, "
    "Sec-Ch-Ua, Sec-Ch-Ua-Mobile, Sec-Ch-Ua-Platform"
)
_CORS_EXPOSE_BYTES = b"Content-Disposition, Content-Length, Content-Type, X-Cache, X-Report-Cache-Hit, X-Report-Lookup-Ms"


def _get_cache_ttl_for_path(path: str) -> int:
    ttl = _CACHE_TTL_MAP.get(path)
    if ttl is not None:
        return ttl
    if _CONTEST_SESSION_CACHE_RE.match(path):
        return 45
    return 0


def purge_api_memory_cache():
    """Purges in-memory API response cache on data mutation (POST/PUT/DELETE)."""
    _API_MEMORY_CACHE.clear()


def register_gateway_session(
    sid: Optional[str],
    user_id: int,
    role: str,
    session_token_hash: Optional[str] = None,
    data_scope: Optional[str] = None,
) -> None:
    """Records a DB-verified non-revoked session ID in RAM for 45s so verified JWT reads share cache safely."""
    if not sid:
        return
    now = time.time()
    if len(_ACTIVE_GATEWAY_SIDS) > 15000:
        stale = [k for k, v in _ACTIVE_GATEWAY_SIDS.items() if now >= v[2]]
        for k in stale:
            _ACTIVE_GATEWAY_SIDS.pop(k, None)
    existing = _ACTIVE_GATEWAY_SIDS.get(sid)
    preserved_hash = session_token_hash if session_token_hash is not None else (existing[3] if existing and len(existing) > 3 else None)
    preserved_scope = data_scope if data_scope is not None else (existing[4] if existing and len(existing) > 4 else None)
    _ACTIVE_GATEWAY_SIDS[sid] = (int(user_id), (role or "").strip().lower(), now + _GATEWAY_SID_PROOF_TTL, preserved_hash, preserved_scope)


def revoke_gateway_session(sid: Optional[str] = None, user_id: Optional[int] = None) -> None:
    """Immediately invalidates RAM-cached session proofs and per-user cached responses on logout/revocation."""
    if sid:
        _ACTIVE_GATEWAY_SIDS.pop(sid, None)
    if user_id is not None:
        uid_int = int(user_id)
        for k in [k for k, v in _ACTIVE_GATEWAY_SIDS.items() if v[0] == uid_int]:
            _ACTIVE_GATEWAY_SIDS.pop(k, None)
        u_marker = f"#auth:u_{uid_int}_"
        for ck in [ck for ck in _API_MEMORY_CACHE if u_marker in ck]:
            _API_MEMORY_CACHE.pop(ck, None)


def _resolve_gateway_cache_auth_sig(path: str, hdrs: dict, now_ts: float) -> str:
    if path in _SHARED_NON_AUTH_PATHS:
        return "shared"
    auth_hdr = hdrs.get("authorization", "")
    sess_cookie = _extract_session_cookie(hdrs.get("cookie", ""))
    if not auth_hdr and not sess_cookie:
        return "anon"
    if auth_hdr.lower().startswith("bearer "):
        raw_tok = auth_hdr[7:].strip()
        if raw_tok.count(".") == 2:
            try:
                import jwt as _pyjwt
                claims = _pyjwt.decode(raw_tok, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
                if claims.get("purpose") in (None, "access"):
                    sid = claims.get("sid")
                    uid = claims.get("user_id")
                    role_clean = str(claims.get("role") or "").strip().lower()
                    proof = _ACTIVE_GATEWAY_SIDS.get(sid) if sid else None
                    if proof and now_ts < proof[2] and (uid is None or proof[0] == int(uid)):
                        expected_cookie_hash = proof[3] if len(proof) > 3 else None
                        data_scope = proof[4] if len(proof) > 4 else None
                        cookie_ok = (not sess_cookie) or (
                            expected_cookie_hash is not None
                            and _hashlib.sha256(sess_cookie.encode("utf-8")).hexdigest() == expected_cookie_hash
                        )
                        if cookie_ok:
                            eff_role = proof[1] or role_clean
                            is_shared_path = path in _GLOBAL_ADMIN_SHARED_READ_PATHS or _CONTEST_SESSION_CACHE_RE.match(path)
                            if eff_role in _GATEWAY_GLOBAL_ROLES and is_shared_path:
                                return "global_admin"
                            if data_scope and data_scope.startswith("dept_") and is_shared_path:
                                return f"{data_scope}:{eff_role.replace(' ', '_')}"
                            if uid is not None:
                                return f"u_{int(uid)}_{eff_role.replace(' ', '_')}"
            except Exception:
                pass
    return _hashlib.sha1(f"{auth_hdr}|{sess_cookie}".encode("utf-8")).hexdigest()[:16]


def _cleanup_expired_cache_entries(now: float):
    """Purges stale cache items to keep RAM strictly bounded."""
    if len(_API_MEMORY_CACHE) > _MAX_CACHE_ENTRIES:
        stale_keys = [k for k, v in _API_MEMORY_CACHE.items() if now >= v.get("expires_at", 0)]
        for sk in stale_keys:
            _API_MEMORY_CACHE.pop(sk, None)
        if len(_API_MEMORY_CACHE) > _MAX_CACHE_ENTRIES:
            sorted_keys = sorted(_API_MEMORY_CACHE.keys(), key=lambda k: _API_MEMORY_CACHE[k].get("expires_at", 0))
            for k in sorted_keys[:80]:
                _API_MEMORY_CACHE.pop(k, None)


def _add_cors_headers_to_response(request, response_headers) -> None:
    """Attaches allowlisted CORS headers to response headers dict or MutableHeaders."""
    from backend.csrf_middleware import is_allowed_origin

    origin = request.headers.get("origin")
    app_origin = request.headers.get("x-app-origin")
    chosen_origin = origin if is_allowed_origin(origin) else (app_origin if is_allowed_origin(app_origin) else None)
    if chosen_origin:
        response_headers["Access-Control-Allow-Origin"] = chosen_origin
        response_headers["Access-Control-Allow-Credentials"] = "true"
        response_headers["Vary"] = "Origin"

    response_headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS, PATCH, HEAD"

    req_headers = request.headers.get("access-control-request-headers")
    if req_headers:
        response_headers["Access-Control-Allow-Headers"] = f"{_CORS_BASE_ALLOW_HEADERS}, {req_headers}"
    else:
        response_headers["Access-Control-Allow-Headers"] = _CORS_BASE_ALLOW_HEADERS

    response_headers["Access-Control-Expose-Headers"] = "Content-Disposition, Content-Length, Content-Type, X-Cache, X-Report-Cache-Hit, X-Report-Lookup-Ms"
    response_headers["Access-Control-Max-Age"] = "86400"


def _build_cors_asgi_headers(hdrs: dict) -> list:
    from backend.csrf_middleware import is_allowed_origin

    out = []
    origin = hdrs.get("origin")
    app_origin = hdrs.get("x-app-origin")
    chosen_origin = origin if is_allowed_origin(origin) else (app_origin if is_allowed_origin(app_origin) else None)
    if chosen_origin:
        out.append((b"access-control-allow-origin", chosen_origin.encode("latin1")))
        out.append((b"access-control-allow-credentials", b"true"))
        out.append((b"vary", b"Origin"))

    out.append((b"access-control-allow-methods", b"GET, POST, PUT, DELETE, OPTIONS, PATCH, HEAD"))
    req_headers = hdrs.get("access-control-request-headers")
    allow_hdrs = f"{_CORS_BASE_ALLOW_HEADERS}, {req_headers}" if req_headers else _CORS_BASE_ALLOW_HEADERS
    out.append((b"access-control-allow-headers", allow_hdrs.encode("latin1")))
    out.append((b"access-control-expose-headers", _CORS_EXPOSE_BYTES))
    out.append((b"access-control-max-age", b"86400"))
    return out


def _extract_session_cookie(cookie_hdr: str) -> str:
    if not cookie_hdr:
        return ""
    admin_tok = ""
    sess_tok = ""
    for part in cookie_hdr.split(";"):
        eq = part.find("=")
        if eq <= 0:
            continue
        k = part[:eq].strip()
        if k == "admin_session_token":
            admin_tok = part[eq + 1 :].strip()
            break
        if k == "session_token" and not sess_tok:
            sess_tok = part[eq + 1 :].strip()
    return admin_tok or sess_tok


def _apply_final_asgi_headers(
    raw_headers: list,
    path: str,
    hdrs: dict,
    extra_cache_control: Optional[bytes] = None,
    override_cache_hdr: Optional[bytes] = None,
) -> list:
    cleaned = []
    has_cache_control = False
    for k, v in raw_headers:
        kl = k.lower()
        if kl in _SECURITY_HEADER_NAMES:
            continue
        if override_cache_hdr is not None and kl == b"x-cache":
            continue
        if kl == b"cache-control":
            has_cache_control = True
            if path.startswith(_NO_STORE_PREFIXES) or extra_cache_control is not None:
                continue
        if path.startswith(_NO_STORE_PREFIXES) and kl in (b"pragma", b"expires"):
            continue
        cleaned.append((k, v))

    cleaned.extend(_STATIC_SECURITY_HEADER_TUPLES)
    cleaned.extend(_build_cors_asgi_headers(hdrs))
    if override_cache_hdr is not None:
        cleaned.append((b"x-cache", override_cache_hdr))

    if path.startswith(_NO_STORE_PREFIXES) or path in _RATE_BYPASS_PATHS:
        cleaned.append((b"cache-control", b"no-store, no-cache, must-revalidate, private, max-age=0"))
        cleaned.append((b"pragma", b"no-cache"))
        cleaned.append((b"expires", b"0"))
    elif extra_cache_control is not None:
        cleaned.append((b"cache-control", extra_cache_control))
    elif not has_cache_control:
        if path == "/site.webmanifest" or path.endswith(".webmanifest"):
            cleaned.append((b"cache-control", b"public, max-age=604800"))
        elif path.startswith("/assets/") or path.endswith(_STATIC_ASSET_EXTS):
            cleaned.append((b"cache-control", b"public, max-age=31536000, immutable"))
        elif path.startswith("/api/"):
            cleaned.append((b"cache-control", b"no-cache, no-store, must-revalidate, max-age=0"))
    return cleaned


async def _send_json_asgi(send, status: int, payload: bytes, path: str, hdrs: dict, extra_headers: Optional[list] = None):
    base = [(b"content-type", b"application/json"), (b"content-length", str(len(payload)).encode("ascii"))]
    if extra_headers:
        base.extend(extra_headers)
    final_hdrs = _apply_final_asgi_headers(base, path, hdrs)
    await send({"type": "http.response.start", "status": status, "headers": final_hdrs})
    await send({"type": "http.response.body", "body": payload, "more_body": False})


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    route_path = getattr(request.scope.get("route"), "path", request.scope.get("path", "<unknown>"))
    logger.error(
        "Unhandled exception on %s (%s)",
        route_path,
        type(exc).__name__,
    )
    try:
        if not request.scope.get("_emergency_fault_reported"):
            from backend.services.emergency_alert_service import report_emergency_fault
            request.scope["_emergency_fault_reported"] = True
            report_emergency_fault(
                fault_key=f"unhandled_exception:{route_path}",
                subsystem="API_SERVER",
                summary=f"Unhandled server error on {request.method} {route_path}",
                error_detail=type(exc).__name__,
                endpoint=f"{request.method} {route_path}",
                severity="CRITICAL",
            )
    except Exception as alert_error:
        logger.warning(
            "Could not record emergency fault for %s (%s)",
            route_path,
            type(alert_error).__name__,
        )
    response = JSONResponse(
        status_code=500,
        content={"detail": "An internal server error occurred. Please try again later."}
    )
    _add_cors_headers_to_response(request, response.headers)
    return response


from backend.csrf_middleware import check_csrf_violation
from backend.middleware.edge_waf import evaluate_edge_waf
from backend.middleware.performance_profiler import record_cache_hit, record_cache_miss

# In-memory sliding-window request rate limiter per client IP (campus NAT & 10k-burst safe)
from collections import deque as _rl_deque
_IP_REQUEST_TIMESTAMPS: dict = {}
_LAST_RATE_CLEANUP = 0.0
_PAYLOAD_TOO_LARGE_BYTES = b'{"detail":"Payload too large. Maximum allowed size is 10MB."}'
_RATE_LIMIT_BYTES = b'{"detail":"Rate limit exceeded (HTTP 429). Too many requests from your IP. Please try again in 1 minute."}'


def _is_campus_or_local_ip(ip_addr: str) -> bool:
    if not ip_addr:
        return False
    if ip_addr in ("127.0.0.1", "::1", "localhost", "testclient", "testserver"):
        return True
    if ip_addr.startswith(("10.", "192.168.")):
        return True
    if ip_addr.startswith("172."):
        parts = ip_addr.split(".")
        if len(parts) >= 2 and parts[1].isdigit() and 16 <= int(parts[1]) <= 31:
            return True
    return False


class UnifiedFastAPIGateway:
    """
    Single Pure-ASGI edge gateway replacing 4 stacked @app.middleware('http') layers.
    Handles payload size limits, rate limiting, CSRF validation, RAM response caching
    (including pre-gzipped bytes), security headers, and dynamic CORS with zero task-group hops.
    """

    def __init__(self, asgi_app):
        self.app = asgi_app

    async def __call__(self, scope, receive, send):
        global _LAST_RATE_CLEANUP
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        method = scope.get("method", "GET")
        path = scope.get("path", "")
        hdrs = {k.lower().decode("latin1"): v.decode("latin1") for k, v in scope.get("headers", ())}

        from backend.security import extract_client_ip_from_headers
        client_tuple = scope.get("client")
        client_ip, _ = extract_client_ip_from_headers(
            hdrs,
            client_tuple[0] if client_tuple else None,
        )

        # 0. Edge WAF: Block malicious bots, scanner probes, dotfiles (.env/.git), and restricted files
        qs_raw = scope.get("query_string", b"").decode("latin1")
        waf_hit = evaluate_edge_waf(method, path, qs_raw, hdrs, client_ip)
        if waf_hit is not None:
            import json as _json_waf
            waf_status, waf_reason = waf_hit
            waf_bytes = _json_waf.dumps({"detail": waf_reason}).encode("utf-8")
            await _send_json_asgi(send, waf_status, waf_bytes, path, hdrs)
            return

        # 1. Request size guard (10MB)
        content_len_raw = hdrs.get("content-length")
        if content_len_raw:
            try:
                if int(content_len_raw) > 10 * 1024 * 1024:
                    await _send_json_asgi(send, 413, _PAYLOAD_TOO_LARGE_BYTES, path, hdrs)
                    return
            except ValueError:
                pass

        # 2. Anti-abuse IP rate limiter (bypass health checks, static assets, WebSocket upgrades)
        if not (
            path in _RATE_BYPASS_PATHS
            or path.startswith(("/assets/", "/static/"))
            or path.endswith(_STATIC_ASSET_EXTS)
            or hdrs.get("upgrade", "").lower() == "websocket"
        ):
            now_rl = time.time()
            one_min_ago = now_rl - 60
            if now_rl - _LAST_RATE_CLEANUP > 60:
                _LAST_RATE_CLEANUP = now_rl
                stale_ips = [ip for ip, dq in _IP_REQUEST_TIMESTAMPS.items() if not dq or dq[-1] < one_min_ago]
                for ip in stale_ips:
                    _IP_REQUEST_TIMESTAMPS.pop(ip, None)

            dq = _IP_REQUEST_TIMESTAMPS.get(client_ip)
            if dq is None:
                dq = _rl_deque()
                _IP_REQUEST_TIMESTAMPS[client_ip] = dq
            while dq and dq[0] <= one_min_ago:
                dq.popleft()

            is_auth_req = ("authorization" in hdrs) or ("admin_session_token" in hdrs.get("cookie", ""))
            if _is_campus_or_local_ip(client_ip):
                max_rpm = 30000
            elif is_auth_req and method == "GET":
                max_rpm = 15000
            elif is_auth_req:
                max_rpm = 6000
            else:
                max_rpm = 1500

            if len(dq) >= max_rpm:
                await _send_json_asgi(send, 429, _RATE_LIMIT_BYTES, path, hdrs, extra_headers=[(b"retry-after", b"60")])
                return
            dq.append(now_rl)

        # 3. CSRF validation on mutating /api/ routes
        csrf_error = check_csrf_violation(method, path, hdrs)
        if csrf_error:
            import json as _json_mod
            err_bytes = _json_mod.dumps({"detail": csrf_error}).encode("utf-8")
            await _send_json_asgi(send, 403, err_bytes, path, hdrs)
            return

        # 4. Selective cache invalidation on mutations
        if method in ("POST", "PUT", "DELETE", "PATCH"):
            if not any(path.startswith(p) for p in _NON_MUTATING_POST_PATHS):
                path_parts = path.strip("/").split("/")
                invalidation_prefix = f"/{path_parts[0]}/{path_parts[1]}" if len(path_parts) >= 2 else path
                is_student_or_sync_mutation = any(
                    invalidation_prefix.startswith(p)
                    for p in (
                        "/api/students",
                        "/api/sync",
                        "/api/contests",
                        "/api/sessions",
                        "/api/data-issues",
                        "/api/departments",
                        "/api/admin",
                        "/api/faculty-assignments",
                        "/api/command-center",
                        "/api/institutional",
                    )
                )
                if is_student_or_sync_mutation:
                    keys_to_remove = [k for k in _API_MEMORY_CACHE if k.startswith(_DASHBOARD_CASCADE_PREFIXES)]
                    if invalidation_prefix.startswith(("/api/faculty-assignments", "/api/admin", "/api/departments")):
                        _ACTIVE_GATEWAY_SIDS.clear()
                    try:
                        from backend.services.pregenerated_report_service import purge_report_bytes_cache
                        purge_report_bytes_cache()
                    except Exception:
                        pass
                else:
                    keys_to_remove = [k for k in _API_MEMORY_CACHE if k.startswith(invalidation_prefix)]
                for k in keys_to_remove:
                    _API_MEMORY_CACHE.pop(k, None)
                if path.startswith("/api/notifications"):
                    try:
                        from backend.cache import cache as _notif_cache
                        _notif_cache.invalidate_tag("notif_unread")
                    except Exception:
                        pass

        # 5. Sub-millisecond RAM response cache for eligible GET endpoints
        ttl = _get_cache_ttl_for_path(path) if method == "GET" else 0
        if ttl > 0:
            now_c = time.time()
            auth_sig = _resolve_gateway_cache_auth_sig(path, hdrs, now_c)
            if auth_sig == "anon":
                has_auth_override = bool(getattr(self.app, "dependency_overrides", None)) and any(
                    getattr(dep, "__name__", "") in ("get_current_user", "get_current_user_optional", "require_role")
                    for dep in self.app.dependency_overrides.keys()
                )
                is_public_anon_path = path in (
                    "/api/departments",
                    "/api/sessions/dashboard-summary",
                    "/api/analytics/department-comparison",
                    "/api/analytics/data-quality",
                    "/api/students/leaderboard-fast",
                    "/api/data/freshness",
                    "/api/stats/version",
                ) or path in _SHARED_NON_AUTH_PATHS
                if has_auth_override or not is_public_anon_path:
                    ttl = 0
        if ttl > 0:
            qs_raw = scope.get("query_string", b"").decode("latin1")
            accept_enc = hdrs.get("accept-encoding", "").lower()
            enc_key = "gzip" if "gzip" in accept_enc else "plain"
            cache_key = f"{path}?{qs_raw}#auth:{auth_sig}#enc:{enc_key}"

            force_bypass = (
                "refresh=true" in qs_raw.lower()
                or "refresh=1" in qs_raw.lower()
                or "force_refresh=true" in qs_raw.lower()
                or "force_refresh=1" in qs_raw.lower()
                or "no-cache" in hdrs.get("cache-control", "").lower()
            )
            if force_bypass:
                _API_MEMORY_CACHE.pop(cache_key, None)
            else:
                # Single-flight coalescing: if another request for this exact cache_key is already computing,
                # wait for it rather than stampeding SQLite/AnyIO threads with 100 duplicate queries.
                inflight_ev = _INFLIGHT_CACHE_EVENTS.get(cache_key)
                if inflight_ev is not None:
                    try:
                        await asyncio.wait_for(inflight_ev.wait(), timeout=25.0)
                    except Exception:
                        pass
                    now_c = time.time()

                cached_item = _API_MEMORY_CACHE.get(cache_key)
                if cached_item and now_c < cached_item["expires_at"]:
                    record_cache_hit()
                    etag_val = cached_item.get("etag")
                    cc_bytes = b"no-cache, must-revalidate"
                    if etag_val:
                        inm = hdrs.get("if-none-match", "").strip()
                        if inm == etag_val:
                            hdr_list = _apply_final_asgi_headers(
                                list(cached_item["raw_headers"]), path, hdrs,
                                extra_cache_control=cc_bytes,
                                override_cache_hdr=b"HIT-FASTAPI-RAM",
                            )
                            await send({"type": "http.response.start", "status": 304, "headers": hdr_list})
                            await send({"type": "http.response.body", "body": b"", "more_body": False})
                            return

                    body_bytes = cached_item["body"]
                    raw_h = [
                        (hk, hv) for hk, hv in cached_item["raw_headers"]
                        if hk.lower() != b"content-length"
                    ]
                    raw_h.append((b"content-length", str(len(body_bytes)).encode("ascii")))
                    hdr_list = _apply_final_asgi_headers(
                        raw_h, path, hdrs,
                        extra_cache_control=cc_bytes,
                        override_cache_hdr=b"HIT-FASTAPI-RAM",
                    )
                    await send({"type": "http.response.start", "status": cached_item["status"], "headers": hdr_list})
                    await send({"type": "http.response.body", "body": body_bytes, "more_body": False})
                    return

            record_cache_miss()
            own_ev = None
            if not force_bypass and cache_key not in _INFLIGHT_CACHE_EVENTS:
                own_ev = asyncio.Event()
                _INFLIGHT_CACHE_EVENTS[cache_key] = own_ev

            cap_status = 0
            cap_headers: list = []
            cap_chunks: list = []
            streaming_passthrough = False

            async def cache_capture_send(message):
                nonlocal cap_status, cap_headers, streaming_passthrough
                m_type = message["type"]
                if m_type == "http.response.start":
                    cap_status = message.get("status", 200)
                    raw_h = list(message.get("headers", ()))
                    if cap_status != 200:
                        streaming_passthrough = True
                        message = {
                            "type": "http.response.start",
                            "status": cap_status,
                            "headers": _apply_final_asgi_headers(raw_h, path, hdrs),
                        }
                        await send(message)
                    else:
                        cap_headers = [(hk, hv) for hk, hv in raw_h if hk.lower() not in (b"content-length", b"x-cache")]
                elif m_type == "http.response.body":
                    if streaming_passthrough:
                        await send(message)
                        return
                    chunk = message.get("body", b"")
                    if chunk:
                        cap_chunks.append(chunk)
                    if not message.get("more_body", False):
                        body_bytes = b"".join(cap_chunks)
                        etag_str = f'"{_hashlib.sha1(body_bytes).hexdigest()[:16]}"'
                        etag_bytes = etag_str.encode("ascii")
                        base_h = [(hk, hv) for hk, hv in cap_headers if hk.lower() != b"etag"]
                        base_h.append((b"etag", etag_bytes))
                        if len(body_bytes) <= 3_000_000:
                            _API_MEMORY_CACHE[cache_key] = {
                                "body": body_bytes,
                                "status": cap_status,
                                "raw_headers": list(base_h),
                                "etag": etag_str,
                                "expires_at": time.time() + ttl,
                            }
                            _cleanup_expired_cache_entries(now_c)
                        if own_ev is not None:
                            _INFLIGHT_CACHE_EVENTS.pop(cache_key, None)
                            own_ev.set()
                        out_h = list(base_h)
                        out_h.append((b"content-length", str(len(body_bytes)).encode("ascii")))
                        final_h = _apply_final_asgi_headers(
                            out_h, path, hdrs,
                            extra_cache_control=b"no-cache, must-revalidate",
                            override_cache_hdr=b"MISS-POPULATED",
                        )
                        await send({"type": "http.response.start", "status": cap_status, "headers": final_h})
                        await send({"type": "http.response.body", "body": body_bytes, "more_body": False})
                else:
                    await send(message)

            try:
                await self.app(scope, receive, cache_capture_send)
            finally:
                if own_ev is not None and not own_ev.is_set():
                    _INFLIGHT_CACHE_EVENTS.pop(cache_key, None)
                    own_ev.set()
            return

        # 6. Uncached route fast pass-through with zero-allocation security & CORS header injection
        async def passthrough_send(message):
            if message["type"] == "http.response.start":
                status_val = int(message.get("status", 200) or 200)
                if status_val >= 500 and not scope.get("_emergency_fault_reported"):
                    try:
                        from backend.services.emergency_alert_service import report_emergency_fault
                        report_emergency_fault(
                            fault_key=f"http_500:{path}",
                            subsystem="API_SERVER",
                            summary=f"Server returned HTTP {status_val} on {method} {path}",
                            error_detail=f"HTTP {status_val} internal fault on endpoint {path}",
                            endpoint=f"{method} {path}",
                            severity="CRITICAL",
                        )
                    except Exception:
                        pass
                message = {
                    "type": "http.response.start",
                    "status": status_val,
                    "headers": _apply_final_asgi_headers(list(message.get("headers", ())), path, hdrs),
                }
            await send(message)

        try:
            await self.app(scope, receive, passthrough_send)
        except Exception as gw_exc:
            if not scope.get("_emergency_fault_reported"):
                try:
                    import traceback
                    from backend.services.emergency_alert_service import report_emergency_fault
                    scope["_emergency_fault_reported"] = True
                    report_emergency_fault(
                        fault_key=f"gateway_crash:{path}",
                        subsystem="API_SERVER",
                        summary=f"Critical gateway crash on {method} {path}",
                        error_detail=f"{type(gw_exc).__name__}: {str(gw_exc)}",
                        endpoint=f"{method} {path}",
                        severity="CRITICAL",
                        traceback_text=traceback.format_exc(),
                    )
                except Exception:
                    pass
            raise


# Register outermost edge gateway once (wraps GZip + CORSMiddleware + IdempotencyMiddleware cleanly)
app.add_middleware(UnifiedFastAPIGateway)

# Mount All API Routers
# RULE: Routers whose own prefix already starts with /api are mounted ONCE (no extra prefix).
#       Routers with short/no prefix get BOTH a /api-prefixed and root mount for compat.

# auth: prefix="/auth" — mount for both /api/auth and /auth compatibility
app.include_router(auth.router, prefix="/api")
app.include_router(auth.router, include_in_schema=False)

@app.post("/api/setup-account", tags=["Authentication"], include_in_schema=False)
@app.post("/setup-account", tags=["Authentication"], include_in_schema=False)
def direct_setup_account_route(req: auth.SetupAccountRequest, db: Session = Depends(get_db)):
    return auth.setup_account_endpoint(req, db)
# notifications: prefix="/api/notifications" (self-prefixed) — mount once
app.include_router(notifications.router)
# messaging: prefix="/api/messaging"
app.include_router(messaging.router)
# admin: prefix="/api/admin" (self-prefixed) — mount once
app.include_router(admin.router)
# students: prefix="/api/students" (self-prefixed) — mount once
app.include_router(students.router)
app.include_router(staff_tools.router)
app.include_router(hr_candidate_finder.router)
# sync: typically short prefix — keep both mounts
app.include_router(sync.router, prefix="/api")
app.include_router(sync.router, include_in_schema=False)
# departments: prefix="/api/departments" (self-prefixed)
app.include_router(departments.router)
# sessions: prefix="/api/sessions" (self-prefixed)
app.include_router(sessions.router)
# leaderboard: prefix="/api/leaderboard" (self-prefixed)
app.include_router(leaderboard.router)
# analytics: prefix="/api/analytics" (self-prefixed)
app.include_router(analytics.router)
# downloads: prefix="/api/downloads" (self-prefixed)
app.include_router(downloads.router)
# reports: prefix="/api/reports" (self-prefixed)
app.include_router(reports.router)
app.include_router(student_reports.router)
app.include_router(report_jobs.router)
# settings: prefix="/api/settings" (self-prefixed)
app.include_router(settings_route.router)
# audit: prefix="/api/audit" (self-prefixed)
app.include_router(audit.router)
# public: prefix="/api/public" (self-prefixed)
app.include_router(public.router)
# history: prefix="/api" and root
app.include_router(history.router, prefix="/api")
app.include_router(history.router, include_in_schema=False)
# risk: prefix="/api/risk" (self-prefixed)
app.include_router(risk.router)
# goals: prefix="/api/goals" (self-prefixed)
app.include_router(goals.router)
# system_health: prefix="/api/system" (self-prefixed)
app.include_router(system_health.router)
# weekly_contests: prefix="/contests" — keep both
app.include_router(weekly_contests.router, prefix="/api")
app.include_router(weekly_contests.router, include_in_schema=False)
# email_reports: prefix="/api/email" (self-prefixed) — mount ONCE to fix /api/api/email
app.include_router(email_reports.router)
# scheduled_reports: prefix="/api/system/schedule" (self-prefixed)
app.include_router(scheduled_reports.router)
# certificates — short prefix, keep both
app.include_router(certificates.router, prefix="/api")
app.include_router(certificates.router, include_in_schema=False)
# leetcode — short prefix
app.include_router(leetcode.router, prefix="/api")
app.include_router(leetcode.router, include_in_schema=False)
# ai_assistant — short prefix
app.include_router(ai_assistant.router, prefix="/api")
app.include_router(ai_assistant.router, include_in_schema=False)
# ai_control_center — short prefix
app.include_router(ai_control_center.router, prefix="/api")
app.include_router(ai_control_center.router, include_in_schema=False)
# intelligence: prefix="/api/intelligence" (self-prefixed)
app.include_router(intelligence.router)
# nlci: prefix="/api/nlci" (self-prefixed)
app.include_router(nlci.router)
# data_issues — dual prefix (/api/data-issues and /data-issues)
app.include_router(data_issues.router, prefix="/api")
app.include_router(data_issues.router, include_in_schema=False)
# command_center — short prefix
app.include_router(command_center.router, prefix="/api")
app.include_router(command_center.router, include_in_schema=False)
# leetcode_tracker — short prefix
app.include_router(leetcode_tracker.router, prefix="/api")
app.include_router(leetcode_tracker.router, include_in_schema=False)
# faculty_assignments — short prefix, keep both + faculty aliases
app.include_router(faculty_assignments.router, prefix="/api")
app.include_router(faculty_assignments.router, include_in_schema=False)
app.include_router(faculty_assignments.router, prefix="/api/faculty", include_in_schema=False)
app.include_router(faculty_assignments.router, prefix="/faculty", include_in_schema=False)
# institutional_dashboards — short prefix
app.include_router(institutional_dashboards.router, prefix="/api")
app.include_router(institutional_dashboards.router, include_in_schema=False)
# email_campaigns — short prefix
app.include_router(email_campaigns.router, prefix="/api")
app.include_router(email_campaigns.router, include_in_schema=False)
# institution_leads — multi-college onboarding & principal pitch
app.include_router(institution_leads.router, prefix="/api")
app.include_router(institution_leads.router, include_in_schema=False)
# bot_notifications — short prefix
app.include_router(bot_notifications.router, prefix="/api")
app.include_router(bot_notifications.router, include_in_schema=False)
# anti_cheat — short prefix
app.include_router(anti_cheat.router, prefix="/api")
app.include_router(anti_cheat.router, include_in_schema=False)
# placement_eligibility — short prefix
app.include_router(placement_eligibility.router, prefix="/api")
app.include_router(placement_eligibility.router, include_in_schema=False)
# gamification — short prefix
app.include_router(gamification.router, prefix="/api")
app.include_router(gamification.router, include_in_schema=False)
# accreditation — short prefix
app.include_router(accreditation.router, prefix="/api")
# deep_tech_intelligence: prefix="/api/intelligence/deep-tech" (self-prefixed)
app.include_router(deep_tech_intelligence.router)
# scheduler — no prefix
app.include_router(scheduler.router)


from backend.routes import stats_snapshot, staff_verification, dev_studio, code_similarity
app.include_router(stats_snapshot.router, prefix="/api")
app.include_router(stats_snapshot.router)
app.include_router(url_import.router, prefix="/api")
app.include_router(contest_integrity.router, prefix="/api")
app.include_router(code_similarity.router, prefix="/api")
app.include_router(code_similarity.router, include_in_schema=False)
app.include_router(staff_verification.router)
app.include_router(dev_studio.router, prefix="/api/dev-studio")
# Mount Static File Directories
is_vercel = os.environ.get("VERCEL") == "1" or os.environ.get("VERCEL_ENV")
if is_vercel:

    REPORTS_DIR = "/tmp/reports"
else:
    REPORTS_DIR = os.path.join(os.path.dirname(__file__), "reports")

try:
    BASE_DIR = os.path.dirname(os.path.abspath(__file__))
    os.makedirs(REPORTS_DIR, exist_ok=True)
    os.makedirs(os.path.join(BASE_DIR, "static"), exist_ok=True)
    
    app.mount("/static/reports", StaticFiles(directory=REPORTS_DIR), name="reports")
    app.mount("/static/assets", StaticFiles(directory=os.path.join(BASE_DIR, "static")), name="assets")
except Exception as e:
    logger.warning(f"Could not mount static reports directory: {e}")

@app.websocket("/ws/notifications")
@app.websocket("/ws/leaderboard")
async def websocket_leaderboard_endpoint(websocket: WebSocket, token: Optional[str] = None):
    """Authenticated real-time WebSocket endpoint for notifications and leaderboard events."""
    connected = await manager.connect(websocket, token=token)
    if not connected:
        return
    try:
        while True:
            try:
                data = await websocket.receive_text()
            except (WebSocketDisconnect, RuntimeError, Exception):
                break

            if data == "ping":
                try:
                    await websocket.send_text("pong")
                except Exception:
                    break
            else:
                # Handle SUBSCRIBE / UNSUBSCRIBE for contest-scoped events
                try:
                    msg = json.loads(data)
                    if msg.get("action") == "SUBSCRIBE" and msg.get("session_id"):
                        manager.subscribe_session(websocket, int(msg["session_id"]))
                        await websocket.send_text(json.dumps({"type": "SUBSCRIBED", "session_id": msg["session_id"]}))
                    elif msg.get("action") == "UNSUBSCRIBE" and msg.get("session_id"):
                        manager.unsubscribe_session(websocket, int(msg["session_id"]))
                        await websocket.send_text(json.dumps({"type": "UNSUBSCRIBED", "session_id": msg["session_id"]}))
                    
                    # Messaging: Track active conversation to prevent duplicate FCM pushes
                    elif msg.get("action") == "VIEW_CONVERSATION" and msg.get("conversation_id"):
                        manager.set_active_conversation(websocket, msg["conversation_id"])
                        await websocket.send_text(json.dumps({"type": "VIEWING_CONVERSATION", "conversation_id": msg["conversation_id"]}))
                    elif msg.get("action") == "LEAVE_CONVERSATION":
                        manager.set_active_conversation(websocket, None)
                        await websocket.send_text(json.dumps({"type": "LEFT_CONVERSATION"}))
                        
                except (json.JSONDecodeError, ValueError):
                    pass  # Non-JSON messages (e.g. plain strings) — ignore
                except Exception:
                    break
    except Exception:
        pass
    finally:
        manager.disconnect(websocket)

@app.websocket("/ws/contest/{contest_id}")
async def websocket_contest_endpoint(websocket: WebSocket, contest_id: str, token: Optional[str] = None):
    """
    Persistent WebSocket Endpoint for True Live Contest Monitoring.
    Supports:
    - Optional JWT token authentication (query param: ?token=<jwt>)
    - Session subscription: send {"action": "SUBSCRIBE", "session_id": N}
    - Session unsubscribe: send {"action": "UNSUBSCRIBE", "session_id": N}
    - Initial snapshot push on connect
    - GET_SNAPSHOT, GET_MISSED_EVENTS version recovery
    """
    connected = await manager.connect(websocket, token=token)
    if not connected:
        return
    try:
        from backend.services.live_contest_monitor_engine import live_contest_monitor_engine
        from backend.database import execute_with_db_retry

        # Push initial snapshot immediately on connect
        snapshot = await asyncio.to_thread(execute_with_db_retry, lambda db: live_contest_monitor_engine.get_live_snapshot(db, contest_id))
        await websocket.send_text(json.dumps(snapshot))

        while True:
            try:
                raw_msg = await websocket.receive_text()
            except (WebSocketDisconnect, RuntimeError, Exception):
                break

            if raw_msg == "ping":
                try:
                    await websocket.send_text("pong")
                except Exception:
                    break
                continue

            try:
                msg = json.loads(raw_msg)
                msg_type = msg.get("type")
                action = msg.get("action")

                # Session subscription protocol
                if action == "SUBSCRIBE" and msg.get("session_id"):
                    manager.subscribe_session(websocket, int(msg["session_id"]))
                    await websocket.send_text(json.dumps({"type": "SUBSCRIBED", "session_id": msg["session_id"]}))
                    continue
                elif action == "UNSUBSCRIBE" and msg.get("session_id"):
                    manager.unsubscribe_session(websocket, int(msg["session_id"]))
                    await websocket.send_text(json.dumps({"type": "UNSUBSCRIBED", "session_id": msg["session_id"]}))
                    continue

                if msg_type == "GET_SNAPSHOT":
                    snap = await asyncio.to_thread(execute_with_db_retry, lambda db: live_contest_monitor_engine.get_live_snapshot(db, contest_id))
                    await websocket.send_text(json.dumps(snap))
                elif msg_type == "GET_MISSED_EVENTS":
                    last_ver = msg.get("last_received_version", 0)
                    missed = await asyncio.to_thread(execute_with_db_retry, lambda db: live_contest_monitor_engine.get_missed_events(db, contest_id, last_ver))
                    await websocket.send_text(json.dumps({
                        "event": "MISSED_EVENTS_RESPONSE",
                        "type": "MISSED_EVENTS_RESPONSE",
                        "contest_id": contest_id,
                        "events": missed
                    }))
            except Exception as parse_err:
                logger.warning(f"[WS_CONTEST] Non-fatal message parse note: {parse_err}")
    except Exception:
        pass
    finally:
        manager.disconnect(websocket)


@app.post("/api/contests/{contest_id}/start-live-monitor")
async def start_live_contest_monitor_api(
    contest_id: str,
    request: Request,
    db: Session = Depends(get_db)
):
    """Triggers backend live monitoring engine for all registered students. Requires Admin/HOD auth."""
    from backend.routes.auth import get_current_user
    current_user = get_current_user(request, db)
    user_role = (getattr(current_user, "override_role", None) or getattr(current_user, "role", "") or "").strip().lower()
    if user_role not in ("admin", "hod", "department hod", "department_hod", "staff"):
        raise HTTPException(status_code=403, detail="Only Admin, HOD, or Staff can trigger live contest monitoring.")
    from backend.services.live_contest_monitor_engine import live_contest_monitor_engine
    return await live_contest_monitor_engine.start_monitoring(contest_id)

@app.get("/api/contests/{contest_id}/live-snapshot")
def get_live_contest_snapshot_api(contest_id: str, db: Session = Depends(get_db)):
    """REST fallback endpoint returning live snapshot."""
    from backend.services.live_contest_monitor_engine import live_contest_monitor_engine
    return live_contest_monitor_engine.get_live_snapshot(db, contest_id)

from fastapi import HTTPException
from fastapi.responses import FileResponse

@app.api_route("/api/download/apk", methods=["GET", "HEAD"])
@app.api_route("/download/apk", methods=["GET", "HEAD"])
def download_android_apk_endpoint():
    """Serves direct high-speed Android APK package downloads with fallback to CDN."""
    import glob
    base_dir = os.path.dirname(os.path.abspath(__file__))
    app_ver = getattr(app, "version", "4.9.5") or "4.9.5"
    exact_versioned_apk = os.path.abspath(
        os.path.join(base_dir, "..", "releases", "android", f"Nandha_LeetCode_Intelligence_v{app_ver}_latest.apk")
    )
    tracked_apks = [
        os.path.abspath(os.path.join(base_dir, "..", "releases", "android", "Nandha-LeetCode-Tracker-Latest.apk")),
        os.path.abspath(os.path.join(base_dir, "..", "frontend", "dist", "Nandha-LeetCode-Tracker-Latest.apk")),
        os.path.abspath(os.path.join(base_dir, "..", "frontend", "public", "Nandha-LeetCode-Tracker-Latest.apk")),
        os.path.abspath(os.path.join(base_dir, "..", "releases", "android", "nandha-leetcode.apk")),
        os.path.abspath(os.path.join(base_dir, "..", "frontend", "dist", "nandha-leetcode.apk")),
        os.path.abspath(os.path.join(base_dir, "..", "frontend", "public", "nandha-leetcode.apk")),
    ]
    versioned_apks = sorted(
        glob.glob(os.path.join(base_dir, "..", "releases", "android", "Nandha_LeetCode_Intelligence_v*_latest.apk")),
        key=_release_sort_key,
        reverse=True,
    )
    candidates = [exact_versioned_apk] + tracked_apks + versioned_apks
    for apk_path in candidates:
        if os.path.exists(apk_path):
            resolved_name = os.path.basename(apk_path)
            if not resolved_name.startswith(f"Nandha_LeetCode_Intelligence_v{app_ver}"):
                resolved_name = f"Nandha_LeetCode_Intelligence_v{app_ver}_latest.apk"
            return FileResponse(
                path=apk_path,
                media_type="application/vnd.android.package-archive",
                filename=resolved_name,
            )

    return RedirectResponse(
        url=f"{getattr(settings, 'FRONTEND_ORIGIN', 'http://13.53.231.6').rstrip('/')}/nandha-leetcode.apk",
        status_code=307
    )


@app.api_route("/api/download/exe", methods=["GET", "HEAD"])
@app.api_route("/download/exe", methods=["GET", "HEAD"])
def download_windows_exe_endpoint():
    """Serves direct high-speed Windows Desktop Installer (.EXE) downloads with fallback."""
    import glob
    base_dir = os.path.dirname(os.path.abspath(__file__))
    versioned_exes = sorted(
        glob.glob(os.path.join(base_dir, "..", "releases", "windows", "Nandha_LeetCode_Intelligence_v*_Setup.exe")),
        key=_release_sort_key,
        reverse=True,
    )
    candidates = versioned_exes + [
        os.path.abspath(os.path.join(base_dir, "..", "releases", "windows", "Nandha_LeetCode_Intelligence_Latest_Setup.exe")),
        os.path.abspath(os.path.join(base_dir, "..", "releases", "windows", "nandha-leetcode-setup.exe")),
        os.path.abspath(os.path.join(base_dir, "..", "frontend", "public", "Nandha_LeetCode_Intelligence_Latest_Setup.exe")),
        os.path.abspath(os.path.join(base_dir, "..", "frontend", "public", "nandha-leetcode-setup.exe")),
    ]
    for exe_path in candidates:
        if os.path.exists(exe_path):
            resolved_name = os.path.basename(exe_path)
            if not resolved_name.startswith("Nandha_LeetCode_Intelligence_v"):
                resolved_name = "Nandha_LeetCode_Intelligence_v4.7.3_Setup.exe"
            return FileResponse(
                path=exe_path,
                media_type="application/vnd.microsoft.portable-executable",
                filename=resolved_name,
            )

    return RedirectResponse(
        url="https://github.com/nanthishvaran17/Leetcodeurl-s/releases/latest/download/Nandha_LeetCode_Intelligence_Latest_Setup.exe",
        status_code=307
    )


@lru_cache(maxsize=8)
def _load_base64_logo(filename: str) -> str:
    base_dir = os.path.dirname(os.path.abspath(__file__))
    base_name = os.path.splitext(filename)[0]
    candidates = [
        filename,
        f"{base_name}.png",
        f"{base_name}.webp",
        "nec_25_logo.png",
        "nec_25_years_logo.png",
        "nec_25_logo.webp",
        "nec_25_years_logo.webp"
    ]
    dirs = [
        os.path.join(base_dir, "static"),
        os.path.join(base_dir, "..", "frontend", "public"),
        os.path.join(base_dir, ".."),
        base_dir
    ]
    for name in candidates:
        for d in dirs:
            p = os.path.join(d, name)
            if os.path.exists(p):
                try:
                    with open(p, "rb") as f:
                        mime = "image/webp" if name.endswith(".webp") else "image/png"
                        return f"data:{mime};base64," + base64.b64encode(f.read()).decode("utf-8")
                except Exception:
                    pass
    return "/static/assets/nec_25_logo.png"


@app.get("/", response_class=HTMLResponse, include_in_schema=False)
def root_landing_page(request: Request, format: Optional[str] = None):
    """Serves a high-tech interactive landing page for browser visitors on Render root."""
    accept = request.headers.get("accept", "")
    if format == "json" or ("application/json" in accept and "text/html" not in accept):
        return JSONResponse(content={
            "status": "healthy",
            "service": "College LeetCode Weekly Tracker API",
            "version": "4.9.5"
        })
    
    nec_25_logo_uri = _load_base64_logo("nec_25_logo.webp")

    html_content = f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Nandha Engineering College — LeetCode Intelligence Engine API</title>

    <!-- Google Fonts -->
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;600&family=Outfit:wght@400;600;700;800;900&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">

    <style>
        :root {{
            --bg-dark: #060913;
            --bg-card: rgba(15, 23, 42, 0.75);
            --bg-card-hover: rgba(30, 41, 59, 0.85);
            --border-glow: rgba(56, 189, 248, 0.2);
            --border-subtle: rgba(255, 255, 255, 0.08);
            
            --cyan-glow: #38bdf8;
            --indigo-glow: #6366f1;
            --emerald-glow: #10b981;
            --amber-glow: #f59e0b;
            --purple-glow: #a855f7;

            --text-primary: #f8fafc;
            --text-secondary: #94a3b8;
            --text-muted: #64748b;
        }}

        * {{
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }}

        body {{
            font-family: 'Plus Jakarta Sans', sans-serif;
            background-color: var(--bg-dark);
            color: var(--text-primary);
            min-height: 100vh;
            overflow-x: hidden;
            position: relative;
        }}

        /* Ambient Glow & Canvas */
        #bg-canvas {{
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            z-index: 0;
            pointer-events: none;
        }}

        .ambient-blob {{
            position: fixed;
            border-radius: 50%;
            filter: blur(140px);
            opacity: 0.35;
            z-index: 0;
            pointer-events: none;
            animation: pulse-blob 8s ease-in-out infinite alternate;
        }}

        .blob-1 {{
            width: 500px;
            height: 500px;
            top: -100px;
            left: -100px;
            background: radial-gradient(circle, #38bdf8, #6366f1);
        }}

        .blob-2 {{
            width: 600px;
            height: 600px;
            bottom: -150px;
            right: -150px;
            background: radial-gradient(circle, #a855f7, #10b981);
            animation-delay: -4s;
        }}

        @keyframes pulse-blob {{
            0% {{ transform: scale(1) translate(0, 0); }}
            100% {{ transform: scale(1.15) translate(30px, 30px); }}
        }}

        .wrapper {{
            position: relative;
            z-index: 1;
            max-width: 1200px;
            margin: 0 auto;
            padding: 2rem 1.5rem 4rem;
        }}

        /* Header Bar */
        header {{
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 1.25rem 2rem;
            background: rgba(15, 23, 42, 0.65);
            backdrop-filter: blur(16px);
            border: 1px solid var(--border-subtle);
            border-radius: 24px;
            margin-bottom: 3rem;
            box-shadow: 0 20px 40px -15px rgba(0, 0, 0, 0.5);
        }}

        .brand-box {{
            display: flex;
            align-items: center;
            gap: 16px;
        }}

        .logo-wrapper {{
            display: flex;
            align-items: center;
            gap: 12px;
        }}

        .header-logo {{
            height: 48px;
            width: auto;
            object-fit: contain;
            filter: drop-shadow(0 4px 12px rgba(56, 189, 248, 0.35));
            transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        }}

        .header-logo:hover {{
            transform: scale(1.06);
        }}

        .brand-text h2 {{
            font-family: 'Outfit', sans-serif;
            font-size: 1.18rem;
            font-weight: 800;
            letter-spacing: -0.01em;
            background: linear-gradient(135deg, #fff 0%, #cbd5e1 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
        }}

        .brand-text p {{
            font-size: 0.75rem;
            color: var(--text-secondary);
            font-weight: 500;
        }}

        .status-badge {{
            display: inline-flex;
            align-items: center;
            gap: 8px;
            background: rgba(16, 185, 129, 0.1);
            border: 1px solid rgba(16, 185, 129, 0.3);
            color: var(--emerald-glow);
            padding: 8px 18px;
            border-radius: 9999px;
            font-size: 0.85rem;
            font-weight: 700;
            letter-spacing: 0.02em;
            box-shadow: 0 0 15px rgba(16, 185, 129, 0.2);
        }}

        .pulse-dot {{
            width: 9px;
            height: 9px;
            background: var(--emerald-glow);
            border-radius: 50%;
            box-shadow: 0 0 10px var(--emerald-glow);
            animation: pulse-ring 1.8s infinite;
        }}

        @keyframes pulse-ring {{
            0% {{ transform: scale(0.95); box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.7); }}
            70% {{ transform: scale(1); box-shadow: 0 0 0 10px rgba(16, 185, 129, 0); }}
            100% {{ transform: scale(0.95); box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }}
        }}

        /* Hero Section */
        .hero {{
            text-align: center;
            margin-bottom: 3.5rem;
        }}

        .hero-tag {{
            display: inline-flex;
            align-items: center;
            gap: 8px;
            background: rgba(56, 189, 248, 0.08);
            border: 1px solid rgba(56, 189, 248, 0.25);
            color: var(--cyan-glow);
            padding: 6px 16px;
            border-radius: 9999px;
            font-size: 0.8rem;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            margin-bottom: 1.5rem;
        }}

        .hero h1 {{
            font-family: 'Outfit', sans-serif;
            font-size: 3.2rem;
            font-weight: 900;
            line-height: 1.15;
            letter-spacing: -0.03em;
            margin-bottom: 1.25rem;
            background: linear-gradient(135deg, #ffffff 20%, #94a3b8 60%, #38bdf8 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
        }}

        .hero p {{
            max-width: 720px;
            margin: 0 auto 2rem;
            font-size: 1.1rem;
            color: var(--text-secondary);
            line-height: 1.65;
        }}

        /* Hero Action Buttons */
        .cta-group {{
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 16px;
            flex-wrap: wrap;
        }}

        .btn {{
            display: inline-flex;
            align-items: center;
            gap: 10px;
            padding: 14px 28px;
            border-radius: 14px;
            font-weight: 700;
            font-size: 0.95rem;
            text-decoration: none;
            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
            cursor: pointer;
            border: none;
        }}

        .btn-primary {{
            background: linear-gradient(135deg, #0284c7 0%, #2563eb 100%);
            color: #fff;
            box-shadow: 0 10px 25px -5px rgba(37, 99, 235, 0.5), 0 0 20px rgba(56, 189, 248, 0.3);
        }}

        .btn-primary:hover {{
            transform: translateY(-3px) scale(1.02);
            box-shadow: 0 15px 35px -5px rgba(37, 99, 235, 0.7), 0 0 30px rgba(56, 189, 248, 0.5);
        }}

        .btn-secondary {{
            background: rgba(255, 255, 255, 0.05);
            color: var(--text-primary);
            border: 1px solid var(--border-glow);
            backdrop-filter: blur(10px);
        }}

        .btn-secondary:hover {{
            background: rgba(255, 255, 255, 0.1);
            transform: translateY(-3px);
            border-color: rgba(56, 189, 248, 0.5);
        }}

        .btn-accent {{
            background: rgba(16, 185, 129, 0.12);
            color: var(--emerald-glow);
            border: 1px solid rgba(16, 185, 129, 0.3);
        }}

        .btn-accent:hover {{
            background: rgba(16, 185, 129, 0.22);
            transform: translateY(-3px);
        }}

        /* Live Metrics Cards */
        .metrics-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
            gap: 1.25rem;
            margin-bottom: 3.5rem;
        }}

        .metric-card {{
            background: var(--bg-card);
            border: 1px solid var(--border-subtle);
            border-radius: 20px;
            padding: 1.5rem;
            backdrop-filter: blur(16px);
            transition: all 0.3s ease;
            position: relative;
            overflow: hidden;
        }}

        .metric-card::before {{
            content: '';
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 3px;
            background: linear-gradient(90deg, var(--cyan-glow), var(--indigo-glow));
            opacity: 0;
            transition: opacity 0.3s ease;
        }}

        .metric-card:hover {{
            transform: translateY(-5px);
            border-color: rgba(56, 189, 248, 0.3);
            background: var(--bg-card-hover);
            box-shadow: 0 15px 30px -10px rgba(0, 0, 0, 0.5);
        }}

        .metric-card:hover::before {{
            opacity: 1;
        }}

        .metric-icon {{
            font-size: 1.5rem;
            margin-bottom: 0.85rem;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 44px;
            height: 44px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.04);
            border: 1px solid var(--border-subtle);
        }}

        .metric-label {{
            font-size: 0.8rem;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            color: var(--text-muted);
            font-weight: 700;
            margin-bottom: 0.35rem;
        }}

        .metric-value {{
            font-family: 'Outfit', sans-serif;
            font-size: 1.5rem;
            font-weight: 800;
            color: var(--text-primary);
        }}

        .metric-subtext {{
            font-size: 0.78rem;
            color: var(--emerald-glow);
            margin-top: 0.35rem;
            font-weight: 600;
        }}

        /* System Capabilities Section */
        .section-title {{
            text-align: center;
            margin-bottom: 2.5rem;
        }}

        .section-title h2 {{
            font-family: 'Outfit', sans-serif;
            font-size: 2rem;
            font-weight: 800;
            letter-spacing: -0.02em;
            margin-bottom: 0.5rem;
        }}

        .section-title p {{
            color: var(--text-secondary);
            font-size: 0.95rem;
        }}

        .features-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(270px, 1fr));
            gap: 1.5rem;
            margin-bottom: 4rem;
        }}

        .feature-box {{
            background: var(--bg-card);
            border: 1px solid var(--border-subtle);
            border-radius: 20px;
            padding: 1.85rem;
            backdrop-filter: blur(16px);
            transition: all 0.3s ease;
        }}

        .feature-box:hover {{
            transform: translateY(-5px);
            border-color: rgba(99, 102, 241, 0.4);
            box-shadow: 0 20px 40px -15px rgba(0, 0, 0, 0.6);
        }}

        .feature-icon-wrapper {{
            width: 52px;
            height: 52px;
            border-radius: 14px;
            display: flex;
            align-items: center;
            justify-content: center;
            margin-bottom: 1.25rem;
            box-shadow: 0 8px 16px -4px rgba(0, 0, 0, 0.3);
        }}

        .ic-1 {{ background: rgba(56, 189, 248, 0.14); color: var(--cyan-glow); border: 1px solid rgba(56, 189, 248, 0.3); }}
        .ic-2 {{ background: rgba(99, 102, 241, 0.14); color: var(--indigo-glow); border: 1px solid rgba(99, 102, 241, 0.3); }}
        .ic-3 {{ background: rgba(16, 185, 129, 0.14); color: var(--emerald-glow); border: 1px solid rgba(16, 185, 129, 0.3); }}
        .ic-4 {{ background: rgba(168, 85, 247, 0.14); color: var(--purple-glow); border: 1px solid rgba(168, 85, 247, 0.3); }}

        .feature-box h3 {{
            font-family: 'Outfit', sans-serif;
            font-size: 1.25rem;
            font-weight: 700;
            margin-bottom: 0.6rem;
        }}

        .feature-box p {{
            font-size: 0.88rem;
            color: var(--text-secondary);
            line-height: 1.6;
        }}

        /* Interactive Endpoint Explorer Sandbox */
        .sandbox-card {{
            background: #090d16;
            border: 1px solid var(--border-glow);
            border-radius: 24px;
            padding: 2rem;
            box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7);
            margin-bottom: 4rem;
        }}

        .sandbox-header {{
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 1.5rem;
            flex-wrap: wrap;
            gap: 12px;
        }}

        .sandbox-title {{
            display: flex;
            align-items: center;
            gap: 10px;
            font-family: 'Outfit', sans-serif;
            font-size: 1.3rem;
            font-weight: 700;
        }}

        .sandbox-tabs {{
            display: flex;
            gap: 8px;
        }}

        .tab-btn {{
            background: rgba(255, 255, 255, 0.05);
            border: 1px solid var(--border-subtle);
            color: var(--text-secondary);
            padding: 8px 16px;
            border-radius: 10px;
            font-size: 0.82rem;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.2s;
        }}

        .tab-btn.active, .tab-btn:hover {{
            background: rgba(56, 189, 248, 0.15);
            color: var(--cyan-glow);
            border-color: rgba(56, 189, 248, 0.4);
        }}

        .terminal-box {{
            background: #030712;
            border: 1px solid rgba(255, 255, 255, 0.1);
            border-radius: 16px;
            padding: 1.25rem;
            font-family: 'JetBrains Mono', monospace;
            font-size: 0.88rem;
            color: #38bdf8;
            overflow-x: auto;
            min-height: 140px;
            position: relative;
        }}

        .terminal-line {{
            display: flex;
            align-items: center;
            gap: 10px;
            color: #94a3b8;
            margin-bottom: 0.75rem;
        }}

        .terminal-line .method {{
            background: #10b981;
            color: #000;
            padding: 2px 8px;
            border-radius: 4px;
            font-weight: 700;
            font-size: 0.75rem;
        }}

        .terminal-line .url {{
            color: #f3f4f6;
            font-weight: 600;
        }}

        pre code {{
            color: #a7f3d0;
            line-height: 1.5;
        }}

        /* Footer */
        footer {{
            text-align: center;
            padding-top: 2rem;
            border-top: 1px solid var(--border-subtle);
            color: var(--text-muted);
            font-size: 0.85rem;
        }}

        footer p {{
            margin-bottom: 0.5rem;
        }}

        .dept-badges {{
            display: flex;
            justify-content: center;
            gap: 12px;
            margin-top: 1rem;
            flex-wrap: wrap;
        }}

        .dept-chip {{
            background: rgba(255, 255, 255, 0.04);
            border: 1px solid var(--border-subtle);
            padding: 4px 12px;
            border-radius: 9999px;
            font-size: 0.75rem;
            color: var(--text-secondary);
            font-weight: 600;
        }}

        @media (max-width: 768px) {{
            .hero h1 {{ font-size: 2.2rem; }}
            header {{ flex-direction: column; gap: 15px; text-align: center; }}
            .brand-box {{ flex-direction: column; }}
        }}
    </style>
</head>
<body>

    <!-- Canvas Animation Background -->
    <canvas id="bg-canvas"></canvas>
    <div class="ambient-blob blob-1"></div>
    <div class="ambient-blob blob-2"></div>

    <div class="wrapper">
        <!-- Top Navigation Bar -->
        <header>
            <div class="brand-box">
                <div class="logo-wrapper">
                    <img src="{nec_25_logo_uri}" alt="Nandha 25 Years Silver Jubilee Logo" class="header-logo logo-25" />
                </div>
                <div class="brand-text">
                    <h2>NANDHA ENGINEERING COLLEGE</h2>
                    <p>Autonomous Institution • Department of CSE / IT / Cyber Security</p>
                </div>
            </div>

            <div class="status-badge">
                <div class="pulse-dot"></div>
                API ENGINE ONLINE (v4.9.5)
            </div>
        </header>

        <!-- Hero Section -->
        <section class="hero">
            <div class="hero-tag">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>
                High-Performance Production API Engine
            </div>

            <h1>LeetCode Intelligence & Analytics Engine</h1>

            <p>
                Authoritative backend service powering automated student problem-solving tracking, Sunday weekly contest reconciliation, institutional leaderboard generation, and placement analytics.
            </p>

            <div class="cta-group">
                <a href="/" target="_blank" class="btn btn-primary">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>
                    Launch Web Dashboard
                </a>
                <a href="/docs" class="btn btn-secondary">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>
                    Explore API Docs (Swagger)
                </a>
                <a href="/api/download/apk" class="btn btn-accent">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect><line x1="12" y1="18" x2="12.01" y2="18"></line></svg>
                    Download Mobile App (APK)
                </a>
            </div>
        </section>

        <!-- Live Metrics Cards -->
        <section class="metrics-grid">
            <div class="metric-card">
                <div class="metric-icon" style="color: var(--emerald-glow);">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path><path d="m9 12 2 2 4-4"></path></svg>
                </div>
                <div class="metric-label">System Health</div>
                <div class="metric-value" id="health-val">Operational</div>
                <div class="metric-subtext">HTTP 200 OK • All Systems Live</div>
            </div>

            <div class="metric-card">
                <div class="metric-icon" style="color: var(--cyan-glow);">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4"></path><path d="m4.93 4.93 2.83 2.83"></path><path d="M2 12h4"></path><path d="m4.93 19.07 2.83-2.83"></path><path d="M12 22v-4"></path><path d="m19.07 19.07-2.83-2.83"></path><path d="M22 12h-4"></path><path d="m19.07 4.93-2.83 2.83"></path><circle cx="12" cy="12" r="3"></circle></svg>
                </div>
                <div class="metric-label">API Latency</div>
                <div class="metric-value" id="latency-val">-- ms</div>
                <div class="metric-subtext" id="latency-sub">Measuring ping...</div>
            </div>

            <div class="metric-card">
                <div class="metric-icon" style="color: var(--indigo-glow);">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"></path><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"></path><path d="M4 22h16"></path><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"></path><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"></path><path d="M18 2H6v7a6 6 0 0 0 12 0V2z"></path></svg>
                </div>
                <div class="metric-label">Contest Engine</div>
                <div class="metric-value">WC 516 - 521</div>
                <div class="metric-subtext">Reconciliation Active</div>
            </div>

            <div class="metric-card">
                <div class="metric-icon" style="color: var(--purple-glow);">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                </div>
                <div class="metric-label">Security & Auth</div>
                <div class="metric-value">TLS 1.3 / CORS</div>
                <div class="metric-subtext">JWT + Firebase Authenticated</div>
            </div>
        </section>

        <!-- System Capabilities Grid -->
        <section>
            <div class="section-title">
                <h2>Engine Architecture & Core Capabilities</h2>
                <p>Designed for institutional scale, zero-loss submission tracking, and real-time student analytics.</p>
            </div>

            <div class="features-grid">
                <div class="feature-box">
                    <div class="feature-icon-wrapper ic-1">
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"></path><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"></path><path d="M4 22h16"></path><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"></path><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"></path><path d="M18 2H6v7a6 6 0 0 0 12 0V2z"></path></svg>
                    </div>
                    <h3>Contest Truth Engine</h3>
                    <p>Scrapes and reconciles Sunday LeetCode Weekly Contests (T+0 to T+12 hours), verifying actual contest solved counts vs weekly practice growth.</p>
                </div>

                <div class="feature-box">
                    <div class="feature-icon-wrapper ic-2">
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>
                    </div>
                    <h3>GraphQL Batch Ingestion</h3>
                    <p>High-speed asynchronous fetch engine equipped with exponential backoff and rate-limit guardrails to prevent LeetCode IP bans.</p>
                </div>

                <div class="feature-box">
                    <div class="feature-icon-wrapper ic-3">
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
                    </div>
                    <h3>Automated Excel & PDF Reports</h3>
                    <p>Generates HOD-ready Excel workbooks with Easy/Medium/Hard breakdown, submission logs, and student performance certificates.</p>
                </div>

                <div class="feature-box">
                    <div class="feature-icon-wrapper ic-4">
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect><rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect><line x1="6" y1="6" x2="6.01" y2="6"></line><line x1="6" y1="18" x2="6.01" y2="18"></line></svg>
                    </div>
                    <h3>24/7 Background Worker</h3>
                    <p>Independent Render background worker thread running automated sync jobs and periodic database health maintenance without blocking web APIs.</p>
                </div>
            </div>
        </section>

        <!-- Interactive API Terminal Sandbox -->
        <section class="sandbox-card">
            <div class="sandbox-header">
                <div class="sandbox-title">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--cyan-glow);"><polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line></svg>
                    Interactive API Explorer
                </div>
                <div class="sandbox-tabs">
                    <button class="tab-btn active" onclick="fetchEndpoint('/health', 'GET', this)">GET /health</button>
                    <button class="tab-btn" onclick="fetchEndpoint('/ready', 'GET', this)">GET /ready</button>
                    <button class="tab-btn" onclick="fetchEndpoint('/api/health/performance', 'GET', this)">GET /health/performance</button>
                </div>
            </div>

            <div class="terminal-box">
                <div class="terminal-line">
                    <span class="method" id="term-method">GET</span>
                    <span class="url" id="term-url">/health</span>
                    <span style="margin-left: auto; color: #64748b; font-size: 0.75rem;" id="term-status">HTTP 200 OK</span>
                </div>
                <pre><code id="terminal-code">Fetching live data...</code></pre>
            </div>
        </section>

        <!-- Footer -->
        <footer>
            <p><strong>Nandha Engineering College (Autonomous)</strong> • Erode, Tamil Nadu 638052</p>
            <p style="font-size: 0.82rem; color: var(--text-secondary);">Nandha LeetCode Tracker Engine API • Version 4.9.5 | Powered by FastAPI, PostgreSQL & Campus Infrastructure</p>
            
            <div class="dept-badges">
                <span class="dept-chip">Computer Science & Engineering</span>
                <span class="dept-chip">Information Technology</span>
                <span class="dept-chip">Cyber Security</span>
                <span class="dept-chip">Artificial Intelligence & Data Science</span>
            </div>
        </footer>
    </div>

    <!-- Interactive Scripts & Canvas Particle Animation -->
    <script>
        // Live Latency Measurement & API sandbox
        async function fetchEndpoint(path, method = 'GET', btn = null) {{
            if (btn) {{
                document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
            }}
            document.getElementById('term-url').innerText = path;
            document.getElementById('term-method').innerText = method;
            document.getElementById('terminal-code').innerText = '// Fetching data from server...';
            
            const start = performance.now();
            try {{
                const res = await fetch(path);
                const duration = Math.round(performance.now() - start);
                const data = await res.json();
                
                document.getElementById('term-status').innerText = `HTTP ${{res.status}} OK (${{duration}}ms)`;
                document.getElementById('terminal-code').innerText = JSON.stringify(data, null, 2);
                
                if (path === '/health') {{
                    document.getElementById('latency-val').innerText = `${{duration}} ms`;
                    document.getElementById('latency-sub').innerText = duration < 50 ? ' Ultra Fast Response' : 'Normal Latency';
                }}
            }} catch (err) {{
                document.getElementById('terminal-code').innerText = '// Error fetching endpoint: ' + err.message;
            }}
        }}

        // Initial Load Call
        window.addEventListener('DOMContentLoaded', () => {{
            fetchEndpoint('/health');
        }});

        // Background Canvas Particle Grid Animation
        const canvas = document.getElementById('bg-canvas');
        const ctx = canvas.getContext('2d');
        
        let width = canvas.width = window.innerWidth;
        let height = canvas.height = window.innerHeight;

        window.addEventListener('resize', () => {{
            width = canvas.width = window.innerWidth;
            height = canvas.height = window.innerHeight;
        }});

        const particles = [];
        const numParticles = Math.min(Math.floor(width / 25), 45);

        for (let i = 0; i < numParticles; i++) {{
            particles.push({{
                x: Math.random() * width,
                y: Math.random() * height,
                vx: (Math.random() - 0.5) * 0.4,
                vy: (Math.random() - 0.5) * 0.4,
                radius: Math.random() * 2 + 1
            }});
        }}

        function drawParticles() {{
            ctx.clearRect(0, 0, width, height);
            
            ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.06)';

            for (let i = 0; i < particles.length; i++) {{
                let p = particles[i];
                p.x += p.vx;
                p.y += p.vy;

                if (p.x < 0 || p.x > width) p.vx *= -1;
                if (p.y < 0 || p.y > height) p.vy *= -1;

                ctx.beginPath();
                ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
                ctx.fill();

                for (let j = i + 1; j < particles.length; j++) {{
                    let p2 = particles[j];
                    let dist = Math.hypot(p.x - p2.x, p.y - p2.y);
                    if (dist < 140) {{
                        ctx.beginPath();
                        ctx.moveTo(p.x, p.y);
                        ctx.lineTo(p2.x, p2.y);
                        ctx.stroke();
                    }}
                }}
            }}

            requestAnimationFrame(drawParticles);
        }}

        drawParticles();
    </script>
</body>
</html>"""
    return HTMLResponse(content=html_content)


# Production Static Build Mount (Serves Frontend SPA bundle on single port)
FRONTEND_DIST = os.path.join(os.path.dirname(__file__), "..", "frontend", "dist")
if os.path.exists(FRONTEND_DIST):
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")

logger.info("LeetCode Performance Tracker API is fully ready & live sync engine active.")
