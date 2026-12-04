from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database import Base
from backend.models import User, Department, Student, HODDepartmentAllocation, FacultyStudentAssignment
from backend.services.authorization_service import (
    is_student_coordinator_role,
    is_hod_only_role,
    is_viewer_departmental_hod,
    build_staff_mentors_query,
    get_department_faculty_counts_map,
)
from backend.services.faculty_assignment_service import FacultyAssignmentService


def _make_memory_session():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    return Session()


def _seed_org(db):
    dept_cs = Department(id=1, name="Computer Science & Engineering (Cyber Security)", code="CSE(CS)")
    dept_iot = Department(id=2, name="Computer Science & Engineering (IoT)", code="CSE(IOT)")
    db.add_all([dept_cs, dept_iot])
    db.flush()

    admin = User(id=1, username="admin_user", email="admin@nec.edu", hashed_password="x", role="Admin", is_active=True)
    principal = User(id=2, username="principal_user", email="principal@nec.edu", hashed_password="x", role="Principal", is_active=True)
    mgmt = User(id=3, username="mgmt_user", email="mgmt@nec.edu", hashed_password="x", role="Management", is_active=True)
    hod_cs = User(id=4, username="hod_cs", full_name="Dr. CS HOD", email="hod.cs@nec.edu", hashed_password="x", role="Department HOD", department_id=1, is_active=True)
    fac_cs = User(id=5, username="fac_cs", full_name="Ms. CS Faculty", email="fac.cs@nec.edu", hashed_password="x", role="Faculty Mentor", department_id=1, is_active=True)
    staff_cs = User(id=6, username="staff_cs", full_name="Mr. CS Staff", email="staff.cs@nec.edu", hashed_password="x", role="Staff Mentor", department_id=1, is_active=True)
    plc_cs = User(id=7, username="plc_cs", full_name="Mr. Placement Coord", email="plc.cs@nec.edu", hashed_password="x", role="Placement Coordinator", department_id=1, is_active=True)
    stc_cs = User(id=8, username="stc_cs", full_name="Mr. J. Sudharshan", email="stc.cs@nec.edu", hashed_password="x", role="Student Coordinator", department_id=1, is_active=True)
    fac_iot = User(id=9, username="fac_iot", full_name="Ms. P. Manothini", email="fac.iot@nec.edu", hashed_password="x", role="Faculty", department_id=2, is_active=True)
    db.add_all([admin, principal, mgmt, hod_cs, fac_cs, staff_cs, plc_cs, stc_cs, fac_iot])
    db.flush()

    # Give CS HOD multi-department allocation to CSE(CS) and CSE(IOT)
    db.add_all([
        HODDepartmentAllocation(user_id=hod_cs.id, department_id=1),
        HODDepartmentAllocation(user_id=hod_cs.id, department_id=2),
    ])
    db.commit()
    return {
        "admin": admin,
        "principal": principal,
        "mgmt": mgmt,
        "hod_cs": hod_cs,
        "fac_cs": fac_cs,
        "staff_cs": staff_cs,
        "plc_cs": plc_cs,
        "stc_cs": stc_cs,
        "fac_iot": fac_iot,
    }


def test_role_classifiers():
    assert is_student_coordinator_role("Student Coordinator") is True
    assert is_student_coordinator_role("student_coordinator") is True
    assert is_student_coordinator_role("STC") is True
    assert is_student_coordinator_role("Placement Coordinator") is False
    assert is_student_coordinator_role("Academic Coordinator") is False

    assert is_hod_only_role("HOD") is True
    assert is_hod_only_role("Department HOD") is True
    assert is_hod_only_role("Head of Department") is True
    assert is_hod_only_role("Placement Coordinator") is False
    assert is_hod_only_role("Faculty Mentor") is False


def test_hod_login_hides_stc_and_hod_shows_only_staff_and_plc():
    db = _make_memory_session()
    try:
        users = _seed_org(db)
        assert is_viewer_departmental_hod(users["hod_cs"]) is True

        rows = build_staff_mentors_query(
            db, viewer_user=users["hod_cs"], dept_id=1
        ).all()
        usernames = {u.username for u in rows}

        assert usernames == {"fac_cs", "staff_cs", "plc_cs"}
        assert "stc_cs" not in usernames
        assert "hod_cs" not in usernames
    finally:
        db.close()


def test_admin_principal_management_see_staff_plc_and_hod_but_not_stc():
    db = _make_memory_session()
    try:
        users = _seed_org(db)
        for viewer_key in ("admin", "principal", "mgmt"):
            viewer = users[viewer_key]
            assert is_viewer_departmental_hod(viewer) is False

            rows_cs = build_staff_mentors_query(db, viewer_user=viewer, dept_id=1).all()
            assert {u.username for u in rows_cs} == {"fac_cs", "staff_cs", "plc_cs", "hod_cs"}

            # Multi-dept HOD allocated to CSE(IOT) via HODDepartmentAllocation also shows in CSE(IOT)
            rows_iot = build_staff_mentors_query(db, viewer_user=viewer, dept_id=2).all()
            assert {u.username for u in rows_iot} == {"fac_iot", "hod_cs"}

            counts = get_department_faculty_counts_map(db, viewer_user=viewer)
            assert counts[1] == 4  # fac_cs, staff_cs, plc_cs, hod_cs (no stc_cs)
            assert counts[2] == 2  # fac_iot, hod_cs
    finally:
        db.close()


def test_auto_distribute_excludes_stc_and_hod():
    db = _make_memory_session()
    try:
        users = _seed_org(db)
        s1 = Student(reg_no="23CS001", name="Student One", department_id=1, year_level="II", username="s1", is_active=True)
        s2 = Student(reg_no="23CS002", name="Student Two", department_id=1, year_level="II", username="s2", is_active=True)
        s3 = Student(reg_no="23CS003", name="Student Three", department_id=1, year_level="II", username="s3", is_active=True)
        db.add_all([s1, s2, s3])
        db.commit()

        res = FacultyAssignmentService.auto_distribute_department(db, department_id=1, assigned_by_id=users["hod_cs"].id)
        assert res["allocated_count"] == 3
        assigned_faculty_ids = {
            row[0]
            for row in db.query(FacultyStudentAssignment.faculty_id).filter(FacultyStudentAssignment.is_active == True).all()
        }
        assert users["stc_cs"].id not in assigned_faculty_ids
        assert users["hod_cs"].id not in assigned_faculty_ids
        assert assigned_faculty_ids.issubset({users["fac_cs"].id, users["staff_cs"].id, users["plc_cs"].id})
    finally:
        db.close()
