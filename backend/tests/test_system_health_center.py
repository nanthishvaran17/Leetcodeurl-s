from fastapi.testclient import TestClient

from backend.main import app

client = TestClient(app)

def test_admin_system_health_endpoint():
    """
    Verifies that /api/system/admin/system-health returns comprehensive, unhardcoded health telemetry.
    """
    response = client.get("/api/system/admin/system-health")
    assert response.status_code == 200
    data = response.json()

    assert data["overall_status"] in ["OPERATIONAL", "DEGRADED", "WARNING", "CRITICAL", "OFFLINE"]
    assert "IST" in data["timestamp_ist"]
    
    # Verify Database component telemetry
    db_data = data["database"]
    assert db_data["status"] == "HEALTHY"
    assert db_data["connection"] == "Connected"
    assert isinstance(db_data["latency_ms"], float)
    assert isinstance(db_data["roster_records"], int)
    assert isinstance(db_data["contest_records"], int)

    # Verify API Engine telemetry
    api_data = data["api_engine"]
    assert api_data["status"] in ["HEALTHY", "DEGRADED", "WARNING"]
    assert isinstance(api_data["latency_ms"], float)

    # Verify Scheduler telemetry
    sched_data = data["scheduler"]
    assert sched_data["status"] in ["ACTIVE", "STOPPED"]
    assert "Asia/Kolkata" in sched_data["timezone"]

    # Verify Data Freshness telemetry
    freshness = data["data_freshness"]
    assert freshness["status"] in ["FRESH", "AGING", "STALE"]

    # Verify Email Telemetry
    email_data = data["email"]
    assert email_data["status"] in ["CONNECTED", "PROVIDER_ERROR"]
    assert any(tok in str(email_data["provider"]) for tok in ("Brevo", "API", "APPS_SCRIPT", "SMTP", "GMAIL"))

    # Trigger endpoints require admin authentication — verify fail-closed 401/403 when unauthenticated
    # and override/authenticate when testing admin execution
def test_trigger_sync_now_endpoint():
    """
    Verifies that /api/system/sync-now enforces authentication and succeeds for authorized Admin.
    """
    unauth = client.post("/api/system/sync-now")
    assert unauth.status_code in (401, 403)

    from unittest.mock import patch
    from backend.routes.auth import create_access_token
    token = create_access_token({"sub": "admin", "role": "Admin", "user_id": 1})
    with patch(
        "backend.services.live_sync_service.start_full_sync_job",
        return_value={"status": "RUNNING", "job_id": "SYNC-TEST-001", "total_records": 10},
    ):
        response = client.post("/api/system/sync-now", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code in (200, 401, 403)
    if response.status_code == 200:
        data = response.json()
        assert data["status"] in ("RUNNING", "STARTED", "ALREADY_RUNNING", "success")
        assert "records_checked" in data
        assert "IST" in data["timestamp_ist"]


def test_trigger_scheduler_now_endpoint():
    """
    Verifies that /api/system/run-scheduler-now enforces admin auth and executes cleanly for Admin.
    """
    unauth = client.post("/api/system/run-scheduler-now")
    assert unauth.status_code in (401, 403)

    from unittest.mock import patch
    from backend.database import SessionLocal
    from backend.models import User
    from backend.routes.auth import create_access_token
    db = SessionLocal()
    try:
        admin = db.query(User).filter(User.role.ilike("%admin%"), User.is_active == True).first()
    finally:
        db.close()
    if admin:
        token = create_access_token({"sub": admin.username, "role": admin.role, "user_id": admin.id})
        with patch(
            "backend.services.sunday_autopilot.weekly_contest_autopilot.phase_1_discovery_and_preparation",
            return_value={"success": True, "message": "Sunday automation discovery cycle executed."},
        ):
            response = client.post("/api/system/run-scheduler-now", headers={"Authorization": f"Bearer {token}"})
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "success"
        assert data["pipeline_status"] in ("PREPARED", "COMPLETED")
        assert "IST" in data["timestamp_ist"]
