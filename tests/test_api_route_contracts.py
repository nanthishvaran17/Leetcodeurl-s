from fastapi.testclient import TestClient

from backend.database import get_db
from backend.main import app


def test_current_api_routes_are_registered_and_protected():
    previous_override = app.dependency_overrides.get(get_db)

    def empty_db():
        yield None

    app.dependency_overrides[get_db] = empty_db
    try:
        client = TestClient(app)
        protected_routes = (
            "/api/messaging/conversations",
            "/api/reports/history",
            "/api/intelligence/faculty/actions",
        )
        for path in protected_routes:
            response = client.get(path)
            assert response.status_code == 401, (path, response.status_code, response.text)

        response = client.post(
            "/api/messaging/conversations",
            json={"recipient_id": "untrusted-test-recipient"},
        )
        assert response.status_code == 401

        for obsolete_path in (
            "/api/messages/conversations",
            "/api/reports/all",
            "/api/reports/dashboard",
            "/api/intelligence/faculty-actions",
        ):
            assert client.get(obsolete_path).status_code == 404
    finally:
        if previous_override is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous_override
