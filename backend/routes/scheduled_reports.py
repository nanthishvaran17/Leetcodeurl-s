from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from typing import List, Optional
from pydantic import BaseModel

from backend.database import get_db
from backend.security import require_security_access
from backend.services.schedule_service import (
    get_schedule_status,
    save_report_schedule,
    toggle_report_schedule,
    execute_scheduled_report_pipeline,
    get_execution_history,
    get_pending_approval_prompt,
    confirm_and_send_weekly_reports,
    dismiss_weekly_approval_prompt,
)
from backend.logger import logger

router = APIRouter(
    prefix="/api/system/schedule", 
    tags=["Scheduled Report Automation"],
    dependencies=[Depends(require_security_access(
        resource_name="Schedule Configuration",
        required_roles=["admin", "administrator", "super admin", "super_admin", "principal", "management"]
    ))]
)


class SaveScheduleSchema(BaseModel):
    report_name: Optional[str] = "Weekly Public LeetCode Report"
    day_of_week: str = "sunday"
    hour: int = 9
    minute: int = 50
    timezone: str = "Asia/Kolkata"
    recipients: List[str]
    is_enabled: bool = True


class ConfirmApprovalSchema(BaseModel):
    include_all_staff: bool = True
    selected_emails: Optional[List[str]] = None
    is_safe_test: bool = False
    test_recipient: Optional[str] = None


class ToggleScheduleSchema(BaseModel):
    is_enabled: bool


class TestRunSchema(BaseModel):
    test_recipient: Optional[str] = None


@router.get("")
def get_scheduled_report_status(db: Session = Depends(get_db)):
    """
    Returns authoritative schedule status, next run in Asia/Kolkata, scheduler state, and email service health.
    """
    try:
        return get_schedule_status(db)
    except Exception as e:
        logger.error(f"Error fetching schedule status: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("")
def save_scheduled_report_configuration(
    payload: SaveScheduleSchema,
    db: Session = Depends(get_db)
):
    """
    Saves and persists administrator schedule configuration and reconfigures APScheduler.
    """
    try:
        res = save_report_schedule(
            db=db,
            data=payload.model_dump(),
            admin_email="Administrator"
        )
        return res
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        logger.error(f"Error saving schedule: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/toggle")
def toggle_schedule_state(
    payload: ToggleScheduleSchema,
    db: Session = Depends(get_db)
):
    """
    Enables or disables scheduled report automation.
    """
    try:
        res = toggle_report_schedule(
            db=db,
            enable=payload.is_enabled,
            admin_email="Administrator"
        )
        return res
    except Exception as e:
        logger.error(f"Error toggling schedule: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/test-run")
async def run_safe_test_execution(
    payload: TestRunSchema,
    db: Session = Depends(get_db)
):
    """
    Runs a safe test execution (dry run / sandbox mode). Does not consume real Sunday idempotency key.
    """
    try:
        res = await execute_scheduled_report_pipeline(
            db=db,
            is_test_run=True,
            test_recipient=payload.test_recipient
        )
        return res
    except Exception as e:
        logger.error(f"Error executing test run: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/history")
def get_scheduled_report_history(
    limit: int = Query(15, ge=1, le=50),
    db: Session = Depends(get_db)
):
    """
    Returns recent chronological execution history logs with status and timestamps.
    """
    try:
        return get_execution_history(db=db, limit=limit)
    except Exception as e:
        logger.error(f"Error retrieving execution history: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/pending-approval")
async def get_pending_sunday_report_approval(
    force_prepare: bool = Query(False),
    db: Session = Depends(get_db),
):
    """
    Returns pending 09:50 AM Sunday weekly report confirmation payload for the Admin popup.
    """
    try:
        return await get_pending_approval_prompt(db=db, force_prepare=force_prepare)
    except Exception as e:
        logger.error(f"Error retrieving pending report approval: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/confirm-send")
async def confirm_and_send_sunday_reports(
    payload: ConfirmApprovalSchema,
    db: Session = Depends(get_db),
):
    """
    Explicit Admin confirmation trigger from the 09:50 AM popup.
    Dispatches department-wise Weekly Contest Excel workbooks to staff & department recipients.
    """
    try:
        return await confirm_and_send_weekly_reports(
            db=db,
            include_all_staff=payload.include_all_staff,
            selected_emails=payload.selected_emails,
            is_safe_test=payload.is_safe_test,
            test_recipient=payload.test_recipient,
            approved_by="Administrator",
        )
    except Exception as e:
        logger.error(f"Error confirming weekly report send: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/dismiss-approval")
def dismiss_sunday_report_approval(db: Session = Depends(get_db)):
    """Dismisses today's 09:50 AM confirmation popup without sending any emails."""
    try:
        return dismiss_weekly_approval_prompt(db=db, dismissed_by="Administrator")
    except Exception as e:
        logger.error(f"Error dismissing report approval: {e}")
        raise HTTPException(status_code=500, detail=str(e))
