import io
import pandas as pd  # type: ignore
import pytest
from backend.database import SessionLocal
from backend.models import Student, Department, User, LeetCodeProfileStats
from backend.services.excel_intelligence_engine import (
    detect_column_headers,
    find_best_header_row_and_dataframe,
    normalize_year_value,
    normalize_batch_value,
    normalize_department_value,
    normalize_leetcode_url
)
from backend.services.excel_import_service import (
    analyze_excel_import,
    commit_smart_excel_import
)

def test_smart_header_row_detection():
    """Verify smart header row auto-detection skips title banner rows (e.g., date, college name)."""
    raw_rows = [
        ["NANDHA INTELLIGENCE", "302 STUDENTS", "27-09-2026", None, None],
        ["Register No", "Student Name", "Department", "Academic Year", "LeetCode Profile"],
        ["732225IT046", "John Doe", "IT", "III Yr", "https://leetcode.com/u/johndoe/"]
    ]
    df_raw = pd.DataFrame(raw_rows)
    buf = io.BytesIO()
    df_raw.to_excel(buf, index=False, header=False)
    file_bytes = buf.getvalue()

    df_clean, detected_headers = find_best_header_row_and_dataframe(file_bytes)

    assert "Register No" in detected_headers
    assert "Student Name" in detected_headers
    assert "Department" in detected_headers
    assert len(df_clean) == 1
    assert df_clean.iloc[0]["Register No"] == "732225IT046"

    mapped, conf, unmapped = detect_column_headers(detected_headers)
    assert mapped["Register No"] == "reg_no"
    assert mapped["Student Name"] == "name"
    assert mapped["Department"] == "department"
    assert mapped["Academic Year"] == "year_level"
    assert mapped["LeetCode Profile"] == "leetcode_url"

def test_header_detection_variations():
    """Verify intelligent column header detection across different column names."""
    headers_a = ["REG NO", "NAME", "DEPT", "YEAR", "EMAIL", "PRIMARY LEETCODE LINK"]
    mapped_a, conf_a, unmapped_a = detect_column_headers(headers_a)
    assert mapped_a["REG NO"] == "reg_no"
    assert mapped_a["NAME"] == "name"
    assert mapped_a["DEPT"] == "department"
    assert mapped_a["YEAR"] == "year_level"
    assert mapped_a["EMAIL"] == "email"
    assert mapped_a["PRIMARY LEETCODE LINK"] == "leetcode_url"

    headers_b = ["Roll Number", "Student Name", "Branch", "Batch", "Mail ID", "LeetCode URL"]
    mapped_b, conf_b, unmapped_b = detect_column_headers(headers_b)
    assert mapped_b["Roll Number"] == "reg_no"
    assert mapped_b["Student Name"] == "name"
    assert mapped_b["Branch"] == "department"
    assert mapped_b["Mail ID"] == "email"
    assert mapped_b["LeetCode URL"] == "leetcode_url"

def test_year_normalization():
    """Test year normalization logic across roman, word, and ordinal formats."""
    assert normalize_year_value("1")[0] == "I Year"
    assert normalize_year_value("II")[0] == "II Year"
    assert normalize_year_value("Second Year")[0] == "II Year"
    assert normalize_year_value("3rd")[0] == "III Year"
    assert normalize_year_value("4th Year")[0] == "IV Year"

def test_academic_batch_normalization():
    """Test academic batch normalization."""
    assert normalize_batch_value("2023-2027")[0] == "2023-2027"
    assert normalize_batch_value("23-27")[0] == "2023-2027"
    assert normalize_batch_value("2023 to 2027")[0] == "2023-2027"

def test_department_intelligence():
    """Test department code resolution and new department detection."""
    existing_depts = {
        "CSE": type('Dept', (), {'code': 'CSE', 'id': 1}),
        "IT": type('Dept', (), {'code': 'IT', 'id': 2})
    }
    # Existing department match
    code, dept_id, conf, is_new = normalize_department_value("C.S.E", existing_depts)
    assert code == "CSE"
    assert is_new is False

    # New department detection
    code_new, _, _, is_new_dept = normalize_department_value("EEE", existing_depts)
    assert code_new == "EEE"
    assert is_new_dept is True

def test_leetcode_url_normalization():
    """Test LeetCode URL handle extraction."""
    url1, username1 = normalize_leetcode_url("https://leetcode.com/u/john_doe/")
    assert username1 == "john_doe"
    assert "leetcode.com/u/john_doe/" in url1  # type: ignore

    url2, username2 = normalize_leetcode_url("jane_smith")
    assert username2 == "jane_smith"

def test_analyze_and_commit_import_flow():
    """Test full analyze and commit flow with CREATE, UPDATE, UNCHANGED, and new department registration."""
    db = SessionLocal()
    try:
        def _cleanup():
            import sqlalchemy
            db.execute(sqlalchemy.text("PRAGMA foreign_keys=OFF"))
            test_sts = db.query(Student).filter(Student.reg_no.in_(["TEST99901", "TEST99902"])).all()
            if test_sts:
                st_ids = [s.id for s in test_sts]
                db.query(Student).filter(Student.id.in_(st_ids)).delete(synchronize_session=False)
            db.query(Department).filter(Department.code == "EEE").delete(synchronize_session=False)
            db.commit()
            db.execute(sqlalchemy.text("PRAGMA foreign_keys=ON"))

        _cleanup()

        # Create test Excel file in-memory
        df_data = pd.DataFrame([
            {
                "Register No": "TEST99901",
                "Full Name": "Test Student Alpha",
                "Branch": "CSE",
                "Academic Year": "II",
                "Email ID": "alpha99901@nandha.edu.in",
                "LeetCode Link": "https://leetcode.com/u/alpha99901/"
            },
            {
                "Register No": "TEST99902",
                "Full Name": "Test Student EEE",
                "Branch": "EEE",
                "Academic Year": "3rd Year",
                "Email ID": "eee99902@nandha.edu.in",
                "LeetCode Link": "https://leetcode.com/u/eee99902/"
            }
        ])

        output = io.BytesIO()
        with pd.ExcelWriter(output, engine='openpyxl') as writer:
            df_data.to_excel(writer, index=False)
        excel_bytes = output.getvalue()

        # Step 1: Analyze import
        analysis = analyze_excel_import(excel_bytes)
        assert analysis["success"] is True
        assert analysis["summary"]["total_rows"] == 2
        assert "EEE" in analysis["summary"]["new_departments"]

        # Step 2: Commit import
        commit_res = commit_smart_excel_import(
            file_bytes=excel_bytes,
            confirmed_new_departments=["EEE"]
        )

        assert commit_res["success"] is True
        assert commit_res["summary"]["new_students"] >= 1
        assert "EEE" in commit_res["new_departments_created"] or "EEE" in [d.code for d in db.query(Department).all()]

        # Verify Student database record
        st1 = db.query(Student).filter(Student.reg_no == "TEST99901").first()
        assert st1 is not None
        assert st1.name == "TEST STUDENT ALPHA"
        assert st1.year_level == "II"

        st2 = db.query(Student).filter(Student.reg_no == "TEST99902").first()
        assert st2 is not None
        assert st2.department.code == "EEE"

        # Step 3: Re-import same data with name update
        df_update = pd.DataFrame([
            {
                "Register No": "TEST99901",
                "Full Name": "Test Student Alpha Updated",
                "Branch": "CSE",
                "Academic Year": "II",
                "Email ID": "alpha99901@nandha.edu.in",
                "LeetCode Link": "https://leetcode.com/u/alpha99901/"
            }
        ])
        output_up = io.BytesIO()
        with pd.ExcelWriter(output_up, engine='openpyxl') as writer:
            df_update.to_excel(writer, index=False)
        excel_bytes_up = output_up.getvalue()

        commit_res_up = commit_smart_excel_import(file_bytes=excel_bytes_up)
        assert commit_res_up["summary"]["existing_updated"] == 1
        assert commit_res_up["summary"]["new_students"] == 0

        db.expire_all()
        st1_updated = db.query(Student).filter(Student.reg_no == "TEST99901").first()
        assert st1_updated.name == "TEST STUDENT ALPHA UPDATED"  # type: ignore

        _cleanup()

    finally:
        db.close()


def test_mobile_number_detection_and_excel_persistence():
    """Verify mobile number column auto-detection (without Reg No collision), import persistence, and edit save."""
    # 1. Column placed BEFORE Reg No with pure 10-digit numbers must detect as phone_number, not reg_no
    df_cols = pd.DataFrame([
        {
            "Contact": "9876543210",
            "Register No": "732225IT046",
            "Student Name": "Dinesh Kumar",
            "Department": "IT",
            "Year": "II",
            "Email": "dinesh@nandha.edu.in",
            "LeetCode Link": "https://leetcode.com/u/dineshkumar_test/"
        },
        {
            "Contact": "9876543211",
            "Register No": "732225IT047",
            "Student Name": "Priya S",
            "Department": "IT",
            "Year": "II",
            "Email": "priya@nandha.edu.in",
            "LeetCode Link": "https://leetcode.com/u/priyas_test/"
        }
    ])
    mapped, _, _ = detect_column_headers(list(df_cols.columns), df=df_cols)
    assert mapped["Contact"] == "phone_number"
    assert mapped["Register No"] == "reg_no"

    # Header variations (Mob No, Ph.No, WhatsApp)
    mapped_var, _, _ = detect_column_headers(["REG NO", "NAME", "DEPT", "YEAR", "EMAIL", "Mob No", "LEETCODE URL"])
    assert mapped_var["Mob No"] == "phone_number"

    # 2. Full analyze -> commit -> update -> StudentUpdate persist flow
    db = SessionLocal()
    try:
        import sqlalchemy
        def _cleanup():
            db.execute(sqlalchemy.text("PRAGMA foreign_keys=OFF"))
            sts = db.query(Student).filter(Student.reg_no.in_(["TESTMOB01", "TESTMOB02"])).all()
            if sts:
                db.query(Student).filter(Student.id.in_([s.id for s in sts])).delete(synchronize_session=False)
            db.commit()
            db.execute(sqlalchemy.text("PRAGMA foreign_keys=ON"))

        _cleanup()

        df_import = pd.DataFrame([
            {
                "REG NO": "TESTMOB01",
                "NAME": "Mobile Test One",
                "DEPT": "CSE",
                "YEAR": "II",
                "EMAIL": "mob01@nandha.edu.in",
                "MOBILE NUMBER": "9876500001.0",
                "PRIMARY LEETCODE LINK": "https://leetcode.com/u/mobtest01/"
            },
            {
                "REG NO": "TESTMOB02",
                "NAME": "Mobile Test Two",
                "DEPT": "CSE",
                "YEAR": "II",
                "EMAIL": "mob02@nandha.edu.in",
                "MOBILE NUMBER": "9876500002",
                "PRIMARY LEETCODE LINK": "https://leetcode.com/u/mobtest02/"
            }
        ])
        buf = io.BytesIO()
        df_import.to_excel(buf, index=False)
        excel_bytes = buf.getvalue()

        analysis = analyze_excel_import(excel_bytes)
        assert analysis["success"] is True
        assert analysis["detected_mapping"].get("MOBILE NUMBER") == "phone_number"
        assert analysis["preview_data"]["create"][0]["phone_number"] == "+919876500001"

        commit_res = commit_smart_excel_import(excel_bytes)
        assert commit_res["success"] is True
        assert commit_res["summary"]["new_students"] == 2

        db.expire_all()
        s1 = db.query(Student).filter(Student.reg_no == "TESTMOB01").first()
        s2 = db.query(Student).filter(Student.reg_no == "TESTMOB02").first()
        assert s1 is not None and s1.phone_number == "+919876500001"
        assert s2 is not None and s2.phone_number == "+919876500002"

        # Verify update via Excel changes phone_number and diff shows Mobile change
        df_update = pd.DataFrame([
            {
                "REG NO": "TESTMOB01",
                "NAME": "Mobile Test One",
                "DEPT": "CSE",
                "YEAR": "II",
                "EMAIL": "mob01@nandha.edu.in",
                "MOBILE NUMBER": "9876500099",
                "PRIMARY LEETCODE LINK": "https://leetcode.com/u/mobtest01/"
            }
        ])
        buf2 = io.BytesIO()
        df_update.to_excel(buf2, index=False)
        analysis_up = analyze_excel_import(buf2.getvalue())
        assert analysis_up["success"] is True
        assert analysis_up["summary"]["update_count"] == 1
        assert any("Mobile:" in d for d in analysis_up["preview_data"]["update"][0]["diffs"])

        commit_up = commit_smart_excel_import(buf2.getvalue())
        assert commit_up["success"] is True
        assert commit_up["summary"]["existing_updated"] == 1
        db.expire_all()
        s1_refreshed = db.query(Student).filter(Student.reg_no == "TESTMOB01").first()
        assert s1_refreshed is not None and s1_refreshed.phone_number == "+919876500099"

        _cleanup()
    finally:
        db.close()


def test_excel_import_section_only_when_present():
    """Ensure section is saved only when provided in Excel and cleared when omitted."""
    db = SessionLocal()
    try:
        def _cleanup():
            import sqlalchemy
            db.execute(sqlalchemy.text("PRAGMA foreign_keys=OFF"))
            sts = db.query(Student).filter(Student.reg_no.in_(["TESTSEC01", "TESTSEC02"])).all()
            if sts:
                db.query(Student).filter(Student.id.in_([s.id for s in sts])).delete(synchronize_session=False)
            db.commit()
            db.execute(sqlalchemy.text("PRAGMA foreign_keys=ON"))

        _cleanup()

        # 1. Import with Section column: one row has "Sec B", one row has blank
        df_with_sec = pd.DataFrame([
            {
                "REG NO": "TESTSEC01",
                "NAME": "Section Student One",
                "DEPT": "CSE",
                "YEAR": "II",
                "SECTION": "Sec B",
                "EMAIL": "sec01@nandha.edu.in",
                "PRIMARY LEETCODE LINK": "https://leetcode.com/u/testsec01/"
            },
            {
                "REG NO": "TESTSEC02",
                "NAME": "No Section Student Two",
                "DEPT": "CSE",
                "YEAR": "II",
                "SECTION": "",
                "EMAIL": "sec02@nandha.edu.in",
                "PRIMARY LEETCODE LINK": "https://leetcode.com/u/testsec02/"
            }
        ])
        buf1 = io.BytesIO()
        df_with_sec.to_excel(buf1, index=False)
        res1 = commit_smart_excel_import(buf1.getvalue())
        assert res1["success"] is True

        db.expire_all()
        s1 = db.query(Student).filter(Student.reg_no == "TESTSEC01").first()
        s2 = db.query(Student).filter(Student.reg_no == "TESTSEC02").first()
        assert s1 is not None and s1.section is not None and s1.section.name == "B"
        assert s2 is not None and s2.section_id is None

        # 2. Re-import WITHOUT Section column -> clears s1.section_id to None
        df_no_sec = pd.DataFrame([
            {
                "REG NO": "TESTSEC01",
                "NAME": "Section Student One",
                "DEPT": "CSE",
                "YEAR": "II",
                "EMAIL": "sec01@nandha.edu.in",
                "PRIMARY LEETCODE LINK": "https://leetcode.com/u/testsec01/"
            }
        ])
        buf2 = io.BytesIO()
        df_no_sec.to_excel(buf2, index=False)
        analysis2 = analyze_excel_import(buf2.getvalue())
        assert analysis2["success"] is True
        assert analysis2["summary"]["update_count"] == 1
        assert any("Section:" in d for d in analysis2["preview_data"]["update"][0]["diffs"])

        res2 = commit_smart_excel_import(buf2.getvalue())
        assert res2["success"] is True
        db.expire_all()
        s1_after = db.query(Student).filter(Student.reg_no == "TESTSEC01").first()
        assert s1_after is not None and s1_after.section_id is None

        _cleanup()
    finally:
        db.close()


def test_patch_student_clears_placeholder_or_empty_section():
    from backend.routes.students import update_student, StudentUpdateSchema
    from fastapi import BackgroundTasks
    from backend.models import Department, Section, Student, User

    db = SessionLocal()
    try:
        dept = db.query(Department).first()
        if not dept:
            dept = Department(code="CSE", name="Computer Science and Engineering")
            db.add(dept)
            db.commit()
            db.refresh(dept)

        sec = db.query(Section).filter(Section.department_id == dept.id, Section.name == "A").first()
        if not sec:
            sec = Section(name="A", department_id=dept.id, year_level="III")
            db.add(sec)
            db.commit()
            db.refresh(sec)

        st = Student(
            reg_no="TESTPATCHSEC01",
            name="Test Patch Sec",
            department_id=dept.id,
            year_level="III",
            section_id=sec.id,
            is_active=True,
        )
        db.add(st)
        db.commit()
        db.refresh(st)

        admin = db.query(User).filter(User.role.ilike("admin")).first()
        if not admin:
            admin = User(username="test_sec_admin", email="test_sec_admin@nandha.edu.in", hashed_password="x", role="Admin", is_active=True)
            db.add(admin)
            db.commit()
            db.refresh(admin)

        bg = BackgroundTasks()
        # Clearing section via empty string clears section_id -> None
        update_student(str(st.id), StudentUpdateSchema(section=""), bg, db=db, current_user=admin)
        db.refresh(st)
        assert st.section_id is None

        # Explicitly setting section="B" creates/assigns Section B
        update_student(str(st.id), StudentUpdateSchema(section="Sec B"), bg, db=db, current_user=admin)
        db.refresh(st)
        assert st.section is not None and st.section.name == "B"

        # Placeholder "NEC" clears section_id -> None
        update_student(str(st.id), StudentUpdateSchema(section="NEC"), bg, db=db, current_user=admin)
        db.refresh(st)
        assert st.section_id is None
    finally:
        db.query(Student).filter(Student.reg_no == "TESTPATCHSEC01").delete(synchronize_session=False)
        db.commit()
        db.close()
