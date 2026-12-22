import re
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database import Base, get_db
from backend.main import app
from backend.models import Department, User
from backend.routes.auth import get_password_hash
from backend.services.email_notifications import (
    notify_default_password_reset,
    notify_staff_created,
)
from backend.services.email_template_registry import invalidate_email_template_cache


@pytest.fixture()
def staff_email_client(tmp_path):
    db_file = tmp_path / "staff_email_test.db"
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
            pass

    app.dependency_overrides[get_db] = _override_get_db
    invalidate_email_template_cache()

    db = TestingSessionLocal()
    try:
        dept = Department(id=1, name="Computer Science & Engineering", code="CSE")
        admin_user = User(
            username="admin.creator",
            institutional_id="NEC-ADM-001",
            email="admin.creator@nandhaengg.org",
            full_name="Admin Creator",
            role="Super Admin",
            hashed_password=get_password_hash("AdminPass@123"),
            is_active=True,
        )
        db.add(dept)
        db.add(admin_user)
        db.commit()
    finally:
        db.close()

    try:
        with TestClient(app) as client:
            yield client, TestingSessionLocal
    finally:
        app.dependency_overrides.clear()
        invalidate_email_template_cache()


def _login_admin(client: TestClient) -> str:
    res = client.post(
        "/api/auth/login",
        json={"username": "admin.creator", "password": "AdminPass@123"},
    )
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def test_create_staff_emails_staff_id_password_and_setup_link(staff_email_client):
    client, _ = staff_email_client
    adm_token = _login_admin(client)

    sent_emails = []

    def _capture_send_email(recipient, subject, html_body="", attachments=None, text_body=None):
        sent_emails.append({
            "recipient": recipient,
            "subject": subject,
            "html_body": html_body,
        })
        return True, "MOCK-MSG-001"

    with patch("backend.services.email_notifications.send_email", side_effect=_capture_send_email):
        create_res = client.post(
            "/api/admin/staff",
            headers={"Authorization": f"Bearer {adm_token}"},
            json={
                "institutional_id": "NEC-CSE-FAC-099",
                "full_name": "Dr. Kavitha S",
                "username": "kavitha.cse",
                "email": "kavitha.cse@nandhaengg.org",
                "phone_number": "9876501234",
                "role": "Faculty Mentor",
                "department_id": 1,
                "password": "StaffTemp@2026",
                "send_email": True,
                "is_active": True,
            },
        )

    assert create_res.status_code == 200, create_res.text
    body = create_res.json()
    assert body["success"] is True
    assert body["welcome_email_queued"] is True
    assert body["staff"]["institutional_id"] == "NEC-CSE-FAC-099"

    # Locate the welcome email dispatched to the newly created staff member
    staff_emails = [m for m in sent_emails if m["recipient"] == "kavitha.cse@nandhaengg.org"]
    assert len(staff_emails) == 1, f"Expected 1 staff email, got {len(staff_emails)}"

    mail_html = staff_emails[0]["html_body"]
    assert "NEC-CSE-FAC-099" in mail_html
    assert "kavitha.cse" in mail_html
    assert "StaffTemp@2026" in mail_html
    assert "Temporary Login Password" in mail_html
    assert "password is not included" not in mail_html.lower()
    assert "/setup-account?token=" in mail_html
    assert "/#/login" in mail_html

    # Verify the emailed password works directly for portal login
    login_res = client.post(
        "/api/auth/login",
        json={"username": "kavitha.cse", "password": "StaffTemp@2026"},
    )
    assert login_res.status_code == 200, login_res.text
    assert login_res.json()["user"]["username"] == "kavitha.cse"

    # Extract setup token from the welcome email and verify /api/auth/setup-account works end-to-end
    m = re.search(r"/setup-account\?token=([^\"'&\s]+)", mail_html)
    assert m is not None, "Setup token URL missing from welcome email"
    setup_res = client.post(
        "/api/auth/setup-account",
        json={
            "token": m.group(1),
            "new_password": "KavithaNew@2026",
            "full_name": "Dr. Kavitha S",
            "phone_number": "9876501234",
        },
    )
    assert setup_res.status_code == 200, setup_res.text

    login_after_setup = client.post(
        "/api/auth/login",
        json={"username": "kavitha.cse@nandhaengg.org", "password": "KavithaNew@2026"},
    )
    assert login_after_setup.status_code == 200, login_after_setup.text


def test_create_staff_auto_generated_password_and_id_are_emailed(staff_email_client):
    client, _ = staff_email_client
    adm_token = _login_admin(client)

    sent_emails = []

    def _capture_send_email(recipient, subject, html_body="", attachments=None, text_body=None):
        sent_emails.append({"recipient": recipient, "subject": subject, "html_body": html_body})
        return True, "MOCK-MSG-002"

    with patch("backend.services.email_notifications.send_email", side_effect=_capture_send_email):
        create_res = client.post(
            "/api/admin/staff",
            headers={"Authorization": f"Bearer {adm_token}"},
            json={
                "full_name": "Auto Creds Faculty",
                "username": "auto.faculty",
                "email": "auto.faculty@nandhaengg.org",
                "phone_number": "9876509988",
                "role": "Faculty Mentor",
                "department_id": 1,
                "send_email": True,
                "is_active": True,
            },
        )

    assert create_res.status_code == 200, create_res.text
    inst_id = create_res.json()["staff"]["institutional_id"]
    assert inst_id.startswith("NEC-CSE-FAC-")

    staff_emails = [m for m in sent_emails if m["recipient"] == "auto.faculty@nandhaengg.org"]
    assert len(staff_emails) == 1
    mail_html = staff_emails[0]["html_body"]
    assert inst_id in mail_html

    m_pwd = re.search(r"Temporary Login Password.*?<div[^>]*>\s*([^<\s]+)\s*</div>", mail_html, re.S)
    assert m_pwd is not None, "Auto-generated password was not rendered in welcome email"
    emailed_pwd = m_pwd.group(1)

    # Confirm the auto-generated password in the email actually logs in
    login_res = client.post(
        "/api/auth/login",
        json={"username": "auto.faculty", "password": emailed_pwd},
    )
    assert login_res.status_code == 200, login_res.text


def test_notify_staff_created_and_default_reset_include_password():
    captured = []

    def _capture(recipient, subject, html_body="", attachments=None, text_body=None):
        captured.append((recipient, subject, html_body))
        return True, "OK"

    with patch("backend.services.email_notifications.send_email", side_effect=_capture):
        notify_staff_created(
            "mentor@nandhaengg.org",
            "Mentor One",
            "Faculty Mentor",
            "mentor1",
            "tok_abc",
            initial_password="Temp#Pass99",
            institutional_id="NEC-IT-FAC-007",
            department="Information Technology",
        )
        notify_default_password_reset(
            "mentor@nandhaengg.org",
            "Mentor One",
            "Nec@4321",
        )

    assert len(captured) == 2
    assert "NEC-IT-FAC-007" in captured[0][2]
    assert "Temp#Pass99" in captured[0][2]
    assert "Nec@4321" in captured[1][2]
