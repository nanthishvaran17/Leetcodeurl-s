import datetime as dt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.models import (
    Department,
    FacultyActionQueueItem,
    FacultyStudentAssignment,
    LeetCodeProfileStats,
    Student,
    User,
)
from backend.services.faculty_action_engine import (
    detect_and_sync_faculty_signals,
    get_action_timeline,
    get_faculty_actions_list,
    get_faculty_kpis,
    update_faculty_action_details,
)


@pytest.fixture
def action_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    db = Session()

    dept = Department(name="Cyber Security", code="CSE(CS)")
    db.add(dept)
    db.commit()
    db.refresh(dept)

    faculty = User(
        username="mentor_one",
        full_name="Dr. Mentor One",
        email="mentor1@nandhaengg.org",
        hashed_password="x",
        role="Staff",
        department_id=dept.id,
        is_active=True,
    )
    db.add(faculty)
    db.commit()
    db.refresh(faculty)

    # Student 1: 0 solved -> Critical (95)
    s1 = Student(
        reg_no="732224CC001",
        name="Alpha Student",
        department_id=dept.id,
        year_level="III",
        is_active=True,
    )
    # Student 2: 5 solved -> High (75)
    s2 = Student(
        reg_no="732224CC002",
        name="Beta Student",
        department_id=dept.id,
        year_level="III",
        is_active=True,
    )
    # Student 3: 15 solved -> Medium (50)
    s3 = Student(
        reg_no="732225CC003",
        name="Gamma Student",
        department_id=dept.id,
        year_level="II",
        is_active=True,
    )
    # Student 4: 40 solved -> Auto-resolved if previously open
    s4 = Student(
        reg_no="732224CC004",
        name="Delta Student",
        department_id=dept.id,
        year_level="III",
        is_active=True,
    )
    db.add_all([s1, s2, s3, s4])
    db.commit()
    for s in (s1, s2, s3, s4):
        db.refresh(s)

    db.add_all([
        LeetCodeProfileStats(student_id=s1.id, total_solved=0, max_streak=0),
        LeetCodeProfileStats(student_id=s2.id, total_solved=5, max_streak=2),
        LeetCodeProfileStats(student_id=s3.id, total_solved=15, max_streak=4),
        LeetCodeProfileStats(student_id=s4.id, total_solved=40, max_streak=10),
        FacultyStudentAssignment(student_id=s1.id, faculty_id=faculty.id, is_active=True),
        FacultyStudentAssignment(student_id=s2.id, faculty_id=faculty.id, is_active=True),
        # Pre-existing open item for s4 so signal sync resolves it
        FacultyActionQueueItem(
            student_id=s4.id,
            priority="High",
            priority_score=75,
            signal_type="PERFORMANCE_DROP",
            contest_id="live",
            reason="Low solves",
            recommended_action="Mentor",
            status="Pending",
        ),
    ])
    db.commit()

    yield db, dept, faculty, (s1, s2, s3, s4)
    db.close()


def test_signal_detection_kpis_filtering_and_timeline(action_db):
    db, dept, faculty, (s1, s2, s3, s4) = action_db

    res = detect_and_sync_faculty_signals(db)
    assert res["status"] == "success"
    assert res["created"] == 3
    assert res["resolved"] == 1

    # Add overdue follow-up & In Progress/Monitoring status
    item_s1 = db.query(FacultyActionQueueItem).filter(FacultyActionQueueItem.student_id == s1.id).first()
    item_s2 = db.query(FacultyActionQueueItem).filter(FacultyActionQueueItem.student_id == s2.id).first()
    yesterday = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=2)

    update_faculty_action_details(
        db,
        item_id=item_s1.id,
        status="In Progress",
        follow_up_date=yesterday,
        user_name="Dr. Mentor One",
    )
    update_faculty_action_details(
        db,
        item_id=item_s2.id,
        status="Monitoring",
        user_name="Dr. Mentor One",
    )

    kpis = get_faculty_kpis(db, department_id=dept.id)
    assert kpis["critical_count"] == 1
    assert kpis["high_count"] == 1
    assert kpis["medium_count"] == 1
    assert kpis["in_progress_count"] == 1
    assert kpis["monitoring_count"] == 1
    assert kpis["resolved_count"] == 1
    assert kpis["overdue_count"] == 1
    assert kpis["total_actions"] == 4
    assert "Dr. Mentor One" in kpis["staff_options"]

    # Year normalization: "III Year" must match DB "III"
    yr_list = get_faculty_actions_list(db, year_level="III Year")
    assert yr_list["filtered_count"] == 3  # s1, s2, s4

    # Comma-separated status filter for Active Mentoring (In Progress + Monitoring)
    active_list = get_faculty_actions_list(db, status="In Progress,Monitoring")
    assert active_list["filtered_count"] == 2

    # Server-side assigned_faculty filter
    fac_list = get_faculty_actions_list(db, assigned_faculty="Dr. Mentor One")
    assert fac_list["filtered_count"] == 2

    # Sorting by student_name asc
    sorted_list = get_faculty_actions_list(db, sort_by="student_name", sort_dir="asc")
    names = [it["student_name"] for it in sorted_list["items"]]
    assert names == sorted(names)

    # Timeline returns both created_at and timestamp
    timeline = get_action_timeline(db, item_s1.id)
    assert len(timeline) == 1
    assert timeline[0]["user_name"] == "Dr. Mentor One"
    assert timeline[0]["timestamp"] == timeline[0]["created_at"] != ""

    # Faculty ID scoping isolates to s1 and s2
    scoped_kpis = get_faculty_kpis(db, faculty_id=faculty.id)
    assert scoped_kpis["total_actions"] == 2


def test_faculty_action_routes_and_isolation(action_db, monkeypatch):
    db, dept, faculty, (s1, s2, s3, s4) = action_db
    detect_and_sync_faculty_signals(db)

    admin = User(
        username="admin_user",
        full_name="Chief Admin",
        email="admin@nandhaengg.org",
        hashed_password="x",
        role="admin",
        department_id=dept.id,
        is_active=True,
    )
    db.add(admin)
    db.commit()
    db.refresh(admin)

    current_actor = {"user": faculty}
    app.dependency_overrides[get_db] = lambda: db
    monkeypatch.setattr("backend.security.extract_current_user_optional", lambda req, _db: current_actor["user"])

    try:
        client = TestClient(app)

        # Staff sees only assigned students (s1, s2)
        res = client.get("/api/intelligence/faculty/actions/kpis")
        assert res.status_code == 200
        assert res.json()["total_actions"] == 2

        list_res = client.get("/api/intelligence/faculty/actions", params={"sort_by": "student_name", "sort_dir": "asc"})
        assert list_res.status_code == 200
        assert list_res.json()["filtered_count"] == 2

        # Staff updating an unassigned student's action item (s3) must be forbidden (403)
        item_s3 = db.query(FacultyActionQueueItem).filter(FacultyActionQueueItem.student_id == s3.id).first()
        forbidden = client.put(
            f"/api/intelligence/faculty/actions/{item_s3.id}",
            json={"status": "In Progress", "follow_up_date": "", "updated_by_name": "Dr. Mentor One"},
        )
        assert forbidden.status_code == 403

        # Staff updating own student's item (s1) with empty date string and updated_by_name succeeds
        item_s1 = db.query(FacultyActionQueueItem).filter(FacultyActionQueueItem.student_id == s1.id).first()
        ok_put = client.put(
            f"/api/intelligence/faculty/actions/{item_s1.id}",
            json={"status": "In Progress", "follow_up_date": "", "next_review_date": "", "updated_by_name": "Dr. Mentor One"},
        )
        assert ok_put.status_code == 200

        tl = client.get(f"/api/intelligence/faculty/actions/{item_s1.id}/timeline")
        assert tl.status_code == 200
        events = tl.json()["timeline"]
        assert len(events) >= 1
        assert events[-1]["user_name"] == "Dr. Mentor One"

        # Admin sees all 4 actions and open_only excludes resolved s4
        current_actor["user"] = admin
        all_res = client.get("/api/intelligence/faculty/actions")
        assert all_res.status_code == 200
        assert all_res.json()["total_count"] == 4

        open_high = client.get("/api/intelligence/faculty/actions", params={"priority": "High", "open_only": True})
        assert open_high.status_code == 200
        assert open_high.json()["filtered_count"] == 1
    finally:
        app.dependency_overrides.clear()
