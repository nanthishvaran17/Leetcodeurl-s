"""Regression tests verifying auth commit consolidation, scope cache hits, and single-pass public stats."""

import datetime
from unittest.mock import patch
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from fastapi.testclient import TestClient

from backend.database import Base, get_db
from backend.main import app, purge_api_memory_cache
from backend.models import Department, Student, User, StaffVerification
from backend.routes.auth import get_password_hash, _get_user_dept_scope
from backend.cache import cache


def _make_isolated_session():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionTesting = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    return engine, SessionTesting


def test_login_single_commit_and_cached_scope():
    engine, SessionTesting = _make_isolated_session()
    db = SessionTesting()
    commit_count = 0

    @event.listens_for(db, "after_commit")
    def _on_commit(_session):
        nonlocal commit_count
        commit_count += 1

    try:
        dept = Department(name="Computer Science", code="CSE")
        db.add(dept)
        db.flush()

        user = User(
            username="speed_faculty_test",
            email="speed.faculty@nandhaengg.org",
            full_name="Speed Faculty",
            hashed_password=get_password_hash("FastPass@123"),
            role="faculty",
            department_id=dept.id,
            is_active=True,
        )
        db.add(user)
        db.flush()
        db.add(
            StaffVerification(
                user_id=user.id,
                employee_id="FAC-101",
                official_email="speed.faculty@nandhaengg.org",
                department_id=dept.id,
                designation="Assistant Professor",
                verification_status="VERIFIED",
            )
        )
        db.commit()
        db.refresh(user)

        cache.clear()
        purge_api_memory_cache()
        commit_count = 0

        def _override_get_db():
            try:
                yield db
            finally:
                pass

        app.dependency_overrides[get_db] = _override_get_db
        with patch("backend.database.SessionLocal", SessionTesting):
            with TestClient(app) as client:
                res = client.post(
                    "/api/auth/login",
                    json={"username": "speed.faculty@nandhaengg.org", "password": "FastPass@123"},
                )
                assert res.status_code == 200, res.text
                payload = res.json()
                assert payload["access_token"]
                assert payload["user"]["department_code"] == "CSE"
                assert commit_count == 1, f"Expected 1 synchronous commit during login, got {commit_count}"

                # Second scope resolution for same user/role/dept must hit cache with zero SQL queries
                sql_queries = []

                def _before_exec(conn, cursor, statement, parameters, context, executemany):
                    sql_queries.append(statement)

                event.listen(engine, "before_cursor_execute", _before_exec)
                try:
                    scope_cached = _get_user_dept_scope(db, user)
                finally:
                    event.remove(engine, "before_cursor_execute", _before_exec)

                assert scope_cached["department_code"] == "CSE"
                assert len(sql_queries) == 0, f"Expected 0 SQL queries on cached scope lookup, got {len(sql_queries)}"
    finally:
        app.dependency_overrides.pop(get_db, None)
        db.close()
        engine.dispose()


def test_public_stats_single_student_scan_and_cache():
    engine, SessionTesting = _make_isolated_session()
    db = SessionTesting()
    try:
        dept = Department(name="Artificial Intelligence", code="AI&DS")
        db.add(dept)
        db.flush()
        db.add(Student(reg_no="732224AD001", name="Student One", username="stud_one", department_id=dept.id, year_level="II", is_active=True))
        db.add(Student(reg_no="732224AD002", name="Student Two", username="", department_id=dept.id, year_level="II", is_active=True))
        db.commit()

        cache.clear()
        purge_api_memory_cache()
        student_scans = []

        def _before_exec(conn, cursor, statement, parameters, context, executemany):
            if "students" in statement.lower():
                student_scans.append(statement)

        def _override_get_db():
            try:
                yield db
            finally:
                pass

        app.dependency_overrides[get_db] = _override_get_db
        event.listen(engine, "before_cursor_execute", _before_exec)
        try:
            with TestClient(app) as client:
                r1 = client.get("/api/public/stats")
                assert r1.status_code == 200
                data1 = r1.json()
                assert data1["total"] == 2
                assert data1["verified"] == 1
                assert data1["department_count"] == 1
                assert len(student_scans) == 1, f"Expected single Student scan, got {len(student_scans)}"

                r2 = client.get("/api/public/stats")
                assert r2.status_code == 200
                assert len(student_scans) == 1
        finally:
            event.remove(engine, "before_cursor_execute", _before_exec)
    finally:
        app.dependency_overrides.pop(get_db, None)
        db.close()
        engine.dispose()
