import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database import Base, get_db
from backend.main import app
from backend.models import Department, LeetCodeProfileStats, Student, User
from backend.routes.auth import create_access_token, get_password_hash


@pytest.fixture()
def mobile_test_env(tmp_path):
    db_file = tmp_path / "mobile_persistence_test.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def _override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db

    db = TestingSessionLocal()
    dept = Department(code="CSE", name="Computer Science and Engineering")
    db.add(dept)
    db.commit()
    db.refresh(dept)

    admin_user = User(
        username="mobile.admin",
        institutional_id="NEC-ADM-MOB-01",
        email="mobile.admin@nandhaengg.org",
        full_name="Mobile Admin",
        role="Admin",
        hashed_password=get_password_hash("AdminPass@123"),
        is_active=True,
    )
    staff_user = User(
        username="mobile.staff",
        institutional_id="NEC-FAC-MOB-01",
        email="mobile.staff@nandhaengg.org",
        full_name="Mobile Staff",
        role="Faculty Mentor",
        department_id=dept.id,
        hashed_password=get_password_hash("StaffPass@123"),
        is_active=True,
    )
    other_staff = User(
        username="mobile.staff2",
        institutional_id="NEC-FAC-MOB-02",
        email="mobile.staff2@nandhaengg.org",
        full_name="Mobile Staff Two",
        role="Faculty Mentor",
        department_id=dept.id,
        phone_number="+919555544444",
        hashed_password=get_password_hash("StaffPass@123"),
        is_active=True,
    )
    db.add_all([admin_user, staff_user, other_staff])
    db.commit()
    db.refresh(admin_user)
    db.refresh(staff_user)

    student1 = Student(
        reg_no="732224CS001",
        name="TEST STUDENT ONE",
        department_id=dept.id,
        year_level="III",
        username="test_student_one",
        leetcode_url="https://leetcode.com/u/test_student_one/",
        is_active=True,
    )
    student2 = Student(
        reg_no="732224CS002",
        name="TEST STUDENT TWO",
        department_id=dept.id,
        year_level="III",
        username="test_student_two",
        leetcode_url="https://leetcode.com/u/test_student_two/",
        is_active=True,
    )
    db.add_all([student1, student2])
    db.commit()
    db.refresh(student1)
    db.refresh(student2)

    db.add_all([
        LeetCodeProfileStats(student_id=student1.id, total_solved=10, sync_status="verified", status="verified"),
        LeetCodeProfileStats(student_id=student2.id, total_solved=12, sync_status="verified", status="verified"),
    ])
    db.commit()

    admin_token = create_access_token({"sub": admin_user.username, "role": admin_user.role, "user_id": admin_user.id})
    staff_token = create_access_token({"sub": staff_user.username, "role": staff_user.role, "user_id": staff_user.id})
    ids = {
        "admin_id": admin_user.id,
        "staff_id": staff_user.id,
        "student1_id": student1.id,
        "student1_reg": student1.reg_no,
        "student2_id": student2.id,
    }
    db.close()

    client = TestClient(app)
    yield client, TestingSessionLocal, admin_token, staff_token, ids

    app.dependency_overrides.clear()
    engine.dispose()


def test_student_mobile_save_change_clear_persists_in_db(mobile_test_env):
    client, SessionMaker, admin_token, _staff_token, ids = mobile_test_env
    headers = {"Authorization": f"Bearer {admin_token}"}
    s1_id = ids["student1_id"]
    s2_id = ids["student2_id"]

    # 1. Save initial 10-digit number
    res1 = client.patch(f"/api/students/{s1_id}", json={"phone_number": "9876543210"}, headers=headers)
    assert res1.status_code == 200, res1.text
    assert res1.json()["phone_number"] == "+919876543210"

    # Verify persisted in fresh DB session and GET endpoint
    with SessionMaker() as db:
        st = db.query(Student).filter(Student.id == s1_id).first()
        assert st.phone_number == "+919876543210"
    res_get1 = client.get(f"/api/students/{s1_id}", headers=headers)
    assert res_get1.status_code == 200
    assert res_get1.json()["phone_number"] == "+919876543210"

    # 2. Change saved mobile number again to a different formatted number
    res2 = client.patch(f"/api/students/{s1_id}", json={"phone_number": "+91 91234 56789"}, headers=headers)
    assert res2.status_code == 200, res2.text
    assert res2.json()["phone_number"] == "+919123456789"

    with SessionMaker() as db:
        st = db.query(Student).filter(Student.id == s1_id).first()
        assert st.phone_number == "+919123456789"
    res_get2 = client.get(f"/api/students/{s1_id}", headers=headers)
    assert res_get2.status_code == 200
    assert res_get2.json()["phone_number"] == "+919123456789"

    # 3. Duplicate on another student returns 400
    res_dup = client.patch(f"/api/students/{s2_id}", json={"phone_number": "9123456789"}, headers=headers)
    assert res_dup.status_code == 400

    # 4. Invalid phone returns 400
    res_bad = client.patch(f"/api/students/{s1_id}", json={"phone_number": "12345"}, headers=headers)
    assert res_bad.status_code == 400

    # 5. Clear mobile number -> stored as NULL in DB (no unique collision)
    res_clr1 = client.patch(f"/api/students/{s1_id}", json={"phone_number": ""}, headers=headers)
    assert res_clr1.status_code == 200, res_clr1.text
    assert res_clr1.json()["phone_number"] is None

    res_clr2 = client.patch(f"/api/students/{s2_id}", json={"phone_number": ""}, headers=headers)
    assert res_clr2.status_code == 200, res_clr2.text

    with SessionMaker() as db:
        st = db.query(Student).filter(Student.id == s1_id).first()
        assert st.phone_number is None

    # 6. Command center update endpoint also persists phone_number
    res_cc = client.put(
        f"/api/command-center/students/{ids['student1_reg']}",
        json={"phone_number": "9443322110"},
        headers=headers,
    )
    assert res_cc.status_code == 200, res_cc.text
    with SessionMaker() as db:
        st = db.query(Student).filter(Student.id == s1_id).first()
        assert st.phone_number == "+919443322110"


def test_staff_and_profile_mobile_save_change_clear_persists_in_db(mobile_test_env):
    client, SessionMaker, admin_token, staff_token, ids = mobile_test_env
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    staff_headers = {"Authorization": f"Bearer {staff_token}"}
    staff_id = ids["staff_id"]

    # 1. Admin saves staff phone number
    res1 = client.put(f"/api/admin/staff/{staff_id}", json={"phone_number": "9876501234"}, headers=admin_headers)
    assert res1.status_code == 200, res1.text
    assert res1.json()["staff"]["phone_number"] == "+919876501234"
    with SessionMaker() as db:
        u = db.query(User).filter(User.id == staff_id).first()
        assert u.phone_number == "+919876501234"

    # 2. Admin changes staff phone number again
    res2 = client.put(f"/api/admin/staff/{staff_id}", json={"phone_number": "+91 90000 11111"}, headers=admin_headers)
    assert res2.status_code == 200, res2.text
    assert res2.json()["staff"]["phone_number"] == "+919000011111"
    with SessionMaker() as db:
        u = db.query(User).filter(User.id == staff_id).first()
        assert u.phone_number == "+919000011111"

    # 3. Duplicate staff phone returns 400 (not 500 IntegrityError)
    res_dup = client.put(f"/api/admin/staff/{staff_id}", json={"phone_number": "9555544444"}, headers=admin_headers)
    assert res_dup.status_code == 400

    # 4. Self-profile update saves, changes again, and clears cleanly
    res_p1 = client.put("/api/auth/profile", json={"phone_number": "9988776655"}, headers=staff_headers)
    assert res_p1.status_code == 200, res_p1.text
    assert res_p1.json()["user"]["phone_number"] == "+919988776655"

    res_p2 = client.put("/api/auth/profile", json={"phone_number": "9888877777"}, headers=staff_headers)
    assert res_p2.status_code == 200, res_p2.text
    assert res_p2.json()["user"]["phone_number"] == "+919888877777"

    res_me = client.get("/api/auth/me", headers=staff_headers)
    assert res_me.status_code == 200
    assert res_me.json()["user"]["phone_number"] == "+919888877777"

    res_p_clr = client.put("/api/auth/profile", json={"phone_number": ""}, headers=staff_headers)
    assert res_p_clr.status_code == 200, res_p_clr.text
    assert res_p_clr.json()["user"]["phone_number"] == ""
    with SessionMaker() as db:
        u = db.query(User).filter(User.id == staff_id).first()
        assert u.phone_number is None
