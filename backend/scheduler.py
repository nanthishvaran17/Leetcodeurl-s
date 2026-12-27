import asyncio
import datetime
import os
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.jobstores.sqlalchemy import SQLAlchemyJobStore
from apscheduler.events import EVENT_JOB_EXECUTED, EVENT_JOB_ERROR, EVENT_JOB_MISSED
from backend.database import engine
from backend.models import ScheduledJobExecution

from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

from backend.time_utils import IST

from backend.database import SessionLocal
try:
    from backend.excel_handler import generate_8_sheet_excel_report
    EXCEL_AVAILABLE = True
except Exception as e:
    EXCEL_AVAILABLE = False
    generate_8_sheet_excel_report = None
    logger_placeholder = None

try:
    from backend.pdf_generator import generate_pdf_summary_report
    PDF_AVAILABLE = True
except Exception:
    PDF_AVAILABLE = False
    generate_pdf_summary_report = None

from backend.services.live_sync_service import start_full_sync_job
from backend.logger import logger

try:
    from backend.services.friday_weekly_pipeline import run_friday_weekly_pipeline
    FRIDAY_PIPELINE_AVAILABLE = True
except Exception as _friday_import_err:
    FRIDAY_PIPELINE_AVAILABLE = False
    run_friday_weekly_pipeline = None
    logger.warning(f"[SCHEDULER] friday_weekly_pipeline import failed: {_friday_import_err}")


from backend.services.sunday_autopilot import sunday_autopilot
from backend.services.live_dashboard_tracker import live_dashboard_tracker

tz = IST

from backend.services.live_sync_service import _acquire_global_lock, _release_global_lock
import functools
import threading

_IN_PROCESS_ACTIVE_JOBS: set = set()
_IN_PROCESS_JOBS_LOCK = threading.Lock()


def with_global_lock(job_name: str, timeout_minutes: int = 15, wait_seconds: int = 0):
    def decorator(func):
        @functools.wraps(func)
        async def wrapper(*args, **kwargs):
            with _IN_PROCESS_JOBS_LOCK:
                if job_name in _IN_PROCESS_ACTIVE_JOBS:
                    logger.warning(f'[SCHEDULER] Job {job_name} skipped (already active in this worker).')
                    return
                _IN_PROCESS_ACTIVE_JOBS.add(job_name)

            try:
                def _acq():
                    db = SessionLocal()
                    try:
                        return _acquire_global_lock(db, job_name, timeout_minutes=timeout_minutes)
                    finally:
                        db.close()

                try:
                    acquired = await asyncio.to_thread(_acq)
                    if not acquired and wait_seconds > 0:
                        import time as _time
                        deadline = _time.monotonic() + float(wait_seconds)
                        while not acquired and _time.monotonic() < deadline:
                            await asyncio.sleep(2.0)
                            acquired = await asyncio.to_thread(_acq)
                except (asyncio.CancelledError, RuntimeError):
                    return
                if not acquired:
                    logger.warning(f'[SCHEDULER] Job {job_name} skipped. GlobalSyncLock acquired by another worker.')
                    return
                logger.info(f'[SCHEDULER] Acquired GlobalSyncLock for {job_name}')

                try:
                    if asyncio.iscoroutinefunction(func):  # type: ignore
                        return await func(*args, **kwargs)
                    else:
                        return await asyncio.to_thread(func, *args, **kwargs)
                except (asyncio.CancelledError, RuntimeError) as _shutdown_err:
                    logger.info(f'[SCHEDULER] Job {job_name} interrupted during server shutdown: {_shutdown_err}')
                    return
                finally:
                    def _rel():
                        db2 = SessionLocal()
                        try:
                            _release_global_lock(db2, job_name)
                            logger.info(f'[SCHEDULER] Released GlobalSyncLock for {job_name}')
                        finally:
                            db2.close()

                    try:
                        await asyncio.to_thread(_rel)
                    except (asyncio.CancelledError, RuntimeError):
                        _rel()
            finally:
                with _IN_PROCESS_JOBS_LOCK:
                    _IN_PROCESS_ACTIVE_JOBS.discard(job_name)
        return wrapper
    return decorator

scheduler = AsyncIOScheduler(timezone=IST)

def _record_apscheduler_event_worker(job_id: str, event_type_str: str, sched_run_time, status: str, exc_str_val, next_run):
    from backend.database import commit_with_retry
    for attempt in range(4):
        db = SessionLocal()
        try:
            record = ScheduledJobExecution(
                job_id=job_id,
                job_type=event_type_str,
                scheduled_at=sched_run_time,
                completed_at=datetime.datetime.now(datetime.timezone.utc),
                status=status,
                error_message=exc_str_val,
                last_error=exc_str_val,
                next_run=next_run
            )
            db.add(record)
            commit_with_retry(db)
            break
        except Exception as e:
            try:
                db.rollback()
            except Exception:
                pass
            exc_str = str(e).lower()
            if attempt < 3 and any(kw in exc_str for kw in ('ssl', 'operationalerror', 'connection', 'closed', 'locked', 'busy')):
                import time; time.sleep(0.25 * (attempt + 1))
                continue
            logger.warning(f'[SCHEDULER LISTENER RECOVERED] Handled transient connection notice: {e}')
            break
        finally:
            try:
                db.close()
            except Exception:
                pass


def apscheduler_listener(event):
    if event.code == EVENT_JOB_EXECUTED:
        status = 'COMPLETED'
    elif event.code == EVENT_JOB_ERROR:
        status = 'ERROR'
    elif event.code == EVENT_JOB_MISSED:
        status = 'MISSED'
    else:
        status = 'UNKNOWN'

    job = scheduler.get_job(event.job_id)
    next_run = job.next_run_time if job else None
    sched_run_time = event.scheduled_run_time if hasattr(event, 'scheduled_run_time') else None
    exc_str_val = str(event.exception) if hasattr(event, 'exception') and event.exception else None

    # Offload off asyncio event loop so DB retries NEVER stall HTTP requests
    threading.Thread(
        target=_record_apscheduler_event_worker,
        args=(event.job_id, str(type(event)), sched_run_time, status, exc_str_val, next_run),
        daemon=True,
    ).start()

    if event.code == EVENT_JOB_ERROR and exc_str_val:
        try:
            from backend.services.emergency_alert_service import report_emergency_fault
            tb_text = getattr(event, "traceback", None) or ""
            report_emergency_fault(
                fault_key=f"scheduler_job:{event.job_id}",
                subsystem="SCHEDULER",
                summary=f"Scheduled automation job '{event.job_id}' failed",
                error_detail=exc_str_val,
                endpoint=f"APScheduler:{event.job_id}",
                severity="CRITICAL",
                traceback_text=str(tb_text) if tb_text else None,
            )
        except Exception:
            pass

scheduler.add_listener(apscheduler_listener, EVENT_JOB_EXECUTED | EVENT_JOB_ERROR | EVENT_JOB_MISSED)


def get_setting_value(db, key: str, default: str = "true") -> str:
    """Safely retrieves dynamic AdminSettings configuration from database."""
    try:
        from backend.models import AdminSettingsModel
        row = db.query(AdminSettingsModel).filter(AdminSettingsModel.key == key).first()
        return str(row.value).strip().lower() if row and row.value is not None else default.lower()
    except Exception:
        return default.lower()


@with_global_lock('sunday_0745_reminder_job', timeout_minutes=15, wait_seconds=45)
async def sunday_0745_reminder_job():
    """
    Scheduled for Sunday 07:45 AM IST: Pre-contest 15-minute countdown push notification
    alerting all students and faculty to log in and prepare for Weekly Contest.
    """
    logger.info("[SCHEDULER] Sunday 07:45 AM IST: 15-Minute Contest Reminder Push Initiated...")
    db = SessionLocal()
    try:
        res = sunday_autopilot.phase_1_preflight_0755(db)
        logger.info(f"[SCHEDULER] Sunday 07:45 AM 15-Min Reminder Completed: {res}")
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in sunday_0745_reminder_job: {e}", exc_info=True)
    finally:
        db.close()

@with_global_lock('sunday_0755_init_job', timeout_minutes=15, wait_seconds=45)
async def sunday_0755_init_job():
    """
    Scheduled for Sunday 07:55 AM IST: Pre-contest session initialization,
    dynamic contest discovery, active roster freezing, and pre-contest baseline recording.
    """
    logger.info("[SCHEDULER] Sunday 07:55 AM IST: Autopilot Phase 1 Pre-Flight Initiated...")
    db = SessionLocal()
    try:
        res = sunday_autopilot.phase_1_preflight_0755(db)
        logger.info(f"[SCHEDULER] Sunday 07:55 AM Pre-Flight Completed: {res}")
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in sunday_0755_init_job: {e}", exc_info=True)
    finally:
        db.close()

@with_global_lock('sunday_start_job', timeout_minutes=15, wait_seconds=60)
async def sunday_start_job():
    """
    Scheduled for Sunday 8:00 AM IST: Baseline snapshot and live student synchronization.
    """
    db = SessionLocal()
    try:
        if get_setting_value(db, "ENABLE_AUTO_SUNDAY_SESSION", "true") not in ("true", "1"):
            logger.info("[SCHEDULER] Sunday 08:00 AM IST: Skipped (ENABLE_AUTO_SUNDAY_SESSION is toggled OFF).")
            return
        logger.info("[SCHEDULER] Sunday 08:00 AM IST: Autopilot Phase 2 Baseline Snapshot & LIVE Mode Start...")
        res = await sunday_autopilot.phase_2_baseline_0800(db)
        logger.info(f"[SCHEDULER] Sunday 08:00 AM Baseline Completed: {res}")
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in sunday_start_job: {e}", exc_info=True)
    finally:
        db.close()

@with_global_lock('live_dashboard_start_job', timeout_minutes=5)
async def live_dashboard_start_job():
    """Scheduled for Sunday 8:00 AM IST: Start Staff Dashboard Live Tracking."""
    logger.info("[SCHEDULER] Starting Live Dashboard Tracker...")
    # Get current contest metadata to fetch contest_id (or just pass None if dynamic)
    from backend.services.contest_discovery import discover_contest_metadata, get_upcoming_sunday_date, get_current_ist_datetime
    meta = discover_contest_metadata(get_upcoming_sunday_date(get_current_ist_datetime()))
    contest_id = str(meta.get("contest_num", "")) if meta.get("contest_num") else "unknown"
    session_id = meta.get("session_id", 0) # Fallback if we need to resolve it via DB later
    await live_dashboard_tracker.start_tracking(contest_id, session_id)

@with_global_lock('sunday_live_monitoring_job', timeout_minutes=2)
async def sunday_live_monitoring_job():
    """
    Scheduled every 1 minute during Sunday 08:00–09:30 AM IST: Live student solves tracking.
    """
    now_ist = datetime.datetime.now(tz=IST)
    if now_ist.weekday() == 6 and now_ist.hour == 8 and now_ist.minute == 0 and now_ist.second < 15:
        return
    if now_ist.weekday() == 6 and (datetime.time(8, 0, 0) <= now_ist.time() <= datetime.time(9, 30, 0)):
        db = SessionLocal()
        try:
            if get_setting_value(db, "ENABLE_AUTO_SUNDAY_SESSION", "true") not in ("true", "1"):
                return
            await sunday_autopilot.phase_3_live_monitoring_cycle(db)
        except Exception as e:
            logger.debug(f"[SCHEDULER] Live polling tick note: {e}")
        finally:
            db.close()

@with_global_lock('sunday_end_job', timeout_minutes=15, wait_seconds=60)
async def sunday_end_job():
    """
    Scheduled for Sunday 9:30 AM IST: Final snapshot, 5-state reconciliation, and immutability lock.
    """
    logger.info("[SCHEDULER] Sunday 09:30 AM IST: Autopilot Phase 4 Final Snapshot & Data Lock...")
    db = SessionLocal()
    try:
        res = await sunday_autopilot.phase_4_finalization_0930(db)
        logger.info(f"[SCHEDULER] Sunday 09:30 AM Finalization Completed: {res}")
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in sunday_end_job: {e}", exc_info=True)
    finally:
        db.close()

@with_global_lock('live_dashboard_stop_job', timeout_minutes=5)
async def live_dashboard_stop_job():
    """Scheduled for Sunday 9:30 AM IST: Stop Staff Dashboard Live Tracking."""
    logger.info("[SCHEDULER] Stopping Live Dashboard Tracker...")
    await live_dashboard_tracker.stop_tracking()

@with_global_lock('sunday_0935_report_job', timeout_minutes=15, wait_seconds=60)
async def sunday_0935_report_job():
    """
    Scheduled for Sunday 9:35 AM IST: Multi-Format Report Generation (Master Excel, PDF, Word, Depts).
    """
    db = SessionLocal()
    try:
        if get_setting_value(db, "AUTO_REPORT_GENERATION", "true") not in ("true", "1"):
            logger.info("[SCHEDULER] Sunday 09:35 AM: Skipped (AUTO_REPORT_GENERATION is toggled OFF).")
            return
        logger.info("[SCHEDULER] Sunday 09:35 AM IST: Autopilot Phase 5 Report Generation...")
        import asyncio
        res = await asyncio.to_thread(sunday_autopilot.phase_5_report_generation_0935, db)
        logger.info(f"[SCHEDULER] Sunday 09:35 AM Report Generation Completed: {res}")
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in sunday_0935_report_job: {e}", exc_info=True)
    finally:
        db.close()

@with_global_lock('sunday_0940_email_job', timeout_minutes=15, wait_seconds=60)
async def sunday_0940_email_job():
    """
    Scheduled for Sunday 9:50 AM IST: Role-Based Push/In-App Contest Summaries (Faculty, HOD, Principal).
    (Weekly Excel email dispatch is handled exclusively by the unified 09:50 AM IST pipeline to prevent duplicates.)
    """
    def _run():
        db = SessionLocal()
        try:
            from backend.services.automatic_notification_engine import AutomaticNotificationEngine
            n_res = AutomaticNotificationEngine.emit_sunday_contest_role_summaries(db)
            logger.info(f"[SCHEDULER] Sunday 09:50 AM Role Push Summaries Dispatched (no duplicate SMTP email): {n_res}")
        except Exception as e:
            logger.error(f"[SCHEDULER] Error in sunday_0940_email_job: {e}", exc_info=True)
        finally:
            db.close()
    await asyncio.to_thread(_run)

@with_global_lock('daily_faculty_performance_job', timeout_minutes=15)
async def daily_faculty_performance_job():
    """
    Scheduled daily at 10:00 AM IST (Asia/Kolkata):
    Calculates real-time performance metrics for all assigned active students per Faculty
    and dispatches short, professional daily summaries without blocking the event loop.
    """
    def _run():
        db = SessionLocal()
        try:
            if get_setting_value(db, "AUTO_DAILY_FACULTY_BRIEFING", "true") not in ("true", "1"):
                logger.info("[SCHEDULER] Daily Faculty Briefing skipped (toggled OFF in Settings).")
                return
            today_str = datetime.datetime.now(tz=IST).strftime("%Y-%m-%d")
            logger.info(f"[DAILY_FACULTY_INTELLIGENCE] job_started date={today_str}")
            from backend.services.automatic_notification_engine import AutomaticNotificationEngine
            res = AutomaticNotificationEngine.run_daily_faculty_performance_job(db)
            logger.info(f"[DAILY_FACULTY_INTELLIGENCE] job_completed date={today_str} dispatched={res.get('dispatched', 0)} skipped={res.get('skipped', 0)}")
        except Exception as e:
            logger.error(f"[SCHEDULER] Error in daily_faculty_performance_job: {e}", exc_info=True)
            try:
                from backend.services.automatic_notification_engine import AutomaticNotificationEngine
                AutomaticNotificationEngine.emit_admin_system_alert(
                    db=db,
                    alert_title="Daily Faculty Performance Job Failed",
                    alert_message="The automated 10:00 AM IST Faculty notification job encountered an unhandled exception.",
                    error_details=str(e)
                )
            except Exception:
                pass
        finally:
            db.close()
    await asyncio.to_thread(_run)

@with_global_lock('daily_hod_performance_job', timeout_minutes=15)
async def daily_hod_performance_job():
    """Scheduled daily at 10:05 AM IST: Department HOD summary digest (non-blocking worker thread)."""
    logger.info("[SCHEDULER] 10:05 AM IST: Executing Daily HOD Performance Job...")
    def _run():
        db = SessionLocal()
        try:
            from backend.services.automatic_notification_engine import AutomaticNotificationEngine
            res = AutomaticNotificationEngine.run_daily_hod_performance_job(db)
            logger.info(f"[SCHEDULER] Daily HOD Performance Job complete: {res}")
        except Exception as e:
            logger.error(f"[SCHEDULER] Error in daily_hod_performance_job: {e}")
        finally:
            db.close()
    await asyncio.to_thread(_run)

@with_global_lock('daily_principal_executive_job', timeout_minutes=15)
async def daily_principal_executive_job():
    """Scheduled daily at 10:10 AM IST: Principal Executive summary digest (non-blocking worker thread)."""
    logger.info("[SCHEDULER] 10:10 AM IST: Executing Daily Principal Executive Job...")
    def _run():
        db = SessionLocal()
        try:
            from backend.services.automatic_notification_engine import AutomaticNotificationEngine
            res = AutomaticNotificationEngine.run_daily_principal_executive_job(db)
            logger.info(f"[SCHEDULER] Daily Principal Executive Job complete: {res}")
        except Exception as e:
            logger.error(f"[SCHEDULER] Error in daily_principal_executive_job: {e}")
        finally:
            db.close()
    await asyncio.to_thread(_run)

@with_global_lock('daily_admin_executive_job', timeout_minutes=15)
async def daily_admin_executive_job():
    """Scheduled daily at 10:15 AM IST: Admin / Super Admin / Management Yesterday-vs-Today Student Report."""
    logger.info("[SCHEDULER] 10:15 AM IST: Executing Daily Admin Executive Job...")
    def _run():
        db = SessionLocal()
        try:
            from backend.services.automatic_notification_engine import AutomaticNotificationEngine
            res = AutomaticNotificationEngine.run_daily_admin_executive_job(db)
            logger.info(f"[SCHEDULER] Daily Admin Executive Job complete: {res}")
        except Exception as e:
            logger.error(f"[SCHEDULER] Error in daily_admin_executive_job: {e}")
        finally:
            db.close()
    await asyncio.to_thread(_run)

@with_global_lock('sunday_2150_virtual_recheck_job', timeout_minutes=120)
async def sunday_2150_virtual_recheck_job():
    """
    Scheduled for Sunday 09:50 PM IST: Full re-verification sweep of all 301 students for both live & virtual practice submissions before final lock.
    """
    logger.info("[SCHEDULER] Sunday 09:50 PM IST: Executing Pre-Final 9:50 PM Full Verification Sweep...")
    db = SessionLocal()
    try:
        res = sunday_autopilot.phase_7_virtual_sync_2200(db)
        logger.info(f"[SCHEDULER] Sunday 09:50 PM Full Verification Sweep completed: {res}")
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in sunday_2150_virtual_recheck_job: {e}", exc_info=True)
    finally:
        db.close()


@with_global_lock('sunday_2155_auto_recovery_job', timeout_minutes=120)
async def sunday_2155_auto_recovery_job():
    """
    Scheduled for Sunday 09:55 PM IST: Auto Recovery with exponential backoff and re-verification of transiently failed student records.
    """
    logger.info("[SCHEDULER] Sunday 09:55 PM IST: Executing 09:55 PM Auto Recovery & Re-Verification...")
    db = SessionLocal()
    try:
        res = sunday_autopilot.phase_7b_auto_recovery(db=db)
        logger.info(f"[SCHEDULER] Sunday 09:55 PM Auto Recovery completed: {res}")
        return res
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in sunday_2155_auto_recovery_job: {e}", exc_info=True)
    finally:
        db.close()


@with_global_lock('sunday_2157_lock_gate_job', timeout_minutes=120)  # type: ignore
async def sunday_2157_lock_gate_job():
    """
    Scheduled for Sunday 09:57 PM IST: Authoritative Final Lock Readiness Gate Evaluation.
    Evaluates 301/301 verification, 0 missing, 0 duplicates, 0 pending. If any fail, transitions state to LOCK_BLOCKED.
    """
    logger.info("[SCHEDULER] Sunday 09:57 PM IST: Executing 09:57 PM Authoritative Final Lock Readiness Gate Check...")
    db = SessionLocal()
    try:
        gate_res = sunday_autopilot.evaluate_final_lock_readiness_gate(db=db)  # type: ignore
        logger.info(f"[SCHEDULER] Sunday 09:57 PM Lock Gate Result: {gate_res}")
        return gate_res
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in sunday_2157_lock_gate_job: {e}", exc_info=True)
    finally:
        db.close()


@with_global_lock('sunday_2200_virtual_contest_job', timeout_minutes=120)
async def sunday_2200_virtual_contest_job():  # type: ignore
    """
    Scheduled for Sunday 10:00 PM IST: Final Lock Guarded Execution.
    Verifies 09:57 PM ALLOW_LOCK gate passed. If passed, transitions state to FINALIZED and freezes immutable snapshot.
    If gate failed, remains LOCK_BLOCKED and refuses to finalize.
    """  # type: ignore
    logger.info("[SCHEDULER] Sunday 10:00 PM IST: Executing Finalization Safety Check...")
    db = SessionLocal()
    try:
        gate_res = sunday_autopilot.evaluate_final_lock_readiness_gate(db=db)  # type: ignore
        if not gate_res.get("allow_lock", False):
            logger.error(f"[SCHEDULER_LOCK_BLOCKED] 10:00 PM Finalization Guard blocked: Lock Gate failed. Details: {gate_res}")
            return {"success": False, "status": "LOCK_BLOCKED", "reason": "10:00 PM Finalization Guard blocked by Lock Gate failure.", "gate": gate_res}
        
        res_fin = sunday_autopilot.phase_4_finalization_and_reconciliation(db=db)  # type: ignore
        try:
            from backend.services.auto_code_sync_service import auto_sync_missing_contest_codes
            await asyncio.to_thread(auto_sync_missing_contest_codes, 2, 8)
        except Exception as _cs_err:
            logger.warning(f"[SCHEDULER] Sunday 10:00 PM code sync note: {_cs_err}")
        logger.info(f"[SCHEDULER] Sunday 10:00 PM Virtual Finalization Completed: {res_fin}")
        return {"success": True, "gate": gate_res, "finalization": res_fin}
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in sunday_2200_virtual_contest_job: {e}", exc_info=True)
    finally:
        db.close()


@with_global_lock('sunday_2205_rollover_job', timeout_minutes=120)
async def sunday_2205_rollover_job():
    """
    Scheduled for Sunday 10:05 PM IST: Automatic Rollover to the Next Weekly Contest.
    Verifies the current session is FINALIZED before activating the next one. If current session is LOCK_BLOCKED, rollover is strictly blocked.
    Contest number is calculated dynamically by discover_contest_metadata() — never hardcoded.
    """
    logger.info("[SCHEDULER] Sunday 10:05 PM IST: Executing Automatic Contest Rollover Safety Check & Next Session Preparation...")
    db = SessionLocal()
    try:
        res = sunday_autopilot.phase_8_prepare_next_contest(db=db)
        logger.info(f"[SCHEDULER] Sunday 10:05 PM Rollover Completed: {res}")
        return res
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in sunday_2205_rollover_job: {e}", exc_info=True)
    finally:
        db.close()

@with_global_lock('saturday_biweekly_live_job', timeout_minutes=10)
async def saturday_biweekly_live_monitoring_job():
    """
    Runs every 10 minutes on Saturday 08:00 PM - 09:30 PM IST on Biweekly Contest nights.
    Marks the Biweekly session LIVE and performs incremental GraphQL submission scans
    only when ENABLE_AUTO_BIWEEKLY_CONTEST is enabled and today is a Biweekly Saturday.
    """
    db = SessionLocal()
    try:
        if get_setting_value(db, "ENABLE_AUTO_BIWEEKLY_CONTEST", "true") not in ("true", "1"):
            return
        from backend.services.contest_discovery import (
            get_current_ist_datetime,
            is_biweekly_contest_saturday,
            discover_biweekly_contest_metadata,
        )
        from backend.services.official_contest_ranking_service import OfficialContestRankingService
        from backend.models import WeeklySession

        now_ist = get_current_ist_datetime()
        if not is_biweekly_contest_saturday(now_ist.date()):
            return
        hm = now_ist.strftime("%H:%M")
        if hm < "20:00" or hm > "21:35":
            return

        meta = discover_biweekly_contest_metadata(target_date=now_ist.date(), allow_live_network=True)
        c_id = meta["contest_id"]
        c_name = meta["contest_name"]
        session = db.query(WeeklySession).filter(WeeklySession.contest_id == c_id).first()
        if not session:
            session = WeeklySession(
                academic_year="2026-27",
                week_number=now_ist.isocalendar()[1],
                session_code=meta["session_code"],
                session_date=meta["session_date"],
                contest_id=c_id,
                contest_name=c_name,
                start_time="20:00",
                end_time="21:30",
                status="LIVE",
            )
            db.add(session)
            db.commit()
            db.refresh(session)
        elif session.status not in ("LIVE", "FINALIZED", "COMPLETED"):
            setattr(session, "status", "LIVE")
            db.commit()

        logger.info(f"[SCHEDULER] Biweekly LIVE monitor scanning {c_name} (Session {session.id})...")
        await OfficialContestRankingService.scan_and_sync_contest(
            session_id=int(session.id), db=db, force_live=True
        )
        # Re-mark LIVE while inside the 20:00-21:30 window so finalization occurs at 21:35
        if hm < "21:30":
            setattr(session, "status", "LIVE")
            setattr(session, "finalized", False)
            db.commit()
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in saturday_biweekly_live_monitoring_job: {e}", exc_info=True)
    finally:
        db.close()


@with_global_lock('saturday_2135_biweekly_contest_job', timeout_minutes=60)
async def saturday_2135_biweekly_contest_job():
    """
    Scheduled for Saturday 09:35 PM IST (Biweekly Contest night):
    Runs only on official Biweekly Contest Saturdays (every 14 days anchored on 2026-08-29).
    Scans LeetCode submissions + contest history to populate WeeklyPublicResult and finalizes the session.
    """
    db = SessionLocal()
    try:
        if get_setting_value(db, "ENABLE_AUTO_BIWEEKLY_CONTEST", "true") not in ("true", "1"):
            logger.info("[SCHEDULER] Saturday Biweekly Contest skipped (ENABLE_AUTO_BIWEEKLY_CONTEST toggled OFF).")
            return
        from backend.services.contest_discovery import (
            get_current_ist_datetime,
            is_biweekly_contest_saturday,
            discover_biweekly_contest_metadata,
        )
        from backend.services.official_contest_ranking_service import OfficialContestRankingService
        from backend.models import WeeklySession

        now_ist = get_current_ist_datetime()
        if not is_biweekly_contest_saturday(now_ist.date()):
            logger.info(f"[SCHEDULER] {now_ist.date()} is not an official Biweekly Contest Saturday. Skipping.")
            return {"status": "skipped", "reason": "not_biweekly_saturday"}

        logger.info("[SCHEDULER] Saturday 09:35 PM IST: Executing Biweekly Contest Live Sync & Finalization...")
        meta = discover_biweekly_contest_metadata(target_date=now_ist.date(), allow_live_network=True)
        s_date = meta["session_date"]
        c_id = meta["contest_id"]
        c_name = meta["contest_name"]
        
        session = db.query(WeeklySession).filter(WeeklySession.contest_id == c_id).first()
        if not session:
            session = WeeklySession(
                academic_year="2026-27",
                week_number=now_ist.isocalendar()[1],
                session_code=meta["session_code"],
                session_date=s_date,
                contest_id=c_id,
                contest_name=c_name,
                start_time="20:00",
                end_time="21:30",
                status="FINALIZING"
            )
            db.add(session)
            db.commit()
            db.refresh(session)
        
        scan_res = await OfficialContestRankingService.scan_and_sync_contest(
            session_id=int(session.id), db=db, force_live=True
        )
        setattr(session, "status", "FINALIZED")
        setattr(session, "finalized", True)
        setattr(session, "finalized_at", datetime.datetime.now(datetime.timezone.utc))
        db.commit()

        try:
            from backend.services.auto_code_sync_service import sync_contest_submission_codes_for_session
            code_res = await asyncio.to_thread(sync_contest_submission_codes_for_session, int(session.id), None, 8)
            logger.info(f"[SCHEDULER] Saturday Biweekly verbatim code sync: {code_res}")
        except Exception as _bi_code_err:
            logger.warning(f"[SCHEDULER] Saturday Biweekly code sync note: {_bi_code_err}")

        from backend.services.live_sync_service import start_full_sync_job
        sync_res = start_full_sync_job(db, triggered_by="saturday_biweekly_scheduler")
        
        logger.info(f"[SCHEDULER] Saturday Biweekly Contest Job completed successfully for {c_name} (matched={scan_res.get('total_matched', 0)})")
        return {"status": "success", "contest": c_name, "scan": scan_res, "sync": sync_res}
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in saturday_2135_biweekly_contest_job: {e}", exc_info=True)
    finally:
        db.close()


async def daily_auto_refresh_job():
    """
    Scheduled daily: Auto-syncs live LeetCode stats for all active students.
    """
    db = SessionLocal()
    try:
        if get_setting_value(db, "ENABLE_DAILY_SOLVE_SYNC", "true") not in ("true", "1"):
            logger.info("[SCHEDULER] Daily Student Solve Sync skipped (ENABLE_DAILY_SOLVE_SYNC toggled OFF).")
            return
        logger.info("Executing Scheduled Job: Daily Live Stats Sync with LeetCode...")
        start_full_sync_job(db, triggered_by="scheduler_daily_refresh")
        logger.info("Daily Live Stats Sync triggered successfully.")
    except Exception as e:
        logger.error(f"Error in daily_auto_refresh_job: {e}")
    finally:
        db.close()

@with_global_lock('daily_db_cleanup_job', timeout_minutes=15)
async def daily_db_cleanup_job():
    """
    Scheduled daily at 03:00 AM IST:
    Cleans up old logs and notifications older than retention days, and prunes expired snapshots.
    Compatible across SQLite and PostgreSQL.
    """
    logger.info("[SCHEDULER] 03:00 AM IST: Executing Database Cleanup & Backup Pruning Job...")
    db = SessionLocal()
    try:
        retention_days_str = get_setting_value(db, "BACKUP_RETENTION", "14")
        try:
            retention_days = int(retention_days_str)
        except ValueError:
            retention_days = 14

        cutoff = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=retention_days)
        cutoff_iso = cutoff.isoformat()

        table_date_cols = [
            ("notification_records", "created_at"),
            ("email_queue_items", "created_at"),
            ("submission_log", "created_at"),
            ("scheduled_job_executions", "scheduled_at"),
            ("admin_audit_logs", "event_timestamp"),
            ("email_deliveries", "sent_at"),
            ("audit_logs", "created_at")
        ]

        total_deleted = 0
        from sqlalchemy import text
        for tbl, col in table_date_cols:
            try:
                res = db.execute(
                    text(f"DELETE FROM {tbl} WHERE {col} < :cutoff"),
                    {"cutoff": cutoff_iso}
                )
                total_deleted += res.rowcount or 0
            except Exception as ex:
                logger.debug(f"[SCHEDULER] Cleanup query for {tbl} note: {ex}")
        db.commit()
        logger.info(f"[SCHEDULER] Database log cleanup complete. Deleted ~{total_deleted} old records exceeding {retention_days} days.")

        # Automated Snapshot & Backup Pruning
        auto_prune = get_setting_value(db, "AUTO_PRUNE_BACKUPS", "true") in ("true", "1")
        if auto_prune:
            from backend.backup_manager import BACKUP_DIR
            if os.path.exists(BACKUP_DIR):
                prune_cutoff_ts = (datetime.datetime.now() - datetime.timedelta(days=retention_days)).timestamp()
                pruned_count = 0
                for fname in os.listdir(BACKUP_DIR):
                    fpath = os.path.join(BACKUP_DIR, fname)
                    if os.path.isfile(fpath) and os.path.getmtime(fpath) < prune_cutoff_ts:
                        try:
                            os.remove(fpath)
                            pruned_count += 1
                        except Exception as rm_err:
                            logger.warning(f"[SCHEDULER] Could not prune old backup {fname}: {rm_err}")
                if pruned_count > 0:
                    logger.info(f"[SCHEDULER] Pruned {pruned_count} old backup file(s) exceeding {retention_days} days retention.")
    except Exception as e:
        db.rollback()
        logger.error(f"[SCHEDULER] Error in daily_db_cleanup_job: {e}")
    finally:
        db.close()


async def weekly_brevo_keepalive_job():
    """
    Scheduled weekly to ping GET /v3/account on all configured Brevo API keys.
    Uses zero email credits and prevents Brevo's 90-day inactivity key deactivation.
    """
    try:
        from backend.services.email_service import keep_alive_brevo_keys
        summary = await asyncio.to_thread(keep_alive_brevo_keys)
        logger.info(f"[SCHEDULER] Brevo API keep-alive complete: checked {summary.get('checked', 0)} key(s).")
    except Exception as e:
        logger.warning(f"[SCHEDULER] Brevo API keep-alive error: {e}")


last_public_run_time = None
last_virtual_run_time = None

def get_scheduler_health():
    """Returns Asia/Kolkata timezone scheduler health status and next/last run timestamps."""
    next_pub, next_vir = None, None
    if scheduler.running:
        for j in scheduler.get_jobs():
            if j.id in ('sunday_auto_email_945', 'sunday_auto_email_0950') and j.next_run_time:
                next_pub = j.next_run_time.strftime("%Y-%m-%d %H:%M:%S IST")
            elif j.id == 'sunday_virtual_contest_2200' and j.next_run_time:
                next_vir = j.next_run_time.strftime("%Y-%m-%d %H:%M:%S IST")

    return {
        "timezone": "Asia/Kolkata",
        "scheduler_status": "RUNNING" if scheduler.running else "SCHEDULED",
        "next_public_run": next_pub or "Sunday 09:50:00 IST",
        "next_virtual_run": next_vir or "Sunday 22:00:00 IST",
        "last_public_run": last_public_run_time.strftime("%Y-%m-%d %H:%M:%S IST") if last_public_run_time else None,
        "last_virtual_run": last_virtual_run_time.strftime("%Y-%m-%d %H:%M:%S IST") if last_virtual_run_time else None
    }


async def sunday_1000_report_job():
    logger.info("[SCHEDULER] Sunday 10:00 AM IST: Archiving Official Weekly Report (email disabled — sent at 09:50 AM IST)...")
    try:
        from backend.services.sunday_lifecycle import SundayLifecycle
        lifecycle = SundayLifecycle(db_session_factory=SessionLocal, scheduler=scheduler)
        contest = await lifecycle.discover_current_weekly()
        await lifecycle.generate_sunday_report(contest, send_email=False)
        logger.info("[SCHEDULER] Sunday 10:00 AM Report archive completed.")
    except Exception as e:
        logger.error(f"[SCHEDULER] Sunday 10:00 AM Report generation error: {e}")

async def contest_discovery_job():
    try:
        from backend.services.sunday_lifecycle import SundayLifecycle
        lifecycle = SundayLifecycle(db_session_factory=SessionLocal, scheduler=scheduler)
        await lifecycle.discover_current_weekly()
    except Exception as e:
        logger.debug(f"[SCHEDULER] Contest discovery check error: {e}")

@with_global_lock('hourly_verification_job', timeout_minutes=30)
async def hourly_verification_job():
    try:
        from backend.services.sunday_lifecycle import SundayLifecycle
        lifecycle = SundayLifecycle(db_session_factory=SessionLocal, scheduler=scheduler)
        contest = await lifecycle.discover_current_weekly()
        await lifecycle.collect_and_classify_participants(contest)
        from backend.services.auto_code_sync_service import auto_sync_missing_contest_codes
        await asyncio.to_thread(auto_sync_missing_contest_codes, 1, 6)
    except Exception as e:
        logger.debug(f"[SCHEDULER] Hourly verification error: {e}")

async def daily_rating_update_job():
    logger.info("[SCHEDULER] 02:00 AM IST: Running daily rating updater...")
    def _run():
        db = SessionLocal()
        try:
            start_full_sync_job(db, triggered_by="scheduler_rating_updater")
        except Exception as e:
            logger.error(f"[SCHEDULER] Daily rating update error: {e}")
        finally:
            db.close()
    await asyncio.to_thread(_run)

@with_global_lock('notification_outbox_worker', timeout_minutes=5)
async def notification_outbox_worker_job():
    """Drain pending notification deliveries and retry transient provider failures without blocking event loop."""
    def _run():
        db = SessionLocal()
        try:
            from backend.services.notification_outbox_worker import NotificationOutboxWorker
            result = NotificationOutboxWorker.process_outbox_queue(db, limit=50)
            if result.get("processed") or result.get("failed"):
                logger.info(
                    "[NOTIFICATION_OUTBOX] processed=%s success=%s failed=%s",
                    result.get("processed", 0),
                    result.get("success", 0),
                    result.get("failed", 0),
                )
        except Exception as e:
            logger.error(f"[SCHEDULER] Notification outbox worker error: {e}", exc_info=True)
        finally:
            db.close()
    await asyncio.to_thread(_run)

@with_global_lock('tracker_dual_sync_morning', timeout_minutes=30)
async def tracker_dual_sync_morning():
    """Sunday 10:00 AM IST: Concurrent contest scrape with zero long-held DB write locks."""
    logger.info("[TRACKER] Dual-Sync Job 1: Sunday 10:00 AM IST — Official Contest Batch Scrape starting...")
    try:
        from backend.leetcode_tracker import (
            fetch_leetcode_contest_and_submissions,
            classify_student_contest_performance,
        )
        from backend.models import Student, WeeklySession, WeeklyPublicResult
        from backend.database import commit_with_retry

        def _snapshot():
            db = SessionLocal()
            try:
                from backend.constants import get_test_student_exclusion_clauses
                rows = []
                for s in db.query(Student).filter(
                    (Student.is_active == True) | (Student.is_active.is_(None)),
                    *get_test_student_exclusion_clauses(Student),
                ).all():
                    rows.append((
                        s.id,
                        s.username,
                        s.reg_no,
                        s.name,
                        s.department.name if s.department else "CSE-CS",
                        s.year_level or "III Year",
                    ))
                sess = db.query(WeeklySession).filter(~WeeklySession.contest_name.ilike("%test%")).order_by(WeeklySession.id.desc()).first()
                return rows, (sess.id if sess else None), (sess.contest_name if sess else "Weekly Contest")
            finally:
                db.close()

        student_snapshots, session_id, contest_name = await asyncio.to_thread(_snapshot)

        sem = asyncio.Semaphore(6)
        absent_without_user = sum(1 for row in student_snapshots if not row[1])

        async def _fetch_one(row):
            sid, uname, reg_no, name, dept_name, year_level = row
            if not uname:
                return None
            async with sem:
                try:
                    gql = await fetch_leetcode_contest_and_submissions(uname)
                    res = classify_student_contest_performance(gql, contest_name)
                    return (sid, reg_no, name, dept_name, year_level, res)
                except Exception as se:
                    logger.warning(f"[TRACKER] Student {reg_no} sync error: {se}")
                    return (sid, reg_no, name, dept_name, year_level, None)

        fetched_items = await asyncio.gather(*[_fetch_one(r) for r in student_snapshots], return_exceptions=True)

        def _persist():
            db = SessionLocal()
            official_cnt, virtual_cnt, absent_cnt = 0, 0, absent_without_user
            try:
                existing_map = (
                    {
                        rec.student_id: rec
                        for rec in db.query(WeeklyPublicResult).filter(WeeklyPublicResult.session_id == session_id).all()
                    }
                    if session_id else {}
                )
                pending = 0
                for item in fetched_items:
                    if isinstance(item, Exception) or not item:
                        continue
                    sid, reg_no, name, dept_name, year_level, res = item
                    if not res:
                        absent_cnt += 1
                        continue
                    if session_id:
                        rec = existing_map.get(sid)
                        if not rec:
                            rec = WeeklyPublicResult(
                                session_id=session_id,
                                student_id=sid,
                                reg_no=reg_no,
                                name=name,
                                dept=dept_name,
                                year=year_level,
                            )
                            db.add(rec)
                            existing_map[sid] = rec
                        rec.participation_status = res["attendance_status"]
                        rec.total_contest_solved = res["solved_count"]
                        rec.q1, rec.q2, rec.q3, rec.q4 = res["q1"], res["q2"], res["q3"], res["q4"]
                        pending += 1
                    if res["badge_type"] == "GREEN":
                        official_cnt += 1
                    elif res["badge_type"] == "YELLOW":
                        virtual_cnt += 1
                    else:
                        absent_cnt += 1
                    if pending >= 25:
                        commit_with_retry(db)
                        pending = 0
                if session_id:
                    sess_obj = db.query(WeeklySession).filter(WeeklySession.id == session_id).first()
                    if sess_obj:
                        sess_obj.official_participants = official_cnt
                        sess_obj.virtual_participants = virtual_cnt
                        sess_obj.not_participated = absent_cnt
                commit_with_retry(db)
                logger.info(f"[TRACKER] Dual-Sync Morning complete: Official={official_cnt}, Virtual={virtual_cnt}, Absent={absent_cnt}")
            finally:
                db.close()

        await asyncio.to_thread(_persist)
    except Exception as e:
        logger.error(f"[TRACKER] Dual-Sync Morning Job error: {e}")

@with_global_lock('tracker_dual_sync_evening', timeout_minutes=30)
async def tracker_dual_sync_evening():
    """Sunday 10:00 PM IST: Concurrent virtual contest delta scan with short chunked commits."""
    logger.info("[TRACKER] Dual-Sync Job 2: Sunday 10:00 PM IST — Virtual Consolidation starting...")
    try:
        from backend.leetcode_tracker import (
            fetch_leetcode_contest_and_submissions,
            classify_student_contest_performance,
        )
        from backend.models import Student, WeeklySession, WeeklyPublicResult
        from backend.database import commit_with_retry

        def _snapshot():
            db = SessionLocal()
            try:
                from backend.constants import get_test_student_exclusion_clauses
                rows = [
                    (s.id, s.username, s.reg_no)
                    for s in db.query(Student.id, Student.username, Student.reg_no).filter(
                        (Student.is_active == True) | (Student.is_active.is_(None)),
                        *get_test_student_exclusion_clauses(Student),
                    ).all()
                    if s.username
                ]
                sess = db.query(WeeklySession).filter(~WeeklySession.contest_name.ilike("%test%")).order_by(WeeklySession.id.desc()).first()
                return rows, (sess.id if sess else None), (sess.contest_name if sess else "Weekly Contest")
            finally:
                db.close()

        student_snapshots, session_id, contest_name = await asyncio.to_thread(_snapshot)

        sem = asyncio.Semaphore(6)

        async def _fetch_one(sid: int, uname: str, reg_no: str):
            async with sem:
                try:
                    gql = await fetch_leetcode_contest_and_submissions(uname)
                    res = classify_student_contest_performance(gql, contest_name)
                    return (sid, reg_no, res)
                except Exception as se:
                    logger.warning(f"[TRACKER] Evening delta student {reg_no} error: {se}")
                    return None

        fetched_items = await asyncio.gather(*[_fetch_one(sid, u, rn) for sid, u, rn in student_snapshots], return_exceptions=True)

        def _persist():
            db = SessionLocal()
            virtual_updated = 0
            try:
                existing_map = (
                    {
                        rec.student_id: rec
                        for rec in db.query(WeeklyPublicResult).filter(WeeklyPublicResult.session_id == session_id).all()
                    }
                    if session_id else {}
                )
                pending = 0
                for item in fetched_items:
                    if isinstance(item, Exception) or not item:
                        continue
                    sid, _reg_no, res = item
                    if session_id and res["badge_type"] == "YELLOW":
                        rec = existing_map.get(sid)
                        if rec and rec.participation_status != "OFFICIAL_ATTENDED":
                            rec.participation_status = "VIRTUAL_ATTENDED"
                            rec.total_contest_solved = res["solved_count"]
                            rec.q1, rec.q2, rec.q3, rec.q4 = res["q1"], res["q2"], res["q3"], res["q4"]
                            virtual_updated += 1
                            pending += 1
                    if pending >= 25:
                        commit_with_retry(db)
                        pending = 0
                if session_id:
                    sess_obj = db.query(WeeklySession).filter(WeeklySession.id == session_id).first()
                    if sess_obj:
                        sess_obj.status = "FINALIZED"
                        sess_obj.virtual_participants = (sess_obj.virtual_participants or 0) + virtual_updated
                commit_with_retry(db)
                logger.info(f"[TRACKER] Dual-Sync Evening complete: Virtual delta updates={virtual_updated}")
            finally:
                db.close()

        await asyncio.to_thread(_persist)
    except Exception as e:
        logger.error(f"[TRACKER] Dual-Sync Evening Job error: {e}")

from backend.services.submission_poller import run_submission_sweep

@with_global_lock('submission_sweep_job', timeout_minutes=30)
async def submission_sweep_job():
    """
    Submission sweep to fetch recent AC submissions for all active students.
    """
    logger.info("[SCHEDULER] Running submission sweep for contest tracking.")
    try:
        await run_submission_sweep()
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in submission_sweep_job: {e}", exc_info=True)


async def friday_0400_rating_rank_sync_job():
    """
    Scheduled for every Friday at 04:00 AM IST (Asia/Kolkata):
    Fast, concurrent official LeetCode contest rating, rank, and solved metrics sync for all students.
    Immediately updates Student.stats, WeeklyPublicResult, recalculates college badges,
    clears all backend & Redis caches, and broadcasts refresh to all frontend pages.
    """
    logger.info("[SCHEDULER] Friday 04:00 AM IST: Fast Official Contest Rating & Solves Sync STARTING...")
    try:
        from backend.services.friday_rating_sync_service import run_friday_rating_sync
        res = await run_friday_rating_sync()
        logger.info(f"[SCHEDULER] Friday 04:00 AM Official Rating & Solves Sync COMPLETED: {res}")
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in friday_0400_rating_rank_sync_job: {e}", exc_info=True)


@with_global_lock('friday_0500_official_rating_sync_job', timeout_minutes=45)
async def friday_0500_official_rating_sync_job():
    """
    Scheduled for every Friday at 05:00 AM IST (Asia/Kolkata):
    Fetches official LeetCode contest rating & ranking history for all active students,
    updates Student.stats, WeeklyPublicResult, recalculates college-wide leaderboards/badges,
    clears all Redis/RAM caches, and broadcasts WebSocket refresh events to all frontend pages.
    """
    logger.info("[SCHEDULER] Friday 05:00 AM IST: Official LeetCode Rating & Global Rerank Sync STARTING...")
    try:
        from backend.services.friday_rating_sync_service import run_friday_rating_sync
        await run_friday_rating_sync()
        logger.info("[SCHEDULER] Friday 05:00 AM Official Rating Sync COMPLETED successfully.")
    except Exception as e:
        logger.error(f"[SCHEDULER] Error in friday_0500_official_rating_sync_job: {e}", exc_info=True)


@with_global_lock('friday_weekly_window_polling_job', timeout_minutes=30)
async def friday_weekly_window_polling_job():
    """Friday Reporting Window (every 30 mins): offloaded off the event loop."""
    logger.info("[SCHEDULER] Friday Window Polling Tick: Checking contest finalization...")
    if not FRIDAY_PIPELINE_AVAILABLE:
        logger.error("[SCHEDULER] friday_weekly_pipeline not available.")
        return
    def _run():
        db = SessionLocal()
        try:
            result = run_friday_weekly_pipeline(db=db, force=False)  # type: ignore
            report_status = result.get("report_status", "UNKNOWN")
            period = result.get("period_id", "UNKNOWN")
            logger.info(f"[SCHEDULER] Friday Window Polling Tick: status={report_status}, period={period}")
        except Exception as e:
            logger.error(f"[SCHEDULER] Friday Window Polling Tick error: {e}", exc_info=True)
        finally:
            db.close()
    await asyncio.to_thread(_run)


@with_global_lock('friday_weekly_report_job', timeout_minutes=60)
async def friday_weekly_report_job():
    """Scheduled for every Friday: offloaded off the event loop."""
    logger.info("[SCHEDULER] Friday 23:30 IST: Friday Weekly Intelligence Pipeline STARTING...")
    if not FRIDAY_PIPELINE_AVAILABLE:
        logger.error("[SCHEDULER] friday_weekly_pipeline not available. Check import errors.")
        return
    def _run():
        db = SessionLocal()
        try:
            result = run_friday_weekly_pipeline(db=db, force=False)  # type: ignore
            success = result.get("success", False)
            period = result.get("period_id", "UNKNOWN")
            contest = result.get("contest_label", "UNKNOWN")
            if success:
                logger.info(
                    f"[SCHEDULER] Friday Pipeline COMPLETE: period={period}, contest={contest}, "
                    f"excel={result.get('stages', {}).get('qa', {}).get('excel', {}).get('ok')}, "
                    f"pdf={result.get('stages', {}).get('qa', {}).get('pdf', {}).get('ok')}"
                )
            else:
                logger.error(
                    f"[SCHEDULER] Friday Pipeline FAILED: period={period}, error={result.get('error', 'Unknown')}"
                )
        except Exception as e:
            logger.error(f"[SCHEDULER] friday_weekly_report_job unhandled error: {e}", exc_info=True)
        finally:
            db.close()
    await asyncio.to_thread(_run)


@with_global_lock('friday_weekly_retry_job', timeout_minutes=60)
async def friday_weekly_retry_job():
    """Scheduled for every Saturday at 02:00 IST: offloaded off the event loop."""
    logger.info("[SCHEDULER] Saturday 02:00 IST: Friday Pipeline Safety Retry STARTING...")
    if not FRIDAY_PIPELINE_AVAILABLE:
        logger.warning("[SCHEDULER] friday_weekly_pipeline unavailable — retry skipped.")
        return
    def _run():
        db = SessionLocal()
        try:
            from backend.models import ReportCache
            today = datetime.date.today()
            data_version = today.isoformat()
            existing_ready = db.query(ReportCache).filter(
                ReportCache.report_type == "WEEKLY_INTELLIGENCE",
                ReportCache.status == "READY",
                ReportCache.data_version == data_version,
            ).first()  # type: ignore
            if existing_ready:
                logger.info(
                    f"[SCHEDULER] Saturday retry: READY report already exists for data_version={data_version}, "
                    f"cache_id={existing_ready.id}. Skipping re-generation."
                )
                return
            logger.info(f"[SCHEDULER] Saturday retry: No READY report for {data_version}. Running pipeline...")
            result = run_friday_weekly_pipeline(db=db)  # type: ignore
            logger.info(f"[SCHEDULER] Saturday retry result: success={result.get('success')}, period={result.get('period_id')}")
        except Exception as e:
            logger.error(f"[SCHEDULER] friday_weekly_retry_job error: {e}", exc_info=True)
        finally:
            db.close()
    await asyncio.to_thread(_run)


_scheduler_lockfile = None

def start_scheduler():
    """
    Starts the APScheduler cron jobs under Asia/Kolkata IST timezone.
    Uses an OS-level file lock to ensure only ONE worker process starts the scheduler,
    preventing duplicate cron jobs and memory exhaustion when running multiple Uvicorn/Gunicorn workers.
    """
    import os
    import sys
    
    global _scheduler_lockfile
    try:
        if sys.platform == 'win32':
            import msvcrt
            lockfile = open('scheduler.lock', 'w')
            msvcrt.locking(lockfile.fileno(), msvcrt.LK_NBLCK, 1)
            _scheduler_lockfile = lockfile
        else:
            import fcntl
            lockfile = open('scheduler.lock', 'w')
            fcntl.flock(lockfile.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            _scheduler_lockfile = lockfile
    except (IOError, OSError):
        logger.info("[SCHEDULER] Another worker is already running the scheduler. Skipping start to prevent duplicate jobs.")
        return

    if scheduler.running:
        logger.info("APScheduler is already running. Skipping redundant start.")
        return

    # 0. Sunday 07:45 AM IST — 15-Minute Contest Start Push Reminder
    scheduler.add_job(
        sunday_0745_reminder_job,
        CronTrigger(day_of_week='sun', hour=7, minute=45, timezone=tz),
        id='sunday_0745_reminder',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # 1. Sunday 07:55 AM IST — Pre-Flight, Discovery & Roster Freeze
    scheduler.add_job(
        sunday_0755_init_job,
        CronTrigger(day_of_week='sun', hour=7, minute=55, timezone=tz),
        id='sunday_0755_init',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # 2. Sunday 08:00 AM IST — Baseline Snapshot & LIVE Mode Start
    scheduler.add_job(
        sunday_start_job,
        CronTrigger(day_of_week='sun', hour=8, minute=0, timezone=tz),
        id='sunday_start_snapshot',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # 3. Sunday 08:00–09:30 AM IST (Every 1 min) — Live Solves & Telemetry Monitoring
    scheduler.add_job(
        sunday_live_monitoring_job,
        IntervalTrigger(minutes=1, timezone=tz),
        id='sunday_live_telemetry_loop',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=120
    )

    # 4. Sunday 09:30 AM IST — Final Snapshot, 5-State Reconciliation & Data Lock
    scheduler.add_job(
        sunday_end_job,
        CronTrigger(day_of_week='sun', hour=9, minute=30, timezone=tz),
        id='sunday_end_snapshot',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # --- NEW FORENSIC POLLING PIPELINE ---
    
    # Sweep 1: Sunday 9:35 AM
    scheduler.add_job(
        submission_sweep_job,
        CronTrigger(day_of_week='sun', hour=9, minute=35, timezone=tz),
        id='sweep_sunday_0935',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )
    # Sweep 2: Sunday 2:00 PM
    scheduler.add_job(
        submission_sweep_job,
        CronTrigger(day_of_week='sun', hour=14, minute=0, timezone=tz),
        id='sweep_sunday_1400',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )
    # Sweep 3: Sunday 8:00 PM
    scheduler.add_job(
        submission_sweep_job,
        CronTrigger(day_of_week='sun', hour=20, minute=0, timezone=tz),
        id='sweep_sunday_2000',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )
    # Sweep 4: Monday 9:00 AM
    scheduler.add_job(
        submission_sweep_job,
        CronTrigger(day_of_week='mon', hour=9, minute=0, timezone=tz),
        id='sweep_monday_0900',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )
    # ------------------------------------

    # 5a. Saturday 08:00 PM - 09:30 PM IST — Biweekly Contest Live Monitor (every 10 mins)
    scheduler.add_job(
        saturday_biweekly_live_monitoring_job,
        CronTrigger(day_of_week='sat', hour='20-21', minute='*/10', timezone=tz),
        id='saturday_biweekly_live_monitor',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=600
    )

    # 5b. Saturday 09:35 PM IST — Biweekly Contest Live Sync & Report Finalization
    scheduler.add_job(
        saturday_2135_biweekly_contest_job,
        CronTrigger(day_of_week='sat', hour=21, minute=35, timezone=tz),
        id='saturday_2135_biweekly_contest',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # 5. Sunday 09:35 AM IST — Multi-Format Report Generation (Excel, PDF, Word, Depts)
    scheduler.add_job(
        sunday_0935_report_job,
        CronTrigger(day_of_week='sun', hour=9, minute=35, timezone=tz),
        id='sunday_0935_report',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )

    # 5.a Live Dashboard Start Job
    scheduler.add_job(
        live_dashboard_start_job,
        CronTrigger(day_of_week='sun', hour=8, minute=0, timezone=tz),
        id='live_dashboard_start',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )

    # 5.b Live Dashboard Stop Job
    scheduler.add_job(
        live_dashboard_stop_job,
        CronTrigger(day_of_week='sun', hour=9, minute=30, timezone=tz),
        id='live_dashboard_stop',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )

    # 5.c Daily Midnight Live Sync (Ensures 100% Accurate Growth Deltas for Today/7d/30d)
    scheduler.add_job(
        daily_auto_refresh_job,
        CronTrigger(hour=23, minute=50, timezone=tz),
        id='daily_midnight_sync',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )

    # 6. Sunday 09:50 AM IST — Role Push/In-App Summaries (email dispatch handled exclusively by scheduled_report_runner_wrapper at 09:50 AM IST)
    scheduler.add_job(
        sunday_0940_email_job,
        CronTrigger(day_of_week='sun', hour=9, minute=50, timezone=tz),
        id='sunday_0940_email',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )

    # 7a. Sunday 09:50 PM (21:50) IST — Pre-Final 9:50 PM Full Verification Sweep (Live + Virtual)
    scheduler.add_job(
        sunday_2150_virtual_recheck_job,
        CronTrigger(day_of_week='sun', hour=21, minute=50, timezone=tz),
        id='sunday_virtual_recheck_2150',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # 7b. Sunday 09:55 PM (21:55) IST — Auto Recovery & Re-Verification Sweep
    scheduler.add_job(
        sunday_2155_auto_recovery_job,
        CronTrigger(day_of_week='sun', hour=21, minute=55, timezone=tz),
        id='sunday_auto_recovery_2155',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # 7c. Sunday 09:57 PM (21:57) IST — Authoritative Final Lock Readiness Gate Evaluation
    scheduler.add_job(
        sunday_2157_lock_gate_job,
        CronTrigger(day_of_week='sun', hour=21, minute=57, timezone=tz),
        id='sunday_lock_gate_2157',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # 8a. Sunday 10:00 PM (22:00) IST — Final Lock Guarded Execution & Immutable Snapshot Freezing
    scheduler.add_job(
        sunday_2200_virtual_contest_job,
        CronTrigger(day_of_week='sun', hour=22, minute=0, timezone=tz),
        id='sunday_virtual_contest_2200',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # 8b. Sunday 10:05 PM (22:05) IST — Rollover Safety Check & Preparation for Contest 518
    scheduler.add_job(
        sunday_2205_rollover_job,
        CronTrigger(day_of_week='sun', hour=22, minute=5, timezone=tz),
        id='sunday_rollover_2205',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Startup recovery check in background
    try:
        asyncio.create_task(sunday_autopilot.resume_or_recover_on_startup())
    except Exception as _rec_err:
        logger.warning(f"[SCHEDULER] Startup recovery scheduling note: {_rec_err}")

    # Cron for Sunday 10:00 AM IST — Official Sunday Report Generation
    scheduler.add_job(
        sunday_1000_report_job,
        CronTrigger(day_of_week='sun', hour=10, minute=0, timezone=IST),
        id='sunday_report',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )

    # Job: Contest Discovery (Every 5 minutes)
    scheduler.add_job(
        contest_discovery_job,
        IntervalTrigger(minutes=5, timezone=IST),
        id='contest_discovery',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=300
    )

    # Job: Hourly Verification Worker
    scheduler.add_job(
        hourly_verification_job,
        IntervalTrigger(hours=1, timezone=IST),
        id='verification_worker',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Job: Daily Rating Updater (2:00 AM IST)
    scheduler.add_job(
        daily_rating_update_job,
        CronTrigger(hour=2, minute=0, timezone=IST),
        id='rating_updater',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Job: Transactional notification outbox drain and retry worker (every minute)
    scheduler.add_job(
        notification_outbox_worker_job,
        IntervalTrigger(minutes=1, timezone=IST),
        id='notification_outbox_worker',
        replace_existing=True,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=120
    )
    logger.info("[NOTIFICATION_OUTBOX] worker_registered interval=1m")

    # DAILY AUTOMATIC NOTIFICATION ENGINE JOBS (Asia/Kolkata IST) 
    # Job: Daily 10:00 AM IST Faculty Performance Analysis & Digest
    scheduler.add_job(
        daily_faculty_performance_job,
        CronTrigger(hour=10, minute=0, timezone=IST),
        id='daily_faculty_performance_1000',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )
    logger.info("[DAILY_FACULTY_INTELLIGENCE] job_registered time=10:00 Asia/Kolkata")

    # Job: Daily 10:05 AM IST HOD Department Performance Digest
    scheduler.add_job(
        daily_hod_performance_job,
        CronTrigger(hour=10, minute=5, timezone=IST),
        id='daily_hod_performance_1005',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Job: Daily 10:10 AM IST Principal Executive Digest
    scheduler.add_job(
        daily_principal_executive_job,
        CronTrigger(hour=10, minute=10, timezone=IST),
        id='daily_principal_executive_1010',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Job: Daily 10:15 AM IST Admin & Management Student Progress Digest (Yesterday vs Today)
    scheduler.add_job(
        daily_admin_executive_job,
        CronTrigger(hour=10, minute=15, timezone=IST),
        id='daily_admin_executive_1015',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # DUAL-SYNC TRACKER JOB 1: Sunday 10:00 AM IST — Official Contest Batch Scrape 
    scheduler.add_job(
        tracker_dual_sync_morning,
        CronTrigger(day_of_week='sun', hour=10, minute=0, second=0, timezone=IST),
        id='tracker_dual_sync_morning',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )

    # DUAL-SYNC TRACKER JOB 2: Sunday 10:00 PM IST — Virtual Contest Consolidation 
    scheduler.add_job(
        tracker_dual_sync_evening,
        CronTrigger(day_of_week='sun', hour=22, minute=0, second=0, timezone=IST),
        id='tracker_dual_sync_evening',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=1800
    )

    # ── FRIDAY WEEKLY INTELLIGENCE PIPELINE ─────────────────────────────────────
    # Thursday 23:30 IST — Pre-Friday LeetCode Rating & Rank Sync
    scheduler.add_job(
        friday_0400_rating_rank_sync_job,
        CronTrigger(day_of_week='thu', hour=23, minute=30, timezone=IST),
        id='thursday_2330_rating_rank_sync',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Friday 04:00 AM IST — Automatic LeetCode Contest Rating & Global Rank Sync
    scheduler.add_job(
        friday_0400_rating_rank_sync_job,
        CronTrigger(day_of_week='fri', hour=4, minute=0, timezone=IST),
        id='friday_0400_rating_rank_sync',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Friday 04:30 AM IST — Safety Polling if LeetCode results are slightly delayed
    scheduler.add_job(
        friday_0400_rating_rank_sync_job,
        CronTrigger(day_of_week='fri', hour=4, minute=30, timezone=IST),
        id='friday_0430_rating_rank_sync',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Friday 05:00 AM IST — Official LeetCode Contest Rating & Global Rerank Sync
    scheduler.add_job(
        friday_0500_official_rating_sync_job,
        CronTrigger(day_of_week='fri', hour=5, minute=0, timezone=IST),
        id='friday_0500_official_rating_sync',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Friday 05:30 AM IST — Post-rerank check
    scheduler.add_job(
        friday_0400_rating_rank_sync_job,
        CronTrigger(day_of_week='fri', hour=5, minute=30, timezone=IST),
        id='friday_0530_rating_rank_sync',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )


    # Friday 07:00 AM IST — Morning LeetCode Rating Sync Check
    scheduler.add_job(
        friday_0400_rating_rank_sync_job,
        CronTrigger(day_of_week='fri', hour=7, minute=0, timezone=IST),
        id='friday_0700_rating_rank_sync',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Friday 08:00 AM IST — Full LeetCode Rating & Contest Rank Sync for All Active Students
    scheduler.add_job(
        friday_0400_rating_rank_sync_job,
        CronTrigger(day_of_week='fri', hour=8, minute=0, timezone=IST),
        id='friday_0800_rating_rank_sync',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Friday Window Polling: Every 30 mins from 08:00 to 10:00 IST on Fridays
    scheduler.add_job(
        friday_weekly_window_polling_job,
        CronTrigger(day_of_week='fri', hour='8-10', minute='0,30', timezone=IST),
        id='friday_weekly_window_polling',
        replace_existing=True,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=1800
    )
    # Primary Lock & Publication: Every Friday at 10:00 IST
    scheduler.add_job(
        friday_weekly_report_job,
        CronTrigger(day_of_week='fri', hour=10, minute=0, timezone=IST),
        id='friday_weekly_intelligence_1000',
        replace_existing=True,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=3600
    )
    # Safety Retry: Every Saturday at 02:00 IST — skips if Friday run succeeded
    scheduler.add_job(
        friday_weekly_retry_job,
        CronTrigger(day_of_week='sat', hour=2, minute=0, timezone=IST),
        id='friday_weekly_intelligence_retry_0200',
        replace_existing=True,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=7200
    )

    # Database Auto-Cleanup: Every day at 03:00 AM IST
    scheduler.add_job(
        daily_db_cleanup_job,
        CronTrigger(hour=3, minute=0, timezone=IST),
        id='daily_db_cleanup_0300',
        replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=3600
    )

    # Brevo API Keep-Alive: Every Wednesday at 06:00 AM IST (plus 45s post-boot)
    scheduler.add_job(
        weekly_brevo_keepalive_job,
        CronTrigger(day_of_week='wed', hour=6, minute=0, timezone=IST),
        id='weekly_brevo_keepalive',
        replace_existing=True,
        next_run_time=datetime.datetime.now(IST) + datetime.timedelta(seconds=45),
        max_instances=1, coalesce=True, misfire_grace_time=7200
    )

    # Fault-Only Emergency Health Watchdog: Checks DB, LeetCode GraphQL & Worker every 2 minutes
    async def emergency_health_watchdog_job():
        from backend.services.emergency_alert_service import run_emergency_watchdog_probe
        try:
            await asyncio.to_thread(run_emergency_watchdog_probe)
        except (asyncio.CancelledError, RuntimeError):
            pass

    scheduler.add_job(
        emergency_health_watchdog_job,
        IntervalTrigger(minutes=2),
        id='emergency_health_watchdog_2m',
        replace_existing=True,
        next_run_time=datetime.datetime.now(IST) + datetime.timedelta(seconds=25),
        max_instances=1,
        coalesce=True,
        misfire_grace_time=120,
    )

    scheduler.start()
    logger.info(
        "APScheduler started [Asia/Kolkata]: "
        "Sun 8:00 AM Start, 9:30 AM End, 9:50 AM Dept-Wise Report Dispatch, "
        "10:00 AM Sunday Report + TRACKER Dual-Sync Morning, "
        "10:00 PM Virtual Final + TRACKER Dual-Sync Evening, "
        "Fri 18:00-23:30 (30m) Friday Result Window Polling, "
        "Fri 23:30 Friday Weekly Intelligence Pipeline, "
        "Sat 02:00 Friday Pipeline Safety Retry, "
        "5m Discovery, 1h Verification, 2am Rating Updater registered."
    )




