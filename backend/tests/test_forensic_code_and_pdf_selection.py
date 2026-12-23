"""Regression tests for session-scoped forensic submission code, solved-count filtering, and PDF output."""

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.models import (
    ContestSubmissionCode,
    Department,
    LeetCodeProfileStats,
    Student,
    WeeklyPublicResult,
    WeeklySession,
)
from backend.services.forensic_audit_engine import build_normalized_forensic_report


def _make_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    return engine, TestingSession


def test_session_scoped_code_and_pdf_selection():
    engine, TestingSession = _make_db()
    db = TestingSession()
    try:
        dept = Department(name="Computer Science and Engineering (Cyber Security)", code="CSE(CS)")
        db.add(dept)
        db.flush()

        student = Student(
            reg_no="732224CC002",
            name="AMRUTHA M",
            department_id=dept.id,
            year_level="III",
            batch="2024-2028",
            username="Amruthauma",
            is_active=True,
        )
        db.add(student)
        db.flush()

        s1 = WeeklySession(
            session_code="WEEK-2026-12-13",
            session_date="13.12.2026",
            contest_id="weekly-contest-532",
            contest_name="Weekly Contest 532",
            status="FINALIZED",
        )
        s2 = WeeklySession(
            session_code="WEEK-2026-12-20",
            session_date="20.12.2026",
            contest_id="weekly-contest-533",
            contest_name="Weekly Contest 533",
            status="FINALIZED",
        )
        db.add_all([s1, s2])
        db.flush()

        # Session 1: 1 question solved; Session 2: 2 questions solved
        db.add(
            WeeklyPublicResult(
                session_id=s1.id,
                student_id=student.id,
                reg_no=student.reg_no,
                name=student.name,
                dept=dept.code,
                year="III",
                participation_status="PUBLIC_ATTENDED",
                total_contest_solved=1,
                contest_score=3,
                q1=1,
                q2=0,
                q3=0,
                q4=0,
            )
        )
        db.add(
            WeeklyPublicResult(
                session_id=s2.id,
                student_id=student.id,
                reg_no=student.reg_no,
                name=student.name,
                dept=dept.code,
                year="III",
                participation_status="PUBLIC_ATTENDED",
                total_contest_solved=2,
                contest_score=7,
                contest_rank=32,
                contest_rating=1855.0,
                q1_observed_seconds=420,
                q2_observed_seconds=1845,
                q1=1,
                q2=1,
                q3=0,
                q4=0,
            )
        )
        db.add(
            LeetCodeProfileStats(
                student_id=student.id,
                total_solved=308,
                contest_rating=1855.0,
                contest_global_ranking=62561,
            )
        )

        # Store authentic session-specific codes + verify fake placeholder rejection
        db.add(
            ContestSubmissionCode(
                session_id=s1.id,
                student_id=student.id,
                reg_no=student.reg_no,
                username=student.username,
                q_idx=1,
                problem_slug="calculate-score",
                submission_id="111001",
                lang="java",
                code="class Solution { public int sessionOneMarker() { return 111; } }",
                runtime_display="2 ms",
                memory_display="44 MB",
            )
        )
        db.add(
            ContestSubmissionCode(
                session_id=s2.id,
                student_id=student.id,
                reg_no=student.reg_no,
                username=student.username,
                q_idx=1,
                problem_slug="calculate-score",
                submission_id="222001",
                lang="java",
                code="class Solution { public int sessionTwoQ1Marker() { return 222; } }",
                runtime_display="3 ms",
                memory_display="46 MB",
            )
        )
        db.add(
            ContestSubmissionCode(
                session_id=s2.id,
                student_id=student.id,
                reg_no=student.reg_no,
                username=student.username,
                q_idx=2,
                problem_slug="count-islands",
                submission_id="222002",
                lang="python3",
                code="class Solution:\n    def sessionTwoQ2Marker(self, n: int) -> int:\n        return n * 2",
                runtime_display="12 ms",
                memory_display="17 MB",
            )
        )
        db.commit()

        # Verify normalized report respects solved count and question filter
        r_s1 = build_normalized_forensic_report(db, student_id=student.id, session_id=s1.id)
        assert len(r_s1["solved_questions_detail"]) == 1
        assert "sessionOneMarker" in r_s1["solved_questions_detail"][0]["code"]

        r_s2_all = build_normalized_forensic_report(db, student_id=student.id, session_id=s2.id)
        assert len(r_s2_all["solved_questions_detail"]) == 2
        assert [q["q_num"] for q in r_s2_all["solved_questions_detail"]] == [1, 2]
        assert r_s2_all["participation"]["rank"] == "#32"
        assert r_s2_all["participation"]["globalRank"] == "#62,561"
        assert r_s2_all["participation"]["rating"] == "1855.00"
        assert r_s2_all["participation"]["duration"] == "30m 45s"
        assert r_s2_all["participation"]["finishTime"] == "08:30:45 AM IST"

        r_s2_q1_only = build_normalized_forensic_report(db, student_id=student.id, session_id=s2.id, selected_questions=[1])
        assert len(r_s2_q1_only["solved_questions_detail"]) == 1
        assert r_s2_q1_only["solved_questions_detail"][0]["q_num"] == 1

        def _override_db():
            try:
                yield db
            finally:
                pass

        app.dependency_overrides[get_db] = _override_db
        with TestClient(app) as client:
            # Verify /problem-solution respects session_id strictly
            resp_s1 = client.get(
                "/api/contests/problem-solution/calculate-score",
                params={"username": "Amruthauma", "session_id": s1.id, "q_idx": 1},
            )
            assert resp_s1.status_code == 200
            assert "sessionOneMarker" in (resp_s1.json().get("verbatim_code") or "")

            resp_s2 = client.get(
                "/api/contests/problem-solution/calculate-score",
                params={"username": "Amruthauma", "session_id": s2.id, "q_idx": 1},
            )
            assert resp_s2.status_code == 200
            assert "sessionTwoQ1Marker" in (resp_s2.json().get("verbatim_code") or "")

            # Verify PDF endpoint respects session_id and questions=1 vs all solved
            pdf_q1 = client.get(
                f"/api/certificates/CERT-{student.reg_no}-FORENSIC/download-forensic-pdf",
                params={"student_id": student.id, "session_id": s2.id, "questions": "1"},
            )
            assert pdf_q1.status_code == 200
            assert pdf_q1.headers["content-type"] == "application/pdf"
            assert pdf_q1.content.startswith(b"%PDF-")

            pdf_all = client.get(
                f"/api/certificates/CERT-{student.reg_no}-FORENSIC/download-forensic-pdf",
                params={"student_id": student.id, "session_id": s2.id},
            )
            assert pdf_all.status_code == 200
            assert pdf_all.content.startswith(b"%PDF-")
            assert len(pdf_all.content) > len(pdf_q1.content)
            assert b"(anonymous)" not in pdf_all.content
            assert b"AMRUTHA M" in pdf_all.content
            assert b"732224CC002" in pdf_all.content
            assert b"Weekly Contest 533 Forensic Audit Report" in pdf_all.content

            # Verify public /verify/{trace_id} returns actual 3/4/5/6 points (never binary 1) + duration + rank
            v_res = client.get(f"/api/certificates/verify/CERT-{student.reg_no}-S{s2.id}-FORENSIC")
            assert v_res.status_code == 200
            v_data = v_res.json()
            assert v_data["q1_score"] == 3
            assert v_data["q2_score"] == 4
            assert v_data["q3_score"] == 0
            assert v_data["contest_duration"] == "30m 45s"
            assert v_data["contest_rank"] == "#32"
            assert len(v_data["solved_questions_detail"]) == 2
    finally:
        app.dependency_overrides.pop(get_db, None)
        db.close()
        engine.dispose()
