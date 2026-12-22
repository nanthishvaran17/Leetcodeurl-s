"""
White-Box Test Suite: Internal Code Paths, Branches, Boundary Values & Security Invariants.
Tests internal algorithms, RBAC filters, truth-engine boundaries, and JWT/header validation
with full structural knowledge of backend implementation and zero mock-fabricated business logic.
"""

import datetime
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.constants import resolve_authentic_contest_rating
from backend.contest_truth_engine import ContestTruthEngine
from backend.database import Base
from backend.models import (
    Department,
    FacultyStudentAssignment,
    HODDepartmentAllocation,
    LeetCodeProfileStats,
    LeetCodeTopicStats,
    Student,
    User,
)
from backend.routes.auth import create_access_token
from backend.security import extract_client_ip_from_headers, get_current_user_from_token
from backend.services.authorization_service import (
    apply_role_based_student_filter,
    get_authorized_student_ids,
    is_user_global_admin,
    require_staff_student_access,
)
from backend.services.contest_bucket_classifier import classify_public_contest_outcome
from backend.services.skill_mapping_engine import calculate_student_skill_map


@pytest.fixture()
def mem_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = Session()
    try:
        yield db
    finally:
        db.close()
        engine.dispose()


def test_whitebox_skill_mapping_zero_and_weighted_branches(mem_db):
    dept = Department(code="CSE(CS)", name="Cyber Security")
    mem_db.add(dept)
    mem_db.commit()

    # Branch 1: zero topics -> total == 0 path must not raise UnboundLocalError
    s_empty = Student(reg_no="732224CS801", name="EMPTY STUDENT", department_id=dept.id, year_level="II", is_active=True)
    mem_db.add(s_empty)
    mem_db.commit()
    stats_empty = LeetCodeProfileStats(student_id=s_empty.id, total_solved=0, easy_solved=0, medium_solved=0, hard_solved=0)
    mem_db.add(stats_empty)
    mem_db.commit()
    mem_db.refresh(s_empty)

    empty_map = calculate_student_skill_map(mem_db, s_empty)
    assert isinstance(empty_map, dict)
    assert empty_map.get("dominant_category") is None or isinstance(empty_map.get("dominant_category"), str)
    for k, v in empty_map.get("scores", {}).items():
        assert 0.0 <= v <= 100.0

    # Branch 2: populated topics -> bounded [0, 100] scores without fake inflation
    s_active = Student(reg_no="732224CS802", name="ACTIVE STUDENT", department_id=dept.id, year_level="II", is_active=True)
    mem_db.add(s_active)
    mem_db.commit()
    mem_db.add(LeetCodeProfileStats(student_id=s_active.id, total_solved=120, easy_solved=50, medium_solved=55, hard_solved=15))
    mem_db.add_all([
        LeetCodeTopicStats(student_id=s_active.id, topic_name="Array", topic_slug="array", problems_solved=60, topic_tier="Fundamental"),
        LeetCodeTopicStats(student_id=s_active.id, topic_name="Dynamic Programming", topic_slug="dynamic-programming", problems_solved=25, topic_tier="Advanced"),
    ])
    mem_db.commit()
    mem_db.refresh(s_active)

    active_map = calculate_student_skill_map(mem_db, s_active)
    assert isinstance(active_map, dict)
    scores = active_map.get("scores") or active_map
    numeric_vals = [float(v) for v in scores.values() if isinstance(v, (int, float))]
    assert numeric_vals and all(0.0 <= val <= 100.0 for val in numeric_vals)


def test_whitebox_contest_bucket_classifier_all_branches():
    assert classify_public_contest_outcome(None) == "NOT_PARTICIPATED"
    assert classify_public_contest_outcome({"participation_status": "PUBLIC_ATTENDED", "total_contest_solved": 3}) == "3_SOLVED"
    assert classify_public_contest_outcome({"participation_status": "PUBLIC_ATTENDED", "total_contest_solved": 0, "contest_rank": 12000}) == "0_SOLVED"
    assert classify_public_contest_outcome({"participation_status": "PUBLIC_NOT_ATTENDED", "total_contest_solved": 0}) == "NOT_PARTICIPATED"
    assert classify_public_contest_outcome({"participation_status": "NOT_ATTENDED", "total_contest_solved": 0}) == "NOT_PARTICIPATED"
    assert classify_public_contest_outcome({"participation_status": "FETCH_FAILED"}) == "SOURCE_UNAVAILABLE"


def test_whitebox_authentic_contest_rating_branches():
    # Unrated / invalid / fake placeholder values must return None
    assert resolve_authentic_contest_rating(None) is None
    assert resolve_authentic_contest_rating("—") is None
    assert resolve_authentic_contest_rating(0) is None
    assert resolve_authentic_contest_rating(-5) is None
    assert resolve_authentic_contest_rating(1500.0, attended_contests=0) is None
    assert resolve_authentic_contest_rating(1500.0, status="PENDING") is None

    # Genuine LeetCode rating (including genuine 1500.0 for an attended user) must be preserved
    assert resolve_authentic_contest_rating(1500.0, attended_contests=1, status="verified") == 1500.0
    assert resolve_authentic_contest_rating(1927.14, attended_contests=24, status="verified") == pytest.approx(1927.14)


def test_whitebox_authorization_rbac_and_disabled_fail_closed(mem_db):
    d1 = Department(code="CSE(CS)", name="Cyber Security")
    d2 = Department(code="IT", name="Information Technology")
    mem_db.add_all([d1, d2])
    mem_db.commit()

    s1 = Student(reg_no="732224CS901", name="MENTEE ONE", department_id=d1.id, year_level="II", is_active=True)
    s2 = Student(reg_no="732224CS902", name="UNASSIGNED CS", department_id=d1.id, year_level="II", is_active=True)
    s3 = Student(reg_no="732224IT901", name="IT STUDENT", department_id=d2.id, year_level="II", is_active=True)
    mem_db.add_all([s1, s2, s3])

    admin = User(username="wb_admin", email="wb_admin@college.edu", hashed_password="h", role="Admin", is_active=True)
    hod = User(username="wb_hod", email="wb_hod@college.edu", hashed_password="h", role="HOD", department_id=d1.id, is_active=True)
    staff = User(username="wb_staff", email="wb_staff@college.edu", hashed_password="h", role="Staff", department_id=d1.id, is_active=True)
    placement = User(username="wb_place", email="wb_place@college.edu", hashed_password="h", role="Placement Coordinator", department_id=d1.id, is_active=True)
    unalloc_staff = User(username="wb_unalloc", email="wb_unalloc@college.edu", hashed_password="h", role="Staff", department_id=None, is_active=True)
    disabled_admin = User(username="wb_off_admin", email="wb_off_admin@college.edu", hashed_password="h", role="Admin", is_active=False)
    mem_db.add_all([admin, hod, staff, placement, unalloc_staff, disabled_admin])
    mem_db.commit()

    mem_db.add(HODDepartmentAllocation(user_id=hod.id, department_id=d1.id))
    mem_db.add(FacultyStudentAssignment(student_id=s1.id, faculty_id=staff.id))
    mem_db.commit()

    # Global admin checks
    assert is_user_global_admin(admin) is True
    assert is_user_global_admin(hod) is False
    assert is_user_global_admin(staff) is False
    assert is_user_global_admin(placement) is False
    assert is_user_global_admin(disabled_admin) is False

    # Anonymous public routes receive None (unrestricted public scope), disabled users receive [] (fail-closed)
    assert get_authorized_student_ids(mem_db, None) is None
    assert get_authorized_student_ids(mem_db, disabled_admin) == []

    # Query filter fail-closed for disabled users
    assert apply_role_based_student_filter(mem_db.query(Student), disabled_admin, mem_db).all() == []

    # Staff sees ONLY assigned s1; Dept Placement Coordinator sees d1 ({s1, s2}); dept-less unallocated staff fails closed ([])
    assert get_authorized_student_ids(mem_db, staff) == [s1.id]
    assert set(get_authorized_student_ids(mem_db, placement)) == {s1.id, s2.id}
    assert get_authorized_student_ids(mem_db, unalloc_staff) == []

    # HOD sees all in d1 (s1, s2), NOT s3 in d2
    assert set(get_authorized_student_ids(mem_db, hod)) == {s1.id, s2.id}

    # require_staff_student_access enforces fail-closed 403 for unassigned/disabled
    require_staff_student_access(mem_db, staff, s1.id)
    with pytest.raises(HTTPException) as exc:
        require_staff_student_access(mem_db, staff, s2.id)
    assert exc.value.status_code == 403

    with pytest.raises(HTTPException) as exc_off:
        require_staff_student_access(mem_db, disabled_admin, s1.id)
    assert exc_off.value.status_code == 403


def test_whitebox_jwt_tampering_and_ip_extraction(mem_db):
    user = User(username="jwt_user", email="jwt@college.edu", hashed_password="h", role="Staff", is_active=True)
    mem_db.add(user)
    mem_db.commit()

    token = create_access_token({"sub": user.username, "role": user.role, "user_id": user.id})
    resolved = get_current_user_from_token(token, mem_db)
    assert resolved is not None and resolved.id == user.id

    # Tampered signature / malformed JWT / expired token must reject safely
    tampered = token[:-4] + ("AAAA" if not token.endswith("AAAA") else "BBBB")
    assert get_current_user_from_token(tampered, mem_db) is None
    assert get_current_user_from_token("", mem_db) is None
    expired = create_access_token({"sub": user.username, "user_id": user.id}, expires_delta=datetime.timedelta(seconds=-10))
    assert get_current_user_from_token(expired, mem_db) is None

    # Proxy header IP precedence: CF-Connecting-IP > X-Real-IP > first public X-Forwarded-For > fallback
    ip, ver = extract_client_ip_from_headers({"cf-connecting-ip": "203.0.113.5", "x-forwarded-for": "198.51.100.1"}, fallback_host="10.0.0.1")
    assert ip == "203.0.113.5" and ver == "IPv4"

    ip2, _ = extract_client_ip_from_headers({"x-forwarded-for": "10.0.0.5, 8.8.8.8"}, fallback_host="127.0.0.1")
    assert ip2 == "8.8.8.8"


def test_whitebox_contest_truth_engine_window_boundaries():
    engine = ContestTruthEngine()
    # Official 08:00:00 - 09:30:00 IST on Sunday 2026-09-20 (02:30:00 - 04:00:00 UTC)
    evidence_inside = {
        "userContestRankingHistory": [],
        "recentAcSubmissionList": [
            {"titleSlug": "two-sum", "statusDisplay": "Accepted", "timestamp": int(datetime.datetime(2026, 9, 20, 3, 15, 0, tzinfo=datetime.timezone.utc).timestamp())}
        ],
    }
    res_in = engine.verify_contest_evidence(
        username="test_lc",
        contest_id="Weekly Contest 520",
        contest_problems=["two-sum", "p2", "p3", "p4"],
        raw_data=evidence_inside,
        contest_date_str="2026-09-20",
    )
    assert res_in["verified_solved_count"] == 1
    assert res_in["participation_state"] == "OFFICIAL_PARTICIPATION"

    # Submission outside official window (10:00:00 UTC = 15:30 IST) -> virtual practice, 0 official solves
    evidence_after = {
        "userContestRankingHistory": [],
        "recentAcSubmissionList": [
            {"titleSlug": "two-sum", "statusDisplay": "Accepted", "timestamp": int(datetime.datetime(2026, 9, 20, 10, 0, 0, tzinfo=datetime.timezone.utc).timestamp())}
        ],
    }
    res_after = engine.verify_contest_evidence(
        username="test_lc2",
        contest_id="Weekly Contest 520",
        contest_problems=["two-sum", "p2", "p3", "p4"],
        raw_data=evidence_after,
        contest_date_str="2026-09-20",
    )
    assert res_after["verified_solved_count"] == 0
    assert res_after["virtual_solved_count"] == 1
    assert res_after["participation_state"] == "VIRTUAL_PARTICIPATION"

    # Evidence conflict: official history attended=False while submission exists inside official window
    evidence_conflict = {
        "userContestRankingHistory": [{"contest": {"title": "Weekly Contest 520"}, "attended": False}],
        "recentAcSubmissionList": evidence_inside["recentAcSubmissionList"],
    }
    res_conflict = engine.verify_contest_evidence(
        username="test_lc3",
        contest_id="Weekly Contest 520",
        contest_problems=["two-sum", "p2", "p3", "p4"],
        raw_data=evidence_conflict,
        contest_date_str="2026-09-20",
    )
    assert res_conflict["participation_state"] == "VERIFICATION_FAILED"
    assert res_conflict["solved_count"] is None
