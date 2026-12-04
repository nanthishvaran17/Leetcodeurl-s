"""
conftest.py — Global Pytest Fixtures for Nandha LeetCode Intelligence Test Suite.
"""

import pytest
from sqlalchemy.orm import Session
from fastapi.testclient import TestClient

from backend.database import SessionLocal
from backend.main import app


@pytest.fixture(scope="session", autouse=True)
def setup_database():
    """Ensure the database schema and migrations/triggers are fully initialized before any tests run."""
    from backend.database import engine, run_migrations
    from backend.models import Base
    Base.metadata.create_all(bind=engine)
    run_migrations()
    yield

@pytest.fixture(scope="function")
def db() -> Session:
    """Yield a database session and safely close it after test completion."""
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture(scope="function")
def client() -> TestClient:
    """Yield a FastAPI TestClient instance."""
    return TestClient(app)
