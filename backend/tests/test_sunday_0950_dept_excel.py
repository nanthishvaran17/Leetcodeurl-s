import asyncio
import datetime
from unittest.mock import AsyncMock, MagicMock, patch

import pytz
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base
from backend.models import (
    Department,
    ReportEmailRecipient,
    ScheduledReportConfig,
    Student,
    WeeklyPublicResult,
    WeeklySession,
)
from backend.services.schedule_service import (
    _resolve_target_weekly_session,
    execute_scheduled_report_pipeline,
    get_or_create_default_schedule,
)


def _make_memory_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    return Session()


def test_legacy_0945_schedule_migrates_once_to_0950_ist():
    db = _make_memory_db()
    try:
        legacy = ScheduledReportConfig(
            report_type="weekly_public_leetcode",
            report_name="Weekly Public LeetCode Report",
            day_of_week="sunday",
            hour=9,
            minute=45,
            timezone="Asia/Kolkata",
            is_enabled=True,
            job_id="sunday_auto_email_945",
            updated_by="Administrator",
        )
        db.add(legacy)
        db.commit()

        migrated = get_or_create_default_schedule(db)
        assert migrated.hour == 9
        assert migrated.minute == 50

        # Subsequent admin customization stays intact
        migrated.minute = 55
        db.commit()
        kept = get_or_create_default_schedule(db)
        assert kept.minute == 55
    finally:
        db.close()


def test_resolve_target_weekly_session_picks_today_finalized_over_future_scheduled():
    db = _make_memory_db()
    try:
        kolkata = pytz.timezone("Asia/Kolkata")
        now_ist = kolkata.localize(datetime.datetime(2026, 12, 20, 9, 50, 0))

        s_today = WeeklySession(
            academic_year="2026-27",
            week_number=51,
            session_code="WEEK-2026-12-20",
            session_date="20.12.2026",
            contest_id="weekly-contest-533",
            contest_name="Weekly Contest 533",
            status="FINALIZED",
            finalized=True,
        )
        s_next = WeeklySession(
            academic_year="2026-27",
            week_number=52,
            session_code="WEEK-2026-12-27",
            session_date="27.12.2026",
            contest_id="weekly-contest-534",
            contest_name="Weekly Contest 534",
            status="SCHEDULED",
            finalized=False,
        )
        db.add_all([s_today, s_next])
        db.commit()

        resolved = _resolve_target_weekly_session(db, now_ist)
        assert resolved is not None
        assert resolved.contest_name == "Weekly Contest 533"
    finally:
        db.close()


def test_0950_pipeline_sends_separate_department_excels_per_recipient():
    db = _make_memory_db()
    try:
        kolkata = pytz.timezone("Asia/Kolkata")
        now_ist = kolkata.localize(datetime.datetime(2026, 12, 20, 9, 50, 0))

        d_cs = Department(name="CSE Cyber Security", code="CSE(CS)")
        d_it = Department(name="Information Technology", code="IT")
        d_test = Department(name="Test Dept", code="TEST_P930")
        db.add_all([d_cs, d_it, d_test])
        db.commit()

        s1 = Student(reg_no="732224CC001", name="Student CS", username="cs_user", department_id=d_cs.id, year_level="III Year", is_active=True)
        s2 = Student(reg_no="732224IT001", name="Student IT", username="it_user", department_id=d_it.id, year_level="III Year", is_active=True)
        s3 = Student(reg_no="TEST001", name="Test Student", username="test_user", department_id=d_test.id, year_level="III Year", is_active=True)
        db.add_all([s1, s2, s3])
        db.commit()

        sess = WeeklySession(
            academic_year="2026-27",
            week_number=51,
            session_code="WEEK-2026-12-20",
            session_date="20.12.2026",
            contest_id="weekly-contest-533",
            contest_name="Weekly Contest 533",
            status="FINALIZED",
            finalized=True,
        )
        db.add(sess)
        db.commit()
        db.refresh(sess)

        db.add_all([
            WeeklyPublicResult(session_id=sess.id, student_id=s1.id, reg_no=s1.reg_no, name=s1.name, dept="CSE(CS)", year="III Year", participation_status="PUBLIC_ATTENDED", total_contest_solved=3),
            WeeklyPublicResult(session_id=sess.id, student_id=s2.id, reg_no=s2.reg_no, name=s2.name, dept="IT", year="III Year", participation_status="PUBLIC_ATTENDED", total_contest_solved=2),
            WeeklyPublicResult(session_id=sess.id, student_id=s3.id, reg_no=s3.reg_no, name=s3.name, dept="TEST_P930", year="III Year", participation_status="PUBLIC_ATTENDED", total_contest_solved=1),
        ])
        db.add_all([
            ReportEmailRecipient(name="Admin", email="admin@nandhaengg.org", role="ADMIN", department="ALL", is_active=True, receive_weekly_reports=True),
            ReportEmailRecipient(name="CS Coord", email="cs_coord@nandhaengg.org", role="DEPARTMENT_COORDINATOR", department="CSE(CS)", is_active=True, receive_weekly_reports=True),
            ReportEmailRecipient(name="IT HOD", email="it_hod@nandhaengg.org", role="HOD", department="IT", is_active=True, receive_weekly_reports=True),
        ])
        db.commit()

        sent_calls = []

        def fake_send_email(recipient, subject, html_body, attachments=None, **kwargs):
            sent_calls.append({
                "recipient": recipient,
                "subject": subject,
                "filenames": [fn for fn, _ in (attachments or [])],
            })
            return True, None

        def fake_get_dataset(report_id, _db, dept="ALL", year="ALL", attendance="ALL", **kwargs):
            if dept == "ALL":
                return {
                    "contestName": "Weekly Contest 533",
                    "rows": [
                        {"dept": "CSE(CS)", "name": "Student CS"},
                        {"dept": "IT", "name": "Student IT"},
                        {"dept": "TEST_P930", "name": "Test Student"},
                    ],
                    "metrics": {"officialAttended": 2},
                }, "NEC_WC533_All-Depts_All-Yrs_20Dec2026"
            return {
                "contestName": "Weekly Contest 533",
                "deptFilter": dept,
                "rows": [{"dept": dept, "name": f"Student {dept}"}],
                "metrics": {"officialAttended": 1},
            }, f"NEC_WC533_{dept.replace('(', '-').replace(')', '')}_All-Yrs_20Dec2026"

        with patch("backend.services.schedule_service.datetime") as mock_dt, \
             patch("backend.routes.reports._get_dataset_for_id", side_effect=fake_get_dataset), \
             patch("backend.exporters.excel_exporter.export_excel_from_dataset", return_value=b"XLSX_BYTES_DUMMY"), \
             patch("backend.services.email_service.send_email", side_effect=fake_send_email):
            mock_dt.datetime.now.side_effect = lambda tz=None: now_ist if tz else datetime.datetime.now(datetime.timezone.utc)
            mock_dt.timezone = datetime.timezone
            mock_dt.timedelta = datetime.timedelta
            mock_dt.time = datetime.time
            mock_dt.combine = datetime.datetime.combine

            res = asyncio.run(execute_scheduled_report_pipeline(db, is_test_run=False))

        assert res["success"] is True
        assert res["recipients_count"] == 3
        assert len(res["department_files"]) == 2
        assert all("TEST_P930" not in fn for fn in res["department_files"])

        by_rec = {c["recipient"]: c for c in sent_calls}
        assert len(by_rec["admin@nandhaengg.org"]["filenames"]) == 2
        assert by_rec["cs_coord@nandhaengg.org"]["filenames"] == ["NEC_WC533_CSE-CS_All-Yrs_20Dec2026.xlsx"]
        assert by_rec["it_hod@nandhaengg.org"]["filenames"] == ["NEC_WC533_IT_All-Yrs_20Dec2026.xlsx"]
    finally:
        db.close()


def test_sunday_0940_and_1000_jobs_do_not_dispatch_duplicate_emails():
    from backend import scheduler as sched_mod

    with patch.object(sched_mod.sunday_autopilot, "phase_6_email_dispatch_0940") as mock_phase6, \
         patch("backend.services.automatic_notification_engine.AutomaticNotificationEngine.emit_sunday_contest_role_summaries", return_value={"ok": True}), \
         patch("backend.scheduler.SessionLocal", return_value=_make_memory_db()):
        # Call wrapped function directly to bypass DB lock in memory test
        inner_0940 = sched_mod.sunday_0940_email_job.__wrapped__ if hasattr(sched_mod.sunday_0940_email_job, "__wrapped__") else None
        if inner_0940 is not None:
            asyncio.run(inner_0940())
        assert not mock_phase6.called

    mock_lifecycle = MagicMock()
    mock_lifecycle.discover_current_weekly = AsyncMock(return_value=1)
    mock_lifecycle.generate_sunday_report = AsyncMock(return_value={})
    with patch("backend.services.sunday_lifecycle.SundayLifecycle", return_value=mock_lifecycle):
        asyncio.run(sched_mod.sunday_1000_report_job())
    mock_lifecycle.generate_sunday_report.assert_awaited_once_with(1, send_email=False)


def test_0950_approval_gate_never_auto_emails_and_confirms_to_real_staff():
    import io
    import openpyxl
    from backend.models import User
    from backend.exporters.excel_exporter import export_excel_from_dataset
    from backend.services.schedule_service import (
        confirm_and_send_weekly_reports,
        get_pending_approval_prompt,
        prepare_weekly_approval_prompt,
    )

    # 1. Verify Excel Row 5 header accurately prints non-zero Total Roster
    xbytes = export_excel_from_dataset({
        "contestName": "Weekly Contest 533",
        "sessionDate": "20.12.2026",
        "rows": [
            {"regNo": "732224CC001", "name": "Aarav K", "dept": "CSE(CS)", "year": "III Year", "status": "PUBLIC", "q1": 1, "q2": 1, "q3": 0, "q4": 0},
            {"regNo": "732224CC002", "name": "Divya R", "dept": "CSE(CS)", "year": "III Year", "status": "NOT_ATTENDED", "q1": 0, "q2": 0, "q3": 0, "q4": 0},
        ],
    })
    wb = openpyxl.load_workbook(io.BytesIO(xbytes), data_only=True)
    meta_row = str(wb["Executive Summary"].cell(5, 1).value)
    assert "Total Roster: 2 Students" in meta_row
    assert "Total Roster: 0 Students" not in meta_row

    # 2. Verify 09:50 prep creates AWAITING_APPROVAL without calling send_email, and Confirm sends to real staff + dept recipients only
    db = _make_memory_db()
    try:
        kolkata = pytz.timezone("Asia/Kolkata")
        now_ist = kolkata.localize(datetime.datetime(2026, 12, 20, 9, 50, 0))

        d_cs = Department(name="CSE Cyber Security", code="CSE(CS)")
        d_it = Department(name="Information Technology", code="IT")
        db.add_all([d_cs, d_it])
        db.commit()

        db.add_all([
            User(username="real_admin", email="real.admin@nandhaengg.org", hashed_password="x", role="Admin", is_active=True),
            User(username="iso_admin", email="iso_admin@college.edu", hashed_password="x", role="Admin", is_active=True),
            User(username="hod_it", email="hod.it@nandhaengg.org", hashed_password="x", role="HOD", department_id=d_it.id, is_active=True),
            User(username="fac_cs", email="sharma@nandhaengg.org", hashed_password="x", role="Faculty", department_id=d_cs.id, is_active=True),
            User(username="fake_staff", email="iso_staff_a@college.edu", hashed_password="x", role="Faculty", department_id=d_cs.id, is_active=True),
            ReportEmailRecipient(name="Admin", email="admin@nandhaengg.org", role="ADMIN", department="ALL", is_active=True, receive_weekly_reports=True),
        ])
        sess = WeeklySession(
            academic_year="2026-27",
            week_number=51,
            session_code="WEEK-2026-12-20",
            session_date="20.12.2026",
            contest_id="weekly-contest-533",
            contest_name="Weekly Contest 533",
            status="FINALIZED",
            finalized=True,
        )
        db.add(sess)
        db.commit()

        sent_calls = []

        def fake_send_email(recipient, subject, html_body, attachments=None, **kwargs):
            sent_calls.append({"recipient": recipient, "filenames": [fn for fn, _ in (attachments or [])]})
            return True, None

        def fake_get_dataset(report_id, _db, dept="ALL", year="ALL", attendance="ALL", **kwargs):
            if dept == "ALL":
                return {
                    "contestName": "Weekly Contest 533",
                    "rows": [{"dept": "CSE(CS)"}, {"dept": "IT"}],
                    "metrics": {"officialAttended": 2},
                }, "NEC_WC533_All-Depts_All-Yrs_20Dec2026"
            return {
                "contestName": "Weekly Contest 533",
                "deptFilter": dept,
                "rows": [{"dept": dept}],
                "metrics": {"officialAttended": 1},
            }, f"NEC_WC533_{dept.replace('(', '-').replace(')', '')}_All-Yrs_20Dec2026"

        notif_calls = []

        def fake_emit_event(**kwargs):
            notif_calls.append(kwargs)
            return {"status": "SUCCESS", "fcm_dispatched": 1}

        with patch("backend.services.schedule_service.datetime") as mock_dt, \
             patch("backend.routes.reports._get_dataset_for_id", side_effect=fake_get_dataset), \
             patch("backend.exporters.excel_exporter.export_excel_from_dataset", return_value=b"XLSX"), \
             patch("backend.services.email_service.send_email", side_effect=fake_send_email), \
             patch("backend.services.notification_service.NotificationService.emit_event", side_effect=fake_emit_event):
            mock_dt.datetime.now.side_effect = lambda tz=None: now_ist if tz else datetime.datetime.now(datetime.timezone.utc)
            mock_dt.timezone = datetime.timezone
            mock_dt.timedelta = datetime.timedelta
            mock_dt.time = datetime.time
            mock_dt.combine = datetime.datetime.combine

            prompt = asyncio.run(prepare_weekly_approval_prompt(db))
            assert prompt["status"] == "AWAITING_APPROVAL"
            assert prompt["all_staff_recipients_count"] == 4  # real.admin + Admin recipient + hod.it + sharma (synthetic excluded)
            assert prompt["admin_alert_email_sent"] is True
            assert prompt["fcm_dispatched_count"] >= 1

            # 09:50 prep sends ONLY short reminder email (0 Excel attachments) to real Admin(s) — zero staff/HOD emails!
            assert all(c["filenames"] == [] for c in sent_calls)
            alert_recipients = {c["recipient"] for c in sent_calls}
            assert "real.admin@nandhaengg.org" in alert_recipients
            assert "iso_admin@college.edu" not in alert_recipients
            assert "hod.it@nandhaengg.org" not in alert_recipients
            assert "sharma@nandhaengg.org" not in alert_recipients

            # FCM push deep-links straight into popup and excludes synthetic admins
            assert any(n.get("recipient_target") == "real.admin@nandhaengg.org" and n.get("route") == "/?openApproval=1" for n in notif_calls)
            assert not any(n.get("recipient_target") == "iso_admin@college.edu" for n in notif_calls)

            # Second force_refresh on same day must NOT duplicate the Admin reminder email
            pre_count = len(sent_calls)
            asyncio.run(prepare_weekly_approval_prompt(db, force_refresh=True))
            assert len(sent_calls) == pre_count

            pending = asyncio.run(get_pending_approval_prompt(db))
            assert pending["has_pending"] is True

            sent_calls.clear()
            res = asyncio.run(confirm_and_send_weekly_reports(db, include_all_staff=True, selected_emails=["hod.it@nandhaengg.org"]))
            assert res["success"] is True

            by_rec = {c["recipient"]: c["filenames"] for c in sent_calls}
            assert list(by_rec.keys()) == ["hod.it@nandhaengg.org"]
            assert by_rec["hod.it@nandhaengg.org"] == ["NEC_WC533_IT_All-Yrs_20Dec2026.xlsx"]
            assert "iso_staff_a@college.edu" not in by_rec

            after = asyncio.run(get_pending_approval_prompt(db))
            assert after["has_pending"] is False
    finally:
        db.close()
