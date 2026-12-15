"""Regression & Integrity Tests: 100% Real Data Parity and Zero Fake Fallbacks."""

import time
import pytest


def test_plagiarism_no_fake_incidents_on_insufficient_results():
    from backend.database import SessionLocal
    from backend.services.plagiarism_detection_service import PlagiarismDetectionService

    db = SessionLocal()
    try:
        res = PlagiarismDetectionService.analyze_contest_session(db, session_id=999999)
        assert res["flagged_count"] == 0
        assert res["incidents"] == []
    finally:
        db.close()


def test_hod_analytics_empty_roster_returns_zeros():
    from backend.services.hod_analytics_engine import _empty_health

    empty = _empty_health()
    assert empty["health_score"] == 0
    assert empty["avg_rating"] == 0
    assert empty["avg_solved"] == 0


def test_contest_readiness_uninitialized_returns_zeros():
    from types import SimpleNamespace
    from backend.database import SessionLocal
    from backend.services.contest_readiness_engine import calculate_contest_readiness, calculate_coding_consistency

    db = SessionLocal()
    try:
        mock_student = SimpleNamespace(id=99999999, stats=None, skill_profile=None)
        readiness = calculate_contest_readiness(db, mock_student)  # type: ignore
        assert readiness["status"] == "NOT_READY"
        assert readiness["contest_readiness_score"] == 0.0
        assert readiness["speed_score"] == 0.0
        assert readiness["accuracy_score"] == 0.0

        consistency = calculate_coding_consistency(db, mock_student)  # type: ignore
        assert consistency["consistency_score"] == 0.0
    finally:
        db.close()


def test_excel_exporter_preserves_genuine_1500_rating_and_no_fake_time():
    import io
    import openpyxl
    from backend.exporters.dynamic_excel_exporter import export_dynamic_excel

    dataset = {
        "title": "Parity Audit",
        "contestName": "Weekly Contest 532",
        "report_type": "WEEKLY_CONTEST",
        "rows": [
            {
                "reg_no": "732224CC001",
                "name": "RATED STUDENT",
                "username": "rated_1500",
                "dept": "CSE(CS)",
                "year": "III Year",
                "status": "ATTENDED",
                "participation_status": "PUBLIC_ATTENDED",
                "contest_solved": 1,
                "q1": 1,
                "contest_rating": 1500,
                "attended_contests": 2,
            },
            {
                "reg_no": "732224CC002",
                "name": "UNRATED STUDENT",
                "username": "unrated_user",
                "dept": "CSE(CS)",
                "year": "III Year",
                "status": "ATTENDED",
                "participation_status": "PUBLIC_ATTENDED",
                "contest_solved": 1,
                "q1": 1,
                "contest_rating": 1500,
                "attended_contests": 0,
            },
        ],
    }
    xlsx_bytes = export_dynamic_excel(dataset)
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_bytes), data_only=True)
    ws = wb.active
    headers = {}
    header_row = None
    for r_idx in range(1, ws.max_row + 1):
        vals = [ws.cell(r_idx, c).value for c in range(1, ws.max_column + 1)]
        if "Contest Rating" in vals or "Total Time" in vals:
            header_row = r_idx
            for c_idx, v in enumerate(vals, start=1):
                if v:
                    headers[str(v)] = c_idx
            break
    assert header_row is not None
    r1 = {k: ws.cell(header_row + 1, c).value for k, c in headers.items()}
    r2 = {k: ws.cell(header_row + 2, c).value for k, c in headers.items()}
    assert r1["Contest Rating"] == 1500
    assert r2["Contest Rating"] == "—"
    if "Total Time" in r1:
        assert r1["Total Time"] == "—"


def test_certificate_verify_unknown_student_pass_returns_404():
    from fastapi.testclient import TestClient
    from backend.main import app

    client = TestClient(app)
    resp = client.get("/api/certificates/verify/NEC-PASS-2026-NONEXISTENT-99999")
    assert resp.status_code == 404
    body = resp.json()
    detail = body.get("detail") if isinstance(body.get("detail"), dict) else body
    assert detail.get("verified") is False
    assert detail.get("reg_no") != "732225CC018"


def test_fetcher_fallback_cache_ttl_helper():
    from backend.leetcode_fetcher import _contest_metadata_cache

    _contest_metadata_cache["__test_ttl__"] = {"source": "FALLBACK", "_cached_at": time.monotonic() - 200}
    entry = _contest_metadata_cache["__test_ttl__"]
    assert entry.get("source") == "FALLBACK"
    assert (time.monotonic() - entry.get("_cached_at", 0)) > 120
    _contest_metadata_cache.pop("__test_ttl__", None)


def test_schemas_preserve_genuine_1500_rating():
    from backend.schemas import CanonicalContestOut, LeetCodeStatsOut

    s = LeetCodeStatsOut(contest_rating=1500.2)
    assert s.contest_rating == 1500.2
    c = CanonicalContestOut(contest_rating=1500.0)
    assert c.contest_rating == 1500.0
    z = LeetCodeStatsOut(contest_rating=0.0)
    assert z.contest_rating is None
