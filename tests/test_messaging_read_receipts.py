from unittest.mock import patch
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.models import Base, Department, Message, Student, User
from backend.services.messaging_service import MessagingService


@pytest.fixture
def msg_db(monkeypatch):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    monkeypatch.setattr("backend.services.notification_service.SessionLocal", TestingSessionLocal)
    monkeypatch.setattr("backend.services.notification_service.FIREBASE_ADMIN_AVAILABLE", False)

    db = TestingSessionLocal()
    try:
        dept = Department(id=1, name="CSE(CS)", code="CSE(CS)")
        db.add(dept)
        admin = User(id=1, username="admin1", email="admin@nandha.edu.in", hashed_password="x", full_name="Nanthish", role="Admin", department_id=1, is_active=True)
        student = Student(id=10, reg_no="732224CC031", name="STUDENT ONE", username="stu1", email="stu1@nandha.edu.in", department_id=1, year_level="III Year", is_active=True)
        db.add_all([admin, student])
        db.commit()
        yield db, admin, student
    finally:
        db.close()


def test_double_tick_delivered_and_reply_read_receipt(msg_db):
    db, admin, student = msg_db
    ws_events = []

    with patch("backend.services.messaging_service.manager.send_to_users_sync", side_effect=lambda targets, payload: ws_events.append(payload)), \
         patch("backend.services.messaging_service.MessagingService._is_user_online", return_value=False), \
         patch("backend.services.messaging_service.MessagingService._is_receiver_viewing_conversation", return_value=False):

        # 1. Sender sends 2 messages while receiver is offline -> SENT (single tick)
        m1 = MessagingService.send_message(db, admin, student.reg_no, "hi")
        m2 = MessagingService.send_message(db, admin, student.reg_no, "i am nanthish")
        assert m1.status == "SENT" and m2.status == "SENT"

        # 2. Receiver fetches messages -> marks DELIVERED + emits MESSAGE_STATUS_UPDATE
        fetched = MessagingService.get_messages(db, student, m1.conversation_id)
        assert len(fetched) == 2
        assert all(m["status"] == "DELIVERED" for m in fetched)
        deliv_evts = [e for e in ws_events if e.get("type") == "MESSAGE_STATUS_UPDATE" and e.get("status") == "DELIVERED"]
        assert len(deliv_evts) == 1
        assert set(deliv_evts[0]["messageIds"]) == {m1.message_id, m2.message_id}

        # 3. Receiver replies "Hello" -> automatically marks Sender's m1 & m2 as READ (blue double tick)
        reply = MessagingService.send_message(db, student, "STAFF_1", "Hello")
        assert reply.status == "SENT"
        db.refresh(m1)
        db.refresh(m2)
        assert m1.status == "READ"
        assert m2.status == "READ"
        assert m1.read_at is not None

        read_evts = [e for e in ws_events if e.get("type") == "MESSAGE_STATUS_UPDATE" and e.get("status") == "READ"]
        assert len(read_evts) == 1
        assert set(read_evts[0]["messageIds"]) == {m1.message_id, m2.message_id}


def test_active_viewer_marks_new_message_read_immediately(msg_db):
    db, admin, student = msg_db
    ws_events = []

    with patch("backend.services.messaging_service.manager.send_to_users_sync", side_effect=lambda targets, payload: ws_events.append(payload)), \
         patch("backend.services.messaging_service.MessagingService._is_user_online", return_value=True), \
         patch("backend.services.messaging_service.MessagingService._is_receiver_viewing_conversation", return_value=True):

        m = MessagingService.send_message(db, admin, student.reg_no, "Live open chat message")
        assert m.status == "READ"
        assert m.read_at is not None
        assert m.delivered_at is not None
        read_evts = [e for e in ws_events if e.get("type") == "MESSAGE_STATUS_UPDATE" and e.get("status") == "READ"]
        assert len(read_evts) == 1
        assert m.message_id in read_evts[0]["messageIds"]
