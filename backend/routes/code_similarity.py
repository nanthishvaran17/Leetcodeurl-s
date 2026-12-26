"""
code_similarity.py — API routes for Weekly Contest Code Similarity & Plagiarism Audit.
"""

from __future__ import annotations

import re
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.models import Department, Student, User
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


def _resolve_generated_by(db: Session, current_user: User) -> str:
    """Resolve authoritative full name & role of the currently logged-in user."""
    user_obj = current_user
    uid = getattr(current_user, "id", None)
    if uid:
        db_user = db.query(User).filter(User.id == uid).first()
        if db_user:
            user_obj = db_user

    full_name = (getattr(user_obj, "full_name", None) or "").strip()
    if not full_name and uid and str(getattr(user_obj, "role", "")).strip().lower() == "student":
        st = db.query(Student).filter(Student.id == uid).first()
        if st and st.name:
            full_name = st.name.strip()
    if not full_name:
        raw_uname = (getattr(user_obj, "username", None) or getattr(user_obj, "email", "") or "").strip()
        if "@" in raw_uname:
            raw_uname = raw_uname.split("@", 1)[0]
        full_name = raw_uname or "Authorized User"

    role_label = (getattr(current_user, "override_role", None) or getattr(user_obj, "role", None) or "").strip()
    return f"{full_name} ({role_label})" if role_label else full_name


@router.get("/analysis")
def get_code_similarity_analysis(
    session_id: Optional[int] = Query(None),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    q_idx: Optional[int] = Query(None),
    match_type: Optional[str] = Query("ALL"),
    lang: Optional[str] = Query("ALL"),
    review_filter: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(None),
    min_similarity: float = Query(80.0, ge=70.0, le=100.0),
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
        lang=lang,
        review_filter=review_filter,
        search=search,
        min_similarity=min_similarity,
        only_repeated=only_repeated,
    )


@router.post("/review")
def save_code_similarity_review(
    payload: CodeReviewRequest,
    background_tasks: BackgroundTasks,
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
            background_tasks=background_tasks,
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
    lang: Optional[str] = Query("ALL"),
    review_filter: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(None),
    min_similarity: float = Query(80.0, ge=70.0, le=100.0),
    only_repeated: bool = Query(True),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Downloads an official bordered institutional PDF with College Logo, Dept Name, and Page X of Y."""
    import json as _ujson
    from backend.services.authorization_service import is_user_global_admin, resolve_canonical_cache_scope
    from backend.services.pregenerated_report_service import get_or_build_report_bytes_singleflight

    _enforce_page_access(db, current_user)
    gen_by = _resolve_generated_by(db, current_user)
    scope_id = "global_admin" if is_user_global_admin(current_user) else f"{resolve_canonical_cache_scope(db, current_user)}_{getattr(current_user, 'role', '')}"
    sf_key = (
        f"csim:pdf:{scope_id}:{session_id}:{dept}:{year}:{q_idx}:{match_type}:{lang}:"
        f"{review_filter}:{(search or '').strip().lower()}:{min_similarity}:{only_repeated}:{gen_by}"
    )

    def _build_csim_pdf() -> bytes:
        analysis = analyze_session_code_similarity(
            db=db,
            current_user=current_user,
            session_id=session_id,
            dept=dept,
            year=year,
            q_idx=q_idx,
            match_type=match_type,
            lang=lang,
            review_filter=review_filter,
            search=search,
            min_similarity=min_similarity,
            only_repeated=only_repeated,
        )
        pdf_b = export_code_similarity_pdf(analysis, generated_by=gen_by)
        sess_lbl = _safe_filename_part((analysis.get("session") or {}).get("contest_name", ""), "Contest")
        dept_lbl = _safe_filename_part(dept or "ALL", "ALL")
        year_lbl = _safe_filename_part(year or "ALL", "ALL")
        fn = f"NEC_Code_Similarity_{sess_lbl}_{dept_lbl}_{year_lbl}.pdf"
        return _ujson.dumps({"fn": fn}).encode("utf-8") + b"\x00\x00" + pdf_b

    packed = get_or_build_report_bytes_singleflight(sf_key, _build_csim_pdf, ttl_seconds=120)
    sep_idx = packed.find(b"\x00\x00")
    meta = _ujson.loads(packed[:sep_idx].decode("utf-8"))
    pdf_bytes = packed[sep_idx + 2:]
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{meta["fn"]}"',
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
    lang: Optional[str] = Query("ALL"),
    review_filter: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(None),
    min_similarity: float = Query(80.0, ge=70.0, le=100.0),
    only_repeated: bool = Query(True),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Downloads a categorized Excel workbook with 90-100%, 80-90%, and verbatim evidence sheets."""
    import json as _ujson
    from backend.services.authorization_service import is_user_global_admin, resolve_canonical_cache_scope
    from backend.services.pregenerated_report_service import get_or_build_report_bytes_singleflight

    _enforce_page_access(db, current_user)
    gen_by = _resolve_generated_by(db, current_user)
    scope_id = "global_admin" if is_user_global_admin(current_user) else f"{resolve_canonical_cache_scope(db, current_user)}_{getattr(current_user, 'role', '')}"
    sf_key = (
        f"csim:xlsx:{scope_id}:{session_id}:{dept}:{year}:{q_idx}:{match_type}:{lang}:"
        f"{review_filter}:{(search or '').strip().lower()}:{min_similarity}:{only_repeated}:{gen_by}"
    )

    def _build_csim_xlsx() -> bytes:
        analysis = analyze_session_code_similarity(
            db=db,
            current_user=current_user,
            session_id=session_id,
            dept=dept,
            year=year,
            q_idx=q_idx,
            match_type=match_type,
            lang=lang,
            review_filter=review_filter,
            search=search,
            min_similarity=min_similarity,
            only_repeated=only_repeated,
        )
        xlsx_b = export_code_similarity_excel(analysis, generated_by=gen_by)
        sess_lbl = _safe_filename_part((analysis.get("session") or {}).get("contest_name", ""), "Contest")
        dept_lbl = _safe_filename_part(dept or "ALL", "ALL")
        year_lbl = _safe_filename_part(year or "ALL", "ALL")
        fn = f"NEC_Code_Similarity_{sess_lbl}_{dept_lbl}_{year_lbl}.xlsx"
        return _ujson.dumps({"fn": fn}).encode("utf-8") + b"\x00\x00" + xlsx_b

    packed = get_or_build_report_bytes_singleflight(sf_key, _build_csim_xlsx, ttl_seconds=120)
    sep_idx = packed.find(b"\x00\x00")
    meta = _ujson.loads(packed[:sep_idx].decode("utf-8"))
    xlsx_bytes = packed[sep_idx + 2:]
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{meta["fn"]}"',
            "Cache-Control": "no-store, no-cache, must-revalidate",
        },
    )
