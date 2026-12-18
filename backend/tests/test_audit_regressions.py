from types import SimpleNamespace

from fastapi.testclient import TestClient

from backend import main
from backend.models import WeeklyPublicResult
from backend.routes import notifications
from backend.contest_truth_engine import ContestTruthEngine
from backend.services.report_registry import get_report_definition, validate_report_uniqueness
from backend.services.skill_mapping_engine import calculate_student_skill_map
from backend.services.snapshot_manager import AuthoritativeSnapshotEngine
from backend.services.sunday_live_ingestion_engine import SundayLiveIngestionEngine
from backend.services.delayed_reconciliation_service import DelayedReconciliationEngine
from backend.services.public_contest_engine import PublicContestEngine
from backend.database import validate_database_target


def test_sunday_ingestion_annotations_import_with_list_type():
    assert callable(SundayLiveIngestionEngine.recalculate_live_summary_metrics)


def test_notification_route_imports_public_result_model():
    assert notifications.WeeklyPublicResult is WeeklyPublicResult


def test_skill_mapping_handles_missing_and_zero_statistics():
    missing_stats = calculate_student_skill_map(None, SimpleNamespace(id=1, stats=None))
    zero_stats = calculate_student_skill_map(
        None,
        SimpleNamespace(
            id=2,
            stats=SimpleNamespace(
                total_solved=0,
                easy_solved=0,
                medium_solved=0,
                hard_solved=0,
                contest_rating=None,
            )
        ),
    )

    assert len(missing_stats["dsa_topic_scores"]) == 16
    assert missing_stats["dsa_topic_scores"] == zero_stats["dsa_topic_scores"]
    assert all(isinstance(score, (int, float)) for score in zero_stats["dsa_topic_scores"].values())


def test_report_aliases_resolve_to_registered_definitions():
    assert validate_report_uniqueness()
    assert get_report_definition("student_performance")["code"] == "WEEKLY_STUDENT_PERFORMANCE"


def test_readiness_returns_503_without_exposing_database_error(monkeypatch):
    class UnavailableEngine:
        def connect(self):
            raise RuntimeError("private database connection detail")

    monkeypatch.setattr(main, "engine", UnavailableEngine())
    main.cache.clear()
    try:
        response = TestClient(main.app).get("/ready")
    finally:
        main.cache.clear()

    assert response.status_code == 503
    assert response.json()["database"] == "unavailable"
    assert "private database connection detail" not in response.text


def test_snapshot_reads_report_database_failure_without_success_fallback(monkeypatch):
    class UnavailableDatabase:
        def query(self, *_args, **_kwargs):
            raise RuntimeError("private database query detail")

    monkeypatch.setattr(AuthoritativeSnapshotEngine, "_in_memory_snapshot_cache", None)
    latest = AuthoritativeSnapshotEngine.get_latest_version_info(UnavailableDatabase())
    current = AuthoritativeSnapshotEngine.get_current_snapshot(UnavailableDatabase())

    assert latest["status"] == "UNAVAILABLE"
    assert current["status"] == "UNAVAILABLE"
    assert "private database query detail" not in str(latest)
    assert "private database query detail" not in str(current)


def test_contest_truth_does_not_infer_absence_from_missing_evidence():
    result = ContestTruthEngine().verify_contest_evidence(
        username="synthetic-student",
        contest_id="weekly-contest-520",
        contest_problems=["official-question-one"],
        raw_data={},
    )

    assert result["participation_state"] == "UNKNOWN_PARTICIPATION"
    assert result["solved_count"] is None
    assert result["rating"] is None
    assert result["evidence_verified"] is False


def test_contest_truth_excludes_pre_contest_submission_from_virtual_solves():
    from datetime import datetime, timezone, timedelta

    ist = timezone(timedelta(hours=5, minutes=30))
    before_contest = int(datetime(2026, 9, 20, 7, 59, tzinfo=ist).timestamp())
    result = ContestTruthEngine().verify_contest_evidence(
        username="synthetic-student",
        contest_id="weekly-contest-520",
        contest_problems=["official-question-one"],
        raw_data={
            "recentAcSubmissionList": [
                {
                    "titleSlug": "official-question-one",
                    "statusDisplay": "Accepted",
                    "timestamp": before_contest,
                }
            ]
        },
        contest_date_str="2026-09-20",
    )

    assert result["virtual_solved_count"] == 0
    assert result["participation_state"] == "UNKNOWN_PARTICIPATION"


def test_contest_truth_normalizes_millisecond_submission_timestamps():
    from datetime import datetime, timezone, timedelta

    ist = timezone(timedelta(hours=5, minutes=30))
    timestamp_ms = int(datetime(2026, 9, 20, 8, 15, tzinfo=ist).timestamp() * 1000)
    result = ContestTruthEngine().verify_contest_evidence(
        username="synthetic-student",
        contest_id="weekly-contest-520",
        contest_problems=["official-question-one"],
        raw_data={
            "userContestRankingHistory": [
                {
                    "contest": {"title": "Weekly Contest 520"},
                    "attended": True,
                    "problemsSolved": 1,
                }
            ],
            "recentAcSubmissionList": [
                {
                    "titleSlug": "official-question-one",
                    "statusDisplay": "Accepted",
                    "timestamp": timestamp_ms,
                }
            ],
        },
    )

    assert result["verified_solved_count"] == 1
    assert result["q_matrix"]["Q1"] is True
    assert result["timestamps"]["Q1"].startswith("2026-09-20 08:15:00")


def test_contest_truth_rejects_duplicate_student_identity_mapping():
    from backend.models import Student
    from types import SimpleNamespace

    class DuplicateIdentityQuery:
        def filter(self, *_args, **_kwargs):
            return self

        def all(self):
            return [
                SimpleNamespace(id=1, username="shared-handle", primary_leetcode_id="shared-handle"),
                SimpleNamespace(id=2, username="shared-handle", primary_leetcode_id="shared-handle"),
            ]

    class DuplicateIdentityDb:
        def query(self, model):
            assert model is Student
            return DuplicateIdentityQuery()

    result = ContestTruthEngine(db_connection=DuplicateIdentityDb()).verify_contest_evidence(
        username="shared-handle",
        contest_id="weekly-contest-520",
        contest_problems=["official-question-one"],
        raw_data={
            "userContestRankingHistory": [
                {"contest": {"title": "Weekly Contest 520"}, "attended": True, "problemsSolved": 1}
            ]
        },
    )

    assert result["participation_state"] == "VERIFICATION_FAILED"
    assert result["solved_count"] is None
    assert result["evidence_verified"] is False


def test_reconciliation_rejects_conflicting_or_ambiguous_student_identities():
    student = SimpleNamespace(id=1, username="shared-handle")
    other_student = SimpleNamespace(id=2, username="shared-handle")

    matched, conflict = DelayedReconciliationEngine._match_student_evidence(
        student,
        [student, other_student],
        [{"student_id": 1, "username": "shared-handle"}],
    )

    assert matched is None
    assert "duplicate" in conflict


def test_reconciliation_rejects_username_assigned_to_another_student_id():
    student = SimpleNamespace(id=1, username="handle-one")
    other_student = SimpleNamespace(id=2, username="handle-two")

    matched, conflict = DelayedReconciliationEngine._match_student_evidence(
        student,
        [student, other_student],
        [{"student_id": 2, "username": "handle-one"}],
    )

    assert matched is None
    assert "different student ID" in conflict


def test_public_leaderboard_rejects_duplicate_active_student_handles():
    duplicate_handles = PublicContestEngine.find_duplicate_student_handles([
        SimpleNamespace(username="Shared-Handle"),
        SimpleNamespace(username=" shared-handle "),
        SimpleNamespace(username="unique-handle"),
    ])

    assert duplicate_handles == {"shared-handle"}


def test_production_database_configuration_rejects_implicit_sqlite_fallback():
    import pytest

    with pytest.raises(RuntimeError, match="Production requires PostgreSQL"):
        validate_database_target("sqlite:///./data/leetcode_tracker.db", True, False)

    validate_database_target("postgresql+psycopg2://db.example/tracker", True, False)


def test_global_exception_handler_does_not_log_or_report_exception_values(monkeypatch, caplog):
    from fastapi import FastAPI
    from backend.services import emergency_alert_service

    reported = {}
    monkeypatch.setattr(
        emergency_alert_service,
        "report_emergency_fault",
        lambda **kwargs: reported.update(kwargs),
    )
    isolated_app = FastAPI()
    isolated_app.add_exception_handler(Exception, main.global_exception_handler)

    @isolated_app.get("/synthetic/{student_id}")
    def raise_private_detail(student_id: int):
        raise RuntimeError("synthetic private detail")

    with TestClient(isolated_app, raise_server_exceptions=False) as client:
        response = client.get("/synthetic/123")

    assert response.status_code == 500
    assert "synthetic private detail" not in response.text
    assert "synthetic private detail" not in caplog.text
    assert "synthetic private detail" not in str(reported)
    assert reported["endpoint"] == "GET /synthetic/{student_id}"
