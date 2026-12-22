"""Shared pytest fixtures for strict test isolation across all backend suites."""
import pytest
from backend.main import app
from backend.cache import cache
from backend.services.weekly_report_service import clear_weekly_perf_cache


@pytest.fixture(autouse=True)
def _isolate_fastapi_overrides_and_cache():
    """Snapshot and restore FastAPI dependency_overrides and clear RAM cache per test."""
    snapshot = dict(app.dependency_overrides)
    cache.clear()
    clear_weekly_perf_cache()
    try:
        yield
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(snapshot)
        cache.clear()
        clear_weekly_perf_cache()
