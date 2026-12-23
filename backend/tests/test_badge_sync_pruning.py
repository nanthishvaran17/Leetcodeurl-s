import datetime
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database import Base
from backend.models import Department, LeetCodeBadge, LeetCodeProfileStats, Student
from backend.services.badge_sync import sync_student_badges
from backend.services.live_sync_service import _process_single_student_sync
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
