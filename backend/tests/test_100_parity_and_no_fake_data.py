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


def test_derive_contest_datetime_weekly_510_to_532_exact_utc():
    import datetime
    from backend.services.canonical_contest_engine import derive_contest_datetime

    # Live LeetCode Weekly Contest 510 = 2026-07-12 02:30 UTC (08:00 IST)
    assert derive_contest_datetime("Weekly Contest 510") == datetime.datetime(2026, 7, 12, 2, 30)
    assert derive_contest_datetime("Weekly Contest 525") == datetime.datetime(2026, 10, 25, 2, 30)
    # Live LeetCode Weekly Contest 532 = 2026-12-13 02:30 UTC (08:00 IST)
    assert derive_contest_datetime("Weekly Contest 532") == datetime.datetime(2026, 12, 13, 2, 30)


def test_summary_and_canonical_engine_parity_including_zero_solve_official():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from backend.database import Base
    from backend.models import Department, Student, WeeklyPublicResult, WeeklySession, WeeklyVirtualResult
    from backend.routes.weekly_contests import _get_fast_contest_summary
    from backend.services.canonical_contest_engine import build_canonical_contest_dataset, invalidate_canonical_cache

    eng = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    LocalSession = sessionmaker(bind=eng)
    db = LocalSession()
    try:
        dept = Department(code="CSE(CS)", name="Computer Science and Engineering (Cyber Security)")
        db.add(dept)
        db.flush()

        st_att = Student(reg_no="732224CC001", name="Student One", department_id=dept.id, year_level="III", username="stud_one", is_active=True)
        st_zero = Student(reg_no="732224CC002", name="Student Zero", department_id=dept.id, year_level="III", username="stud_zero", is_active=True)
        st_abs = Student(reg_no="732224CC003", name="Student Abs", department_id=dept.id, year_level="III", username="stud_abs", is_active=True)
        db.add_all([st_att, st_zero, st_abs])
        db.flush()

        sess = WeeklySession(
            contest_id="weekly-contest-531",
            contest_name="Weekly Contest 531",
            session_date="06.12.2026",
            status="FINALIZED",
            finalized=True,
            total_students=3,
        )
        db.add(sess)
        db.flush()

        # Student 1: official solved 3, stale q1..q4 sum=2 should normalize to 3
        db.add(WeeklyPublicResult(
            session_id=sess.id, student_id=st_att.id, reg_no=st_att.reg_no, name=st_att.name,
            dept="CSE(CS)", year="III", participation_status="PUBLIC_ATTENDED",
            q1=1, q2=1, q3=0, q4=0, total_contest_solved=3, contest_score=12,
            contest_rank=1500, contest_rating=1828.9, fetch_status="SUCCESS", confidence="VERIFIED",
        ))
        # Student 2: verified official 0/4 rank=0 participant (matches LeetCode userContestRankingHistory)
        db.add(WeeklyPublicResult(
            session_id=sess.id, student_id=st_zero.id, reg_no=st_zero.reg_no, name=st_zero.name,
            dept="CSE(CS)", year="III", participation_status="PUBLIC_ATTENDED",
            q1=0, q2=0, q3=0, q4=0, total_contest_solved=0, contest_score=0,
            contest_rank=0, contest_rating=1500.0, fetch_status="SUCCESS", confidence="VERIFIED",
        ))
        # Student 3: ABSENT status must map cleanly to NOT_ATTENDED in both engines
        db.add(WeeklyPublicResult(
            session_id=sess.id, student_id=st_abs.id, reg_no=st_abs.reg_no, name=st_abs.name,
            dept="CSE(CS)", year="III", participation_status="ABSENT",
            q1=0, q2=0, q3=0, q4=0, total_contest_solved=0, contest_score=0,
            fetch_status="SUCCESS", confidence="VERIFIED",
        ))
        # Unverified legacy virtual row without baseline/telemetry evidence
        db.add(WeeklyVirtualResult(
            session_id=sess.id, student_id=st_abs.id, reg_no=st_abs.reg_no, name=st_abs.name,
            participation_status="VIRTUAL_ATTENDED", total_contest_solved=2
        ))
        db.commit()

        invalidate_canonical_cache(sess.id)
        canon = build_canonical_contest_dataset(sess.id, db)
        summary = _get_fast_contest_summary(sess, db, None)

        assert canon["metrics"]["officialAttended"] == 2
        assert canon["metrics"]["notAttended"] == 1
        assert summary["publicParticipants"] == canon["metrics"]["officialAttended"]
        assert summary["virtualParticipants"] == canon["metrics"]["virtualAttended"]
        assert summary["notParticipated"] == canon["metrics"]["notAttended"]
        assert summary["totalStudents"] == canon["metrics"]["totalStudents"] == 3

        by_reg = {r["reg_no"]: r for r in canon["rows"]}
        assert by_reg["732224CC001"]["total_solved"] == 3
        assert (by_reg["732224CC001"]["q1"] + by_reg["732224CC001"]["q2"] + by_reg["732224CC001"]["q3"] + by_reg["732224CC001"]["q4"]) == 3
        assert by_reg["732224CC002"]["status"] == "PUBLIC"
        assert by_reg["732224CC002"]["rating"] == 1500.0
    finally:
        db.close()


def test_no_fake_simulation_endpoints_and_whatif_real_cohort():
    from fastapi.testclient import TestClient
    from backend.main import app
    from backend.services.hod_analytics_engine import simulate_what_if_scenario

    client = TestClient(app)
    r = client.post("/api/contests/live/simulate-step", json={"student_id": 1, "target_solved": 2})
    assert r.status_code == 410

    sim = simulate_what_if_scenario(current_part_pct=50.0, target_part_pct=70.0, current_at_risk=10, total_students=500)
    assert sim["projected_health_score"] == 55.0
    assert sim["students_activated"] == 100


def test_system_health_empty_db_no_fake_dates_or_logs():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from backend.database import Base
    from backend.routes.system_health import get_admin_control_center_data, get_comprehensive_admin_system_health

    eng = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    LocalSession = sessionmaker(bind=eng)
    db = LocalSession()
    try:
        ctrl = get_admin_control_center_data(db=db)
        assert ctrl["leetcode_sync"]["last_sync_duration"] == "—"
        assert ctrl["leetcode_sync"]["processed"] == 0
        assert ctrl["reports_and_email"]["last_public_report"] is None
        assert ctrl["system_logs"] == []

        health = get_comprehensive_admin_system_health(db=db)
        assert health["api_engine"]["latency_ms"] == health["database"]["latency_ms"]
        assert health["live_sync"]["records_updated"] == 0
        assert health["live_sync"]["duration_seconds"] == 0.0
        assert health["sync_queue"]["completed"] == 0
        assert health["cache"]["status"] == "PENDING"
        assert health["recent_events"] == []
    finally:
        db.close()


def test_hod_analytics_and_nlci_no_hardcoded_fake_defaults():
    from types import SimpleNamespace
    from datetime import date, datetime, timezone
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from backend.database import Base
    from backend.models import (
        Department, Student, LeetCodeProfileStats, StudentRiskProfile,
        WeeklySession, WeeklyPublicResult
    )
    from backend.services.hod_analytics_engine import (
        calculate_department_health_score,
        get_institutional_benchmarks,
        get_executive_brief,
        get_needs_attention_metrics,
    )
    from backend.services.nlci_analytics import compute_performance_score
    from backend.routes.weekly_contests import _build_q_timing

    eng = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    LocalSession = sessionmaker(bind=eng)
    db = LocalSession()
    try:
        dept = Department(id=1, name="Computer Science (Cyber Security)", code="CSE(CS)", is_active=True)
        db.add(dept)
        # 1 real active student + 1 synthetic TEST student (must be excluded!)
        real_st = Student(
            id=1, name="Real Student", reg_no="732224CC001", department_id=1,
            year_level="III Year", is_active=True, username="real_user"
        )
        test_st = Student(
            id=2, name="Test Student", reg_no="TEST999", department_id=1,
            year_level="III Year", is_active=True, username="test_syn"
        )
        db.add_all([real_st, test_st])
        db.add_all([
            LeetCodeProfileStats(student_id=1, total_solved=20, easy_solved=10, medium_solved=5, hard_solved=5, sync_status="success"),
            LeetCodeProfileStats(student_id=2, total_solved=999, easy_solved=333, medium_solved=333, hard_solved=333, sync_status="success"),
            StudentRiskProfile(student_id=1, risk_score=75.0, risk_level="HIGH"),
        ])
        ws = WeeklySession(
            id=1, contest_id="weekly-contest-532", contest_name="Weekly Contest 532",
            session_date="13.12.2026", status="FINALIZED", finalized=True, total_students=1,
        )
        db.add(ws)
        db.add(WeeklyPublicResult(
            session_id=1, student_id=1, reg_no="732224CC001", name="Real Student",
            dept="CSE(CS)", year="III Year", participation_status="PENDING",
            fetch_status="PENDING", confidence="UNVERIFIED",
        ))
        db.commit()

        health = calculate_department_health_score(db, dept_id=1)
        assert health["total_students"] == 1
        assert health["difficulty_progress_score"] == 75.0  # (5 + 5*2)/20 * 100, NOT hardcoded 65.0
        assert health["contest_performance_score"] == 0.0   # 0 rated students, no fake 40.0 floor

        benchmarks = get_institutional_benchmarks(db, dept_id=1)
        assert len(benchmarks["department_matrix"]) == 1
        assert benchmarks["department_matrix"][0]["student_count"] == 1
        assert benchmarks["department_matrix"][0]["completion_rate"] == 0.0
        assert benchmarks["department_matrix"][0]["growth_rate_pct"] == "0.0%"
        assert len(benchmarks["year_matrix"]) == 1
        assert benchmarks["year_matrix"][0]["student_count"] == 1

        brief = get_executive_brief(db, dept_id=1)
        assert "27.3%" not in brief["skill"]
        assert "42.0%" not in brief["skill"]

        needs = get_needs_attention_metrics(db, dept_id=1)
        assert needs["declining_count"] == 1              # Real StudentRiskProfile(HIGH), NOT 0 * 0.3
        assert needs["contest_verification_count"] == 1   # 1 real PENDING result, NOT hardcoded 5

        cfg = {
            "weights": {
                "contest_rating": 0.4,
                "problems_solved_hard": 0.2,
                "problems_solved_medium": 0.2,
                "problems_solved_easy": 0.1,
                "contest_attendance_consistency": 0.1,
            }
        }
        profile_unrated = SimpleNamespace(
            contest_rating=None, hard_solved=0, medium_solved=0, easy_solved=0, contests_attended=0
        )
        assert compute_performance_score(profile_unrated, cfg) == 0.0

        qt = _build_q_timing(SimpleNamespace(q1=1, q2=0, q3=0, q4=0))
        assert qt["timing_confidence"] == "NONE"
    finally:
        db.close()


def test_seed_institutional_historical_sessions_preserves_verified_510_515():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from backend.database import Base
    from backend.models import Department, Student, WeeklySession, WeeklyPublicResult
    from backend.services.weekly_session_manager import seed_institutional_historical_sessions

    eng = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    LocalSession = sessionmaker(bind=eng)
    db = LocalSession()
    try:
        dept = Department(id=1, name="Computer Science (Cyber Security)", code="CSE(CS)", is_active=True)
        db.add(dept)
        st = Student(
            id=1, name="Real Solver", reg_no="732224CC005", department_id=1,
            year_level="III Year", is_active=True, username="dhanu2006"
        )
        db.add(st)
        ws510 = WeeklySession(
            id=10, contest_id="weekly-contest-510", contest_name="Weekly Contest 510",
            session_date="12.07.2026", status="FINALIZED", finalized=True, total_students=1,
        )
        db.add(ws510)
        db.add(WeeklyPublicResult(
            session_id=10, student_id=1, reg_no="732224CC005", name="Real Solver",
            dept="CSE(CS)", year="III Year", participation_status="PUBLIC_ATTENDED",
            q1=1, q2=1, q3=1, q4=0, total_contest_solved=3, contest_score=12,
            contest_rank=9876, contest_rating=1712.5, fetch_status="SUCCESS", confidence="VERIFIED",
        ))
        db.commit()

        seed_institutional_historical_sessions(db)

        row = db.query(WeeklyPublicResult).filter(
            WeeklyPublicResult.session_id == 10, WeeklyPublicResult.student_id == 1
        ).one()
        assert row.participation_status == "PUBLIC_ATTENDED"
        assert row.total_contest_solved == 3
        assert row.contest_rank == 9876
        assert row.contest_rating == 1712.5
    finally:
        db.close()


def test_health_html_no_fake_static_telemetry():
    from fastapi.testclient import TestClient
    from backend.main import app

    client = TestClient(app)
    resp = client.get("/health", headers={"Accept": "text/html"})
    assert resp.status_code == 200
    body = resp.text
    for fake_str in ("99.999%", "245 req/s", "98.4%", "1.2 GB/s"):
        assert fake_str not in body


def test_ranking_and_email_attachments_exclude_test_students_and_no_fake_pdf():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from unittest.mock import patch
    from backend.database import Base
    from backend.models import Department, Student, LeetCodeProfileStats, WeeklyStudentProgress
    from backend.ranking import update_all_rankings_and_badges
    from backend.services.email_service import generate_canonical_report_files

    eng = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    LocalSession = sessionmaker(bind=eng)
    db = LocalSession()
    try:
        dept = Department(id=1, name="Computer Science (Cyber Security)", code="CSE(CS)", is_active=True)
        db.add(dept)
        real_st = Student(id=1, name="Real Rank One", reg_no="732224CC001", department_id=1, year_level="III Year", is_active=True, username="real_r1")
        test_st = Student(id=2, name="Test Student", reg_no="TEST999", department_id=1, year_level="III Year", is_active=True, username="fake_top")
        db.add_all([real_st, test_st])
        db.add_all([
            LeetCodeProfileStats(student_id=1, total_solved=50, easy_solved=20, medium_solved=20, hard_solved=10, sync_status="success"),
            LeetCodeProfileStats(student_id=2, total_solved=999, easy_solved=333, medium_solved=333, hard_solved=333, sync_status="success"),
        ])
        db.commit()

        update_all_rankings_and_badges(db, week_number=10, academic_year="2026-27")

        real_prog = db.query(WeeklyStudentProgress).filter(WeeklyStudentProgress.student_id == 1).one()
        test_prog = db.query(WeeklyStudentProgress).filter(WeeklyStudentProgress.student_id == 2).first()
        assert real_prog.college_rank == 1  # NOT pushed to #2 by TEST999!
        assert test_prog is None

        with patch("backend.services.email_service.generate_8_sheet_excel_report", side_effect=RuntimeError("boom")), \
             patch("backend.services.email_service.generate_pdf_summary_report", side_effect=RuntimeError("boom")), \
             patch("backend.services.email_service.generate_word_summary_report", side_effect=RuntimeError("boom")):
            files = generate_canonical_report_files(db)
        assert b"Fake PDF Bytes" not in files["pdf"]
        assert files["pdf"] == b""
        assert files["excel"] == b""
        assert files["word"] == b""
    finally:
        db.close()


def test_gamification_placement_and_proactive_intel_exclude_test_students():
    from types import SimpleNamespace
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from backend.database import Base
    from backend.models import Department, Student, LeetCodeProfileStats
    from backend.services.gamification_service import GamificationService
    from backend.services.placement_predictor_service import PlacementPredictorService
    from backend.services.proactive_intel_service import ProactiveIntelService

    eng = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    LocalSession = sessionmaker(bind=eng)
    db = LocalSession()
    try:
        dept = Department(id=1, name="Computer Science (Cyber Security)", code="CSE(CS)", is_active=True)
        db.add(dept)
        real_st = Student(id=1, name="Real Top", reg_no="732224CC001", department_id=1, year_level="III Year", is_active=True, username="real_top")
        test_st = Student(id=2, name="Test Student", reg_no="TEST999", department_id=1, year_level="III Year", is_active=True, username="test_syn")
        db.add_all([real_st, test_st])
        db.add_all([
            LeetCodeProfileStats(student_id=1, total_solved=25, easy_solved=15, medium_solved=10, hard_solved=0, contest_rating=None, sync_status="success"),
            LeetCodeProfileStats(student_id=2, total_solved=999, easy_solved=333, medium_solved=333, hard_solved=333, contest_rating=2200.0, sync_status="success"),
        ])
        db.commit()

        leaders = GamificationService.get_hall_of_fame_badges_leaderboard(db, limit=10)
        assert len(leaders) == 1
        assert leaders[0]["reg_no"] == "732224CC001"
        assert leaders[0]["contest_rating"] is None

        placement = PlacementPredictorService.get_institutional_placement_summary(db, dept_id=1)
        assert placement["total_students"] == 1
        assert placement["tier_breakdown"]["tier_1_count"] == 0  # TEST999 with 999 solved excluded!

        briefs = ProactiveIntelService.generate_brief(db, SimpleNamespace(role="Admin", id=1))
        assert any("1 students" in b.get("body", "") or "Real Top" in b.get("body", "") for b in briefs)
        assert all("Test Student" not in b.get("body", "") for b in briefs)
    finally:
        db.close()


def test_excel_normalize_no_fake_language_or_acceptance_rate():
    from backend.exporters.excel_exporter import normalize_row_data

    norm = normalize_row_data({
        "reg_no": "732224CC001",
        "name": "Real Student",
        "dept": "CSE(CS)",
        "year": "III Year",
        "participation_status": "PUBLIC_ATTENDED",
        "q1": 1,
        "q2": 0,
        "q3": 0,
        "q4": 0,
    })
    assert norm["acc_rate"] is None
    assert norm["language"] == "—"
    assert norm["batch"] == "—"
    assert norm["section"] == "—"


def test_email_logo_static_png_and_no_otp_gif():
    import pathlib
    from backend.services.email_templates import generate_professional_template
    from backend.services.email_service import (
        build_otp_email_template,
        get_email_logo_bytes,
        _with_inline_logo,
        _replace_inline_logo_with_public_url,
    )

    for rel in ("backend/services/email_templates.py", "backend/services/email_service.py", "backend/services/emergency_alert_service.py"):
        assert "catbox.moe" not in pathlib.Path(rel).read_text(encoding="utf-8")

    html = generate_professional_template("Subject", "<p>Body</p>")
    assert "cid:nec_logo.png" in html
    assert "cid:otp_animation.gif" not in html

    logo_bytes = get_email_logo_bytes()
    assert logo_bytes.startswith(b"\x89PNG\r\n\x1a\n")
    assert len(logo_bytes) < 20000

    inline_map = _with_inline_logo(html, None)
    assert inline_map is not None and "nec_logo.png" in inline_map

    rewritten = _replace_inline_logo_with_public_url(html)
    assert "cid:nec_logo.png" not in rewritten
    assert "/email_logo.png" in rewritten

    _, otp_html, _ = build_otp_email_template("123456", purpose="admin_login")
    assert otp_html.count("<img ") == 1
    assert "123456" in otp_html
    assert "gif" not in otp_html.lower()


def test_smtp_mime_mixed_wraps_related_when_attachments_present():
    from backend.services.email_service import _build_smtp_mime_message
    from backend.services.email_templates import generate_professional_template

    html = generate_professional_template("Weekly Report", "<p>Attached</p>")

    msg_no_att = _build_smtp_mime_message(
        sender_addr="sender@nandhaengg.org",
        recipient="hod@nandhaengg.org",
        subject="Weekly Report",
        html_body=html,
        text_body="Attached",
        message_id="MSG-1",
        attachments=None,
    )
    assert msg_no_att.get_content_type() == "multipart/related"

    msg_with_att = _build_smtp_mime_message(
        sender_addr="sender@nandhaengg.org",
        recipient="hod@nandhaengg.org",
        subject="Weekly Report",
        html_body=html,
        text_body="Attached",
        message_id="MSG-2",
        attachments=[("report.xlsx", b"PK\x03\x04dummy")],
    )
    assert msg_with_att.get_content_type() == "multipart/mixed"
    subtypes = [p.get_content_type() for p in msg_with_att.get_payload()]
    assert subtypes == ["multipart/related", "application/octet-stream"]
    related_parts = msg_with_att.get_payload()[0].get_payload()
    assert [p.get_content_type() for p in related_parts] == ["multipart/alternative", "image/png"]


def test_notification_delete_by_event_id_and_messaging_for_me_aliases():
    import json
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from backend.database import Base
    from backend.models import Department, User, NotificationRecord, Conversation, Message
    from backend.routes.notifications import delete_notification_endpoint
    from backend.services.messaging_service import MessagingService

    eng = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    LocalSession = sessionmaker(bind=eng)
    db = LocalSession()
    try:
        db.add(Department(id=1, name="CSE CS", code="CSE(CS)", is_active=True))
        u1 = User(id=1, username="u1", email="u1@nandha.edu.in", hashed_password="x", full_name="User One", role="Faculty", department_id=1, is_active=True)
        u2 = User(id=2, username="u2", email="u2@nandha.edu.in", hashed_password="x", full_name="User Two", role="Faculty", department_id=1, is_active=True)
        db.add_all([u1, u2])

        # Broadcast event where WebSocket rep_item ID was NOTIF_u1, while u2 has NOTIF_u2 sharing event_id
        db.add_all([
            NotificationRecord(notification_id="NOTIF_u1", event_id="EV_BCAST_1", event_type="ANNOUNCEMENT", category="announcements", recipient_user_id="u1@nandha.edu.in", title="Notice", body="Hello"),
            NotificationRecord(notification_id="NOTIF_u2", event_id="EV_BCAST_1", event_type="ANNOUNCEMENT", category="announcements", recipient_user_id="u2@nandha.edu.in", title="Notice", body="Hello"),
        ])

        conv = Conversation(conversation_id="CONV_1", participant_1_id="STAFF_1", participant_2_id="STAFF_2")
        msg = Message(
            message_id="MSG_DEL_1",
            conversation_id="CONV_1",
            sender_id="STAFF_1",
            receiver_id="STAFF_2",
            content="Secret",
            deleted_by_users=json.dumps(["u1@nandha.edu.in"]),
        )
        db.add_all([conv, msg])
        db.commit()

        # Deleting with foreign rep_item ID (NOTIF_u1) + event_id hint deletes ONLY u2's row
        res = delete_notification_endpoint(notification_id="NOTIF_u1", event_id="EV_BCAST_1", db=db, current_user=u2)
        assert res["deleted_count"] == 1
        assert db.query(NotificationRecord).filter_by(recipient_user_id="u2@nandha.edu.in").count() == 0
        assert db.query(NotificationRecord).filter_by(recipient_user_id="u1@nandha.edu.in").count() == 1

        # Message deleted FOR_ME under email alias stays hidden when queried as u1 (STAFF_1)
        u1_msgs = MessagingService.get_messages(db, u1, "CONV_1")
        assert u1_msgs == []
        u2_msgs = MessagingService.get_messages(db, u2, "CONV_1")
        assert len(u2_msgs) == 1
    finally:
        db.close()


def test_download_apk_endpoint_serves_current_version_not_stale_v473():
    import os
    from fastapi.testclient import TestClient
    from backend.main import app

    latest_tracked = os.path.abspath("releases/android/Nandha-LeetCode-Tracker-Latest.apk")
    expected_size = os.path.getsize(latest_tracked)
    with TestClient(app) as client:
        resp = client.head("/api/download/apk")
    assert resp.status_code == 200
    assert int(resp.headers.get("content-length", "0")) == expected_size
    assert f"v{app.version}_latest.apk" in resp.headers.get("content-disposition", "")


def test_exporters_preserve_genuine_1500_rating_and_reject_null_fake_fallbacks():
    from io import BytesIO
    from openpyxl import load_workbook
    from backend.exporters.excel_exporter import export_weekly_performance_excel
    from backend.exporters.weekly_performance_pdf_exporter import export_weekly_performance_pdf

    verified_1500_row = {
        "s_no": 1,
        "reg_no": "732224CC001",
        "name": "Verified 1500 Student",
        "dept": "CSE(CS)",
        "year": "III Year",
        "easy": 10,
        "medium": 5,
        "hard": 1,
        "total_solved": 16,
        "attended_contests": 3,
        "contest_sync_status": "ok",
        "contest_rating": 1500.0,
        "global_rank": 42000,
        "category": "Tier A",
        "public_result": "PUBLIC_ATTENDED",
        "last_public_result": "NOT_ATTENDED",
    }
    unrated_fake_1500_row = {
        "s_no": 2,
        "reg_no": "732224CC002",
        "name": "Unrated Student",
        "dept": "CSE(CS)",
        "year": "III Year",
        "easy": 0,
        "medium": 0,
        "hard": 0,
        "total_solved": 0,
        "attended_contests": 0,
        "contest_sync_status": "unrated",
        "contest_rating": 1500.0,
        "global_rank": None,
        "category": "Zero",
        "public_result": "NOT_ATTENDED",
        "last_public_result": "NOT_ATTENDED",
    }
    dataset = {
        "department_name": "CSE(CS)",
        "session_name": "Weekly Contest 532",
        "contest_date": "13.12.2026",
        "summary_rows": [],
        "current_week_rows": [],
        "all_students_current": [verified_1500_row, unrated_fake_1500_row],
        "all_students": [verified_1500_row, unrated_fake_1500_row],
        "roster_rows": [verified_1500_row, unrated_fake_1500_row],
    }
    xlsx_bytes = export_weekly_performance_excel(dataset)
    wb = load_workbook(BytesIO(xlsx_bytes), data_only=True)
    ws_roster = wb["Full Student Roster"]
    rows_by_reg = {}
    for row in ws_roster.iter_rows(min_row=8, values_only=True):
        if row and len(row) > 9 and row[1]:
            rows_by_reg[str(row[1]).strip()] = row[9]
    assert rows_by_reg["732224CC001"] in (1500, 1500.0, "1500", "1500.0")
    assert rows_by_reg["732224CC002"] == "—"

    pdf_bytes = export_weekly_performance_pdf(dataset)
    assert pdf_bytes.startswith(b"%PDF-")
    assert len(pdf_bytes) > 500


def test_hr_finder_compare_arena_and_command_center_no_fake_defaults():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from backend.database import Base
    from backend.models import (
        Department, Student, LeetCodeProfileStats, LeetCodeContest, LeetCodeTopicStats,
    )
    from backend.routes.hr_candidate_finder import (
        resolve_language_stats_for_student,
        search_candidates,
        get_student_intelligence,
        generate_hr_candidate_finder_excel,
    )
    from backend.routes.analytics import get_analytics_compare_students
    from io import BytesIO
    from openpyxl import load_workbook
    from starlette.requests import Request

    eng = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    LocalSession = sessionmaker(bind=eng)
    db = LocalSession()
    try:
        dept = Department(id=1, name="Computer Science (Cyber Security)", code="CSE(CS)", is_active=True)
        db.add(dept)
        st_unrated = Student(
            id=1, name="Unrated Student", reg_no="732224CC001", department_id=1,
            year_level="III Year", is_active=True, username="unrated_u",
        )
        st_rated = Student(
            id=2, name="Rated Student", reg_no="732224CC002", department_id=1,
            year_level="III Year", is_active=True, username="rated_u",
        )
        db.add_all([st_unrated, st_rated])
        db.add_all([
            LeetCodeProfileStats(
                student_id=1, total_solved=25, easy_solved=20, medium_solved=5, hard_solved=0,
                contest_rating=1500.0, contest_sync_status="unrated", sync_status="success",
            ),
            LeetCodeContest(student_id=1, contest_rating=1500.0, attended_count=0),
            LeetCodeProfileStats(
                student_id=2, total_solved=150, easy_solved=70, medium_solved=60, hard_solved=20,
                contest_rating=1680.4, contest_global_ranking=25000, contest_sync_status="ok", sync_status="success",
            ),
            LeetCodeContest(student_id=2, contest_rating=1680.4, contest_global_ranking=25000, attended_count=8),
            LeetCodeTopicStats(student_id=2, topic_slug="array", topic_name="Array", topic_tier="fundamental", problems_solved=45),
            LeetCodeTopicStats(student_id=2, topic_slug="dynamic-programming", topic_name="Dynamic Programming", topic_tier="advanced", problems_solved=12),
        ])
        db.commit()

        # 1. No fake "Java" default when student has no language telemetry
        prim, langs, breakdown = resolve_language_stats_for_student(db, 1)
        assert prim == "—"
        assert langs == []
        assert breakdown == {}

        # 2. HR candidate finder search excludes fake rating/acceptance/language
        req = Request({"type": "http", "headers": [], "query_string": b""})
        res = search_candidates(request=req, department="all", year_level="all", batch="all", section="all", accommodation="all", min_twelfth_cutoff=0.0, primary_language="all", min_total=0, min_medium=0, min_hard=0, min_rating=0, min_acceptance=0.0, placement_readiness="all", risk_level="all", profile_class="all", search="", top_n=10000, db=db)
        by_id = {c["id"]: c for c in res["candidates"]}
        assert by_id[1]["primary_language"] == "—"
        assert by_id[1]["contest_rating"] is None
        assert by_id[1]["acceptance_rate"] is None
        assert by_id[2]["contest_rating"] == 1680

        # 3. Student intelligence respects filter mismatch & unverified profile_verified flag
        intel = get_student_intelligence(student_id=1, min_total=500, db=db)
        assert intel["contests"]["contest_rating"] == "N/A"
        assert all("requirement met" not in r for r in intel["selection_reasons"])
        assert intel["data_quality"]["profile_verified"] is False
        assert intel["student"]["last_synced"] == "Not Synced"

        # 4. Excel KPI average rating excludes unrated students (must equal 1680, NOT 840)
        xlsx = generate_hr_candidate_finder_excel(res["candidates"])
        wb = load_workbook(BytesIO(xlsx), data_only=True)
        ws1 = wb["Student Intelligence"]
        assert ws1["K8"].value == 1680.0

        # 5. Compare Arena endpoint strips unrated 1500 rating & returns real LeetCodeTopicStats
        comp = get_analytics_compare_students(ids="1,2", db=db, current_user=None)
        comp_by_id = {c["id"]: c for c in comp}
        assert comp_by_id[1]["stats"]["contest_rating"] is None
        assert comp_by_id[1]["topics"] == []
        assert comp_by_id[2]["stats"]["contest_rating"] == 1680
        assert [t["topic_name"] for t in comp_by_id[2]["topics"]] == ["Array", "Dynamic Programming"]
    finally:
        db.close()


def test_live_server_telemetry_no_fake_values():
    from backend.services.server_telemetry_service import get_live_server_telemetry
    from backend.routes.settings import get_server_telemetry

    tel = get_live_server_telemetry()
    assert isinstance(tel, dict)
    for k in ("host", "disk", "memory", "swap", "cpu", "app_storage"):
        assert k in tel
    assert tel["disk"]["total_gb"] > 0
    assert 0.0 <= tel["disk"]["used_pct"] <= 100.0
    assert tel["cpu"]["cores"] >= 1
    assert isinstance(tel["host"]["reboot_required"], bool)
    assert isinstance(tel["app_storage"], dict)

    # Endpoint returns live host payload wrapped under serverTelemetry without touching hardcoded stubs
    res = get_server_telemetry(current_user=None)
    assert res["status"] == "success"
    assert res["serverTelemetry"]["host"]["hostname"] == tel["host"]["hostname"]
    assert res["serverTelemetry"]["disk"]["total_gb"] == tel["disk"]["total_gb"]


def test_security_auth_share_token_and_cors_hardening():
    import jwt
    import hashlib
    from fastapi.testclient import TestClient
    from backend.main import app
    from backend.config import settings
    from backend.csrf_middleware import is_allowed_origin

    # 1. CORS allowlist rejects untrusted third-party origins while allowing official ones
    assert is_allowed_origin("https://nandha-leetcode.duckdns.org") is True
    assert is_allowed_origin("https://evil-attacker.example") is False

    with TestClient(app) as client:
        r_evil_cors = client.get("/health", headers={"Origin": "https://evil-attacker.example"})
        assert "access-control-allow-origin" not in {k.lower(): v for k, v in r_evil_cors.headers.items()}
        r_good_cors = client.get("/health", headers={"Origin": "https://nandha-leetcode.duckdns.org"})
        assert r_good_cors.headers.get("access-control-allow-origin") == "https://nandha-leetcode.duckdns.org"
        # 2. Unsigned/forged JWT is rejected cleanly (never grants override_role)
        forged = jwt.encode({"sub": "admin", "role": "super admin"}, "wrong-secret", algorithm="HS256")
        r_unauth_diag = client.get("/api/auth/admin/email/diagnostics", headers={"Authorization": f"Bearer {forged}"})
        assert r_unauth_diag.status_code == 401

        # 3. Unauthenticated admin email endpoints fail closed
        assert client.get("/api/auth/admin/email/diagnostics").status_code == 401
        assert client.post("/api/auth/admin/email/test-admin-otp").status_code == 401

        # 4. Universal share_token never grants admin access to non-report routes
        univ_tok = hashlib.sha256(f"share:universal:{settings.SECRET_KEY}".encode()).hexdigest()[:24]
        r_priv = client.get(f"/api/settings/server-telemetry?share_token={univ_tok}")
        assert r_priv.status_code == 401

        # 5. Android Digital Asset Links for Google Password Manager credential sharing
        r_asset = client.get("/.well-known/assetlinks.json")
        assert r_asset.status_code == 200
        asset_body = r_asset.json()
        assert isinstance(asset_body, list) and len(asset_body) >= 1
        assert "delegate_permission/common.get_login_creds" in asset_body[0]["relation"]
        assert asset_body[0]["target"]["package_name"] == "org.nandhaengg.leetcodesync"


def test_ai_focus_singular_topic_slugs_and_recent_submissions_upsert():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import StaticPool
    from backend.database import Base
    from backend.models import Department, Student, LeetCodeProfileStats, LeetCodeTopicStats, LeetCodeSubmission
    from backend.routes.analytics import get_analytics_compare_students
    from backend.services.live_sync_service import upsert_recent_submissions_for_student
    from backend.insights import get_student_insights

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Session = sessionmaker(bind=engine)
    Base.metadata.create_all(engine)
    db = Session()
    try:
        dept = Department(id=1, name="CSE", code="CSE")
        st = Student(id=10, reg_no="732224CS010", name="Focused Coder", department_id=1, year_level=3, username="focused_coder")
        db.add_all([dept, st])
        db.flush()
        db.add(LeetCodeProfileStats(
            student_id=10, total_solved=308, easy_solved=110, medium_solved=158, hard_solved=40,
            contest_rating=1625.0, contest_sync_status="ok", sync_status="success"
        ))
        db.add_all([
            LeetCodeTopicStats(student_id=10, topic_slug="array", topic_name="Array", topic_tier="fundamental", problems_solved=145),
            LeetCodeTopicStats(student_id=10, topic_slug="string", topic_name="String", topic_tier="fundamental", problems_solved=72),
            LeetCodeTopicStats(student_id=10, topic_slug="hash-table", topic_name="Hash Table", topic_tier="fundamental", problems_solved=60),
            LeetCodeTopicStats(student_id=10, topic_slug="binary-search", topic_name="Binary Search", topic_tier="intermediate", problems_solved=28),
            LeetCodeTopicStats(student_id=10, topic_slug="dynamic-programming", topic_name="Dynamic Programming", topic_tier="advanced", problems_solved=22),
            LeetCodeTopicStats(student_id=10, topic_slug="greedy", topic_name="Greedy", topic_tier="intermediate", problems_solved=5),
            LeetCodeTopicStats(student_id=10, topic_slug="backtracking", topic_name="Backtracking", topic_tier="advanced", problems_solved=2),
        ])
        db.commit()

        comp = get_analytics_compare_students(ids="10", db=db, current_user=None)
        ins = comp[0]["insights"]
        # Singular LeetCode tags ('Array', 'String') must NOT falsely trigger 'Arrays'/'Strings' as weakest gaps
        assert "Arrays" not in ins["focus_areas"]
        assert "Strings" not in ins["focus_areas"]
        assert ins["strongest_topics"][0]["topic"] == "Arrays"
        assert ins["strongest_topics"][0]["solved"] == 145
        assert any(d["topic"] == "Backtracking" and d["solved"] == 2 for d in ins["focus_area_details"])
        assert "145" in ins["recommendation"]

        # Empty stats should not emit hardcoded ['Arrays', 'Strings'] fallback topics
        st_no_stats = Student(id=11, reg_no="732224CS011", name="Unsynced Student", department_id=1, year_level=3)
        db.add(st_no_stats)
        db.commit()
        ins_empty = get_student_insights(db, 11)
        assert ins_empty["focus_areas"] == []

        # Recent accepted submissions upsert deduplicates cleanly
        sample_subs = [
            {"title_slug": "two-sum", "title": "Two Sum", "lang": "python3", "status_display": "Accepted", "submission_timestamp": 1766400000},
            {"title_slug": "lru-cache", "title": "LRU Cache", "lang": "cpp", "status_display": "Accepted", "submission_timestamp": 1766400600},
        ]
        assert upsert_recent_submissions_for_student(db, 10, sample_subs) == 2
        db.commit()
        assert upsert_recent_submissions_for_student(db, 10, sample_subs) == 0
        assert db.query(LeetCodeSubmission).filter(LeetCodeSubmission.student_id == 10).count() == 2
    finally:
        db.close()


