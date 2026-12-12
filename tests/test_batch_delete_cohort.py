import uuid
from fastapi.testclient import TestClient

from backend.main import app
from backend.database import SessionLocal
from backend.models import User, Department, Student, LeetCodeProfileStats, WeeklySession, WeeklyPublicResult
from backend.routes.auth import create_access_token


def _make_admin_headers(db):
    admin = db.query(User).filter(User.email == "nanthishvaran17@gmail.com").first()
    if not admin:
        admin = db.query(User).filter(User.role.ilike("%admin%")).first()
    token = create_access_token({"sub": admin.username, "email": admin.email, "role": admin.role})
    return {"Authorization": f"Bearer {token}"}


def test_preview_and_delete_cohort_by_dept_year():
    client = TestClient(app, raise_server_exceptions=False)
    tag = uuid.uuid4().hex[:6].upper()
    test_reg_1 = f"TESTDEL1_{tag}"
    test_reg_2 = f"TESTDEL2_{tag}"

    with SessionLocal() as db:
        headers = _make_admin_headers(db)
        dept = db.query(Department).filter(Department.code == "CSE(CS)").first() or db.query(Department).first()
        assert dept is not None

        s1 = Student(
            reg_no=test_reg_1,
            name=f"Cohort Test One {tag}",
            username=f"test_cohort_u1_{tag}",
            department_id=dept.id,
            year_level="II",
            college="NEC",
            is_active=True,
        )
        s2 = Student(
            reg_no=test_reg_2,
            name=f"Cohort Test Two {tag}",
            username=f"test_cohort_u2_{tag}",
            department_id=dept.id,
            year_level="II",
            college="NEC",
            is_active=True,
        )
        db.add_all([s1, s2])
        db.flush()

        # Attach child records to verify FK cascade deletion succeeds cleanly
        db.add(LeetCodeProfileStats(student_id=s1.id, total_solved=12, sync_status="verified", status="OK"))
        sess = db.query(WeeklySession).first()
        if sess:
            db.add(
                WeeklyPublicResult(
                    session_id=sess.id,
                    student_id=s1.id,
                    reg_no=s1.reg_no,
                    name=s1.name,
                    dept=dept.code,
                    year="II",
                    participation_status="PUBLIC_ATTENDED",
                    total_contest_solved=1,
                )
            )
        db.commit()
        s1_id, s2_id = s1.id, s2.id
        dept_code = dept.code

    try:
        # 1. Preview with omitted soft_delete (regression check for AttributeError -> 500)
        r_prev = client.post(
            "/api/students/preview-batch-delete",
            json={"department": dept_code, "year_level": "2nd Year"},
            headers=headers,
        )
        assert r_prev.status_code == 200, r_prev.text
        prev_data = r_prev.json()
        prev_ids = {s["id"] for s in prev_data["students"]}
        assert s1_id in prev_ids and s2_id in prev_ids

        # 2. HOD attempting permanent hard delete preview must get clean 403 (not 500)
        hod_token = create_access_token({"sub": "hod_test_user", "email": f"hod_{tag}@test.local", "role": "hod"})
        r_hod_hard = client.post(
            "/api/students/preview-batch-delete",
            json={"department": dept_code, "year_level": "II", "soft_delete": False},
            headers={"Authorization": f"Bearer {hod_token}"},
        )
        assert r_hod_hard.status_code in (401, 403)

        # 3. Soft delete s2 only via /delete-by-dept-year
        r_soft = client.post(
            "/api/students/delete-by-dept-year",
            json={
                "department": dept_code,
                "year_level": "2nd Year",
                "soft_delete": True,
                "student_ids": [s2_id],
            },
            headers=headers,
        )
        assert r_soft.status_code == 200, r_soft.text
        assert r_soft.json()["count"] == 1

        with SessionLocal() as db:
            st2 = db.query(Student).filter(Student.id == s2_id).first()
            assert st2 is not None and st2.is_active is False

        # 4. Permanent hard delete both s1 (with FK children) and s2
        r_hard = client.post(
            "/api/students/delete-by-dept-year",
            json={
                "department": dept_code,
                "year_level": "II",
                "soft_delete": False,
                "student_ids": [s1_id, s2_id],
            },
            headers=headers,
        )
        assert r_hard.status_code == 200, r_hard.text
        assert r_hard.json()["count"] == 2

        with SessionLocal() as db:
            assert db.query(Student).filter(Student.id.in_([s1_id, s2_id])).count() == 0
    finally:
        with SessionLocal() as db:
            db.query(WeeklyPublicResult).filter(WeeklyPublicResult.student_id.in_([s1_id, s2_id])).delete(synchronize_session=False)
            db.query(LeetCodeProfileStats).filter(LeetCodeProfileStats.student_id.in_([s1_id, s2_id])).delete(synchronize_session=False)
            db.query(Student).filter(Student.id.in_([s1_id, s2_id])).delete(synchronize_session=False)
            db.commit()
