from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.routes.auth import get_current_user
from backend.services.email_template_registry import invalidate_email_template_cache
from backend.services.email_templates import generate_professional_template


def _setup_test_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    return TestingSessionLocal


def test_admin_email_template_crud_preview_and_branding():
    TestingSessionLocal = _setup_test_db()
    db = TestingSessionLocal()
    invalidate_email_template_cache()

    def override_get_db():
        try:
            yield db
        finally:
            pass

    admin_user = SimpleNamespace(
        id=1,
        username="admin",
        email="admin@nandhaengg.org",
        role="Super Admin",
    )

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = lambda: admin_user

    try:
        with TestClient(app) as client:
            # 1. List all templates
            res = client.get("/api/settings/email-templates")
            assert res.status_code == 200
            data = res.json()
            assert len(data["templates"]) >= 14
            assert "Staff & Admin" in data["categories"]
            assert data["branding"]["institution_title"]

            # 2. Customize staff_created template
            upd = client.put(
                "/api/settings/email-templates/staff_created",
                json={
                    "enabled": True,
                    "subject": "Welcome {staff_name} — NEC Portal",
                    "title": "Staff Account Ready",
                    "intro": "Hello {staff_name}, your {role} account is ready.",
                    "notice": "Use your college email only.",
                    "cta_label": "Activate Account",
                },
            )
            assert upd.status_code == 200
            tpl = upd.json()["template"]
            assert tpl["is_customized"] is True
            assert tpl["current"]["cta_label"] == "Activate Account"

            # 3. Preview template renders substituted placeholders and CTA
            prev = client.post(
                "/api/settings/email-templates/staff_created/preview",
                json=tpl["current"],
            )
            assert prev.status_code == 200
            preview_json = prev.json()
            assert "Dr. A. Ramanathan" in preview_json["subject"]
            assert "Activate Account" in preview_json["html"]
            assert "Faculty Mentor" in preview_json["html"]
            assert "Account Details:" in preview_json["html"]
            assert "/setup-account?token=" in preview_json["html"]

            # 4. Update global branding and verify generate_professional_template uses it
            brand_res = client.put(
                "/api/settings/email-branding",
                json={
                    "institution_title": "Nandha Engineering College (Test)",
                    "system_subtitle": "Custom Mail Subtitle",
                    "footer_tagline": "Engineering Excellence",
                },
            )
            assert brand_res.status_code == 200
            html_doc = generate_professional_template("Test Subject", "<p>Body</p>")
            assert "Nandha Engineering College (Test)" in html_doc
            assert "Custom Mail Subtitle" in html_doc
            assert "Engineering Excellence" in html_doc

            # 5. Test-send endpoint uses send_email and validates recipient
            with patch("backend.services.email_service.send_email", return_value=(True, "MOCK_OK")) as mock_send:
                ts_res = client.post(
                    "/api/settings/email-templates/staff_created/test-send",
                    json={"recipient": "reviewer@nandhaengg.org", "draft": tpl["current"]},
                )
                assert ts_res.status_code == 200
                assert mock_send.called
                assert mock_send.call_args[0][0] == "reviewer@nandhaengg.org"

            # 6. Reset back to default
            rst = client.post("/api/settings/email-templates/staff_created/reset")
            assert rst.status_code == 200
            assert rst.json()["template"]["is_customized"] is False
    finally:
        invalidate_email_template_cache()
        db.close()


def test_non_admin_denied_mail_templates_and_disable_toggle_honored():
    TestingSessionLocal = _setup_test_db()
    db = TestingSessionLocal()
    invalidate_email_template_cache()

    def override_get_db():
        try:
            yield db
        finally:
            pass

    faculty_user = SimpleNamespace(id=2, username="fac1", email="fac@nandhaengg.org", role="Faculty Mentor")
    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = lambda: faculty_user

    try:
        with TestClient(app) as client:
            res = client.get("/api/settings/email-templates")
            assert res.status_code == 403

        # Now verify save_template_override + notify_staff_created honors enabled=False
        from backend.services.email_template_registry import save_template_override, resolve_email_template
        from backend.services.email_notifications import notify_staff_created

        save_template_override("staff_created", {"enabled": False}, db=db)
        resolved = resolve_email_template("staff_created", {"staff_name": "X"}, db=db)
        assert resolved["enabled"] is False

        with patch("backend.services.email_template_registry.get_all_template_overrides", return_value={"staff_created": {"enabled": False}}):
            with patch("backend.services.email_notifications.send_email") as mock_send:
                notify_staff_created("newstaff@nandhaengg.org", "New Staff", "Faculty Mentor", "newstaff", "tok123")
                assert not mock_send.called
    finally:
        invalidate_email_template_cache()
        db.close()
