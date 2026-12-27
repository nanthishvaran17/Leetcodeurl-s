from unittest.mock import patch
import datetime
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.models import (
    Base,
    Department,
    FacultyStudentAssignment,
    LeetCodeProfileStats,
    NotificationRecord,
    Student,
    StudentStatSnapshot,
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
        dept1 = Department(id=1, name="CSE Cyber Security", code="CSE(CS)")
        dept2 = Department(id=2, name="Information Technology", code="IT")
        db.add_all([dept1, dept2])

        faculty = User(id=10, username="fac1", email="fac1@nandha.edu.in", hashed_password="x", full_name="Faculty One", role="Faculty", department_id=1, is_active=True)
        faculty_other = User(id=14, username="fac2", email="fac2@nandha.edu.in", hashed_password="x", full_name="Faculty Two", role="Faculty", department_id=2, is_active=True)
        hod = User(id=11, username="hod1", email="hod1@nandha.edu.in", hashed_password="x", full_name="HOD One", role="HOD", department_id=1, is_active=True)
        hod_it = User(id=15, username="hod_it", email="hod_it@nandha.edu.in", hashed_password="x", full_name="HOD IT", role="HOD", department_id=2, is_active=True)
        admin = User(id=12, username="admin1", email="admin1@nandha.edu.in", hashed_password="x", full_name="Admin One", role="Admin", department_id=1, is_active=True)
        principal = User(id=13, username="prin1", email="prin1@nandha.edu.in", hashed_password="x", full_name="Principal One", role="Principal", department_id=None, is_active=True)
        db.add_all([faculty, faculty_other, hod, hod_it, admin, principal])

        s_attended = Student(id=101, reg_no="732224CC001", name="ARUN KUMAR", username="arun_lc", email="arun@nandha.edu.in", department_id=1, year_level="III Year", is_active=True)
        s_absent = Student(id=102, reg_no="732224CC002", name="DIVYA SHREE", username="divya_lc", email="divya@nandha.edu.in", department_id=1, year_level="III Year", is_active=True)
        s_it = Student(id=103, reg_no="732224IT001", name="KARTHIK IT", username="karthik_lc", email="karthik@nandha.edu.in", department_id=2, year_level="III Year", is_active=True)
        db.add_all([s_attended, s_absent, s_it])

        db.add(FacultyStudentAssignment(faculty_id=10, student_id=101, is_active=True))
        db.add(FacultyStudentAssignment(faculty_id=10, student_id=102, is_active=True))
        db.add(FacultyStudentAssignment(faculty_id=14, student_id=103, is_active=True))

        now_utc = datetime.datetime.now(datetime.timezone.utc)
        db.add_all([
            LeetCodeProfileStats(student_id=101, total_solved=260, easy_solved=150, medium_solved=90, hard_solved=20, last_updated=now_utc),
            LeetCodeProfileStats(student_id=102, total_solved=0, easy_solved=0, medium_solved=0, hard_solved=0, last_updated=now_utc - datetime.timedelta(days=5)),
            LeetCodeProfileStats(student_id=103, total_solved=150, easy_solved=100, medium_solved=40, hard_solved=10, last_updated=now_utc),
        ])
        db.add(StudentStatSnapshot(student_id=101, total_solved=260, delta_total=12, captured_at=now_utc))

        session = WeeklySession(
            id=50,
            contest_name="Weekly Contest 532",
            contest_id="weekly-contest-532",
            session_date="13.12.2026",
            status="FINALIZED",
            pipeline_state="FINALIZED",
            total_students=3,
            official_participants=1,
            virtual_participants=0,
            not_participated=2,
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
    assert strict_staff == {"fac1@nandha.edu.in", "fac2@nandha.edu.in"}

    all_staff = {r["email"] for r in NotificationService.resolve_recipients(notif_db, "ROLE", "ALL_STAFF")}
    assert all_staff == {
        "fac1@nandha.edu.in",
        "fac2@nandha.edu.in",
        "hod1@nandha.edu.in",
        "hod_it@nandha.edu.in",
        "admin1@nandha.edu.in",
        "prin1@nandha.edu.in",
    }


def test_contest_end_broadcast_reaches_admin_hod_principal_and_faculty(notif_db):
    # Simulate stale session.not_participated = 0 (like Weekly Contest 532 screenshot bug)
    sess = notif_db.query(WeeklySession).filter_by(id=50).first()
    sess.not_participated = 0
    notif_db.commit()

    res = AutomaticNotificationEngine.emit_contest_finalized_sync_broadcast(notif_db, session_id=50)
    assert res["success"] is True

    records = notif_db.query(NotificationRecord).filter_by(event_type="CONTEST_RESULTS_SYNCED").all()
    by_user = {r.recipient_user_id: r for r in records}
    assert {"fac1@nandha.edu.in", "fac2@nandha.edu.in", "hod1@nandha.edu.in", "admin1@nandha.edu.in", "prin1@nandha.edu.in"}.issubset(by_user.keys())

    # Strict RBAC: fac1 has ONLY 2 allocated mentees (ARUN KUMAR, DIVYA SHREE), never college-wide 3 or IT student KARTHIK IT
    fac1_rec = by_user["fac1@nandha.edu.in"]
    assert "Total Allocated Mentees: 2" in fac1_rec.body
    assert "Attended: 1 (Official Live: 1 | Virtual: 0)" in fac1_rec.body
    assert "Absent / Not Attended: 1" in fac1_rec.body
    assert "DIVYA SHREE" in fac1_rec.body
    assert "KARTHIK IT" not in fac1_rec.body

    # Strict RBAC: fac2 has ONLY 1 allocated mentee (KARTHIK IT)
    fac2_rec = by_user["fac2@nandha.edu.in"]
    assert "Total Allocated Mentees: 1" in fac2_rec.body
    assert "DIVYA SHREE" not in fac2_rec.body

    # Strict RBAC: HOD CSE(CS) sees Dept 1 (2 students), not IT
    hod1_rec = by_user["hod1@nandha.edu.in"]
    assert "Total CSE(CS) Students: 2" in hod1_rec.body
    assert "KARTHIK IT" not in hod1_rec.body

    # Admin sees real college-wide absentees (2) even though session.not_participated was stale 0
    admin_rec = by_user["admin1@nandha.edu.in"]
    assert "Total Students Tracked: 3" in admin_rec.body
    assert "Absent / Not Attended: 2" in admin_rec.body


def test_faculty_mentor_role_variant_and_inactive_assignment_isolation(notif_db):
    mentor_u = User(
        id=20,
        username="mentor20",
        email="mentor20@nandha.edu.in",
        hashed_password="x",
        full_name="Mr. Mentor Twenty",
        role="Faculty Mentor",
        department_id=1,
        is_active=True,
    )
    notif_db.add(mentor_u)
    notif_db.flush()

    # Re-assign student 101 actively to mentor20 and keep 102 inactive for mentor20
    notif_db.query(FacultyStudentAssignment).filter_by(student_id=101).delete()
    notif_db.add(FacultyStudentAssignment(faculty_id=20, student_id=101, is_active=True))
    notif_db.commit()

    # Inactive assignment for another student 103 should NOT leak into mentor20's notifications
    notif_db.query(FacultyStudentAssignment).filter_by(student_id=103).update({"faculty_id": 20, "is_active": False})
    notif_db.commit()

    res = AutomaticNotificationEngine.emit_contest_finalized_sync_broadcast(notif_db, session_id=50)
    assert res["success"] is True

    mentor_rec = notif_db.query(NotificationRecord).filter_by(
        recipient_user_id="mentor20@nandha.edu.in",
        event_type="CONTEST_RESULTS_SYNCED",
    ).first()
    assert mentor_rec is not None
    assert "Total Allocated Mentees: 1" in mentor_rec.body
    assert "Attended: 1" in mentor_rec.body
    assert "KARTHIK IT" not in mentor_rec.body


def test_sunday_role_summaries_include_absentee_names_for_all_roles(notif_db):
    assert EVENT_CATEGORY_MAP["SUNDAY_CONTEST_ADMIN_SUMMARY"] == "attendance"
    assert EVENT_CATEGORY_MAP["SUNDAY_CONTEST_HOD_SUMMARY"] == "attendance"
    assert EVENT_CATEGORY_MAP["SUNDAY_CONTEST_PRINCIPAL_SUMMARY"] == "attendance"

    summary = AutomaticNotificationEngine.emit_sunday_contest_role_summaries(notif_db, session_id=50)
    assert summary["faculty_dispatched"] == 2
    assert summary["hod_dispatched"] == 2
    assert summary["principal_dispatched"] == 1
    assert summary["admin_dispatched"] == 1

    # Strict RBAC: HOD CSE(CS) sees DIVYA SHREE but never IT student KARTHIK IT
    hod_cs_rec = notif_db.query(NotificationRecord).filter_by(
        recipient_user_id="hod1@nandha.edu.in",
        event_type="SUNDAY_CONTEST_HOD_SUMMARY",
    ).first()
    assert hod_cs_rec is not None
    assert "DIVYA SHREE" in hod_cs_rec.body
    assert "KARTHIK IT" not in hod_cs_rec.body


def test_live_monitoring_emits_rbac_idempotent_update_and_ending_alerts(notif_db):
    autopilot = UniversalWeeklyContestAutopilot()
    reconcile_stub = {"success": True, "live_attended": 1, "data_errors": 0, "total_roster": 3}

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

    fac1_upd = notif_db.query(NotificationRecord).filter_by(
        recipient_user_id="fac1@nandha.edu.in", event_type="CONTEST_UPDATED"
    ).all()
    assert len(fac1_upd) == 1  # idempotent on second 08:35 poll
    assert "Allocated: 1/2" in fac1_upd[0].title
    assert "DIVYA SHREE" in fac1_upd[0].body
    assert "KARTHIK IT" not in fac1_upd[0].body

    std_ending = notif_db.query(NotificationRecord).filter_by(
        recipient_user_id="arun@nandha.edu.in", event_type="CONTEST_ENDING"
    ).all()
    assert len(std_ending) == 1
    assert "DIVYA SHREE" not in std_ending[0].body  # Student never sees peer absentee list


def test_friday_old_vs_new_rbac_comparison(notif_db):
    assert EVENT_CATEGORY_MAP["FRIDAY_OLD_VS_NEW_SUMMARY"] == "contests"
    dataset = {
        "metadata": {"period_w1": "W531", "period_w0": "W532"},
        "summary": {"total_solved": 410, "weekly_new_solved": 45, "growth_pct": 12.3, "improved_students": 2},
        "department_list": [
            {"department": "CSE(CS)", "weekly_new": 30},
            {"department": "IT", "weekly_new": 15},
        ],
        "students": [
            {"id": 101, "reg_no": "732224CC001", "name": "ARUN KUMAR", "prev_solved": 230, "current_solved": 260, "weekly_delta": 30},
            {"id": 102, "reg_no": "732224CC002", "name": "DIVYA SHREE", "prev_solved": 0, "current_solved": 0, "weekly_delta": 0},
            {"id": 103, "reg_no": "732224IT001", "name": "KARTHIK IT", "prev_solved": 135, "current_solved": 150, "weekly_delta": 15},
        ],
    }

    res = AutomaticNotificationEngine.emit_friday_old_vs_new_comparison(
        db=notif_db, dataset=dataset, period_id="W532_13.12.2026", contest_label="Weekly Contest 532"
    )
    assert res["faculty"] == 2
    assert res["hod"] == 2
    assert res["leadership"] == 2

    fac1_rec = notif_db.query(NotificationRecord).filter_by(
        recipient_user_id="fac1@nandha.edu.in", event_type="FRIDAY_OLD_VS_NEW_SUMMARY"
    ).first()
    assert fac1_rec is not None
    assert "Old Total Solved: 230 -> New Total Solved: 260 (+30 net new)" in fac1_rec.body
    assert "KARTHIK IT" not in fac1_rec.body

    admin_rec = notif_db.query(NotificationRecord).filter_by(
        recipient_user_id="admin1@nandha.edu.in", event_type="FRIDAY_OLD_VS_NEW_SUMMARY"
    ).first()
    assert admin_rec is not None
    assert "Old Solved Total: 365 -> New Solved Total: 410" in admin_rec.body
    assert "CSE(CS): +30, IT: +15" in admin_rec.body


def test_same_day_100_solved_surge_rbac_and_sunday_awareness(notif_db):
    AutomaticNotificationEngine.check_and_emit_single_day_surge(
        db=notif_db, student_id=101, current_total=360, simulated_solved_today=105
    )

    surge_recs = notif_db.query(NotificationRecord).filter_by(event_type="STUDENT_DAILY_SURGE_MILESTONE").all()
    targets = {r.recipient_user_id for r in surge_recs}
    # Allocated mentor fac1 + Dept 1 HOD hod1 + Admin + Principal + Student Arun; NOT fac2 / hod_it
    assert "fac1@nandha.edu.in" in targets
    assert "hod1@nandha.edu.in" in targets
    assert "admin1@nandha.edu.in" in targets
    assert "prin1@nandha.edu.in" in targets
    assert "arun@nandha.edu.in" in targets
    assert "fac2@nandha.edu.in" not in targets
    assert "hod_it@nandha.edu.in" not in targets


def test_daily_faculty_performance_job_uses_real_delta_and_absent_names(notif_db):
    res = AutomaticNotificationEngine.run_daily_faculty_performance_job(notif_db)
    assert res["dispatched"] == 2

    fac1_daily = notif_db.query(NotificationRecord).filter_by(
        recipient_user_id="fac1@nandha.edu.in", event_type="DAILY_FACULTY_SUMMARY"
    ).first()
    assert fac1_daily is not None
    assert "Net Solved Today: +12" in fac1_daily.body
    assert "DIVYA SHREE (732224CC002)" in fac1_daily.body
    assert "KARTHIK IT" not in fac1_daily.body


def test_all_remaining_notification_engines_and_admin_alerts(notif_db):
    # Daily HOD, Principal & Admin Yesterday-vs-Today summaries
    hod_res = AutomaticNotificationEngine.run_daily_hod_performance_job(notif_db)
    prin_res = AutomaticNotificationEngine.run_daily_principal_executive_job(notif_db)
    adm_res = AutomaticNotificationEngine.run_daily_admin_executive_job(notif_db)
    assert hod_res["dispatched"] == 2
    assert prin_res["dispatched"] == 1
    assert adm_res["dispatched"] == 1

    hod1_daily = notif_db.query(NotificationRecord).filter_by(
        recipient_user_id="hod1@nandha.edu.in", event_type="DAILY_HOD_SUMMARY"
    ).first()
    assert hod1_daily is not None
    assert "Net Solved Today: +12" in hod1_daily.body
    assert "Cumulative Solved (Yest -> Today): 248 -> 260 (+12 net increase)" in hod1_daily.body

    adm1_daily = notif_db.query(NotificationRecord).filter_by(
        recipient_user_id="admin1@nandha.edu.in", event_type="DAILY_ADMIN_SUMMARY"
    ).first()
    assert adm1_daily is not None
    assert "Net Solved Today: +12" in adm1_daily.body
    assert "Dept Net Increases Today: CSE(CS): +12" in adm1_daily.body

    # Fetch surge (>=50 jump), Growth, Rating, Milestone, Inactivity
    fetch_res = AutomaticNotificationEngine.check_and_emit_fetch_surge_alert(
        notif_db, student_id=101, previous_total=200, current_total=260, delta_easy=20, delta_medium=30, delta_hard=10
    )
    growth_res = AutomaticNotificationEngine.check_and_emit_student_growth(
        notif_db, student_id=101, old_total=200, new_total=260
    )
    rating_res = AutomaticNotificationEngine.check_and_emit_rating_improvement(
        notif_db, student_id=101, old_rating=1500.0, new_rating=1580.0
    )
    mile_res = AutomaticNotificationEngine.check_and_emit_student_milestones(
        notif_db, student_id=101, old_solved=240, new_solved=260
    )
    assert len(fetch_res) >= 1 and fetch_res[0]["success"] is True
    assert len(growth_res) >= 1 and growth_res[0]["success"] is True
    assert len(rating_res) >= 1 and rating_res[0]["success"] is True
    assert len(mile_res) >= 1 and mile_res[0]["success"] is True

    # New student + Admin ops alerts (Sync Completed/Failed, Recovery, Data Verification, System Alert)
    assert AutomaticNotificationEngine.check_and_emit_new_student_added(notif_db, student_id=101)["success"] is True
    assert AutomaticNotificationEngine.check_and_emit_sync_completed_summary(
        notif_db, job_id="job_test_1", summary_data={"total_eligible": 3, "fetched": 3, "updated": 2}
    )["success"] is True
    assert AutomaticNotificationEngine.check_and_emit_sync_failed_summary(
        notif_db, job_id="job_test_2", error_message="Timeout test", affected_count=1
    )["success"] is True
    assert AutomaticNotificationEngine.emit_recovery_completed(notif_db, job_id="job_rec_1", recovered_count=1)["success"] is True
    assert AutomaticNotificationEngine.emit_data_verification_issue(notif_db, student_id=102, issue_description="Test drop")["success"] is True
    assert AutomaticNotificationEngine.emit_admin_system_alert(notif_db, alert_title="Test Alert", alert_message="Operational check")["success"] is True

    for expected_evt in (
        "DAILY_HOD_SUMMARY",
        "DAILY_PRINCIPAL_SUMMARY",
        "STUDENT_FETCH_SURGE_DELTA",
        "STUDENT_GROWTH_ALERT",
        "CONTEST_RATING_IMPROVED",
        "NEW_STUDENT_ADDED",
        "SYNC_COMPLETED_SUMMARY",
        "SYNC_FAILED_SUMMARY",
        "RECOVERY_COMPLETED",
        "DATA_VERIFICATION_ISSUE",
        "SYSTEM_AUTOMATION_ALERT",
    ):
        count = notif_db.query(NotificationRecord).filter_by(event_type=expected_evt).count()
        assert count >= 1, f"Expected notification record for {expected_evt}"
        assert NotificationService.resolve_category(expected_evt) in (
            "contests", "attendance", "reports", "announcements", "system", "assignments", "messages"
        )


def test_fcm_https_link_and_stale_token_guard(notif_db, monkeypatch):
    from types import SimpleNamespace
    from backend.models import FCMDevice
    from backend.services.notification_service import _is_stale_fcm_exception, _resolve_fcm_https_link

    # 1. HTTP IP origin must NOT emit an invalid http:// WebpushFCMOptions link
    monkeypatch.delenv("BASE_SITE_URL", raising=False)
    monkeypatch.setenv("FRONTEND_ORIGIN", "http://13.53.231.6")
    assert _resolve_fcm_https_link("/weekly-contest") is None

    # 2. HTTP DuckDNS origin auto-upgrades to HTTPS
    monkeypatch.setenv("BASE_SITE_URL", "http://nandha-leetcode.duckdns.org")
    assert _resolve_fcm_https_link("/weekly-contest") == "https://nandha-leetcode.duckdns.org/weekly-contest"

    # 3. Generic InvalidArgumentError must NEVER wipe active device tokens; UnregisteredError must
    class InvalidArgumentError(Exception):
        pass

    class UnregisteredError(Exception):
        pass

    assert _is_stale_fcm_exception(InvalidArgumentError("Invalid value at 'message.webpush.fcm_options.link'")) is False
    assert _is_stale_fcm_exception(UnregisteredError("Requested entity was not found")) is True

    # 4. Simulate Android FCM dispatch under legacy http://13.53.231.6 FRONTEND_ORIGIN
    monkeypatch.delenv("BASE_SITE_URL", raising=False)
    monkeypatch.setenv("FRONTEND_ORIGIN", "http://13.53.231.6")
    notif_db.add(FCMDevice(user_id="admin1@nandha.edu.in", device_token="tok_valid_1", platform="android", is_active=True))
    notif_db.commit()

    captured_msgs = []

    class FakeMessaging:
        class Notification:
            def __init__(self, **kw): self.kw = kw
        class AndroidConfig:
            def __init__(self, **kw): self.kw = kw
        class AndroidNotification:
            def __init__(self, **kw): self.kw = kw
        class APNSConfig:
            def __init__(self, **kw): self.kw = kw
        class APNSPayload:
            def __init__(self, **kw): self.kw = kw
        class Aps:
            def __init__(self, **kw): self.kw = kw
        class ApsAlert:
            def __init__(self, **kw): self.kw = kw
        class WebpushConfig:
            def __init__(self, **kw): self.kw = kw
        class WebpushNotification:
            def __init__(self, **kw): self.kw = kw
        class WebpushFCMOptions:
            def __init__(self, **kw): self.kw = kw
        class Message:
            def __init__(self, **kw): self.kw = kw

        @staticmethod
        def send_each(msgs):
            captured_msgs.extend(msgs)
            return SimpleNamespace(
                success_count=len(msgs),
                responses=[SimpleNamespace(success=True, exception=None) for _ in msgs],
            )

    monkeypatch.setattr("backend.services.notification_service.FIREBASE_ADMIN_AVAILABLE", True)
    monkeypatch.setattr("backend.services.notification_service.messaging", FakeMessaging)
    monkeypatch.setattr("backend.services.notification_service.firestore", None)
    monkeypatch.setattr("backend.services.notification_service.firebase_admin", SimpleNamespace(_apps={"default": True}))

    res = NotificationService.emit_event(
        event_type="CONTEST_STARTED",
        title="Weekly Contest LIVE",
        body="Contest started",
        recipient_scope="INDIVIDUAL",
        recipient_target="admin1@nandha.edu.in",
        route="/weekly-contest",
        priority="critical",
        event_id="test_contest_started_https_guard",
    )
    assert res["success"] is True
    assert res["fcm_dispatched"] == 1
    assert len(captured_msgs) == 1
    assert "fcm_options" not in captured_msgs[0].kw["webpush"].kw
    assert notif_db.query(FCMDevice).filter_by(device_token="tok_valid_1").first().is_active is True

