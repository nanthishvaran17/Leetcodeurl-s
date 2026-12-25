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

    s1 = Student(id=101, reg_no="732224CC001", name="Alice CS", department_id=1, year_level="III", username="alice_lc", is_active=True)
    s2 = Student(id=102, reg_no="732224CC002", name="Bob CS", department_id=1, year_level="III", username="bob_lc", is_active=True)
    s3 = Student(id=103, reg_no="732224IT001", name="Charlie IT", department_id=2, year_level="II", username="charlie_lc", is_active=True)
    s4 = Student(id=104, reg_no="732224CS099", name="Unique Student", department_id=1, year_level="III", username="unique_lc", is_active=True)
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
        ContestSubmissionCode(session_id=50, student_id=101, reg_no="732224CC001", username="alice_lc", q_idx=2, problem_slug="second-problem-slug", submission_id="9005", lang="java", code=code_py_unique),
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

            # 3. Dept & Year filtering works strictly (CSE(CS) must never leak CSE(IOT))
            from backend.services.code_similarity_service import _match_dept_filter
            assert _match_dept_filter("CSE(CS)", "CSE(CS)") is True
            assert _match_dept_filter("CSE(IOT)", "CSE(CS)") is False
            assert _match_dept_filter("CSE", "CSE(CS)") is False
            res_cs = client.get("/api/code-similarity/analysis", params={"session_id": 50, "dept": "CSE(CS)", "year": "III", "q_idx": 1})
            assert res_cs.status_code == 200
            cs_students = res_cs.json()["clusters"][0]["students"]
            assert {s["reg_no"] for s in cs_students} == {"732224CC001", "732224CC002"}
            alice_row = next(s for s in cs_students if s["reg_no"] == "732224CC001")
            assert [cl["q_idx"] for cl in alice_row["contest_languages"]] == [1]
            assert alice_row["contest_solved_count"] == 2

            # When All Questions (q_idx omitted) is queried, Alice shows both Q1 and Q2 languages
            res_all_q = client.get("/api/code-similarity/analysis", params={"session_id": 50, "dept": "CSE(CS)", "year": "III"})
            alice_all = next(s for s in res_all_q.json()["clusters"][0]["students"] if s["reg_no"] == "732224CC001")
            assert [cl["q_idx"] for cl in alice_all["contest_languages"]] == [1, 2]

            # 4. HOD scope strictly limits students to CSE(CS) and reports external peer count without PII
            current_actor["user"] = hod_cs
            res_hod = client.get("/api/code-similarity/analysis", params={"session_id": 50})
            assert res_hod.status_code == 200
            hod_cluster = res_hod.json()["clusters"][0]
            assert {s["reg_no"] for s in hod_cluster["students"]} == {"732224CC001", "732224CC002"}
            assert hod_cluster["external_peer_count"] == 1
            from backend.routes.code_similarity import _resolve_generated_by
            assert _resolve_generated_by(db, hod_cs) == "Dr. Prabhu (Department HOD)"
            assert _resolve_generated_by(db, admin_user) == "Admin Root (Admin)"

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

            # Faculty CAN raise question on own mentee 101 and filter by review_filter=QUESTIONED
            ok_rev = client.post(
                "/api/code-similarity/review",
                json={"session_id": 50, "q_idx": 1, "student_ids": [101], "status": "QUESTION_RAISED", "question_note": "Explain loop in viva"},
            )
            assert ok_rev.status_code == 200
            assert ok_rev.json()["updated_count"] == 1
            res_q = client.get("/api/code-similarity/analysis", params={"session_id": 50, "review_filter": "QUESTIONED"})
            assert res_q.status_code == 200
            assert res_q.json()["stats"]["repeated_clusters"] == 1
            alice_q = next(s for s in res_q.json()["clusters"][0]["students"] if s["reg_no"] == "732224CC001")
            assert alice_q["question_note"] == "Explain loop in viva"

            # Clearing review note & setting DISMISSED removes old note cleanly
            clr_rev = client.post(
                "/api/code-similarity/review",
                json={"session_id": 50, "q_idx": 1, "student_ids": [101], "status": "DISMISSED", "question_note": ""},
            )
            assert clr_rev.status_code == 200
            res_clr = client.get("/api/code-similarity/analysis", params={"session_id": 50})
            alice_clr = next(s for s in res_clr.json()["clusters"][0]["students"] if s["reg_no"] == "732224CC001")
            assert alice_clr["question_note"] is None or alice_clr["question_note"] == ""
            res_q_empty = client.get("/api/code-similarity/analysis", params={"session_id": 50, "review_filter": "QUESTIONED"})
            assert res_q_empty.json()["stats"]["repeated_clusters"] == 0

            # Boolean Java solution with 'return true;' is NOT filtered out as trivial placeholder
            from backend.services.code_similarity_service import _is_placeholder_or_trivial
            assert _is_placeholder_or_trivial("class Solution {\n  public boolean isValid(String s) {\n    if (s.isEmpty()) return true;\n    return false;\n  }\n}") is False
            assert _is_placeholder_or_trivial("return true;") is True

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
            assert wb.sheetnames == [
                "Cluster Summary",
                "90% - 100% (Critical Copy)",
                "80% - 90% (High Copy)",
                "Matched Student Evidence",
            ]
            for sname in wb.sheetnames:
                ws = wb[sname]
                assert len(ws.merged_cells.ranges) == 0  # No merged top header banner blocking sort/filter
                for row in ws.iter_rows(min_row=1, max_row=ws.max_row, min_col=1, max_col=ws.max_column):
                    for cell in row:
                        assert cell.font.name == "Times New Roman"
                        assert cell.border.left.style == "thin"
                        assert cell.border.right.style == "thin"
                        assert cell.border.top.style == "thin"
                        assert cell.border.bottom.style == "thin"
                        assert cell.alignment.vertical == "center"
            assert wb["90% - 100% (Critical Copy)"].cell(row=2, column=4).value in ("732224CC001", "732224CC002")
            assert wb["Matched Student Evidence"].cell(row=2, column=4).value in ("732224CC001", "732224CC002")
    finally:
        app.dependency_overrides.clear()
        invalidate_role_access_cache()
        db.close()


def test_code_similarity_excel_separates_90_to_100_and_80_to_90_categories():
    from backend.exporters.code_similarity_exporter import export_code_similarity_excel

    mock_analysis = {
        "session": {"contest_name": "Weekly Contest 533", "session_date": "20.12.2026"},
        "filters_applied": {"dept": "ALL", "year": "ALL"},
        "clusters": [
            {
                "cluster_id": "CL-Q1-001",
                "q_idx": 1,
                "question_label": "Q1",
                "problem_title": "Total Character Score",
                "lang": "Java",
                "match_type": "EXACT_COPY",
                "similarity_pct": 100.0,
                "total_matching_students": 2,
                "students": [
                    {"reg_no": "732224CC001", "name": "ALICE CS", "dept": "CSE(CS)", "year": "III", "lang": "Java", "submission_id": "1001", "similarity_pct": 100.0, "review_status": "FLAGGED", "question_note": "", "code": "class Solution {}"},
                    {"reg_no": "732224CC002", "name": "BOB CS", "dept": "CSE(CS)", "year": "III", "lang": "Java", "submission_id": "1002", "similarity_pct": 95.8, "review_status": "FLAGGED", "question_note": "", "code": "class Solution {}"},
                ],
            },
            {
                "cluster_id": "CL-Q2-001",
                "q_idx": 2,
                "question_label": "Q2",
                "problem_title": "Extremum Ratio",
                "lang": "Python3",
                "match_type": "HIGH_SIMILARITY",
                "similarity_pct": 85.4,
                "total_matching_students": 2,
                "students": [
                    {"reg_no": "732224CC010", "name": "CHARLIE CS", "dept": "CSE(CS)", "year": "III", "lang": "Python3", "submission_id": "2001", "similarity_pct": 85.4, "review_status": "QUESTION_RAISED", "question_note": "Verify loop logic", "code": "class Solution: pass"},
                    {"reg_no": "732224CC011", "name": "DAVE CS", "dept": "CSE(CS)", "year": "III", "lang": "Python3", "submission_id": "2002", "similarity_pct": 82.1, "review_status": "FLAGGED", "question_note": "", "code": "class Solution: pass"},
                ],
            },
        ],
    }

    raw_bytes = export_code_similarity_excel(mock_analysis, generated_by="Staff Tester")
    wb = openpyxl.load_workbook(io.BytesIO(raw_bytes))

    ws_crit = wb["90% - 100% (Critical Copy)"]
    ws_high = wb["80% - 90% (High Copy)"]

    crit_regs = [ws_crit.cell(row=r, column=4).value for r in range(2, ws_crit.max_row + 1)]
    high_regs = [ws_high.cell(row=r, column=4).value for r in range(2, ws_high.max_row + 1)]
    assert crit_regs == ["732224CC001", "732224CC002"]
    assert high_regs == ["732224CC010", "732224CC011"]
    assert ws_crit.cell(row=2, column=2).value == "90% - 100% (Critical Copy)"
    assert ws_high.cell(row=2, column=2).value == "80% - 90% (High Copy)"


def test_code_similarity_language_filter_and_unique_export():
    from backend.exporters.code_similarity_exporter import export_code_similarity_excel

    SessionLocalTest = _setup_test_db()
    db = SessionLocalTest()
    invalidate_role_access_cache()
    admin_user, _, _ = _seed_similarity_fixture(db)

    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: admin_user

    try:
        with TestClient(app) as client:
            # 1. available_languages accurately counts repeated clusters per language
            res_all = client.get("/api/code-similarity/analysis", params={"session_id": 50})
            assert res_all.status_code == 200
            langs_meta = {item["lang"]: item for item in res_all.json()["available_languages"]}
            assert langs_meta["Python 3"]["repeated_clusters"] == 1
            assert langs_meta["Java"]["repeated_clusters"] == 0
            assert langs_meta["Java"]["students"] == 1

            # 2. Filtering by Java with only_repeated=false returns only Java unique submission
            res_java = client.get(
                "/api/code-similarity/analysis",
                params={"session_id": 50, "lang": "Java", "only_repeated": "false"},
            )
            assert res_java.status_code == 200
            java_body = res_java.json()
            assert java_body["filters_applied"]["lang"] == "Java"
            assert java_body["stats"]["scoped_submissions"] == 1
            assert java_body["stats"]["repeated_clusters"] == 0
            assert java_body["stats"]["matched_students_count"] == 0
            assert len(java_body["clusters"]) == 1
            assert java_body["clusters"][0]["match_type"] == "UNIQUE"
            assert java_body["clusters"][0]["lang"] == "Java"

            # 3. Export Excel & PDF with lang=Java & only_repeated=false
            pdf_res = client.get(
                "/api/code-similarity/export/pdf",
                params={"session_id": 50, "lang": "Java", "only_repeated": "false"},
            )
            assert pdf_res.status_code == 200
            assert pdf_res.content[:4] == b"%PDF"

            xlsx_res = client.get(
                "/api/code-similarity/export/excel",
                params={"session_id": 50, "lang": "Java", "only_repeated": "false"},
            )
            assert xlsx_res.status_code == 200
            wb = openpyxl.load_workbook(io.BytesIO(xlsx_res.content))
            # Original / unique submission must NOT appear in 90-100% Critical Copy
            assert wb["90% - 100% (Critical Copy)"].cell(row=2, column=2).value == "No student submissions in 90% - 100% category"
            assert wb["Matched Student Evidence"].cell(row=2, column=2).value == "Original / Unique Solution"
            assert wb["Matched Student Evidence"].cell(row=2, column=4).value == "732224CC001"
    finally:
        app.dependency_overrides.clear()
        invalidate_role_access_cache()
        db.close()


def test_exact_whitespace_clone_renamed_clone_and_no_false_boilerplate_merge():
    from backend.services.code_similarity_service import analyze_session_code_similarity

    SessionLocalTest = _setup_test_db()
    db = SessionLocalTest()
    invalidate_role_access_cache()
    try:
        dept = Department(id=1, name="CSE", code="CSE")
        admin = User(id=1, username="adm", email="adm@nandhaengg.org", role="Admin", hashed_password="x")
        db.add_all([dept, admin])
        db.flush()
        for sid in range(1, 7):
            db.add(Student(id=sid, reg_no=f"732224CS00{sid}", name=f"St{sid}", department_id=1, year_level="III", is_active=True))
        db.add(WeeklySession(id=60, session_code="WEEK-TEST-60", session_date="2026-12-20", contest_name="WC 600", status="FINALIZED"))
        db.flush()

        # Exact copy pair differing ONLY in whitespace & comments
        exact_a = """
class Solution {
    public int minScore(int[] nums, int k) {
        int best = Integer.MAX_VALUE;
        for (int i = 0; i < nums.length; i++) {
            best = Math.min(best, nums[i] + k);
        }
        return best;
    }
}
"""
        exact_b = "class Solution{public int minScore(int[] nums,int k){int best=Integer.MAX_VALUE;for(int i=0;i<nums.length;i++){best=Math.min(best,nums[i]+k);}return best;}}"

        # Renamed clone pair on Q2 (consistent alpha-renaming)
        clone_a = """
class Solution {
    public int maxWindow(int[] arr) {
        int ans = 0;
        for (int x : arr) {
            if (x > 10) ans += x;
        }
        return ans;
    }
}
"""
        clone_b = """
class Solution {
    public int maxWindow(int[] vals) {
        int res = 0;
        for (int num : vals) {
            if (num > 10) res += num;
        }
        return res;
    }
}
"""

        # Two genuinely DIFFERENT Q3 algorithms sharing only LeetCode boilerplate
        diff_a = """
class Solution {
    public int countValid(int[] nums) {
        java.util.HashSet<Integer> seen = new java.util.HashSet<>();
        int sum = 0;
        for (int v : nums) {
            if (seen.add(v)) sum += v;
        }
        return sum;
    }
}
"""
        diff_b = """
class Solution {
    public int countValid(int[] nums) {
        java.util.Arrays.sort(nums);
        int cnt = 1;
        for (int i = 1; i < nums.length; i++) {
            if (nums[i] != nums[i - 1]) cnt++;
        }
        return nums.length == 0 ? 0 : cnt;
    }
}
"""

        db.add_all([
            ContestSubmissionCode(session_id=60, student_id=1, reg_no="732224CS001", q_idx=1, problem_slug="p1", submission_id="101", lang="java", code=exact_a),
            ContestSubmissionCode(session_id=60, student_id=2, reg_no="732224CS002", q_idx=1, problem_slug="p1", submission_id="102", lang="java", code=exact_b),
            ContestSubmissionCode(session_id=60, student_id=3, reg_no="732224CS003", q_idx=2, problem_slug="p2", submission_id="103", lang="java", code=clone_a),
            ContestSubmissionCode(session_id=60, student_id=4, reg_no="732224CS004", q_idx=2, problem_slug="p2", submission_id="104", lang="java", code=clone_b),
            ContestSubmissionCode(session_id=60, student_id=5, reg_no="732224CS005", q_idx=3, problem_slug="p3", submission_id="105", lang="java", code=diff_a),
            ContestSubmissionCode(session_id=60, student_id=6, reg_no="732224CS006", q_idx=3, problem_slug="p3", submission_id="106", lang="java", code=diff_b),
        ])
        db.commit()

        res = analyze_session_code_similarity(db, admin, session_id=60, min_similarity=80.0, only_repeated=True)
        clusters = res["clusters"]
        assert len(clusters) == 2  # Q3 distinct algorithms must NOT falsely merge
        by_q = {c["q_idx"]: c for c in clusters}
        assert by_q[1]["match_type"] == "EXACT_COPY"
        assert by_q[1]["similarity_pct"] == 100.0
        assert by_q[2]["match_type"] == "RENAMED_CLONE"
        assert by_q[2]["similarity_pct"] == 97.5
        assert 3 not in by_q

        # Verify PDF renders cleanly for multi-cluster case too
        from backend.exporters.code_similarity_exporter import export_code_similarity_pdf, _format_year_compact
        assert _format_year_compact("3") == "III"
        assert _format_year_compact("III Year") == "III"
        assert _format_year_compact("2nd Year") == "II"
        pdf_bytes = export_code_similarity_pdf(res, generated_by="Nanthish S (Admin)")
        assert pdf_bytes[:4] == b"%PDF"
        assert len(pdf_bytes) > 2000
    finally:
        invalidate_role_access_cache()
        db.close()


def test_universal_roman_numeral_year_enforcement():
    from backend.config.report_config import coerce_year_roman
    from backend.schemas import StudentCreate, StudentUpdate, SectionBase

    # 1. Explicit numeric / ordinal / suffixed text converts to Roman, never Arabic digits
    assert coerce_year_roman("1", "732226CS001") == "I"
    assert coerce_year_roman("2", "732225CS001") == "II"
    assert coerce_year_roman("3", "732224CC031") == "III"
    assert coerce_year_roman("III Year", "732224CIL01") == "III"
    assert coerce_year_roman("4th Year", "732223IT009") == "IV"
    # Preserve explicit Roman even if reg_no has different cohort prefix
    assert coerce_year_roman("II", "732224IT001") == "II"

    # 2. Pydantic schemas enforce Roman numerals automatically
    sec = SectionBase(name="A", department_id=1, year_level="3rd Year")
    assert sec.year_level == "III"
    st_in = StudentCreate(reg_no="732224CC031", name="NANTHISH S", department_id=1, year_level="3")
    assert st_in.year_level == "III"
    st_upd = StudentUpdate(year_level="III Year")
    assert st_upd.year_level == "III"

    # 3. ORM validator coerces Student/Section on instantiation
    st_orm = Student(reg_no="732224CI044", name="RITHANYA S", department_id=1, year_level="3")
    assert st_orm.year_level == "III"


def test_preamble_stripping_trivial_guard_and_solver_catalog():
    from backend.services.code_similarity_service import analyze_session_code_similarity
    from backend.models import WeeklyPublicResult

    SessionLocalTest = _setup_test_db()
    db = SessionLocalTest()
    invalidate_role_access_cache()
    try:
        dept = Department(id=1, name="CSE", code="CSE")
        db.add(dept)
        admin = User(id=1, username="admin_sim", email="admin@nandhaengg.org", role="Admin", hashed_password="x")
        db.add(admin)
        students = [
            Student(id=i, reg_no=f"732224CS00{i}", name=f"Stu {i}", department_id=1, year_level="III", username=f"stu_{i}", is_active=True)
            for i in range(1, 5)
        ]
        db.add_all(students)
        s_older = WeeklySession(id=70, session_code="WEEK-2026-12-13", session_date="13.12.2026", contest_name="Weekly Contest 532", status="FINALIZED")
        s_newer = WeeklySession(id=71, session_code="BIWEEK-2026-12-19", session_date="19.12.2026", contest_name="Biweekly Contest 198", status="FINALIZED")
        db.add_all([s_older, s_newer])
        db.flush()

        # Python clone differing only by `from typing import List` import preamble + variable rename
        py_clone_1 = """from typing import List
import math

class Solution:
    def solve(self, nums: List[int]) -> int:
        total = 0
        for val in nums:
            if val % 2 == 0:
                total += val * 3
            else:
                total -= val
        return total
"""
        py_clone_2 = """class Solution:
    def solve(self, arr):
        ans = 0
        for x in arr:
            if x % 2 == 0:
                ans += x * 3
            else:
                ans -= x
        return ans
"""
        # Short trivial 1-liner formula (<16 body tokens) must not trigger HIGH_SIMILARITY false positive
        short_1 = "class Solution:\n    def f(self, a: int, b: int) -> int:\n        return (a + b) * (a - b)\n"
        short_2 = "class Solution:\n    def f(self, a: int, b: int) -> int:\n        return (a * b) + (a - b)\n"

        db.add_all([
            ContestSubmissionCode(session_id=71, student_id=1, reg_no="732224CS001", q_idx=1, problem_slug="p1", submission_id="701", lang="python3", code=py_clone_1),
            ContestSubmissionCode(session_id=71, student_id=2, reg_no="732224CS002", q_idx=1, problem_slug="p1", submission_id="702", lang="python3", code=py_clone_2),
            ContestSubmissionCode(session_id=71, student_id=3, reg_no="732224CS003", q_idx=2, problem_slug="p2", submission_id="703", lang="python3", code=short_1),
            ContestSubmissionCode(session_id=71, student_id=4, reg_no="732224CS004", q_idx=2, problem_slug="p2", submission_id="704", lang="python3", code=short_2),
            WeeklyPublicResult(session_id=70, student_id=1, reg_no="732224CS001", name="Stu 1", dept="CSE", year="III", total_contest_solved=1, q1=1, participation_status="PUBLIC_ATTENDED"),
            WeeklyPublicResult(session_id=71, student_id=1, reg_no="732224CS001", name="Stu 1", dept="CSE", year="III", total_contest_solved=2, q1=1, q2=1, participation_status="PUBLIC_ATTENDED"),
        ])
        db.commit()

        res = analyze_session_code_similarity(db, admin, session_id=71, min_similarity=80.0, only_repeated=True)
        clusters = res["clusters"]
        assert len(clusters) == 1
        assert clusters[0]["q_idx"] == 1
        assert clusters[0]["match_type"] == "RENAMED_CLONE"

        cat_by_id = {s["id"]: s for s in res["sessions"]}
        assert cat_by_id[70]["solver_count"] == 1
        assert cat_by_id[70]["code_count"] == 0
        assert cat_by_id[71]["code_count"] == 4
    finally:
        invalidate_role_access_cache()
        db.close()


def test_auto_code_sync_cooldown_retry_recovers_transient_misses(monkeypatch):
    from backend.models import WeeklyPublicResult
    import backend.services.auto_code_sync_service as sync_mod

    SessionLocalTest = _setup_test_db()
    db = SessionLocalTest()
    try:
        db.add(Department(id=1, name="CSE", code="CSE"))
        db.add(Student(id=1, reg_no="732224CS001", name="Stu 1", department_id=1, year_level="III", username="stu_retry_1", is_active=True))
        db.add(WeeklySession(id=80, session_code="BIWEEK-TEST", session_date="20.12.2026", contest_name="Weekly Contest 533", status="FINALIZED"))
        db.add(WeeklyPublicResult(session_id=80, student_id=1, reg_no="732224CS001", name="Stu 1", dept="CSE", year="III", total_contest_solved=1, q1=1, participation_status="PUBLIC_ATTENDED"))
        db.commit()

        monkeypatch.setattr(sync_mod, "SessionLocal", SessionLocalTest)
        monkeypatch.setattr(sync_mod, "resolve_contest_problem_slugs", lambda _s: {1: "two-sum"})
        monkeypatch.setattr(sync_mod.time, "sleep", lambda _sec: None)

        class _FakeResp:
            def __init__(self, status_code, payload):
                self.status_code = status_code
                self._payload = payload

            def json(self):
                return self._payload

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def post(self, *args, **kwargs):
                return _FakeResp(200, {"data": {"recentAcSubmissionList": [{"id": "55501", "titleSlug": "two-sum", "timestamp": "1700000000"}]}})

        monkeypatch.setattr(sync_mod.httpx, "Client", _FakeClient)

        calls = {"n": 0}

        def _flaky_verbatim(sub_id: str):
            calls["n"] += 1
            if calls["n"] == 1:
                return None  # Pass 1 misses transiently
            return {
                "code": "class Solution:\n    def twoSum(self, nums, target):\n        return [0, 1]\n",
                "lang": "python3",
                "submission_id": sub_id,
                "contest_submission": "999",
            }

        monkeypatch.setattr(sync_mod, "fetch_submission_verbatim_from_api", _flaky_verbatim)

        out = sync_mod.sync_contest_submission_codes_for_session(session_id=80, db=db, concurrency=3)
        assert out["status"] == "success"
        assert out["synced_count"] == 1
        assert out["failed_count"] == 0
        assert calls["n"] == 2
    finally:
        db.close()
