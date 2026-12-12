from types import SimpleNamespace
from unittest.mock import patch
import datetime
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.models import (
    Base,
    Department,
    FacultyStudentAssignment,
    NotificationPreference,
    NotificationRecord,
    Student,
    User,
    WeeklyPublicResult,
    WeeklySession,
)
from backend.services.automatic_notification_engine import AutomaticNotificationEngine
from backend.services.notification_service import EVENT_CATEGORY_MAP, NotificationService
from backend.services.sunday_autopilot import UniversalWeeklyContestAutopilot


@pytest.fixture
def notif_db(monkeypatch):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    monkeypatch.setattr("backend.services.notification_service.SessionLocal", TestingSessionLocal)
    monkeypatch.setattr("backend.services.notification_service.FIREBASE_ADMIN_AVAILABLE", False)

    db = TestingSessionLocal()
    try:
        dept = Department(id=1, name="CSE Cyber Security", code="CSE(CS)")
        db.add(dept)

        faculty = User(id=10, username="fac1", email="fac1@nandha.edu.in", hashed_password="x", full_name="Faculty One", role="Faculty", department_id=1, is_active=True)
        hod = User(id=11, username="hod1", email="hod1@nandha.edu.in", hashed_password="x", full_name="HOD One", role="HOD", department_id=1, is_active=True)
        admin = User(id=12, username="admin1", email="admin1@nandha.edu.in", hashed_password="x", full_name="Admin One", role="Admin", department_id=1, is_active=True)
        principal = User(id=13, username="prin1", email="prin1@nandha.edu.in", hashed_password="x", full_name="Principal One", role="Principal", department_id=None, is_active=True)
        db.add_all([faculty, hod, admin, principal])

        s_attended = Student(id=101, reg_no="732224CC001", name="ARUN KUMAR", username="arun_lc", email="arun@nandha.edu.in", department_id=1, year_level="III Year", is_active=True)
        s_absent = Student(id=102, reg_no="732224CC002", name="DIVYA SHREE", username="divya_lc", email="divya@nandha.edu.in", department_id=1, year_level="III Year", is_active=True)
        db.add_all([s_attended, s_absent])

        db.add(FacultyStudentAssignment(faculty_id=10, student_id=101))
        db.add(FacultyStudentAssignment(faculty_id=10, student_id=102))

        session = WeeklySession(
            id=50,
            contest_name="Weekly Contest 532",
            contest_id="weekly-contest-532",
            session_date="13.12.2026",
            status="FINALIZED",
            pipeline_state="FINALIZED",
            total_students=2,
            official_participants=1,
            virtual_participants=0,
            not_participated=1,
        )
        db.add(session)
        db.add(
            WeeklyPublicResult(
                session_id=50,
                student_id=101,
                reg_no="732224CC001",
                name="ARUN KUMAR",
                dept="CSE(CS)",
                year="III Year",
                participation_status="OFFICIAL_ATTENDED",
                total_contest_solved=3,
            )
        )
        db.commit()
        yield db
    finally:
        db.close()


def test_role_recipient_resolution_all_staff_vs_strict_staff(notif_db):
    strict_staff = {r["email"] for r in NotificationService.resolve_recipients(notif_db, "ROLE", "STAFF")}
    assert strict_staff == {"fac1@nandha.edu.in"}

    all_staff = {r["email"] for r in NotificationService.resolve_recipients(notif_db, "ROLE", "ALL_STAFF")}
    assert all_staff == {
        "fac1@nandha.edu.in",
        "hod1@nandha.edu.in",
        "admin1@nandha.edu.in",
        "prin1@nandha.edu.in",
    }


def test_contest_end_broadcast_reaches_admin_hod_principal_and_faculty(notif_db):
    res = AutomaticNotificationEngine.emit_contest_finalized_sync_broadcast(notif_db, session_id=50)
    assert res["success"] is True

    records = notif_db.query(NotificationRecord).filter_by(event_type="CONTEST_RESULTS_SYNCED").all()
    recipients = {r.recipient_user_id for r in records}
    assert recipients == {
        "fac1@nandha.edu.in",
        "hod1@nandha.edu.in",
        "admin1@nandha.edu.in",
        "prin1@nandha.edu.in",
    }


def test_sunday_role_summaries_include_absentee_names_for_all_roles(notif_db):
    assert EVENT_CATEGORY_MAP["SUNDAY_CONTEST_ADMIN_SUMMARY"] == "attendance"
    assert EVENT_CATEGORY_MAP["SUNDAY_CONTEST_HOD_SUMMARY"] == "attendance"
    assert EVENT_CATEGORY_MAP["SUNDAY_CONTEST_PRINCIPAL_SUMMARY"] == "attendance"

    summary = AutomaticNotificationEngine.emit_sunday_contest_role_summaries(notif_db, session_id=50)
    assert summary["faculty_dispatched"] == 1
    assert summary["hod_dispatched"] == 1
    assert summary["principal_dispatched"] == 1
    assert summary["admin_dispatched"] == 1

    for target_email in (
        "fac1@nandha.edu.in",
        "hod1@nandha.edu.in",
        "admin1@nandha.edu.in",
        "prin1@nandha.edu.in",
    ):
        rec = (
            notif_db.query(NotificationRecord)
            .filter(
                NotificationRecord.recipient_user_id == target_email,
                NotificationRecord.event_type.ilike("SUNDAY_CONTEST_%_SUMMARY"),
            )
            .first()
        )
        assert rec is not None, f"Missing summary record for {target_email}"
        assert "DIVYA SHREE" in rec.body
        assert "732224CC002" in rec.body
        assert "ARUN KUMAR" not in rec.body or target_email == "fac1@nandha.edu.in"


def test_live_monitoring_emits_idempotent_update_and_ending_alerts(notif_db):
    autopilot = UniversalWeeklyContestAutopilot()
    reconcile_stub = {"success": True, "live_attended": 1, "data_errors": 0, "total_roster": 2}

    fake_0835 = datetime.datetime(2026, 12, 13, 8, 35, 0)
    fake_0920 = datetime.datetime(2026, 12, 13, 9, 20, 0)

    with patch(
        "backend.services.sunday_autopilot.UniversalContestReconciliationEngine.reconcile_contest",
        return_value=reconcile_stub,
    ):
        with patch("backend.services.sunday_autopilot.get_current_ist_datetime", return_value=fake_0835):
            r1 = autopilot.phase_3_live_monitoring_cycle(session_id=50, db=notif_db)
            r2 = autopilot.phase_3_live_monitoring_cycle(session_id=50, db=notif_db)
            assert r1["success"] is True and r2["success"] is True

        with patch("backend.services.sunday_autopilot.get_current_ist_datetime", return_value=fake_0920):
            r3 = autopilot.phase_3_live_monitoring_cycle(session_id=50, db=notif_db)
            assert r3["success"] is True

    updates = notif_db.query(NotificationRecord).filter_by(event_type="CONTEST_UPDATED").all()
    ending = notif_db.query(NotificationRecord).filter_by(event_type="CONTEST_ENDING").all()
    # One notification per active user+student (6 recipients) for checkpoint 0830 and one set for 0915 ending
    assert len({u.event_id for u in updates}) == 1
    assert len({e.event_id for e in ending}) == 1
