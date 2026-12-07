"""
test_notification_isolation.py
Verifies strict per-user and per-role notification isolation:
- Admin notifications never leak to Staff, HOD, or Students.
- HOD notifications never leak to Staff, Admin, or Students.
- Individual notifications (including STAFF_{id} vs STUDENT_{id} with matching numeric IDs)
  are delivered strictly to the intended recipient.
- Users cannot read, archive, or delete another user's notifications.
- WebSocket send_to_user never leaks via substring matching or Staff/Student numeric ID collisions.
"""

import asyncio
import types
import uuid
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from backend.main import app
from backend.database import SessionLocal
from backend.models import User, Student, NotificationRecord
from backend.routes.auth import create_access_token, get_password_hash
from backend.routes.notifications import get_user_id_variants
from backend.services.notification_service import NotificationService
from backend.websocket_manager import ConnectionManager

client = TestClient(app)


def _ensure_user(db: Session, username: str, email: str, role: str) -> User:
    u = db.query(User).filter(User.username == username).first()
    if not u:
        u = User(
            username=username,
            email=email,
            full_name=username.replace("_", " ").title(),
            hashed_password=get_password_hash("TestPass123!"),
            role=role,
            is_active=True,
        )
        db.add(u)
        db.commit()
        db.refresh(u)
    return u


def _ensure_student(db: Session, reg_no: str, email: str) -> Student:
    s = db.query(Student).filter(Student.reg_no == reg_no).first()
    if not s:
        s = Student(
            reg_no=reg_no,
            name="Isolation Test Student",
            email=email,
            department_id=1,
            year_level="III",
            is_active=True,
        )
        db.add(s)
        db.commit()
        db.refresh(s)
    return s


@pytest.fixture(scope="module")
def iso_actors():
    db = SessionLocal()
    try:
        admin = _ensure_user(db, "iso_admin_user", "iso_admin@college.edu", "Admin")
        hod = _ensure_user(db, "iso_hod_user", "iso_hod@college.edu", "HOD")
        staff_a = _ensure_user(db, "iso_staff_a", "iso_staff_a@college.edu", "Faculty Mentor")
        staff_b = _ensure_user(db, "iso_staff_b", "iso_staff_b@college.edu", "Faculty Mentor")
        student = _ensure_student(db, "ISO_STU_001", "iso_stu_001@college.edu")
        yield {
            "admin_id": admin.id,
            "admin_email": admin.email,
            "admin_token": create_access_token({"sub": admin.username, "user_id": admin.id, "email": admin.email, "role": admin.role}),
            "hod_id": hod.id,
            "hod_email": hod.email,
            "hod_token": create_access_token({"sub": hod.username, "user_id": hod.id, "email": hod.email, "role": hod.role}),
            "staff_a_id": staff_a.id,
            "staff_a_email": staff_a.email,
            "staff_a_token": create_access_token({"sub": staff_a.username, "user_id": staff_a.id, "email": staff_a.email, "role": staff_a.role}),
            "staff_b_id": staff_b.id,
            "staff_b_email": staff_b.email,
            "staff_b_token": create_access_token({"sub": staff_b.username, "user_id": staff_b.id, "email": staff_b.email, "role": staff_b.role}),
            "student_id": student.id,
            "student_reg": student.reg_no,
            "student_email": student.email,
            "student_token": create_access_token({"sub": student.reg_no, "user_id": student.id, "reg_no": student.reg_no, "email": student.email, "role": "Student"}),
        }
    finally:
        db.close()


def test_get_user_id_variants_role_isolation():
    admin_obj = types.SimpleNamespace(id=1, email="admin@x.edu", username="admin", role="Admin")
    hod_obj = types.SimpleNamespace(id=1, email="hod@x.edu", username="hod", role="HOD")
    staff_obj = types.SimpleNamespace(id=1, email="staff@x.edu", username="staff", role="Faculty Mentor")
    stu_obj = types.SimpleNamespace(id=1, email="stu@x.edu", username="stu", reg_no="732223CC001", role="Student")

    admin_v = get_user_id_variants(admin_obj)
    hod_v = get_user_id_variants(hod_obj)
    staff_v = get_user_id_variants(staff_obj)
    stu_v = get_user_id_variants(stu_obj)

    # No bare numeric "1" collision across User and Student
    assert "1" not in admin_v
    assert "1" not in staff_v
    assert "1" not in stu_v
    assert "STAFF_1" in staff_v
    assert "STAFF_1" not in stu_v
    assert "STUDENT_1" in stu_v

    # Strict role bucket isolation
    assert "ADMIN" in admin_v
    assert not ({"STAFF", "FACULTY", "HOD", "STUDENT"} & admin_v)

    assert "HOD" in hod_v
    assert not ({"ADMIN", "STAFF", "FACULTY", "STUDENT"} & hod_v)

    assert {"STAFF", "FACULTY"} <= staff_v
    assert not ({"ADMIN", "HOD", "STUDENT"} & staff_v)

    assert "STUDENT" in stu_v
    assert not ({"ADMIN", "HOD", "STAFF", "FACULTY"} & stu_v)


def test_resolve_recipients_strict_role_and_prefixed_ids(iso_actors):
    db = SessionLocal()
    try:
        admin = db.query(User).filter(User.username == "iso_admin_user").first()
        hod = db.query(User).filter(User.username == "iso_hod_user").first()
        staff_a = db.query(User).filter(User.username == "iso_staff_a").first()
        student = db.query(Student).filter(Student.reg_no == "ISO_STU_001").first()

        admin_recs = {r["user_id"] for r in NotificationService.resolve_recipients(db, "ROLE", "Admin")}
        assert admin.email in admin_recs
        assert hod.email not in admin_recs
        assert staff_a.email not in admin_recs
        assert student.email not in admin_recs

        hod_recs = {r["user_id"] for r in NotificationService.resolve_recipients(db, "ROLE", "HOD")}
        assert hod.email in hod_recs
        assert admin.email not in hod_recs
        assert staff_a.email not in hod_recs
        assert student.email not in hod_recs

        staff_recs = {r["user_id"] for r in NotificationService.resolve_recipients(db, "ROLE", "STAFF")}
        assert staff_a.email in staff_recs
        assert admin.email not in staff_recs
        assert hod.email not in staff_recs
        assert student.email not in staff_recs

        # Prefixed IDs must never cross-match User vs Student with the same numeric ID
        staff_only = NotificationService.resolve_recipients(db, "INDIVIDUAL", f"STAFF_{student.id}")
        assert all(r["user_type"] != "STUDENT" for r in staff_only)

        stu_only = NotificationService.resolve_recipients(db, "INDIVIDUAL", f"STUDENT_{admin.id}")
        assert all(r["user_type"] != "STAFF" for r in stu_only)
    finally:
        db.close()


def test_end_to_end_notification_visibility_and_delete_isolation(iso_actors):
    tag = uuid.uuid4().hex[:8]
    admin_evt = f"ISO_ADMIN_{tag}"
    hod_evt = f"ISO_HOD_{tag}"
    staff_a_evt = f"ISO_STAFF_A_{tag}"

    # Emit 1 Admin-only, 1 HOD-only, and 1 Staff-A-only notification
    NotificationService.emit_event(
        event_type="SYSTEM_AUTOMATION_ALERT",
        title=f"Admin Only {tag}",
        body="Secret admin system notice",
        recipient_scope="ROLE",
        recipient_target="Admin",
        event_id=admin_evt,
    )
    NotificationService.emit_event(
        event_type="DAILY_HOD_SUMMARY",
        title=f"HOD Only {tag}",
        body="Department HOD digest",
        recipient_scope="ROLE",
        recipient_target="HOD",
        event_id=hod_evt,
    )
    res_sa = NotificationService.emit_event(
        event_type="ASSIGNMENT_CREATED",
        title=f"Staff A Only {tag}",
        body="Assigned exclusively to Staff A",
        recipient_scope="INDIVIDUAL",
        recipient_target=f"STAFF_{iso_actors['staff_a_id']}",
        event_id=staff_a_evt,
    )
    assert res_sa.get("created_count") == 1

    def _titles_for(tok: str) -> set:
        resp = client.get("/api/notifications?limit=100", headers={"Authorization": f"Bearer {tok}"})
        assert resp.status_code == 200
        return {it["title"]: it for it in resp.json().get("items", [])}

    admin_items = _titles_for(iso_actors["admin_token"])
    hod_items = _titles_for(iso_actors["hod_token"])
    staff_a_items = _titles_for(iso_actors["staff_a_token"])
    staff_b_items = _titles_for(iso_actors["staff_b_token"])
    student_items = _titles_for(iso_actors["student_token"])

    assert f"Admin Only {tag}" in admin_items
    assert f"Admin Only {tag}" not in hod_items
    assert f"Admin Only {tag}" not in staff_a_items
    assert f"Admin Only {tag}" not in staff_b_items
    assert f"Admin Only {tag}" not in student_items

    assert f"HOD Only {tag}" in hod_items
    assert f"HOD Only {tag}" not in admin_items
    assert f"HOD Only {tag}" not in staff_a_items
    assert f"HOD Only {tag}" not in staff_b_items
    assert f"HOD Only {tag}" not in student_items

    assert f"Staff A Only {tag}" in staff_a_items
    assert f"Staff A Only {tag}" not in staff_b_items
    assert f"Staff A Only {tag}" not in admin_items
    assert f"Staff A Only {tag}" not in hod_items
    assert f"Staff A Only {tag}" not in student_items

    # Staff B must NOT be able to delete Staff A's notification
    staff_a_notif_id = staff_a_items[f"Staff A Only {tag}"]["id"]
    del_attempt = client.delete(
        f"/api/notifications/{staff_a_notif_id}",
        headers={"Authorization": f"Bearer {iso_actors['staff_b_token']}"},
    )
    assert del_attempt.status_code == 200
    assert del_attempt.json().get("deleted_count") == 0

    # Verify Staff A still has it
    assert f"Staff A Only {tag}" in _titles_for(iso_actors["staff_a_token"])

    # Clean up test records
    db = SessionLocal()
    try:
        db.query(NotificationRecord).filter(
            NotificationRecord.event_id.in_([admin_evt, hod_evt, staff_a_evt])
        ).delete(synchronize_session=False)
        db.commit()
    finally:
        db.close()


def test_websocket_send_to_user_no_substring_or_id_collision():
    class DummyWS:
        def __init__(self):
            self.sent = []

        async def send_text(self, text: str):
            self.sent.append(text)

    mgr = ConnectionManager()
    ws_staff = DummyWS()
    ws_student_same_num = DummyWS()
    ws_student_substr = DummyWS()

    mgr.active_connections = [ws_staff, ws_student_same_num, ws_student_substr]  # type: ignore
    mgr._ws_user = {  # type: ignore
        ws_staff: {"user_id": "staff_one", "email": "staff1@college.edu", "numeric_id": 1, "role": "Faculty Mentor", "is_student": False},
        ws_student_same_num: {"user_id": "732223CC001", "email": "stu1@college.edu", "numeric_id": 1, "reg_no": "732223CC001", "role": "Student", "is_student": True},
        ws_student_substr: {"user_id": "732223CC015", "email": "stu15@college.edu", "numeric_id": 15, "reg_no": "732223CC015", "role": "Student", "is_student": True},
    }

    payload = {
        "type": "NEW_NOTIFICATION",
        "notification": {"title": "Staff Only", "recipient_type": "STAFF"},
    }
    asyncio.run(mgr.send_to_user("STAFF_1", payload))

    assert len(ws_staff.sent) == 1
    assert len(ws_student_same_num.sent) == 0
    assert len(ws_student_substr.sent) == 0

    # Numeric string "1" with recipient_type=STUDENT must NOT hit Staff #1 or Student #15
    ws_staff.sent.clear()
    payload_stu = {
        "type": "NEW_NOTIFICATION",
        "notification": {"title": "Student Only", "recipient_type": "STUDENT"},
    }
    asyncio.run(mgr.send_to_user("1", payload_stu))
    assert len(ws_student_same_num.sent) == 1
    assert len(ws_staff.sent) == 0
    assert len(ws_student_substr.sent) == 0


def test_register_device_skips_anonymous_overwrite():
    res = client.post(
        "/api/notifications/register-device",
        json={"device_token": "dummy_token_anon_test", "platform": "android"},
    )
    assert res.status_code == 200
    assert res.json().get("skipped") is True
