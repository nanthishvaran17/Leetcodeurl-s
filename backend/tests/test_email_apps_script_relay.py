import io
import json
import os
from unittest.mock import MagicMock, patch

from backend.services.email_service import (
    _is_valid_apps_script_url,
    get_active_email_provider,
    send_email,
    send_email_via_apps_script,
    send_fast_otp_email,
)


def _mock_http_response(payload: dict):
    resp = MagicMock()
    resp.status = 200
    resp.read.return_value = json.dumps(payload).encode("utf-8")
    resp.__enter__.return_value = resp
    resp.__exit__.return_value = False
    return resp


def test_apps_script_url_validation():
    assert _is_valid_apps_script_url("https://script.google.com/macros/s/AKfycb123/exec")
    assert _is_valid_apps_script_url("https://script.googleusercontent.com/macros/echo?user=1")
    assert not _is_valid_apps_script_url("http://script.google.com/macros/s/AKfycb123/exec")
    assert not _is_valid_apps_script_url("https://evil.example.com/exec")
    assert not _is_valid_apps_script_url("")


def test_get_active_email_provider_prioritizes_apps_script(monkeypatch):
    monkeypatch.setenv("APPS_SCRIPT_EMAIL_URL", "https://script.google.com/macros/s/AKfycb_test/exec")
    monkeypatch.setenv("APPS_SCRIPT_SENDER_EMAIL", "relay@gmail.com")
    monkeypatch.setenv("BREVO_API_KEY", "xkeysib-12345678901234567890")

    info = get_active_email_provider()
    assert info["provider"] == "APPS_SCRIPT_GMAIL"
    assert info["transport"] == "HTTPS_443"
    assert info["configured"] is True
    assert info["sender"] == "relay@gmail.com"


def test_send_email_via_apps_script_success_with_attachments():
    captured_req = {}

    def fake_urlopen(req, timeout=15):
        captured_req["url"] = req.full_url
        captured_req["body"] = json.loads(req.data.decode("utf-8"))
        return _mock_http_response({"ok": True, "messageId": "GAS-999", "remainingDailyQuota": 98})

    with patch("urllib.request.urlopen", side_effect=fake_urlopen):
        ok, msg_id = send_email_via_apps_script(
            web_app_url="https://script.google.com/macros/s/AKfycb_test/exec",
            recipient="hod@nandhaengg.org",
            subject="Weekly Performance Report",
            html_body="<p>Report attached</p>",
            attachments=[("report.xlsx", b"PK\x03\x04test"), ("summary.pdf", b"%PDF-1.4")],
            text_body="Report attached",
            secret="my_secret",
        )

    assert ok is True
    assert msg_id == "GAS-999"
    assert captured_req["body"]["secret"] == "my_secret"
    assert captured_req["body"]["to"] == "hod@nandhaengg.org"
    assert len(captured_req["body"]["attachments"]) == 2
    assert captured_req["body"]["attachments"][0]["mimeType"] == (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert captured_req["body"]["attachments"][1]["mimeType"] == "application/pdf"


def test_send_email_via_apps_script_detects_html_auth_redirect():
    html_resp = MagicMock()
    html_resp.status = 200
    html_resp.read.return_value = b"<!DOCTYPE html><html><title>Sign in</title></html>"
    html_resp.__enter__.return_value = html_resp
    html_resp.__exit__.return_value = False

    with patch("urllib.request.urlopen", return_value=html_resp):
        ok, err = send_email_via_apps_script(
            web_app_url="https://script.google.com/macros/s/AKfycb_test/exec",
            recipient="hod@nandhaengg.org",
            subject="Email Provider Test",
            html_body="<p>Test</p>",
        )

    assert ok is False
    assert "APPS_SCRIPT_AUTH_ERROR" in (err or "")
    assert "Anyone" in (err or "")


def test_send_email_uses_apps_script_and_fails_over_to_resend(monkeypatch):
    monkeypatch.setenv("APPS_SCRIPT_EMAIL_URL", "https://script.google.com/macros/s/AKfycb_test/exec")
    monkeypatch.setenv("RESEND_API_KEY", "re_test_key_1234567890")
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.delenv("SMTP_PASSWORD", raising=False)

    with patch("backend.services.email_service.send_email_via_apps_script", return_value=(False, "QUOTA_EXCEEDED")) as m_gas, \
         patch("backend.services.email_service.send_email_via_resend", return_value=(True, "resend-msg-1")) as m_resend, \
         patch("backend.services.email_service._log_to_db"):
        ok, msg_id = send_email(
            recipient="admin@nandhaengg.org",
            subject="Weekly Contest Report",
            html_body="<p>Hello</p>",
        )

    assert ok is True
    assert msg_id == "resend-msg-1"
    m_gas.assert_called_once()
    m_resend.assert_called_once()


def test_send_fast_otp_email_uses_apps_script_first(monkeypatch):
    monkeypatch.setenv("APPS_SCRIPT_EMAIL_URL", "https://script.google.com/macros/s/AKfycb_test/exec")
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("SMTP_PASSWORD", raising=False)

    with patch("backend.services.email_service.send_email_via_apps_script", return_value=(True, "GAS-OTP-123")) as m_gas:
        ok, status_code, msg_id = send_fast_otp_email(
            recipient="nanthishvaran17@gmail.com",
            otp="654321",
            request_id="req-1",
            purpose="admin_login",
        )

    assert ok is True
    assert status_code == "SMTP_ACCEPTED"
    assert msg_id == "GAS-OTP-123"
    m_gas.assert_called_once()
