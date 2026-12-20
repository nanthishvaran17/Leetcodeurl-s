from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.routes.auth import get_current_user
from backend.services.role_access_registry import invalidate_role_access_cache


def _setup_test_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    return sessionmaker(autocommit=False, autoflush=False, bind=engine)


def test_role_access_control_crud_plc_toggle_and_enforcement():
    TestingSessionLocal = _setup_test_db()
    db = TestingSessionLocal()
    invalidate_role_access_cache()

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
    plc_user = SimpleNamespace(
        id=2,
        username="plc1",
        email="plc@nandhaengg.org",
        role="Placement Coordinator",
    )

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = lambda: admin_user

    try:
        with TestClient(app) as client:
            # 1. Admin fetches full role-access catalog (all 10 roles + all pages)
            res = client.get("/api/settings/role-access")
            assert res.status_code == 200
            data = res.json()
            role_keys = {r["key"] for r in data["roles"]}
            assert role_keys == {
                "placement_coordinator",
                "student_coordinator",
                "hod",
                "faculty",
                "staff",
                "principal",
                "management",
                "student",
                "administrator",
                "super_admin",
            }
            assert "reports" in data["matrix"]["placement_coordinator"]

            # 2. Admin turns OFF "reports" for Placement Coordinator (PLC)
            plc_without_reports = [
                p for p in data["matrix"]["placement_coordinator"] if p != "reports"
            ]
            with patch("backend.routes.settings._broadcast_role_access_update") as mock_ws:
                upd = client.put(
                    "/api/settings/role-access",
                    json={
                        "role_key": "placement_coordinator",
                        "allowed_pages": plc_without_reports,
                    },
                )
            assert upd.status_code == 200
            assert mock_ws.called
            assert "reports" not in upd.json()["matrix"]["placement_coordinator"]
            assert any(
                r["key"] == "placement_coordinator" and r["is_customized"] is True
                for r in upd.json()["roles"]
            )

            # 3. PLC user checks /my-page-access -> "reports" is disabled, and admin endpoints return 403
            app.dependency_overrides[get_current_user] = lambda: plc_user
            my_res = client.get("/api/settings/my-page-access")
            assert my_res.status_code == 200
            assert my_res.json()["role_key"] == "placement_coordinator"
            assert "reports" not in my_res.json()["allowed_pages"]
            assert "dashboard" in my_res.json()["allowed_pages"]

            denied = client.get("/api/settings/role-access")
            assert denied.status_code == 403

            # 4. Admin turns "reports" back ON and then resets PLC back to default
            app.dependency_overrides[get_current_user] = lambda: admin_user
            re_on = client.put(
                "/api/settings/role-access",
                json={
                    "role_key": "placement_coordinator",
                    "allowed_pages": [*plc_without_reports, "reports"],
                },
            )
            assert re_on.status_code == 200
            assert "reports" in re_on.json()["matrix"]["placement_coordinator"]

            rst = client.post("/api/settings/role-access/placement_coordinator/reset")
            assert rst.status_code == 200
            assert "reports" in rst.json()["matrix"]["placement_coordinator"]
            assert any(
                r["key"] == "placement_coordinator" and r["is_customized"] is False
                for r in rst.json()["roles"]
            )
    finally:
        app.dependency_overrides.clear()
        invalidate_role_access_cache()
        db.close()


def test_role_access_updates_auth_session_me_and_administrator_sidebar_scope():
    from backend.models import User
    from backend.routes.auth import create_access_token, get_password_hash

    TestingSessionLocal = _setup_test_db()
    db = TestingSessionLocal()
    invalidate_role_access_cache()

    db_admin = User(
        username="admin",
        email="admin_scope_test@nandhaengg.org",
        hashed_password=get_password_hash("TestPass123!"),
        role="Admin",
        is_active=True,
    )
    db.add(db_admin)
    db.commit()
    db.refresh(db_admin)

    token = create_access_token(
        data={
            "sub": db_admin.username,
            "role": db_admin.role,
            "email": db_admin.email,
            "user_id": db_admin.id,
        }
    )
    headers = {"Authorization": f"Bearer {token}"}

    def override_get_db():
        try:
            yield db
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db

    try:
        with TestClient(app) as client:
            cfg = client.get("/api/settings/role-access", headers=headers).json()
            adm_pages = [p for p in cfg["matrix"]["administrator"] if p not in ("staff-dashboard", "reports")]

            with patch("backend.routes.settings._broadcast_role_access_update"):
                upd = client.put(
                    "/api/settings/role-access",
                    headers=headers,
                    json={"role_key": "administrator", "allowed_pages": adm_pages},
                )
            assert upd.status_code == 200
            assert "staff-dashboard" not in upd.json()["matrix"]["administrator"]
            assert "reports" not in upd.json()["matrix"]["administrator"]

            my_access = client.get("/api/settings/my-page-access", headers=headers)
            assert my_access.status_code == 200
            assert my_access.json()["role_key"] == "administrator"
            assert "staff-dashboard" not in my_access.json()["allowed_pages"]
            assert "reports" not in my_access.json()["allowed_pages"]

            session_res = client.get("/api/auth/session", headers=headers)
            assert session_res.status_code == 200
            session_user = session_res.json()["user"]
            assert session_user["role_key"] == "administrator"
            assert "staff-dashboard" not in session_user["allowed_pages"]
            assert "reports" not in session_user["allowed_pages"]

            me_res = client.get("/api/auth/me", headers=headers)
            assert me_res.status_code == 200
            me_user = me_res.json()["user"]
            assert me_user["role_key"] == "administrator"
            assert "staff-dashboard" not in me_user["allowed_pages"]
            assert "reports" not in me_user["allowed_pages"]
    finally:
        app.dependency_overrides.clear()
        invalidate_role_access_cache()
        db.close()
