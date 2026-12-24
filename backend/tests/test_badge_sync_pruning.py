import datetime
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database import Base
from backend.models import (
    Department,
    LeetCodeBadge,
    LeetCodeContest,
    LeetCodeLanguageStats,
    LeetCodeProfileStats,
    LeetCodeTopicStats,
    Student,
    User,
)
from backend.routes.students import get_student_detail
from backend.services.badge_sync import (
    sync_student_badges,
    sync_student_contest_summary,
    sync_student_languages,
    sync_student_topics,
)
from backend.services.live_sync_service import _process_single_student_sync
from backend.services.merge_logic import _merge_phase_a
from backend.sync_engine import sync_single_student_db


def _make_memory_db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    db = Session()
    db.add(Department(id=1, name="CSE(CS)", code="CSECS"))
    db.commit()
    return db


def test_sync_student_badges_prunes_revoked_knight_badge():
    db = _make_memory_db()
    try:
        st = Student(
            reg_no="732224CC005",
            name="DHANUSHYA GK",
            department_id=1,
            year_level="III",
            username="dhanu2006",
            leetcode_url="https://leetcode.com/u/dhanu2006/",
            is_active=True,
        )
        db.add(st)
        db.flush()

        db.add(
            LeetCodeBadge(
                student_id=st.id,
                badge_id="10633346",
                display_name="50 Days Badge 2026",
                icon_url="https://assets.leetcode.com/static_assets/others/50_1080_1080.png",
            )
        )
        db.add(
            LeetCodeBadge(
                student_id=st.id,
                badge_id="11088511",
                display_name="Knight",
                icon_url="/static/images/badges/knight.png",
            )
        )
        db.commit()

        # Live LeetCode response after rating dropped below Knight threshold: only 1 badge
        live_badges = [
            {
                "badge_id": "10633346",
                "display_name": "50 Days Badge 2026",
                "icon_url": "https://assets.leetcode.com/static_assets/others/50_1080_1080.png",
                "awarded_at": "2026-08-05",
            }
        ]
        upserted, removed = sync_student_badges(db, st.id, live_badges)
        db.commit()

        assert upserted == 1
        assert removed == 1

        remaining = db.query(LeetCodeBadge).filter(LeetCodeBadge.student_id == st.id).all()
        assert len(remaining) == 1
        assert remaining[0].badge_id == "10633346"
        assert remaining[0].display_name == "50 Days Badge 2026"
        assert remaining[0].awarded_at == datetime.datetime(2026, 8, 5)
    finally:
        db.close()


def test_sync_student_badges_handles_empty_list_vs_none():
    db = _make_memory_db()
    try:
        st = Student(
            reg_no="732225IT047",
            name="KAVIARASU K",
            department_id=1,
            year_level="II",
            username="kavi_arasu_k",
            leetcode_url="https://leetcode.com/u/kavi_arasu_k/",
            is_active=True,
        )
        db.add(st)
        db.flush()
        db.add(LeetCodeBadge(student_id=st.id, badge_id="10640008", display_name="Knight"))
        db.commit()

        # Missing / None payload (failed fetch) must NOT delete existing badges
        upserted, removed = sync_student_badges(db, st.id, None)
        db.commit()
        assert (upserted, removed) == (0, 0)
        assert db.query(LeetCodeBadge).filter(LeetCodeBadge.student_id == st.id).count() == 1

        # Authoritative empty list [] from LeetCode GraphQL MUST prune stale badge
        upserted, removed = sync_student_badges(db, st.id, [])
        db.commit()
        assert (upserted, removed) == (0, 1)
        assert db.query(LeetCodeBadge).filter(LeetCodeBadge.student_id == st.id).count() == 0
    finally:
        db.close()


def test_single_live_sync_and_sync_engine_prune_stale_badges():
    db = _make_memory_db()
    try:
        st = Student(
            reg_no="732224CC005",
            name="DHANUSHYA GK",
            department_id=1,
            year_level="III",
            username="dhanu2006",
            leetcode_url="https://leetcode.com/u/dhanu2006/",
            is_active=True,
        )
        db.add(st)
        db.flush()
        db.add(LeetCodeProfileStats(student_id=st.id, total_solved=327, easy_solved=118, medium_solved=170, hard_solved=39, sync_status="success"))
        db.add(LeetCodeBadge(student_id=st.id, badge_id="10633346", display_name="50 Days Badge 2026"))
        db.add(LeetCodeBadge(student_id=st.id, badge_id="11088511", display_name="Knight"))
        db.commit()

        payload = {
            "username": "dhanu2006",
            "profile_url": "https://leetcode.com/u/dhanu2006/",
            "total_solved": 327,
            "easy_solved": 118,
            "medium_solved": 170,
            "hard_solved": 39,
            "contest_rating": 1816.4,
            "contest_global_ranking": 68500,
            "attended_count": 30,
            "contest_status": "ok",
            "status": "success",
            "badges": [
                {
                    "badge_id": "10633346",
                    "display_name": "50 Days Badge 2026",
                    "icon_url": "https://assets.leetcode.com/static_assets/others/50_1080_1080.png",
                    "awarded_at": "2026-08-05",
                }
            ],
            "languages": [],
            "skills": [],
            "contest_participations": [],
        }

        _process_single_student_sync(db, "TEST-LIVE-1", st, payload)
        badges = db.query(LeetCodeBadge).filter(LeetCodeBadge.student_id == st.id).all()
        assert [b.display_name for b in badges] == ["50 Days Badge 2026"]

        # Re-add Knight manually and verify sync_single_student_db (unchanged stats fast path) also prunes it
        db.add(LeetCodeBadge(student_id=st.id, badge_id="11088511", display_name="Knight"))
        db.commit()

        sync_single_student_db(st.id, payload, db)
        badges_after = db.query(LeetCodeBadge).filter(LeetCodeBadge.student_id == st.id).all()
        assert [b.display_name for b in badges_after] == ["50 Days Badge 2026"]
    finally:
        db.close()


def test_topics_languages_contest_sync_and_exact_radar_and_attended_count():
    from starlette.requests import Request

    db = _make_memory_db()
    try:
        st = Student(
            reg_no="732223CC052",
            name="STEFFY MARTINA P",
            department_id=1,
            year_level="IV",
            username="Steffy_15",
            leetcode_url="https://leetcode.com/u/Steffy_15/",
            is_active=True,
        )
        db.add(st)
        db.flush()
        db.add(LeetCodeProfileStats(
            student_id=st.id,
            total_solved=599,
            easy_solved=243,
            medium_solved=278,
            hard_solved=78,
            contest_rating=1553.7,
            contest_global_ranking=285642,
            sync_status="success",
        ))
        sync_student_languages(
            db, st.id, [{"language_name": "Java", "problems_solved": 496}, {"language_name": "Python", "problems_solved": 73}]
        )
        sync_student_topics(
            db,
            st.id,
            [
                {"topic_name": "Array", "topic_slug": "array", "problems_solved": 297, "topic_tier": "fundamental"},
                {"topic_name": "String", "topic_slug": "string", "problems_solved": 158, "topic_tier": "fundamental"},
                {"topic_name": "Two Pointers", "topic_slug": "two-pointers", "problems_solved": 71, "topic_tier": "fundamental"},
                {"topic_name": "Dynamic Programming", "topic_slug": "dynamic-programming", "problems_solved": 82, "topic_tier": "advanced"},
                {"topic_name": "Tree", "topic_slug": "tree", "problems_solved": 49, "topic_tier": "intermediate"},
                {"topic_name": "Greedy", "topic_slug": "greedy", "problems_solved": 46, "topic_tier": "intermediate"},
                {"topic_name": "Binary Search", "topic_slug": "binary-search", "problems_solved": 49, "topic_tier": "intermediate"},
            ],
        )
        sync_student_contest_summary(
            db,
            st.id,
            contest_rating=1553.7,
            contest_global_ranking=285642,
            attended_count=27,
        )
        db.commit()

        from backend.routes.auth import create_access_token
        admin = User(
            full_name="Admin Test",
            username="admin_test",
            email="admin_test@nandhaengg.org",
            hashed_password="x",
            role="ADMIN",
            is_active=True,
        )
        db.add(admin)
        db.commit()
        token = create_access_token({"sub": admin.username, "role": "ADMIN"})
        req = Request({
            "type": "http",
            "method": "GET",
            "path": f"/api/students/{st.id}",
            "headers": [(b"authorization", f"Bearer {token}".encode())],
            "query_string": b"",
        })
        detail = get_student_detail(str(st.id), req, db=db)

        assert detail.lc_contest_standing is not None
        assert detail.lc_contest_standing.attended_count == 27
        assert detail.stats is not None
        assert detail.stats.official_contests == 27

        radar = {item["topic"]: item for item in (detail.dsa_skills or [])}
        assert radar["Arrays"]["solved"] == 297
        assert radar["Arrays"]["score"] == 100
        assert radar["Strings"]["solved"] == 158
        assert radar["Strings"]["score"] == 53
        assert radar["DP"]["solved"] == 82
        assert radar["Trees"]["solved"] == 49
        assert radar["Greedy"]["solved"] == 46
        # Must NOT confuse Two Pointers (71) with Binary Search (49)
        assert radar["Binary Search"]["solved"] == 49
        assert "Trees & Graphs" not in radar
    finally:
        db.close()


def test_activity_badges_not_truncated_at_10_and_handles_none_solved():
    from backend.routes.analytics import get_activity_aggregate

    db = _make_memory_db()
    try:
        st = Student(
            reg_no="732224CI044",
            name="RITHANYA S",
            department_id=1,
            year_level="III",
            username="RithanyaSivagami",
            leetcode_url="https://leetcode.com/u/RithanyaSivagami/",
            is_active=True,
        )
        db.add(st)
        db.flush()
        db.add(LeetCodeProfileStats(student_id=st.id, total_solved=None, sync_status="invalid_profile"))
        sync_student_badges(
            db,
            st.id,
            [{"badge_id": str(1000 + i), "display_name": f"Badge {i+1}", "awarded_at": "2026-08-01"} for i in range(13)],
        )
        db.commit()

        res = get_activity_aggregate(
            period="30d",
            custom_start=None,
            custom_end=None,
            dept_id=None,
            year_level=None,
            batch=None,
            student_id=st.id,
            db=db,
            current_user=None,
        )
        assert len(res["badges"]) == 13
        assert res["summary"]["active_students"] == 0
    finally:
        db.close()


def test_merge_phase_a_merges_skills():
    p1 = {"status": "ok", "data": {"skills": [{"topic_name": "String", "topic_slug": "string", "problems_solved": 157, "topic_tier": "fundamental"}]}}
    p2 = {"status": "ok", "data": {"skills": [
        {"topic_name": "String", "topic_slug": "string", "problems_solved": 158, "topic_tier": "fundamental"},
        {"topic_name": "Array", "topic_slug": "array", "problems_solved": 297, "topic_tier": "fundamental"},
    ]}}
    merged = _merge_phase_a(p1, p2)["data"]
    skills_by_name = {s["topic_name"]: s for s in merged["skills"]}
    assert skills_by_name["String"]["problems_solved"] == 158
    assert skills_by_name["Array"]["problems_solved"] == 297


def test_sync_student_submissions_dedupes_without_integrity_or_rollback_error():
    from backend.services.badge_sync import sync_student_submissions
    from backend.models import LeetCodeSubmission

    db = _make_memory_db()
    try:
        st = Student(
            reg_no="732225IT226",
            name="STUDENT SUB",
            department_id=1,
            year_level="II",
            username="student_226",
            is_active=True,
        )
        db.add(st)
        db.flush()

        fixed_now = datetime.datetime(2026, 12, 24, 16, 0, 0, tzinfo=datetime.timezone.utc)
        # Duplicate entries with both identical timestamp and missing timestamp (falling back to now)
        payload = [
            {"title_slug": "two-sum", "title": "Two Sum", "lang": None, "submission_timestamp": 1735000000},
            {"title_slug": "two-sum", "title": "Two Sum", "lang": "java", "submission_timestamp": 1735000000, "runtime_display": "2 ms"},
            {"title_slug": "valid-anagram", "title": "Valid Anagram", "submission_timestamp": 0},
            {"title_slug": "valid-anagram", "title": "Valid Anagram", "lang": "python3", "submission_timestamp": None},
        ]
        stored = sync_student_submissions(db, st.id, payload, default_status="Accepted", now_dt=fixed_now)
        db.commit()
        assert stored == 2

        # Second call with identical + slightly overlapping payload must update safely without IntegrityError
        stored_again = sync_student_submissions(db, st.id, payload, default_status="Accepted", now_dt=fixed_now)
        db.commit()
        assert stored_again == 0

        rows = db.query(LeetCodeSubmission).filter(LeetCodeSubmission.student_id == st.id).all()
        assert len(rows) == 2
        by_slug = {r.title_slug: r for r in rows}
        assert by_slug["two-sum"].lang == "java"
        assert by_slug["two-sum"].runtime_display == "2 ms"
        assert by_slug["valid-anagram"].lang == "python3"
    finally:
        db.close()
