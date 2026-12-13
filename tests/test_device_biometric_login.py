from fastapi.testclient import TestClient

from backend.cache import cache
from backend.database import SessionLocal
from backend.models import User
from backend.routes.auth import get_password_hash


def test_device_biometric_enroll_and_login_survives_cache_clear(client: TestClient):
    db = SessionLocal()
    try:
        admin = db.query(User).filter(User.role.ilike("admin")).first()
        assert admin is not None
        pw = "BioPassTest@2026!"
        admin.hashed_password = get_password_hash(pw)
        admin.is_active = True
        db.commit()
        username = admin.username or admin.email
    finally:
        db.close()

    headers = {
        "Origin": "https://nandha-leetcode.duckdns.org",
        "X-Real-IP": "49.205.88.99",
    }
    login_res = client.post("/api/auth/login", json={"username": username, "password": pw}, headers=headers)
    assert login_res.status_code == 200
    tok = login_res.json()["access_token"]

    enroll_res = client.post(
        "/api/auth/biometric/device-enroll",
        headers={**headers, "Authorization": f"Bearer {tok}"},
    )
    assert enroll_res.status_code == 200
    device_key = enroll_res.json()["device_key"]
    assert device_key

    # Simulate server restart wiping in-memory RAM cache
    cache.clear()

    bio_login_res = client.post(
        "/api/auth/biometric/device-login",
        json={"device_key": device_key},
        headers=headers,
    )
    assert bio_login_res.status_code == 200
    data = bio_login_res.json()
    assert data["success"] is True
    assert data["access_token"]
    assert data["user"]["username"] == username
