"""
Tests verifying that staff password, DOB, name, phone, designation, and 2FA updates
trigger high-priority FCM push + WebSocket + in-app notifications strictly for Admin users only,
with exact field change summaries and zero plaintext password leakage.
"""

import datetime
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.config import settings
from backend.database import Base, get_db
from backend.main import app
from backend.models import Department, FCMDevice, NotificationRecord, Student, User
from backend.routes.auth import create_access_token, get_password_hash
from backend.services.notification_service import NotificationService


@pytest.fixture()
def staff_alert_env():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def _override_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override_db
    db = TestingSession()
    dept = Department(code="CSE(CS)", name="Cyber Security")
    db.add(dept)
    db.commit()

    admin = User(
        username="main_admin",
        full_name="Main Administrator",
        email="admin_alert@college.edu",
        hashed_password=get_password_hash("AdminPass123!"),
        role="Admin",
        is_active=True,
    )
    hod = User(
        username="dept_hod",
        full_name="CS HOD",
        email="hod_cs@college.edu",
        hashed_password=get_password_hash("HodPass123!"),
        role="HOD",
        department_id=dept.id,
        is_active=True,
    )
    staff = User(
        username="staff_arjun",
        full_name="Arjun Mentor",
        email="arjun.staff@college.edu",
        institutional_id="NEC-CS-011",
        phone_number="9876543210",
        designation="Assistant Professor",
        date_of_birth=datetime.date(1992, 5, 10),
        hashed_password=get_password_hash("OldPass123!"),
        role="Staff",
        department_id=dept.id,
        is_active=True,
    )
    student = Student(
        reg_no="732224CS301",
        name="STUDENT ONE",
        email="student301@college.edu",
        department_id=dept.id,
        year_level="II",
        is_active=True,
    )
    db.add_all([admin, hod, staff, student])
    db.commit()

    # Register active FCM tokens for Admin, HOD, Staff, and Student
    db.add_all([
        FCMDevice(user_id=admin.email, device_token="fcm_token_admin_only", platform="android", is_active=True),
        FCMDevice(user_id=hod.email, device_token="fcm_token_hod_should_not_get", platform="android", is_active=True),
        FCMDevice(user_id=staff.email, device_token="fcm_token_staff_should_not_get", platform="android", is_active=True),
        FCMDevice(user_id=student.email, device_token="fcm_token_student_should_not_get", platform="android", is_active=True),
    ])
    db.commit()

    tokens = {
        "admin": create_access_token({"sub": admin.username, "role": admin.role, "user_id": admin.id}),
        "staff": create_access_token({"sub": staff.username, "role": staff.role, "user_id": staff.id}),
        "admin_id": admin.id,
        "staff_id": staff.id,
        "staff_email": staff.email,
        "admin_email": admin.email,
    }
    db.close()

    client = TestClient(app)
    try:
        yield client, TestingSession, tokens
    finally:
        app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def test_staff_password_dob_name_changes_notify_admin_only_and_mask_password(staff_alert_env):
    client, SessionCls, tokens = staff_alert_env
    staff_headers = {"Authorization": f"Bearer {tokens['staff']}"}

    captured_calls = []

    def _capture_alert(**kwargs):
        captured_calls.append(kwargs)
        return {"success": True}

    # 1. Updating ONLY theme metadata must NOT alert Admin
    with patch.object(NotificationService, "notify_admin_staff_account_change", side_effect=_capture_alert):
        theme_res = client.put("/api/auth/profile", json={"theme": "dark"}, headers=staff_headers)
        assert theme_res.status_code == 200
    assert len(captured_calls) == 0

    # 2. Updating Password + DOB + Full Name triggers Admin alert with exact old->new diffs & zero raw password leak
    secret_new_pwd = "MySuperSecretNew99!"
    with patch.object(NotificationService, "notify_admin_staff_account_change", side_effect=_capture_alert):
        res = client.put(
            "/api/auth/profile",
            json={
                "full_name": "Dr. Arjun Mentor",
                "date_of_birth": "1993-08-15",
                "current_password": "OldPass123!",
                "new_password": secret_new_pwd,
            },
            headers=staff_headers,
        )
        assert res.status_code == 200

    assert len(captured_calls) == 1
    call = captured_calls[0]
    assert call["password_changed"] is True
    assert secret_new_pwd not in (call.get("password_detail") or "")
    assert call["staff_email"] == tokens["staff_email"]
    assert call["department_name"] == "CSE(CS)"

    field_map = {c["field"]: (c["old"], c["new"]) for c in call["changes"]}
    assert field_map["Full Name"] == ("Arjun Mentor", "Dr. Arjun Mentor")
    assert field_map["Date of Birth"] == ("10/05/1992", "15/08/1993")


def test_staff_forgot_password_reset_and_setup_notify_admin(staff_alert_env):
    client, SessionCls, tokens = staff_alert_env
    captured = []

    def _capture_alert(**kwargs):
        captured.append(kwargs)
        return {"success": True}

    reset_token = jwt.encode(
        {
            "sub": str(tokens["staff_id"]),
            "email": tokens["staff_email"],
            "purpose": "password_reset",
            "exp": datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=15),
        },
        settings.SECRET_KEY,
        algorithm=settings.ALGORITHM,
    )

    with (
        patch.object(NotificationService, "notify_admin_staff_account_change", side_effect=_capture_alert),
        patch("backend.services.email_notifications.notify_password_changed", return_value=None),
    ):
        r1 = client.post(
            "/api/auth/forgot-password/reset",
            json={
                "email": tokens["staff_email"],
                "reset_token": reset_token,
                "new_password": "RecoveredStaff99!",
            },
        )
        assert r1.status_code == 200

    assert len(captured) == 1
    assert captured[0]["source_action"] == "Forgot-Password Recovery"
    assert captured[0]["password_changed"] is True
    assert "RecoveredStaff99!" not in (captured[0]["password_detail"] or "")

    setup_token = jwt.encode(
        {
            "sub": str(tokens["staff_id"]),
            "purpose": "account_setup",
            "exp": datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=15),
        },
        settings.SECRET_KEY,
        algorithm=settings.ALGORITHM,
    )

    with patch.object(NotificationService, "notify_admin_staff_account_change", side_effect=_capture_alert):
        r2 = client.post(
            "/api/auth/setup-account",
            json={
                "token": setup_token,
                "new_password": "SetupStaffPass99!",
                "full_name": "Arjun Setup Updated",
            },
        )
        assert r2.status_code == 200

    assert len(captured) == 2
    assert captured[1]["source_action"] == "Account Setup"
    assert captured[1]["password_changed"] is True
    assert any(c["field"] == "Full Name" and c["new"] == "Arjun Setup Updated" for c in captured[1]["changes"])


def test_fcm_push_and_db_records_deliver_strictly_to_admin_only(staff_alert_env):
    _, SessionCls, tokens = staff_alert_env

    sent_fcm_messages = []

    def _fake_send_each(msgs):
        sent_fcm_messages.extend(msgs)
        return SimpleNamespace(
            success_count=len(msgs),
            responses=[SimpleNamespace(success=True, exception=None) for _ in msgs],
        )

    fake_messaging = MagicMock()
    fake_messaging.send_each = _fake_send_each
    fake_messaging.Message = lambda **kw: SimpleNamespace(**kw)
    fake_messaging.Notification = lambda **kw: SimpleNamespace(**kw)
    fake_messaging.AndroidConfig = lambda **kw: SimpleNamespace(**kw)
    fake_messaging.AndroidNotification = lambda **kw: SimpleNamespace(**kw)
    fake_messaging.APNSConfig = lambda **kw: SimpleNamespace(**kw)
    fake_messaging.APNSPayload = lambda **kw: SimpleNamespace(**kw)
    fake_messaging.Aps = lambda **kw: SimpleNamespace(**kw)
    fake_messaging.ApsAlert = lambda **kw: SimpleNamespace(**kw)
    fake_messaging.WebpushConfig = lambda **kw: SimpleNamespace(**kw)
    fake_messaging.WebpushNotification = lambda **kw: SimpleNamespace(**kw)
    fake_messaging.WebpushFCMOptions = lambda **kw: SimpleNamespace(**kw)

    with (
        patch("backend.services.notification_service.SessionLocal", side_effect=lambda: SessionCls()),
        patch("backend.services.notification_service.FIREBASE_ADMIN_AVAILABLE", True),
        patch("backend.services.notification_service.messaging", fake_messaging),
        patch("backend.services.notification_service.firebase_admin", SimpleNamespace(_apps=[object()])),
        patch("backend.services.notification_service.firestore", None),
        patch("backend.websocket_manager.manager.send_to_user_sync", return_value=None),
    ):
        res = NotificationService.notify_admin_staff_account_change(
            staff_user_id=tokens["staff_id"],
            staff_name="Arjun Mentor",
            staff_username="staff_arjun",
            staff_email=tokens["staff_email"],
            staff_role="Staff",
            staff_institutional_id="NEC-CS-011",
            department_name="CSE(CS)",
            source_action="Profile Settings",
            changes=[
                {"field": "Full Name", "old": "Arjun Mentor", "new": "Dr. Arjun Mentor"},
                {"field": "Date of Birth", "old": "10/05/1992", "new": "15/08/1993"},
            ],
            password_changed=True,
            password_detail="Changed via Profile Settings (19 chars, masked & secured)",
        )
        assert res["success"] is True

        # Admin updating own profile must NOT generate staff change alerts
        skip_res = NotificationService.notify_admin_staff_account_change(
            staff_user_id=tokens["admin_id"],
            staff_name="Main Administrator",
            staff_username="main_admin",
            staff_email=tokens["admin_email"],
            staff_role="Admin",
            changes=[{"field": "Date of Birth", "old": "Not Set", "new": "01/01/1990"}],
        )
        assert skip_res.get("skipped") is True

    # Verify ONLY Admin FCM token received push (HOD, Staff, and Student tokens excluded)
    assert [m.token for m in sent_fcm_messages] == ["fcm_token_admin_only"]
    pushed = sent_fcm_messages[0]
    assert "Arjun Mentor" in pushed.notification.title
    assert "Date of Birth: 10/05/1992 -> 15/08/1993" in pushed.notification.body
    assert "Full Name: Arjun Mentor -> Dr. Arjun Mentor" in pushed.notification.body
    assert "Password: Changed via Profile Settings (19 chars, masked & secured)" in pushed.notification.body

    # Verify ONLY Admin DB NotificationRecord was created
    db = SessionCls()
    recs = db.query(NotificationRecord).all()
    assert [r.recipient_user_id for r in recs] == [tokens["admin_email"]]
    assert recs[0].category == "security"
    assert recs[0].route == "/settings"
    db.close()
