import pytest
from backend.database import SessionLocal
from backend.services.ai_knowledge_service import AIKnowledgeEngine

def test_ai_ambiguity_detection():
    """Verify ambiguous prompt 'top students' returns clarifying choices rather than guessing."""
    db = SessionLocal()
    try:
        res = AIKnowledgeEngine.answer_query(db, "top students")
        assert res["success"] is True
        assert res["confidence"] == "AMBIGUOUS"
        assert res["clarifyingOptions"] is not None
        assert len(res["clarifyingOptions"]) == 4
        assert "Contest Rating" in res["clarifyingOptions"]
    finally:
        db.close()

def test_ai_pdf_intent():
    """Verify 'make pdf' intent returns PDF generation result."""
    db = SessionLocal()
    try:
        res = AIKnowledgeEngine.answer_query(db, "make pdf report")
        assert res["success"] is True
        assert res["pdfAvailable"] is True
        assert "Institutional Intelligence PDF Report" in res["answer"]
    finally:
        db.close()

def test_ai_email_dispatch_intent():
    """Verify 'mail this report' intent triggers report email workflow."""
    db = SessionLocal()
    try:
        res = AIKnowledgeEngine.answer_query(db, "mail this report to admin")
        assert res["success"] is True
        assert "HOD Weekly Summary" in res["answer"] or "Dispatched" in res["answer"] or "Report" in res["answer"]
    finally:
        db.close()

def test_ai_greeting_briefing():
    """Verify greetings return conversational response and overview query returns structured institutional briefing."""
    db = SessionLocal()
    try:
        greet_res = AIKnowledgeEngine.answer_query(db, "hello")
        assert greet_res["success"] is True
        assert "hello" in greet_res["answer"].lower() or "help" in greet_res["answer"].lower()

        res = AIKnowledgeEngine.answer_query(db, "institutional overview")
        assert res["success"] is True
        assert res.get("answer")
        assert res.get("evidence") or res.get("why")
    finally:
        db.close()

