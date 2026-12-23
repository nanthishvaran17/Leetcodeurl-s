"""
code_similarity.py — API routes for Weekly Contest Code Similarity & Plagiarism Audit.
"""

from __future__ import annotations

import re
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.models import Department, User
from backend.routes.auth import get_current_user
from backend.services.code_similarity_service import (
    analyze_session_code_similarity,
    resolve_code_similarity_scope,
    upsert_similarity_reviews,
)
from backend.exporters.code_similarity_exporter import (
    export_code_similarity_excel,
    export_code_similarity_pdf,
)

router = APIRouter(prefix="/code-similarity", tags=["Code Similarity Audit"])


class CodeReviewRequest(BaseModel):
    session_id: int
    q_idx: int
    student_ids: List[int]
    status: str = "QUESTION_RAISED"
    question_note: str = ""
    cluster_hash: Optional[str] = None
    similarity_pct: float = 100.0
    match_type: str = "EXACT_COPY"
    notify_student: bool = False


class SyncCodesRequest(BaseModel):
    session_id: int
    dept: Optional[str] = None
    year: Optional[str] = None
    force_refresh: bool = False


def _enforce_page_access(db: Session, current_user: User) -> dict:
    scope = resolve_code_similarity_scope(db, current_user)
    if not scope.get("page_allowed"):
        raise HTTPException(
            status_code=403,
            detail="Access denied: Code Similarity Audit is disabled for your role in Role Access Control.",
        )
    return scope


def _safe_filename_part(val: str, fallback: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", (val or "").strip()).strip("_")
    return cleaned or fallback


@router.get("/analysis")
def get_code_similarity_analysis(
    session_id: Optional[int] = Query(None),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    q_idx: Optional[int] = Query(None),
    match_type: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(None),
    min_similarity: float = Query(85.0, ge=70.0, le=100.0),
    only_repeated: bool = Query(True),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Returns RBAC-scoped code similarity clusters, stats, and contest sessions."""
    _enforce_page_access(db, current_user)
    return analyze_session_code_similarity(
        db=db,
        current_user=current_user,
        session_id=session_id,
        dept=dept,
        year=year,
        q_idx=q_idx,
        match_type=match_type,
        search=search,
        min_similarity=min_similarity,
        only_repeated=only_repeated,
    )


@router.post("/review")
def save_code_similarity_review(
    payload: CodeReviewRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Persists a faculty question/review status on matched student submission(s)."""
    _enforce_page_access(db, current_user)
    try:
        return upsert_similarity_reviews(
            db=db,
            current_user=current_user,
            session_id=payload.session_id,
            q_idx=payload.q_idx,
            student_ids=payload.student_ids,
            status=payload.status,
            question_note=payload.question_note,
            cluster_hash=payload.cluster_hash,
            similarity_pct=payload.similarity_pct,
            match_type=payload.match_type,
            notify_student=payload.notify_student,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/sync-codes")
def trigger_session_code_sync(
    payload: SyncCodesRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Fetches verbatim contest submission codes from LeetCode within caller's authorized scope."""
    scope = _enforce_page_access(db, current_user)
    if scope["scope_type"] == "SELF":
        raise HTTPException(status_code=403, detail="Students cannot trigger contest code sync.")

    target_dept = payload.dept if (payload.dept and payload.dept.upper() != "ALL") else None
    if scope["scope_type"] == "DEPARTMENT":
        auth_depts = scope.get("authorized_dept_codes") or []
        if not auth_depts:
            raise HTTPException(status_code=403, detail="No authorized department bound to HOD account.")
        if target_dept and target_dept.upper() not in [d.upper() for d in auth_depts]:
            raise HTTPException(status_code=403, detail="Requested department is outside your HOD scope.")
        target_dept = target_dept or auth_depts[0]

    target_year = payload.year if (payload.year and payload.year.upper() != "ALL") else None

    from backend.services.auto_code_sync_service import sync_contest_submission_codes_for_session

    res = sync_contest_submission_codes_for_session(
        session_id=int(payload.session_id),
        db=db,
        concurrency=10,
        force_refresh=bool(payload.force_refresh),
        target_dept=target_dept,
        target_year=target_year,
    )
    if res.get("status") == "error":
        raise HTTPException(status_code=404, detail=res.get("message", "Code sync failed"))
    return res


@router.get("/export/pdf")
def download_code_similarity_pdf(
    session_id: Optional[int] = Query(None),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    q_idx: Optional[int] = Query(None),
    match_type: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(None),
    min_similarity: float = Query(85.0, ge=70.0, le=100.0),
    only_repeated: bool = Query(True),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Downloads an official bordered institutional PDF with College Logo, Dept Name, and Page X of Y."""
    _enforce_page_access(db, current_user)
    analysis = analyze_session_code_similarity(
        db=db,
        current_user=current_user,
        session_id=session_id,
        dept=dept,
        year=year,
        q_idx=q_idx,
        match_type=match_type,
        search=search,
        min_similarity=min_similarity,
        only_repeated=only_repeated,
    )
    gen_by = getattr(current_user, "full_name", None) or current_user.username
    pdf_bytes = export_code_similarity_pdf(analysis, generated_by=gen_by)
    sess_lbl = _safe_filename_part((analysis.get("session") or {}).get("contest_name", ""), "Contest")
    dept_lbl = _safe_filename_part(dept or "ALL", "ALL")
    year_lbl = _safe_filename_part(year or "ALL", "ALL")
    fname = f"NEC_Code_Similarity_{sess_lbl}_{dept_lbl}_{year_lbl}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{fname}"',
            "Cache-Control": "no-store, no-cache, must-revalidate",
        },
    )


@router.get("/export/excel")
def download_code_similarity_excel(
    session_id: Optional[int] = Query(None),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    q_idx: Optional[int] = Query(None),
    match_type: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(None),
    min_similarity: float = Query(85.0, ge=70.0, le=100.0),
    only_repeated: bool = Query(True),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Downloads a two-sheet Excel workbook with cluster summary and student verbatim code evidence."""
    _enforce_page_access(db, current_user)
    analysis = analyze_session_code_similarity(
        db=db,
        current_user=current_user,
        session_id=session_id,
        dept=dept,
        year=year,
        q_idx=q_idx,
        match_type=match_type,
        search=search,
        min_similarity=min_similarity,
        only_repeated=only_repeated,
    )
    gen_by = getattr(current_user, "full_name", None) or current_user.username
    xlsx_bytes = export_code_similarity_excel(analysis, generated_by=gen_by)
    sess_lbl = _safe_filename_part((analysis.get("session") or {}).get("contest_name", ""), "Contest")
    dept_lbl = _safe_filename_part(dept or "ALL", "ALL")
    year_lbl = _safe_filename_part(year or "ALL", "ALL")
    fname = f"NEC_Code_Similarity_{sess_lbl}_{dept_lbl}_{year_lbl}.xlsx"
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{fname}"',
            "Cache-Control": "no-store, no-cache, must-revalidate",
        },
    )
