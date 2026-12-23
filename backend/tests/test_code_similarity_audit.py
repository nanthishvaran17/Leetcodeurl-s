import io
from fastapi.testclient import TestClient
import openpyxl
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.models import (
    ContestSubmissionCode,
    Department,
    FacultyStudentAssignment,
    Student,
    User,
    WeeklySession,
)
from backend.routes.auth import get_current_user
from backend.services.role_access_registry import invalidate_role_access_cache


def _setup_test_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    return sessionmaker(autocommit=False, autoflush=False, bind=engine)


def _seed_similarity_fixture(db):
    dept_cs = Department(id=1, name="Computer Science & Engineering (Cyber Security)", code="CSE(CS)")
    dept_it = Department(id=2, name="Information Technology", code="IT")
    db.add_all([dept_cs, dept_it])
    db.flush()

    admin_user = User(id=1, username="admin1", email="admin@nandhaengg.org", role="Admin", full_name="Admin Root", hashed_password="x")
    hod_cs = User(id=2, username="hod_cs", email="hod.cs@nandhaengg.org", role="Department HOD", department_id=1, full_name="Dr. Prabhu", hashed_password="x")
    fac_1 = User(id=3, username="fac_1", email="fac1@nandhaengg.org", role="Faculty Mentor", department_id=1, full_name="Mentor One", hashed_password="x")
    db.add_all([admin_user, hod_cs, fac_1])
    db.flush()

    s1 = Student(id=101, reg_no="732224CC001", name="Alice CS", department_id=1, year_level="III", username="alice_lc", assigned_faculty_id=3, is_active=True)
    s2 = Student(id=102, reg_no="732224CC002", name="Bob CS", department_id=1, year_level="III", username="bob_lc", is_active=True)
    s3 = Student(id=103, reg_no="732224IT001", name="Charlie IT", department_id=2, year_level="II", username="charlie_lc", is_active=True)
    s4 = Student(id=104, reg_no="732224CS099", name="Unique Student", department_id=1, year_level="III", username="unique_lc", assigned_faculty_id=3, is_active=True)
    db.add_all([s1, s2, s3, s4])
    db.flush()

    # Allocate ONLY s1 & s4 to fac_1
    db.add_all([
        FacultyStudentAssignment(faculty_id=3, student_id=101, is_active=True),
        FacultyStudentAssignment(faculty_id=3, student_id=104, is_active=True),
    ])

    sess = WeeklySession(id=50, session_code="WEEK-2026-12-20", session_date="2026-12-20", contest_name="Weekly Contest 533", status="FINALIZED")
    db.add(sess)
    db.flush()

    code_py_a = """
class Solution:
    def calculateScore(self, word, colors):
        ans = 0
        n = len(word)
        for idx in range(n):
            val = ord(word[idx]) - 97
            if colors[idx] == 'B':
                ans += val * 2
            else:
                ans -= val
        return ans
"""
    # Exact variable rename clone submitted by Bob CS and Charlie IT
    code_py_b = """
class Solution:
    def calculateScore(self, w, c):
        total = 0
        length = len(w)
        for k in range(length):
            score_v = ord(w[k]) - 97
            if c[k] == 'B':
                total += score_v * 2
            else:
                total -= score_v
        return total
"""
    # Unique submission by Unique Student
    code_py_unique = """
class Solution:
    def calculateScore(self, word, colors):
        return sum((ord(ch) - 97) * (2 if col == 'B' else -1) for ch, col in zip(word, colors))
"""

    db.add_all([
        ContestSubmissionCode(session_id=50, student_id=101, reg_no="732224CC001", username="alice_lc", q_idx=1, problem_slug="total-character-score", submission_id="9001", lang="python3", code=code_py_a),
        ContestSubmissionCode(session_id=50, student_id=102, reg_no="732224CC002", username="bob_lc", q_idx=1, problem_slug="total-character-score", submission_id="9002", lang="python3", code=code_py_b),
        ContestSubmissionCode(session_id=50, student_id=103, reg_no="732224IT001", username="charlie_lc", q_idx=1, problem_slug="total-character-score", submission_id="9003", lang="python3", code=code_py_b),
        ContestSubmissionCode(session_id=50, student_id=104, reg_no="732224CS099", username="unique_lc", q_idx=1, problem_slug="total-character-score", submission_id="9004", lang="python3", code=code_py_unique),
    ])
    db.commit()
    return admin_user, hod_cs, fac_1


def test_code_similarity_clustering_rbac_reviews_and_exports():
    SessionLocalTest = _setup_test_db()
    db = SessionLocalTest()
    invalidate_role_access_cache()
    admin_user, hod_cs, fac_1 = _seed_similarity_fixture(db)

    current_actor = {"user": admin_user}
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: current_actor["user"]

    try:
        with TestClient(app) as client:
            # 1. Role Access Registry includes code-similarity
            ra = client.get("/api/settings/role-access")
            assert ra.status_code == 200
            assert any(p["id"] == "code-similarity" for p in ra.json()["pages"])

            # 2. Admin sees global cluster (Alice CS + Bob CS + Charlie IT = 3 students)
            res = client.get("/api/code-similarity/analysis", params={"session_id": 50})
            assert res.status_code == 200
            body = res.json()
            assert body["stats"]["repeated_clusters"] == 1
            cluster = body["clusters"][0]
            assert cluster["total_matching_students"] == 3
            assert cluster["match_type"] == "RENAMED_CLONE"
            assert {s["reg_no"] for s in cluster["students"]} == {"732224CC001", "732224CC002", "732224IT001"}

            # 3. Dept & Year filtering works accurately
            res_cs = client.get("/api/code-similarity/analysis", params={"session_id": 50, "dept": "CSE(CS)", "year": "III"})
            assert res_cs.status_code == 200
            assert {s["reg_no"] for s in res_cs.json()["clusters"][0]["students"]} == {"732224CC001", "732224CC002"}

            # 4. HOD scope strictly limits students to CSE(CS) and reports external peer count without PII
            current_actor["user"] = hod_cs
            res_hod = client.get("/api/code-similarity/analysis", params={"session_id": 50})
            assert res_hod.status_code == 200
            hod_cluster = res_hod.json()["clusters"][0]
            assert {s["reg_no"] for s in hod_cluster["students"]} == {"732224CC001", "732224CC002"}
            assert hod_cluster["external_peer_count"] == 1

            # 5. Faculty Mentor scope strictly limits to allocated mentee Alice CS (hides Bob & Charlie PII)
            current_actor["user"] = fac_1
            res_fac = client.get("/api/code-similarity/analysis", params={"session_id": 50})
            assert res_fac.status_code == 200
            fac_cluster = res_fac.json()["clusters"][0]
            assert [s["reg_no"] for s in fac_cluster["students"]] == ["732224CC001"]
            assert fac_cluster["external_peer_count"] == 2
            assert fac_cluster["total_matching_students"] == 3

            # Faculty CANNOT review unassigned student 102
            deny_rev = client.post(
                "/api/code-similarity/review",
                json={"session_id": 50, "q_idx": 1, "student_ids": [102], "status": "QUESTION_RAISED", "question_note": "Explain"},
            )
            assert deny_rev.status_code == 403

            # Faculty CAN raise question on own mentee 101
            ok_rev = client.post(
                "/api/code-similarity/review",
                json={"session_id": 50, "q_idx": 1, "student_ids": [101], "status": "QUESTION_RAISED", "question_note": "Explain loop in viva"},
            )
            assert ok_rev.status_code == 200
            assert ok_rev.json()["updated_count"] == 1

            # 6. Admin turns off code-similarity for Faculty -> API enforces 403 immediately
            current_actor["user"] = admin_user
            fac_pages = [p for p in ra.json()["matrix"]["faculty"] if p != "code-similarity"]
            client.put("/api/settings/role-access", json={"role_key": "faculty", "allowed_pages": fac_pages})
            current_actor["user"] = fac_1
            blocked = client.get("/api/code-similarity/analysis", params={"session_id": 50})
            assert blocked.status_code == 403

            # 7. Admin exports PDF and Excel cleanly
            current_actor["user"] = admin_user
            pdf_res = client.get("/api/code-similarity/export/pdf", params={"session_id": 50, "dept": "CSE(CS)", "year": "III"})
            assert pdf_res.status_code == 200
            assert pdf_res.content[:4] == b"%PDF"
            assert len(pdf_res.content) > 1500

            xlsx_res = client.get("/api/code-similarity/export/excel", params={"session_id": 50, "dept": "CSE(CS)", "year": "III"})
            assert xlsx_res.status_code == 200
            wb = openpyxl.load_workbook(io.BytesIO(xlsx_res.content))
            assert wb.sheetnames == ["Cluster Summary", "Matched Student Evidence"]
            assert wb["Matched Student Evidence"].cell(row=3, column=3).value in ("732224CC001", "732224CC002")
    finally:
        app.dependency_overrides.clear()
        invalidate_role_access_cache()
        db.close()
