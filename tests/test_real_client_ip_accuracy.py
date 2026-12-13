from fastapi import Request
from fastapi.testclient import TestClient

from backend.database import SessionLocal
from backend.models import AdminAuditLog, AdminSession, User
from backend.routes.auth import get_password_hash
from backend.security import extract_client_ip_from_headers, get_real_client_ip


def _make_fake_request(headers: dict[str, str], client_host: str = "127.0.0.1") -> Request:
    raw_headers = [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in headers.items()]
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/test",
        "headers": raw_headers,
        "client": (client_host, 12345),
    }
    return Request(scope)


def test_extract_client_ip_skips_proxy_hops_and_normalizes():
    # 1. Strips leading loopback + private EC2 VPC hop in X-Forwarded-For, picks public client IP
    ip, ver = extract_client_ip_from_headers(
        {"X-Forwarded-For": "127.0.0.1, 172.31.38.247, 49.205.88.12", "X-Real-IP": "127.0.0.1"},
        fallback_host="127.0.0.1",
    )
    assert ip == "49.205.88.12" and ver == "IPv4"

    # 2. Normalizes IPv4-mapped IPv6 and strips client port
    ip2, ver2 = extract_client_ip_from_headers({"X-Real-IP": "::ffff:152.58.14.99"})
    assert ip2 == "152.58.14.99" and ver2 == "IPv4"

    ip3, ver3 = extract_client_ip_from_headers({"X-Forwarded-For": "106.51.72.10:54321"})
    assert ip3 == "106.51.72.10" and ver3 == "IPv4"

    # 3. Ignores invalid/spoofed tokens and prefers Cloudflare CF-Connecting-IP or valid X-Real-IP
    ip4, ver4 = extract_client_ip_from_headers(
        {"X-Forwarded-For": "unknown, 10.0.0.5", "CF-Connecting-IP": "117.193.45.22"},
        fallback_host="127.0.0.1",
    )
    assert ip4 == "117.193.45.22" and ver4 == "IPv4"

    # 4. Pure IPv6 client via RFC 7239 Forwarded header
    ip5, ver5 = extract_client_ip_from_headers({"Forwarded": 'for="[2405:201:e008:1::42]";proto=https'})
    assert ip5 == "2405:201:e008:1::42" and ver5 == "IPv6"

    # 5. Request helper integrates cleanly
    req = _make_fake_request({"X-Real-IP": "49.205.88.12"}, client_host="127.0.0.1")
    assert get_real_client_ip(req) == ("49.205.88.12", "IPv4")


def test_login_session_and_audit_record_real_client_ip(client: TestClient):
    db = SessionLocal()
    try:
        admin = db.query(User).filter(User.role.ilike("admin")).first()
        assert admin is not None
        pw = "IpProbePass@2026!"
        admin.hashed_password = get_password_hash(pw)
        admin.is_active = True
        db.commit()
        username = admin.username or admin.email
        user_id = admin.id
    finally:
        db.close()

    headers = {
        "Origin": "https://nandha-leetcode.duckdns.org",
        "X-Forwarded-For": "127.0.0.1, 49.205.91.77",
        "X-Real-IP": "49.205.91.77",
        "User-Agent": "Mozilla/5.0 (Linux; Android 14) CapacitorApp/4.7.1",
    }
    resp = client.post("/api/auth/login", json={"username": username, "password": pw}, headers=headers)
    assert resp.status_code == 200
    tok = resp.json()["access_token"]

    # Check AdminSession and User.last_login_ip captured real IP, NOT 127.0.0.1
    db = SessionLocal()
    try:
        refreshed_user = db.query(User).filter(User.id == user_id).first()
        assert refreshed_user.last_login_ip == "49.205.91.77"
        latest_sess = (
            db.query(AdminSession)
            .filter(AdminSession.user_id == user_id)
            .order_by(AdminSession.id.desc())
            .first()
        )
        assert latest_sess is not None
        assert latest_sess.ip_address == "49.205.91.77"
    finally:
        db.close()

    # Check /api/auth/sessions returns the real IP
    sess_resp = client.get("/api/auth/sessions", headers={**headers, "Authorization": f"Bearer {tok}"})
    assert sess_resp.status_code == 200
    sessions = sess_resp.json().get("sessions", [])
    assert any(s.get("ip") == "49.205.91.77" for s in sessions)

    # Check /api/admin/log-activity sets both ip_address AND client_ip cleanly
    act_resp = client.post(
        "/api/admin/log-activity",
        json={"action": "IP_ACCURACY_PROBE", "action_type": "SECURITY", "description": "Verify real client IP"},
        headers={**headers, "Authorization": f"Bearer {tok}"},
    )
    assert act_resp.status_code == 200
    audit_id = act_resp.json()["audit_id"]

    db = SessionLocal()
    try:
        log_row = db.query(AdminAuditLog).filter(AdminAuditLog.audit_id == audit_id).first()
        assert log_row is not None
        assert log_row.ip_address == "49.205.91.77"
        assert log_row.client_ip == "49.205.91.77"
        assert log_row.ip_version == "IPv4"
    finally:
        db.close()

