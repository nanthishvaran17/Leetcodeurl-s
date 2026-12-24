import os
import json
import uuid
import datetime
import pytz
from typing import Dict, Any, List, Optional
from sqlalchemy.orm import Session
from apscheduler.triggers.cron import CronTrigger

from backend.config import settings
from backend.services.email_templates import generate_professional_template
from backend.models import (
    ScheduledReportConfig,
    ReportExecutionHistory,
    WeeklySession,
    Student,
    ReportEmailRecipient,
    AdminAuditLog,
    AdminSettingsModel,
    User,
    Department,
    HODDepartmentAllocation,
)
from backend.logger import logger
from backend.database import SessionLocal

KOLKATA_TZ = pytz.timezone("Asia/Kolkata")
DAY_OF_WEEK_MAP = {
    "sunday": "sun",
    "monday": "mon",
    "tuesday": "tue",
    "wednesday": "wed",
    "thursday": "thu",
    "friday": "fri",
    "saturday": "sat",
    "sun": "sun",
    "mon": "mon",
    "tue": "tue",
    "wed": "wed",
    "thu": "thu",
    "fri": "fri",
    "sat": "sat"
}


_SUNDAY_0950_MIGRATION_KEY = "MIGRATED_SUNDAY_0950_SCHEDULE"
_PENDING_APPROVAL_SETTING_KEY = "PENDING_SUNDAY_REPORT_APPROVAL"

_SYNTHETIC_EMAIL_DOMAINS = ("college.edu", "nandha.test", "example.com", "test.com")
_SYNTHETIC_PREFIXES = (
    "test_", "test.", "hardening_", "iso_", "dummy_", "inactive_",
    "admin_edit_tester", "notif_admin", "report_admin",
    "staff_a", "staff_b", "staff_alpha", "staff_beta",
)


def _is_synthetic_staff_email(email: Optional[str], username: Optional[str] = None) -> bool:
    em = str(email or "").strip().lower()
    un = str(username or "").strip().lower()
    if not em or "@" not in em or "." not in em.split("@", 1)[1]:
        return True
    domain = em.split("@", 1)[1]
    if domain in _SYNTHETIC_EMAIL_DOMAINS:
        return True
    local = em.split("@", 1)[0]
    return any(local.startswith(p) or un.startswith(p) for p in _SYNTHETIC_PREFIXES)


def _collect_real_admin_emails(db: Session) -> List[str]:
    """
    Returns deduplicated active real Administrator email addresses (excluding synthetic test admins),
    always including settings.ADMIN_EMAIL when valid and non-synthetic.
    """
    emails: List[str] = []
    seen: set[str] = set()
    admin_roles = {"admin", "administrator", "super_admin", "super admin", "superadmin"}

    for u in db.query(User).filter(User.is_active == True).all():
        role_val = str(u.role or "").strip().lower()
        if role_val not in admin_roles:
            continue
        em = str(u.email or "").strip()
        if not em or _is_synthetic_staff_email(em, u.username):
            continue
        if em.lower() not in seen:
            seen.add(em.lower())
            emails.append(em)

    cfg_admin = str(getattr(settings, "ADMIN_EMAIL", "") or "").strip()
    if cfg_admin and not _is_synthetic_staff_email(cfg_admin) and cfg_admin.lower() not in seen:
        seen.add(cfg_admin.lower())
        emails.append(cfg_admin)

    return emails


def _collect_recipient_specs(
    db: Session,
    config: ScheduledReportConfig,
    include_all_staff: bool = True,
) -> List[Dict[str, str]]:
    """
    Collects deduplicated report recipients with department scope:
    - ReportEmailRecipient rows (active & receive_weekly_reports=True)
    - When include_all_staff=True: real active institutional staff (Admin, Principal, Management, HOD, Faculty, Staff, PLC, STC)
      mapped to their allocated department(s) or ALL for global leadership.
    """
    specs: List[Dict[str, str]] = []
    seen: set[str] = set()

    db_recs = db.query(ReportEmailRecipient).filter(
        ReportEmailRecipient.is_active == True,
        ReportEmailRecipient.receive_weekly_reports == True,
    ).all()
    for rec in db_recs:
        clean_email = (rec.email or "").strip()
        if clean_email and clean_email.lower() not in seen:
            seen.add(clean_email.lower())
            specs.append({
                "email": clean_email,
                "name": (rec.name or clean_email.split("@")[0]).strip(),
                "role": (rec.role or "RECIPIENT").strip(),
                "department": (rec.department or "ALL").strip() or "ALL",
                "source": "report_recipient",
            })

    if include_all_staff:
        dept_by_id = {d.id: (d.code or d.name) for d in db.query(Department).all()}
        hod_alloc_map: Dict[int, List[str]] = {}
        for alloc in db.query(HODDepartmentAllocation).all():
            d_code = dept_by_id.get(alloc.department_id)
            if d_code and not _is_test_dept_code(d_code):
                hod_alloc_map.setdefault(alloc.user_id, []).append(d_code)

        global_roles = {
            "admin", "administrator", "super admin", "super_admin", "superadmin",
            "principal", "management", "director", "executive", "dean", "trust", "trustee",
            "placement coordinator", "placement_coordinator", "placement officer", "placement_officer", "plc",
        }
        staff_users = db.query(User).filter(User.is_active == True).all()
        for u in staff_users:
            role_raw = (u.role or "").strip()
            role_low = role_raw.lower()
            if not role_low or "student" in role_low and "coord" not in role_low:
                continue
            if _is_synthetic_staff_email(u.email, u.username):
                continue
            clean_email = (u.email or "").strip()
            if clean_email.lower() in seen:
                continue
            seen.add(clean_email.lower())

            if role_low in global_roles:
                dept_scope = "ALL"
            else:
                allocs = list(hod_alloc_map.get(u.id, []))
                primary_code = dept_by_id.get(u.department_id) if u.department_id else None
                if primary_code and not _is_test_dept_code(primary_code) and primary_code not in allocs:
                    allocs.insert(0, primary_code)
                dept_scope = ",".join(allocs) if allocs else "ALL"

            specs.append({
                "email": clean_email,
                "name": (getattr(u, "full_name", None) or u.username or clean_email.split("@")[0]).strip(),
                "role": role_raw or "Staff",
                "department": dept_scope,
                "source": "staff_directory",
            })

    if not specs and config.recipients:
        for raw_email in config.recipients:
            clean_email = str(raw_email or "").strip()
            if clean_email and clean_email.lower() not in seen:
                seen.add(clean_email.lower())
                specs.append({
                    "email": clean_email,
                    "name": clean_email.split("@")[0],
                    "role": "ADMIN",
                    "department": "ALL",
                    "source": "config_fallback",
                })

    return specs


def _is_test_dept_code(code: Optional[str]) -> bool:
    up = str(code or "").strip().upper()
    if not up:
        return True
    return up.startswith("TEST") or up.endswith("_TEST") or "TEST_" in up or "_TEST_" in up


def _is_test_contest_name(contest_name: Optional[str]) -> bool:
    import re
    clean = str(contest_name or "").strip()
    if not clean:
        return True
    return bool(re.search(r"(?:^|[^a-z])test(?:[^a-z]|$)", clean, re.IGNORECASE))


def _resolve_target_weekly_session(db: Session, now_ist: datetime.datetime) -> Optional[WeeklySession]:
    """
    Resolves today's Weekly Contest session (supporting DD.MM.YYYY, YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY)
    or falls back to the latest finalized non-test WeeklySession, never jumping ahead to a future SCHEDULED contest.
    """
    today_candidates = [
        now_ist.strftime("%d.%m.%Y"),
        now_ist.strftime("%Y-%m-%d"),
        now_ist.strftime("%d-%m-%Y"),
        now_ist.strftime("%d/%m/%Y"),
    ]
    today_sessions = [
        s for s in (
            db.query(WeeklySession)
            .filter(WeeklySession.session_date.in_(today_candidates))
            .order_by(WeeklySession.id.desc())
            .all()
        )
        if not _is_test_contest_name(s.contest_name)
    ]
    preferred_statuses = ("FINALIZED", "COMPLETED", "PUBLISHED", "FINALIZING", "LIVE")
    for sess in today_sessions:
        if str(sess.status or "").upper() in preferred_statuses:
            return sess
    if today_sessions:
        return today_sessions[0]

    recent_sessions = [
        s for s in db.query(WeeklySession).order_by(WeeklySession.id.desc()).limit(30).all()
        if not _is_test_contest_name(s.contest_name)
    ]
    for sess in recent_sessions:
        if str(sess.status or "").upper() in preferred_statuses:
            return sess
    return recent_sessions[0] if recent_sessions else None


def get_or_create_default_schedule(db: Session) -> ScheduledReportConfig:
    """
    Returns the persisted schedule configuration. If none exists, creates default Sunday 09:50 AM IST schedule.
    Runs a one-time idempotent migration moving legacy 09:40 / 09:45 defaults to 09:50 AM IST.
    """
    config = db.query(ScheduledReportConfig).filter(
        ScheduledReportConfig.report_type == "weekly_public_leetcode"
    ).first()

    if not config:
        # Default recipients
        default_recipients = [e.strip() for e in settings.REPORT_RECIPIENT_EMAILS.split(",") if e.strip()]
        if not default_recipients:
            default_recipients = ["nanthishvaran17@gmail.com", "msanthoshkumar@nandhaengg.org"]

        config = ScheduledReportConfig(
            report_type="weekly_public_leetcode",
            report_name="Weekly Public LeetCode Report",
            day_of_week="sunday",
            hour=9,
            minute=50,
            timezone="Asia/Kolkata",
            is_enabled=True,
            recipients=default_recipients,
            job_id="sunday_auto_email_945",
            last_status="NOT_RUN_YET",
            last_email_status="PENDING",
            updated_by="System Initializer"
        )
        db.add(config)
        if not db.query(AdminSettingsModel).filter(AdminSettingsModel.key == _SUNDAY_0950_MIGRATION_KEY).first():
            db.add(AdminSettingsModel(key=_SUNDAY_0950_MIGRATION_KEY, value="true"))
        db.commit()
        db.refresh(config)
    else:
        migrated_row = db.query(AdminSettingsModel).filter(
            AdminSettingsModel.key == _SUNDAY_0950_MIGRATION_KEY
        ).first()
        if not migrated_row:
            if config.day_of_week == "sunday" and config.hour == 9 and config.minute in (40, 45):
                config.minute = 50
                config.timezone = "Asia/Kolkata"
            db.add(AdminSettingsModel(key=_SUNDAY_0950_MIGRATION_KEY, value="true"))
            db.commit()
            db.refresh(config)

    return config


def compute_next_run_ist(day_of_week: str, hour: int, minute: int) -> str:
    """Calculates formatted next execution time strictly in Asia/Kolkata (IST)."""
    now_ist = datetime.datetime.now(KOLKATA_TZ)
    target_day_idx = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].index(day_of_week.lower())
    
    days_ahead = target_day_idx - now_ist.weekday()
    if days_ahead < 0 or (days_ahead == 0 and (now_ist.hour > hour or (now_ist.hour == hour and now_ist.minute >= minute))):
        days_ahead += 7

    target_date = now_ist.date() + datetime.timedelta(days=days_ahead)
    target_dt = KOLKATA_TZ.localize(datetime.datetime.combine(target_date, datetime.time(hour, minute, 0)))
    
    return target_dt.strftime("%A, %d %B %Y — %I:%M %p IST")


def register_apscheduler_job(config: ScheduledReportConfig) -> Optional[str]:
    """
    Registers or updates the schedule in APScheduler using Asia/Kolkata timezone and stable job ID.
    """
    try:
        from backend.scheduler import scheduler
        if not scheduler:
            return None

        dow_cron = DAY_OF_WEEK_MAP.get(config.day_of_week.lower(), "sun")
        job_id = config.job_id or "sunday_auto_email_945"

        if config.is_enabled:
            # Add or replace existing job
            scheduler.add_job(
                scheduled_report_runner_wrapper,
                CronTrigger(day_of_week=dow_cron, hour=config.hour, minute=config.minute, timezone=KOLKATA_TZ),
                id=job_id,
                replace_existing=True,
                args=[config.id]
            )
            logger.info(f"Registered APScheduler job '{job_id}' for {config.day_of_week} {config.hour:02d}:{config.minute:02d} IST (replace_existing=True)")
            
            # Fetch next run from scheduler
            job = scheduler.get_job(job_id)
            if job and getattr(job, 'next_run_time', None):
                return job.next_run_time.astimezone(KOLKATA_TZ).strftime("%A, %d %B %Y — %I:%M %p IST")
        else:
            # If disabled, remove job from APScheduler
            if scheduler.get_job(job_id):
                scheduler.remove_job(job_id)
                logger.info(f"Removed APScheduler job '{job_id}' because schedule is disabled.")

    except Exception as e:
        logger.error(f"Error registering APScheduler job: {e}")

    return compute_next_run_ist(config.day_of_week, config.hour, config.minute)


async def scheduled_report_runner_wrapper(schedule_id: int):
    """
    Wrapper invoked by APScheduler at 09:50 AM IST.
    Prepares verified department-wise Excel summaries and triggers the Admin in-app approval popup.
    NEVER sends automatic bulk emails without explicit Admin confirmation.
    """
    logger.info(f"[REPORT_JOB_STARTED] Preparing 09:50 AM Admin confirmation popup for schedule_id={schedule_id}")
    db = SessionLocal()
    try:
        await prepare_weekly_approval_prompt(db, schedule_id=schedule_id)
    except Exception as e:
        logger.error(f"Failed in scheduled_report_runner_wrapper: {e}")
    finally:
        db.close()


def save_report_schedule(db: Session, data: Dict[str, Any], admin_email: str = "Admin") -> Dict[str, Any]:
    """
    Validates, updates, and persists administrator schedule configuration.
    """
    # 1. Validation
    day = str(data.get("day_of_week", "sunday")).lower()
    if day not in DAY_OF_WEEK_MAP:
        raise ValueError(f"Invalid day '{day}'. Allowed: Sunday to Saturday.")

    try:
        hour = int(data.get("hour", 9))
        minute = int(data.get("minute", 50))
        if not (0 <= hour <= 23) or not (0 <= minute <= 59):
            raise ValueError()
    except Exception:
        raise ValueError("Invalid time format. Hour must be 0-23, Minute must be 0-59.")

    timezone = data.get("timezone", "Asia/Kolkata")
    if timezone != "Asia/Kolkata":
        timezone = "Asia/Kolkata" # strictly enforce Asia/Kolkata

    recipients = data.get("recipients", [])
    if isinstance(recipients, str):
        recipients = [e.strip() for e in recipients.split(",") if e.strip()]
    if not recipients:
        raise ValueError("At least one valid recipient email is required.")

    is_enabled = bool(data.get("is_enabled", True))
    report_name = data.get("report_name", "Weekly Public LeetCode Report")

    # 2. Persistence
    config = get_or_create_default_schedule(db)
    config.report_name = report_name
    config.day_of_week = day
    config.hour = hour
    config.minute = minute
    config.timezone = "Asia/Kolkata"
    config.recipients = recipients
    config.is_enabled = is_enabled
    config.updated_by = admin_email
    config.updated_at = datetime.datetime.now(datetime.timezone.utc)

    db.commit()
    db.refresh(config)

    # 3. Update APScheduler
    next_run_str = register_apscheduler_job(config)

    # 4. Audit Log
    audit = AdminAuditLog(
        audit_id=f"AUD-{uuid.uuid4().hex[:8].upper()}",
        admin_email=admin_email,
        action="UPDATE_REPORT_SCHEDULE",
        action_type="SETTINGS",
        description=f"Configured schedule for '{report_name}' on {day.capitalize()} at {hour:02d}:{minute:02d} IST (Enabled: {is_enabled})",
        status="SUCCESS",
        metadata_json={
            "day": day,
            "time": f"{hour:02d}:{minute:02d}",
            "recipients_count": len(recipients),
            "enabled": is_enabled
        }
    )
    db.add(audit)
    db.commit()

    return {
        "success": True,
        "message": f"Schedule saved successfully for {day.capitalize()} at {hour:02d}:{minute:02d} IST",
        "next_run": next_run_str,
        "config": {
            "id": config.id,
            "report_name": config.report_name,
            "day_of_week": config.day_of_week,
            "hour": config.hour,
            "minute": config.minute,
            "timezone": config.timezone,
            "is_enabled": config.is_enabled,
            "recipients": config.recipients,
            "recipients_count": len(config.recipients or [])
        }
    }


def toggle_report_schedule(db: Session, enable: bool, admin_email: str = "Admin") -> Dict[str, Any]:
    """Enables or disables the scheduled report automation."""
    config = get_or_create_default_schedule(db)
    config.is_enabled = enable
    config.updated_by = admin_email
    config.updated_at = datetime.datetime.now(datetime.timezone.utc)
    db.commit()

    next_run_str = register_apscheduler_job(config)

    action_name = "ENABLE_REPORT_SCHEDULE" if enable else "DISABLE_REPORT_SCHEDULE"
    audit = AdminAuditLog(
        audit_id=f"AUD-{uuid.uuid4().hex[:8].upper()}",
        admin_email=admin_email,
        action=action_name,
        action_type="SETTINGS",
        description=f"{'Enabled' if enable else 'Disabled'} scheduled report automation.",
        status="SUCCESS"
    )
    db.add(audit)
    db.commit()

    return {
        "success": True,
        "is_enabled": config.is_enabled,
        "message": f"Scheduled report automation is now {'ENABLED ' if enable else 'DISABLED '}",
        "next_run": next_run_str if enable else "Automation Disabled"
    }


async def execute_scheduled_report_pipeline(
    db: Session,
    schedule_id: Optional[int] = None,
    is_test_run: bool = False,
    test_recipient: Optional[str] = None,
    include_all_staff: bool = True,
    selected_emails: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Authoritative state-machine automated report execution pipeline:
    STARTED -> DATA_PROCESSING -> REPORT_GENERATED -> ATTACHMENT_READY -> EMAIL_SENDING -> COMPLETED
    """
    now_ist = datetime.datetime.now(KOLKATA_TZ)
    date_str = now_ist.strftime("%Y%m%d")
    today_iso = now_ist.strftime("%Y-%m-%d")
    exec_id = f"EXEC-{date_str}-{uuid.uuid4().hex[:6].upper()}"

    config = get_or_create_default_schedule(db) if not schedule_id else db.query(ScheduledReportConfig).filter(ScheduledReportConfig.id == schedule_id).first()
    if not config:
        config = get_or_create_default_schedule(db)

    # 1. State: STARTED
    hist = ReportExecutionHistory(
        execution_id=exec_id,
        schedule_id=config.id,
        report_type=config.report_type,
        scheduled_time=f"{config.hour:02d}:{config.minute:02d} IST",
        scheduled_date=today_iso,
        actual_start=datetime.datetime.now(datetime.timezone.utc),
        contest_name="Weekly Contest",
        students_processed=0,
        status="STARTED",
        is_test_run=is_test_run,
        idempotency_key=f"TEST_{exec_id}" if is_test_run else f"CONTEST_PUBLIC_{today_iso}_{config.hour:02d}{config.minute:02d}"
    )
    db.add(hist)
    db.commit()
    db.refresh(hist)

    # 2. Idempotency Check (for non-test runs)
    if not is_test_run:
        idempotency_key = f"CONTEST_PUBLIC_{today_iso}_{config.hour:02d}{config.minute:02d}"
        existing_success = db.query(ReportExecutionHistory).filter(
            ReportExecutionHistory.idempotency_key == idempotency_key,
            ReportExecutionHistory.status == "COMPLETED",
            ReportExecutionHistory.id != hist.id
        ).first()

        if existing_success:
            logger.warning(f"IDEMPOTENCY_GUARD: Execution key '{idempotency_key}' already succeeded at {existing_success.actual_end}. Blocking duplicate dispatch.")
            hist.status = "EMAIL_BLOCKED"
            hist.error_message = f"Duplicate execution blocked by Idempotency Key ({idempotency_key})"
            hist.actual_end = datetime.datetime.now(datetime.timezone.utc)
            db.commit()
            return {
                "success": False,
                "status": "EMAIL_BLOCKED",
                "message": "Duplicate report execution blocked. Email already dispatched for this session window.",
                "execution_id": exec_id
            }

    try:
        # 3. State: DATA_PROCESSING
        hist.status = "DATA_PROCESSING"
        db.commit()

        # Load active students
        students = db.query(Student).filter(Student.is_active == True).all()
        student_count = len(students)
        hist.students_processed = student_count

        # Resolve target weekly contest session (today's date in any format or latest finalized)
        session = _resolve_target_weekly_session(db, now_ist)

        contest_name = session.contest_name if session else "Weekly Contest"
        hist.contest_name = contest_name

        # 4. State: REPORT_GENERATED & ATTACHMENT_READY (Per-Department Excel Bundles)
        hist.status = "REPORT_GENERATED"

        import asyncio
        from backend.routes.reports import _get_dataset_for_id
        from backend.exporters.excel_exporter import export_excel_from_dataset
        from backend.services.contest_performance_service import matches_dept

        report_id_str = f"Session_{session.id}" if session else "official"

        def _build_dept_excels_sync(report_db: Session):
            master_ds, master_fname_base = _get_dataset_for_id(
                report_id_str, report_db, dept="ALL", year="ALL", attendance="ALL"
            )
            dept_codes = sorted({
                str(r.get("dept") or r.get("department") or "").strip()
                for r in (master_ds.get("rows") or [])
                if not _is_test_dept_code(r.get("dept") or r.get("department"))
            })
            if not dept_codes:
                master_bytes = export_excel_from_dataset(master_ds)
                return [{
                    "dept": "ALL",
                    "filename": f"{master_fname_base}.xlsx",
                    "bytes": master_bytes,
                    "rows_count": len(master_ds.get("rows") or []),
                    "metrics": master_ds.get("metrics") or {},
                }]

            bundles = []
            for d_code in dept_codes:
                d_ds, d_fname_base = _get_dataset_for_id(
                    report_id_str, report_db, dept=d_code, year="ALL", attendance="ALL"
                )
                d_rows = d_ds.get("rows") or []
                if not d_rows:
                    continue
                d_bytes = export_excel_from_dataset(d_ds)
                bundles.append({
                    "dept": d_code,
                    "filename": f"{d_fname_base}.xlsx",
                    "bytes": d_bytes,
                    "rows_count": len(d_rows),
                    "metrics": d_ds.get("metrics") or {},
                })

            if not bundles:
                master_bytes = export_excel_from_dataset(master_ds)
                bundles.append({
                    "dept": "ALL",
                    "filename": f"{master_fname_base}.xlsx",
                    "bytes": master_bytes,
                    "rows_count": len(master_ds.get("rows") or []),
                    "metrics": master_ds.get("metrics") or {},
                })
            return bundles

        def _build_dept_excels_threadsafe():
            with SessionLocal() as _rpt_db:
                return _build_dept_excels_sync(_rpt_db)

        db_url_str = str(getattr(getattr(db, "bind", None), "url", "") or "")
        if ":memory:" in db_url_str:
            dept_bundles = _build_dept_excels_sync(db)
        else:
            dept_bundles = await asyncio.to_thread(_build_dept_excels_threadsafe)
        total_processed = sum(int(b.get("rows_count", 0)) for b in dept_bundles)
        if total_processed > 0:
            hist.students_processed = total_processed

        all_excel_filenames = [str(b["filename"]) for b in dept_bundles]
        excel_filename = ", ".join(all_excel_filenames)[:255]

        hist.excel_generated = True
        hist.excel_filename = excel_filename
        hist.status = "ATTACHMENT_READY"
        db.commit()

        # 5. State: EMAIL_SENDING (1 clean email per recipient, scoped strictly to their department or all dept Excels for Global roles)
        hist.status = "EMAIL_SENDING"
        db.commit()

        recipient_specs: List[Dict[str, str]] = []
        if is_test_run and test_recipient:
            recipient_specs.append({
                "email": test_recipient.strip(),
                "name": "Test Recipient",
                "role": "ADMIN",
                "department": "ALL",
            })
        else:
            recipient_specs = _collect_recipient_specs(db, config, include_all_staff=include_all_staff)
            if selected_emails is not None:
                allowed_set = {str(e or "").strip().lower() for e in selected_emails if str(e or "").strip()}
                existing_low = {s["email"].lower() for s in recipient_specs}
                # Support selecting from collected specs OR any manually added valid email
                recipient_specs = [s for s in recipient_specs if s["email"].lower() in allowed_set]
                for extra_em in selected_emails:
                    em_clean = str(extra_em or "").strip()
                    if em_clean and "@" in em_clean and em_clean.lower() not in existing_low and em_clean.lower() in allowed_set:
                        recipient_specs.append({
                            "email": em_clean,
                            "name": em_clean.split("@")[0],
                            "role": "Custom Recipient",
                            "department": "ALL",
                        })

        hist.recipients_count = len(recipient_specs)

        subject = f"{'[SAFE TEST MODE] ' if is_test_run else ''}NANDHA Engineering College — {contest_name} Department-Wise Report | {config.hour:02d}:{config.minute:02d} {'AM' if config.hour < 12 else 'PM'} IST"
        title = f"{contest_name} — Department Performance Reports"
        test_badge = (
            '<div style="margin-bottom: 16px;"><span style="display:inline-block; background-color: #d97706; color: #ffffff; padding: 4px 12px; border-radius: 9999px; font-size: 11px; font-weight: bold;">SAFE TEST MODE EXECUTION</span></div>'
            if is_test_run else ""
        )

        def _resolve_bundles_for_dept(dept_scope: str) -> List[Dict[str, Any]]:
            clean_scope = (dept_scope or "ALL").strip()
            upper_scope = clean_scope.upper()
            if upper_scope in ("", "ALL", "ALL DEPARTMENTS"):
                return dept_bundles
            tokens = [t.strip() for t in clean_scope.split(",") if t.strip()]
            matched = [
                b for b in dept_bundles
                if any(matches_dept(b["dept"], "", tok) for tok in tokens)
            ]
            return matched if matched else dept_bundles

        # Dispatch via email service
        from backend.services.email_service import send_email
        send_success = False
        email_error = None

        if recipient_specs:
            def _dispatch_single(spec: Dict[str, str]):
                target_bundles = _resolve_bundles_for_dept(spec["department"])
                attachments_for_rec = [(b["filename"], b["bytes"]) for b in target_bundles]
                dept_rows_html = "".join(
                    f"<tr>"
                    f"<td style='padding:10px 10px; border-bottom:1px solid #e2e8f0; font-weight:700; white-space:nowrap;'>{b['dept']}</td>"
                    f"<td style='padding:10px 10px; border-bottom:1px solid #e2e8f0; word-break:break-all; font-size:12px;'><code>{b['filename']}</code></td>"
                    f"<td style='padding:10px 10px; border-bottom:1px solid #e2e8f0; font-weight:bold; white-space:nowrap;'>{b['rows_count']} Students</td>"
                    f"<td style='padding:10px 10px; border-bottom:1px solid #e2e8f0; white-space:nowrap;'>{(b.get('metrics') or {}).get('officialAttended', 0)} Attended</td>"
                    f"</tr>"
                    for b in target_bundles
                )
                scope_label = (
                    "All Institutional Departments (Separate Excel per Department)"
                    if (spec["department"] or "ALL").upper() in ("", "ALL", "ALL DEPARTMENTS")
                    else f"Department: {spec['department']}"
                )
                content = f"""
                {test_badge}
                <p style="margin-top: 0;">Please find attached the verified weekly LeetCode contest Excel report(s) for <strong>{contest_name}</strong> ({scope_label}).</p>

                <table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%;">
                    <tr>
                        <td>Contest Name</td>
                        <td>{contest_name}</td>
                    </tr>
                    <tr>
                        <td>Report Date</td>
                        <td>{now_ist.strftime('%A, %d %B %Y')}</td>
                    </tr>
                    <tr>
                        <td>Scheduled Window</td>
                        <td>{config.hour:02d}:{config.minute:02d} {'AM' if config.hour < 12 else 'PM'} IST</td>
                    </tr>
                    <tr>
                        <td>Attached Excel Files</td>
                        <td style="color: #16a34a; font-weight: bold;">{len(attachments_for_rec)} Separate Department Workbook(s)</td>
                    </tr>
                </table>

                <div style="margin: 20px 0;">
                    <h4 style="margin: 0 0 10px 0; font-size: 13px; color: #0f172a; text-transform: uppercase;">Attached Department Workbooks</h4>
                    <table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%;">
                        <tr>
                            <th>Dept</th><th>Excel Workbook</th><th>Strength</th><th>Official</th>
                        </tr>
                        {dept_rows_html}
                    </table>
                </div>

                <p style="font-size: 12px; color: #64748b; margin: 0;">
                    Generated automatically by the <strong>Nandha LeetCode Intelligence System</strong> (Asia/Kolkata).
                </p>
                """
                body_html = generate_professional_template(title, content)
                return send_email(
                    recipient=spec["email"],
                    subject=subject,
                    html_body=body_html,
                    attachments=attachments_for_rec,
                )

            def _send_emails_sync():
                from concurrent.futures import ThreadPoolExecutor
                ok = False
                last_err = None
                workers = min(4, max(1, len(recipient_specs)))
                with ThreadPoolExecutor(max_workers=workers) as pool:
                    for success, err in pool.map(_dispatch_single, recipient_specs):
                        if success:
                            ok = True
                        elif err:
                            last_err = err
                return ok, last_err

            send_success, email_error = await asyncio.to_thread(_send_emails_sync)
        else:
            send_success = True
            logger.info(f"Sandbox Email simulated with department attachments: {all_excel_filenames}")

        if send_success:
            # 6. State: COMPLETED
            hist.status = "COMPLETED"
            hist.email_sent = True
            hist.actual_end = datetime.datetime.now(datetime.timezone.utc)

            config.last_run = datetime.datetime.now(datetime.timezone.utc)
            config.last_status = "SUCCESS"
            config.last_report_filename = all_excel_filenames[0] if len(all_excel_filenames) == 1 else f"{len(all_excel_filenames)} Dept Workbooks ({all_excel_filenames[0]})"[:255]
            config.last_email_status = "DISPATCHED"
            db.commit()

            return {
                "success": True,
                "status": "COMPLETED",
                "message": f"Successfully generated {len(dept_bundles)} department Excel report(s) and dispatched to {len(recipient_specs)} recipient(s).",
                "execution_id": exec_id,
                "excel_filename": all_excel_filenames[0],
                "department_files": all_excel_filenames,
                "recipients_count": len(recipient_specs),
                "is_test_run": is_test_run
            }
        else:
            hist.status = "FAILED"
            hist.error_message = email_error or "Email dispatch failed."
            hist.actual_end = datetime.datetime.now(datetime.timezone.utc)
            config.last_status = "FAILED"
            config.last_email_status = "FAILED"
            db.commit()
            return {
                "success": False,
                "status": "FAILED",
                "message": email_error or "Email dispatch failed.",
                "execution_id": exec_id
            }

    except Exception as exc:
        logger.error(f"Pipeline failure in execute_scheduled_report_pipeline: {exc}")
        hist.status = "FAILED"
        hist.error_message = str(exc)
        hist.actual_end = datetime.datetime.now(datetime.timezone.utc)
        config.last_status = "FAILED"
        config.last_email_status = "FAILED"
        db.commit()
        return {
            "success": False,
            "status": "FAILED",
            "message": f"Report execution failed: {str(exc)}",
            "execution_id": exec_id
        }


def get_schedule_status(db: Session) -> Dict[str, Any]:
    """Returns comprehensive scheduled report status for Admin System Control Center."""
    config = get_or_create_default_schedule(db)
    
    # Scheduler Running State
    scheduler_running = False
    scheduler_next_run = None
    try:
        from backend.scheduler import scheduler
        if scheduler and scheduler.running:
            scheduler_running = True
            job = scheduler.get_job(config.job_id or "sunday_auto_email_945")
            if job and job.next_run_time:
                scheduler_next_run = job.next_run_time.astimezone(KOLKATA_TZ).strftime("%A, %d %B %Y — %I:%M %p IST")
    except Exception:
        pass

    # Email Service Health
    email_ready = bool(settings.SMTP_USERNAME and settings.SMTP_PASSWORD and "@" in settings.SMTP_USERNAME)
    
    next_run_display = scheduler_next_run or compute_next_run_ist(config.day_of_week, config.hour, config.minute)
    
    return {
        "schedule": {
            "id": config.id,
            "report_name": config.report_name,
            "day_of_week": config.day_of_week.capitalize(),
            "hour": config.hour,
            "minute": config.minute,
            "time_display": f"{config.hour:02d}:{config.minute:02d} {'AM' if config.hour < 12 else 'PM'}",
            "timezone": "Asia/Kolkata",
            "is_enabled": config.is_enabled,
            "recipients": config.recipients or [],
            "recipients_count": len(config.recipients or []),
            "next_run": next_run_display if config.is_enabled else "Automation Disabled",
            "last_run": config.last_run.astimezone(KOLKATA_TZ).strftime("%d %b %Y — %I:%M %p IST") if config.last_run else "Pending First Execution",
            "last_status": config.last_status,
            "last_report": config.last_report_filename or "Pending Generation",
            "last_email": config.last_email_status
        },
        "scheduler_status": "RUNNING" if scheduler_running else "SCHEDULED",
        "email_service": "READY" if email_ready else "UNAVAILABLE",
        "timezone": "Asia/Kolkata (IST)"
    }


def get_execution_history(db: Session, limit: int = 15) -> List[Dict[str, Any]]:
    """Returns chronologically ordered report execution history records."""
    records = db.query(ReportExecutionHistory).order_by(ReportExecutionHistory.id.desc()).limit(limit).all()
    
    return [{
        "id": r.id,
        "execution_id": r.execution_id,
        "date": r.scheduled_date or (r.created_at.strftime("%Y-%m-%d") if r.created_at else "Today"),
        "scheduled_time": r.scheduled_time,
        "actual_start": r.actual_start.astimezone(KOLKATA_TZ).strftime("%H:%M:%S") if r.actual_start else "-",
        "actual_end": r.actual_end.astimezone(KOLKATA_TZ).strftime("%H:%M:%S") if r.actual_end else "-",
        "contest": r.contest_name,
        "students_processed": r.students_processed,
        "excel_generated": r.excel_generated,
        "excel_filename": r.excel_filename,
        "email_sent": r.email_sent,
        "recipients_count": r.recipients_count,
        "status": r.status,
        "is_test_run": r.is_test_run,
        "error_message": r.error_message
    } for r in records]


def _broadcast_approval_ws(event_type: str, payload: Dict[str, Any]) -> None:
    try:
        from backend.websocket_manager import connection_manager
        connection_manager.broadcast_sync({"type": event_type, "payload": payload})
    except Exception:
        pass


def _save_approval_state(db: Session, payload: Dict[str, Any]) -> None:
    serialized = json.dumps(payload, ensure_ascii=False)
    row = db.query(AdminSettingsModel).filter(
        AdminSettingsModel.key == _PENDING_APPROVAL_SETTING_KEY
    ).first()
    if not row:
        db.add(AdminSettingsModel(key=_PENDING_APPROVAL_SETTING_KEY, value=serialized))
    else:
        setattr(row, "value", serialized)
    db.commit()


def _load_approval_state(db: Session) -> Optional[Dict[str, Any]]:
    row = db.query(AdminSettingsModel).filter(
        AdminSettingsModel.key == _PENDING_APPROVAL_SETTING_KEY
    ).first()
    if not row or not row.value:
        return None
    try:
        parsed = json.loads(str(row.value))
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


async def prepare_weekly_approval_prompt(
    db: Session,
    schedule_id: Optional[int] = None,
    force_refresh: bool = False,
) -> Dict[str, Any]:
    """
    Prepares the verified department-wise Weekly Contest Excel breakdown and persists
    an AWAITING_APPROVAL prompt for the Admin UI popup (zero automatic emails sent).
    """
    import asyncio
    from backend.routes.reports import _get_dataset_for_id

    now_ist = datetime.datetime.now(KOLKATA_TZ)
    today_iso = now_ist.strftime("%Y-%m-%d")

    existing = _load_approval_state(db)
    already_emailed_today = bool(
        existing
        and existing.get("scheduled_date") == today_iso
        and existing.get("admin_alert_email_sent")
    )
    if (
        not force_refresh
        and existing
        and existing.get("scheduled_date") == today_iso
        and existing.get("status") in ("AWAITING_APPROVAL", "COMPLETED", "DISMISSED")
    ):
        return existing

    config = get_or_create_default_schedule(db) if not schedule_id else (
        db.query(ScheduledReportConfig).filter(ScheduledReportConfig.id == schedule_id).first()
        or get_or_create_default_schedule(db)
    )
    session = _resolve_target_weekly_session(db, now_ist)
    contest_name = session.contest_name if session else "Weekly Contest"
    session_date = (session.session_date if session else None) or now_ist.strftime("%d.%m.%Y")
    report_id_str = f"Session_{session.id}" if session else "official"

    def _inspect_depts_sync(report_db: Session):
        master_ds, master_fn = _get_dataset_for_id(
            report_id_str, report_db, dept="ALL", year="ALL", attendance="ALL"
        )
        dept_codes = sorted({
            str(r.get("dept") or r.get("department") or "").strip()
            for r in (master_ds.get("rows") or [])
            if not _is_test_dept_code(r.get("dept") or r.get("department"))
        })
        dept_summaries = []
        for d_code in dept_codes:
            d_ds, d_fn = _get_dataset_for_id(
                report_id_str, report_db, dept=d_code, year="ALL", attendance="ALL"
            )
            d_rows = d_ds.get("rows") or []
            if not d_rows:
                continue
            m = d_ds.get("metrics") or {}
            dept_summaries.append({
                "dept": d_code,
                "filename": f"{d_fn}.xlsx",
                "students": len(d_rows),
                "official_attended": int(m.get("officialAttended", 0)),
                "not_attended": int(m.get("notAttended", 0)),
                "virtual_attended": int(m.get("virtualAttended", 0)),
                "data_errors": int(m.get("dataErrors", 0)),
            })
        return dept_summaries

    def _inspect_depts_threadsafe():
        with SessionLocal() as _rpt_db:
            return _inspect_depts_sync(_rpt_db)

    db_url_str = str(getattr(getattr(db, "bind", None), "url", "") or "")
    if ":memory:" in db_url_str:
        dept_summaries = _inspect_depts_sync(db)
    else:
        dept_summaries = await asyncio.to_thread(_inspect_depts_threadsafe)

    report_only_specs = _collect_recipient_specs(db, config, include_all_staff=False)
    all_staff_specs = _collect_recipient_specs(db, config, include_all_staff=True)
    real_admin_emails = _collect_real_admin_emails(db)

    payload = {
        "status": "AWAITING_APPROVAL",
        "approved": False,
        "dismissed": False,
        "scheduled_date": today_iso,
        "scheduled_time": f"{config.hour:02d}:{config.minute:02d} {'AM' if config.hour < 12 else 'PM'} IST",
        "ready_at_ist": now_ist.strftime("%d %b %Y, %I:%M %p IST"),
        "session_id": session.id if session else None,
        "contest_name": contest_name,
        "session_date": session_date,
        "total_students": sum(d["students"] for d in dept_summaries),
        "departments": dept_summaries,
        "report_recipients_count": len(report_only_specs),
        "all_staff_recipients_count": len(all_staff_specs),
        "recipients_preview": [
            {
                "email": s["email"],
                "name": s["name"],
                "role": s["role"],
                "department": s["department"],
                "source": s.get("source", "staff_directory"),
            }
            for s in all_staff_specs
        ],
        "notified_admins": real_admin_emails,
        "admin_alert_email_sent": already_emailed_today,
        "fcm_dispatched_count": 0,
    }
    _save_approval_state(db, payload)
    _broadcast_approval_ws("SUNDAY_REPORT_APPROVAL_READY", payload)

    deep_link_route = "/?openApproval=1"
    base_site_url = (os.environ.get("BASE_SITE_URL") or "https://nandha-leetcode.duckdns.org").rstrip("/")
    approval_portal_url = f"{base_site_url}{deep_link_route}"

    fcm_dispatched_total = 0
    try:
        from backend.services.notification_service import NotificationService
        event_suffix = f"_{int(now_ist.timestamp())}" if force_refresh else ""
        for admin_email in real_admin_emails:
            notif_res = NotificationService.emit_event(
                event_type="REPORT_AVAILABLE",
                title=f"09:50 AM Excels Ready — Tap to Confirm & Send ({contest_name})",
                body=(
                    f"{len(dept_summaries)} dept Excel reports ({payload['total_students']} verified students) are ready. "
                    f"Tap to choose staff recipients and click Send Mail."
                ),
                priority="critical",
                recipient_scope="USER",
                recipient_target=admin_email,
                route=deep_link_route,
                metadata={"bypass_category_mute": True, "open_approval": True},
                event_id=f"sunday_0950_approval_{today_iso}_{session.id if session else 0}_{admin_email}{event_suffix}",
            )
            fcm_dispatched_total += int((notif_res or {}).get("fcm_dispatched", 0) or 0)
    except Exception as _notif_err:
        logger.debug(f"[SCHEDULE] Approval notification note: {_notif_err}")

    admin_email_sent_now = False
    if not already_emailed_today and real_admin_emails:
        try:
            from backend.services.email_service import send_email

            dept_rows_html = "".join(
                f"<tr>"
                f"<td style='padding:10px 10px; border-bottom:1px solid #e2e8f0; white-space:nowrap;'><strong>{d['dept']}</strong></td>"
                f"<td style='padding:10px 10px; border-bottom:1px solid #e2e8f0; font-size:12px; word-break:break-all;'>{d['filename']}</td>"
                f"<td style='padding:10px 10px; border-bottom:1px solid #e2e8f0; white-space:nowrap;'>{d['students']}</td>"
                f"<td style='padding:10px 10px; border-bottom:1px solid #e2e8f0; white-space:nowrap;'>{d['official_attended']}</td>"
                f"</tr>"
                for d in dept_summaries
            ) or "<tr><td colspan='4' style='padding:10px 12px;'>Verified department workbooks ready in Admin popup</td></tr>"

            subject = f"09:50 AM Alert: Confirm & Send {contest_name} Weekly Contest Reports"
            title = f"Action Required: Weekly Contest Excels Ready ({contest_name})"
            content = f"""
            <p style="font-size: 14px; color: #334155; line-height: 1.6;">
                Dear Administrator,<br><br>
                The <strong>09:50 AM IST Sunday Weekly Contest Department Excel Workbooks</strong> for <strong>{contest_name}</strong> ({session_date}) are verified and waiting for your confirmation.
            </p>
            <div style="background:#fef3c7;border:1px solid #f59e0b;border-radius:10px;padding:12px 16px;margin:16px 0;color:#92400e;font-size:13px;">
                <strong>Zero bulk emails sent yet.</strong> Staff, HODs, and Coordinators will receive department Excels only after you review the checklist and click <strong>Send Mail</strong> in the app popup.
            </div>
            <div style="margin: 20px 0; text-align: center;">
                <a href="{approval_portal_url}" style="display:inline-block;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;text-decoration:none;">
                    Open App &amp; Confirm Send
                </a>
            </div>
            <table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%;">
                <tr>
                    <th>Dept</th><th>Excel Workbook</th><th>Strength</th><th>Official</th>
                </tr>
                {dept_rows_html}
            </table>
            <p style="font-size: 12px; color: #64748b; margin-top: 16px;">
                Verified Total: <strong>{payload['total_students']}</strong> students across <strong>{len(dept_summaries)}</strong> department(s) | Prepared Recipients: <strong>{len(all_staff_specs)}</strong>.
            </p>
            """
            body_html = generate_professional_template(title, content)
            for admin_email in real_admin_emails:
                ok, _err = send_email(
                    recipient=admin_email,
                    subject=subject,
                    html_body=body_html,
                    attachments=None,
                )
                if ok:
                    admin_email_sent_now = True
        except Exception as _mail_err:
            logger.warning(f"[SCHEDULE] Admin 09:50 reminder email error: {_mail_err}")

    payload["fcm_dispatched_count"] = fcm_dispatched_total
    payload["admin_alert_email_sent"] = already_emailed_today or admin_email_sent_now
    _save_approval_state(db, payload)

    return payload


async def get_pending_approval_prompt(
    db: Session,
    force_prepare: bool = False,
) -> Dict[str, Any]:
    """
    Returns active 09:50 AM confirmation prompt if awaiting approval.
    If force_prepare=True (Admin preview), generates a fresh prompt for the latest Weekly Contest.
    """
    now_ist = datetime.datetime.now(KOLKATA_TZ)
    today_iso = now_ist.strftime("%Y-%m-%d")

    if force_prepare:
        prompt = await prepare_weekly_approval_prompt(db, force_refresh=True)
        return {"has_pending": True, "approval": prompt}

    state = _load_approval_state(db)
    if state and state.get("scheduled_date") == today_iso:
        return {
            "has_pending": state.get("status") == "AWAITING_APPROVAL" and not state.get("approved") and not state.get("dismissed"),
            "approval": state,
        }

    # Lazy-prepare on Sunday >= 09:50 AM IST if server wasn't running exactly at 09:50:00
    config = get_or_create_default_schedule(db)
    is_sunday_after_trigger = (
        now_ist.weekday() == 6
        and config.is_enabled
        and (now_ist.hour > config.hour or (now_ist.hour == config.hour and now_ist.minute >= config.minute))
    )
    if is_sunday_after_trigger:
        already_sent = db.query(ReportExecutionHistory).filter(
            ReportExecutionHistory.scheduled_date == today_iso,
            ReportExecutionHistory.is_test_run == False,
            ReportExecutionHistory.status == "COMPLETED",
        ).first()
        if not already_sent:
            prompt = await prepare_weekly_approval_prompt(db, schedule_id=config.id)
            return {
                "has_pending": prompt.get("status") == "AWAITING_APPROVAL",
                "approval": prompt,
            }

    return {"has_pending": False, "approval": state}


async def confirm_and_send_weekly_reports(
    db: Session,
    include_all_staff: bool = True,
    selected_emails: Optional[List[str]] = None,
    is_safe_test: bool = False,
    test_recipient: Optional[str] = None,
    approved_by: str = "Admin",
) -> Dict[str, Any]:
    """
    Triggered ONLY when Admin clicks Confirm & Send in the 09:50 AM approval popup.
    """
    res = await execute_scheduled_report_pipeline(
        db=db,
        is_test_run=is_safe_test,
        test_recipient=test_recipient,
        include_all_staff=include_all_staff,
        selected_emails=selected_emails,
    )
    if res.get("success") and not is_safe_test:
        now_ist = datetime.datetime.now(KOLKATA_TZ)
        today_iso = now_ist.strftime("%Y-%m-%d")
        state = _load_approval_state(db) or {"scheduled_date": today_iso}
        state.update({
            "status": "COMPLETED",
            "approved": True,
            "dismissed": False,
            "approved_by": approved_by,
            "sent_at_ist": now_ist.strftime("%d %b %Y, %I:%M %p IST"),
            "recipients_count": res.get("recipients_count", 0),
            "department_files": res.get("department_files", []),
        })
        _save_approval_state(db, state)
        _broadcast_approval_ws("SUNDAY_REPORT_APPROVAL_RESOLVED", state)
    return res


def dismiss_weekly_approval_prompt(db: Session, dismissed_by: str = "Admin") -> Dict[str, Any]:
    now_ist = datetime.datetime.now(KOLKATA_TZ)
    today_iso = now_ist.strftime("%Y-%m-%d")
    state = _load_approval_state(db) or {"scheduled_date": today_iso}
    state.update({
        "status": "DISMISSED",
        "dismissed": True,
        "dismissed_by": dismissed_by,
        "dismissed_at_ist": now_ist.strftime("%d %b %Y, %I:%M %p IST"),
    })
    _save_approval_state(db, state)
    _broadcast_approval_ws("SUNDAY_REPORT_APPROVAL_RESOLVED", state)
    return {"success": True, "approval": state}
