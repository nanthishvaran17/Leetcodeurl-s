"""Shared pytest fixtures for strict test isolation across all backend suites."""
import pytest
from backend.main import app
from backend.cache import cache


@pytest.fixture(autouse=True)
def _isolate_fastapi_overrides_and_cache():
    """Snapshot and restore FastAPI dependency_overrides and clear RAM cache per test."""
    snapshot = dict(app.dependency_overrides)
    cache.clear()
    try:
        yield
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(snapshot)
        cache.clear()
