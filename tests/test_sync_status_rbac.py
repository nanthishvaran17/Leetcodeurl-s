"""
Tests strict RBAC scoping for Live Synchronization Engine endpoints
(Faculty Mentor allocated cohort, HOD department cohort, Global Admin).
"""

import datetime
from starlette.requests import Request
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.models import (
    Base,
    Department,
    FacultyStudentAssignment,
    LeetCodeProfileStats,
    Student,
    User,
)
from backend.cache import cache
from backend.routes.sync import (
    get_current_sync_status,
    get_data_freshness_metadata,
    get_failed_sync_students,
)
from backend.services.live_sync_service import sync_tracker


def _make_memory_db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    return SessionLocal()


def _fake_request() -> Request:
    return Request({"type": "http", "method": "GET", "path": "/api/sync/status", "headers": []})


def test_sync_status_and_freshness_strictly_scoped_for_faculty_mentor():
    cache.clear()
    db = _make_memory_db()
    try:
        dept_cs = Department(id=1, code="CSE(CS)", name="Cyber Security")
        dept_it = Department(id=2, code="IT", name="Information Technology")
        db.add_all([dept_cs, dept_it])

        faculty = User(
            id=10,
            username="klothunga",
            email="klothunga@nandhaengg.org",
            full_name="Mr.R.Klothungasuryapandi",
            role="Faculty Mentor",
            hashed_password="x",
            is_active=True,
        )
        admin = User(
            id=1,
            username="admin",
            email="admin@nandhaengg.org",
            full_name="Super Admin",
            role="Admin",
            hashed_password="x",
            is_active=True,
        )
        db.add_all([faculty, admin])

        students = [
            Student(id=101, reg_no="732224CC001", name="Mentee One", username="m1", department_id=1, year_level="III", is_active=True),
            Student(id=102, reg_no="732224CC002", name="Mentee Two", username="m2", department_id=1, year_level="III", is_active=True),
            Student(id=201, reg_no="732224CC003", name="Other CS Student", username="o1", department_id=1, year_level="III", is_active=True),
            Student(id=202, reg_no="732224IT001", name="Other IT Student", username="o2", department_id=2, year_level="III", is_active=True),
            Student(id=203, reg_no="732224IT002", name="Failed IT Student", username="o3", department_id=2, year_level="III", is_active=True),
        ]
        db.add_all(students)

        stats = [
            LeetCodeProfileStats(student_id=101, total_solved=50, sync_status="success"),
            LeetCodeProfileStats(student_id=102, total_solved=25, sync_status="success"),
            LeetCodeProfileStats(student_id=201, total_solved=10, sync_status="success"),
            LeetCodeProfileStats(student_id=202, total_solved=None, sync_status="pending"),
            LeetCodeProfileStats(student_id=203, total_solved=None, sync_status="failed", error_message="Timeout"),
        ]
        db.add_all(stats)

        db.add_all([
            FacultyStudentAssignment(faculty_id=10, student_id=101, is_active=True),
            FacultyStudentAssignment(faculty_id=10, student_id=102, is_active=True),
        ])
        db.commit()

        # 1. Faculty Mentor must see ONLY their 2 allocated mentees (never 5 global students)
        fac_status = get_current_sync_status(_fake_request(), db=db, current_user=faculty)
        assert fac_status["is_scoped"] is True
        assert fac_status["total_students"] == 2
        assert fac_status["total"] == 2
        assert fac_status["successful"] == 2
        assert fac_status["failed"] == 0
        assert fac_status["pending_usernames"] == 0
        assert "2/2 scoped student profiles verified" in fac_status["recent_logs"][0]

        fac_fresh = get_data_freshness_metadata(db=db, current_user=faculty)
        assert fac_fresh["is_scoped"] is True
        assert fac_fresh["total_students"] == 2
        assert fac_fresh["verified_count"] == 2

        fac_failed = get_failed_sync_students(db=db, current_user=faculty)
        assert fac_failed == []

        # 2. Global Admin still sees all 5 students across institution
        adm_status = get_current_sync_status(_fake_request(), db=db, current_user=admin)
        assert adm_status["is_scoped"] is False
        assert adm_status["total_students"] == 5
        assert adm_status["successful"] == 3
        assert adm_status["pending_usernames"] == 1
        assert adm_status["failed"] == 1

        adm_failed = get_failed_sync_students(db=db, current_user=admin)
        assert len(adm_failed) == 1
        assert adm_failed[0]["student_id"] == 203

        # 3. During an active global sync run, Faculty status filters out unallocated students
        sync_tracker.start("TEST-GLOBAL-RUN", total=5, triggered_by="admin")
        sync_tracker.record_student_completion("Other IT Student", "o2", "SUCCESS", total_solved=99, reg_no="732224IT001", student_id=202)
        sync_tracker.record_student_completion("Mentee One", "m1", "SUCCESS", total_solved=55, reg_no="732224CC001", student_id=101)
        # Move tracker current to unallocated student to ensure it is masked for faculty
        sync_tracker.set_current("Other IT Student", "o2")
        try:
            running_fac = get_current_sync_status(_fake_request(), db=db, current_user=faculty)
            assert running_fac["is_running"] is True
            assert running_fac["total_students"] == 2
            assert len(running_fac["recent_completed"]) == 1
            assert running_fac["recent_completed"][0]["student_id"] == 101
            assert running_fac["current_student"] != "Other IT Student"
            assert running_fac["current_username"] is None
        finally:
            sync_tracker.finish("COMPLETED")
            sync_tracker.is_running = False
            sync_tracker.recent_completed = []
            sync_tracker.recent_logs = []
    finally:
        cache.clear()
        db.close()


def test_sync_status_uses_persisted_profile_timestamp_instead_of_current_time():
    cache.clear()
    db = _make_memory_db()
    try:
        department = Department(id=90, code="CSE", name="Computer Science")
        student = Student(
            id=901,
            reg_no="732224CC901",
            name="Timestamp Test",
            username="timestamp_test",
            department_id=department.id,
            year_level="III",
            is_active=True,
        )
        synced_at = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=3)
        stats = LeetCodeProfileStats(
            student_id=student.id,
            total_solved=12,
            sync_status="success",
            last_successful_sync=synced_at,
        )
        db.add_all([department, student, stats])
        db.commit()

        result = get_current_sync_status(
            _fake_request(),
            db=db,
            current_user=None,
        )

        reported_at = datetime.datetime.fromisoformat(result["last_successful_sync"])
        if reported_at.tzinfo is None:
            reported_at = reported_at.replace(tzinfo=datetime.timezone.utc)
        assert abs((reported_at - synced_at).total_seconds()) < 2
        assert result["data_freshness_status"] == "STALE"
    finally:
        cache.clear()
        db.close()
