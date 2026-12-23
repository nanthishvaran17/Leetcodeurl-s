"""
Regression tests for admin temporary staff password reset and session termination endpoints.
Verifies:
1. /api/auth/admin/reset-staff-password returns immediately without blocking synchronously on
   NotificationService (Firestore/FCM) or SMTP email delivery.
2. Password hash + require_password_change=True are persisted cleanly even if audit/notification fails.
3. /api/auth/admin/terminate-staff-sessions schedules security notifications via BackgroundTasks.
4. NotificationService Firestore batch commit sets a bounded timeout so 429/network hangs never take 60s.
"""

import time
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi import BackgroundTasks
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.models import User
from backend.routes.auth import (
    AdminResetStaffPasswordRequest,
    TerminateStaffSessionsRequest,
    admin_reset_staff_password,
    admin_terminate_staff_sessions,
    create_access_token,
    get_password_hash,
    verify_password,
)
from backend.services.notification_service import NotificationService


@pytest.fixture()
def admin_reset_env():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def _override_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db

    db = TestingSession()
    admin = User(
        username="admin.reset.tester",
        full_name="Admin Reset Tester",
        email="admin.reset@college.edu",
        hashed_password=get_password_hash("AdminPass@123"),
        role="Admin",
        is_active=True,
    )
    staff = User(
        username="staff.reset.target",
        full_name="Staff Target",
        email="staff.target@college.edu",
        hashed_password=get_password_hash("OldPass@123"),
        role="Faculty",
        is_active=True,
        require_password_change=False,
    )
    db.add_all([admin, staff])
    db.commit()
    db.refresh(admin)
    db.refresh(staff)

    tokens = {
        "admin_token": create_access_token({"sub": admin.username, "role": admin.role, "user_id": admin.id}),
        "admin_id": admin.id,
        "staff_id": staff.id,
        "staff_email": staff.email,
    }
    db.close()

    with TestClient(app) as client:
        yield client, TestingSession, tokens

    app.dependency_overrides.pop(get_db, None)
    engine.dispose()


def test_admin_reset_staff_password_queues_notifications_and_returns_fast(admin_reset_env):
    _client, SessionCls, tokens = admin_reset_env
    db = SessionCls()
    try:
        admin_user = db.query(User).filter(User.id == tokens["admin_id"]).first()
        bg = BackgroundTasks()

        with patch.object(NotificationService, "create_direct_notification", side_effect=lambda *a, **k: time.sleep(5)):
            t0 = time.perf_counter()
            res = admin_reset_staff_password(
                req=AdminResetStaffPasswordRequest(staff_id=tokens["staff_id"], temp_password="NEC@TempTest99"),
                background_tasks=bg,
                db=db,
                current_user=admin_user,
            )
            elapsed = time.perf_counter() - t0

        assert elapsed < 1.0, f"Handler blocked synchronously for {elapsed:.2f}s"
        assert res["status"] == "success"
        assert res["email_dispatched"] is True
        assert res["username"] == "staff.reset.target"
        assert len(bg.tasks) == 2

        db.expire_all()
        updated_staff = db.query(User).filter(User.id == tokens["staff_id"]).first()
        assert updated_staff.require_password_change is True
        assert verify_password("NEC@TempTest99", updated_staff.hashed_password)
    finally:
        db.close()


def test_admin_reset_staff_password_http_endpoint_resilient_to_audit_and_notif_errors(admin_reset_env):
    client, SessionCls, tokens = admin_reset_env
    headers = {"Authorization": f"Bearer {tokens['admin_token']}"}

    with patch("backend.services.audit_service.log_admin_action", side_effect=RuntimeError("audit offline")), \
         patch("backend.services.email_notifications.notify_password_changed", return_value=True) as mock_email, \
         patch.object(NotificationService, "create_direct_notification", side_effect=RuntimeError("firestore quota 429")):
        resp = client.post(
            "/api/auth/admin/reset-staff-password",
            json={"staff_id": tokens["staff_id"]},
            headers=headers,
        )

    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "success"
    assert data["email_dispatched"] is True
    assert data["username"] == "staff.reset.target"
    assert "email" in data
    assert mock_email.called

    db = SessionCls()
    try:
        updated_staff = db.query(User).filter(User.id == tokens["staff_id"]).first()
        assert updated_staff.require_password_change is True
    finally:
        db.close()


def test_admin_terminate_staff_sessions_queues_notification_in_background(admin_reset_env):
    _client, SessionCls, tokens = admin_reset_env
    db = SessionCls()
    try:
        admin_user = db.query(User).filter(User.id == tokens["admin_id"]).first()
        bg = BackgroundTasks()
        t0 = time.perf_counter()
        res = admin_terminate_staff_sessions(
            req=TerminateStaffSessionsRequest(staff_id=tokens["staff_id"]),
            background_tasks=bg,
            db=db,
            current_user=admin_user,
        )
        elapsed = time.perf_counter() - t0
        assert elapsed < 1.0
        assert res["status"] == "success"
        assert len(bg.tasks) == 1
    finally:
        db.close()


def test_firestore_batch_commit_uses_short_timeout(admin_reset_env):
    _client, SessionCls, tokens = admin_reset_env
    mock_batch = MagicMock()
    mock_fs_client = MagicMock()
    mock_fs_client.batch.return_value = mock_batch

    with patch("backend.services.notification_service.SessionLocal", side_effect=SessionCls), \
         patch("backend.services.notification_service.FIREBASE_ADMIN_AVAILABLE", True), \
         patch("backend.services.notification_service.firebase_admin", SimpleNamespace(_apps={"default": object()})), \
         patch("backend.services.notification_service.firestore", SimpleNamespace(client=lambda: mock_fs_client, SERVER_TIMESTAMP="MOCK_TS")), \
         patch("backend.services.notification_service.messaging", None):
        NotificationService.create_direct_notification(
            title="Test",
            message="Test message",
            recipient_user_ids=[tokens["staff_email"]],
            notification_type="security",
            priority="high",
            send_email_notification=False,
        )

    assert mock_batch.commit.called
    _, kwargs = mock_batch.commit.call_args
    assert kwargs.get("retry") is None
    assert kwargs.get("timeout") == 4.0
