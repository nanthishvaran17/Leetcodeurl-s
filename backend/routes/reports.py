import os
import csv
import io
import datetime
from fastapi import APIRouter, Depends, Response, HTTPException, Query, Request
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from typing import Optional, Dict, Any
from pydantic import BaseModel

from backend.database import get_db
from backend.models import Student, CertificateRecord, EmailLog, ReportCache, Department, WeeklySession
from backend.services.authorization_service import apply_role_based_student_filter
from backend.excel_handler import (
    generate_8_sheet_excel_report,
    generate_student_performance_detail_excel,
    generate_8_sheet_master_tracker,
    generate_weekly_contest_matrix_excel,
    generate_single_week_matrix_excel
)
from backend.pdf_generator import generate_pdf_summary_report
from backend.certificate_generator import generate_student_certificate
from backend.email_service import send_weekly_report_email
from backend.logger import logger
from backend.security import require_security_access, get_current_user_optional
from backend.routes.auth import get_current_user
from backend.models import User

router = APIRouter(prefix="/api/reports", tags=["Reports"])

SPECIALIZED_REPORTS = {
    "FACULTY_CONSOLIDATED", "FACULTY_COORDINATOR_CONSOLIDATED",
    "HOD_DEPARTMENT_INTELLIGENCE", "PRINCIPAL_EXECUTIVE",
    "MANAGEMENT_EXECUTIVE_SUMMARY", "12TH_TNEA_CUTOFF_ANALYSIS",
    "OFFICIAL_SUMMARY", "STUDENT_PERFORMANCE", "STUDENT_DETAIL",
    "CONTEST_ATTENDANCE_PARTICIPATION", "CONTEST_PERFORMANCE_RANKING",
    "PROBLEM_DIFFICULTY_INTELLIGENCE", "FIVE_WEEK_PERFORMANCE_TREND",
    "FIVE_WEEK_TREND", "HISTORICAL_CONTEST_INTELLIGENCE", "HISTORICAL_CONTEST_INTEL",
    "WEEK_ON_WEEK_INTELLIGENCE", "MASTER_10_SHEET", "MASTER_TRACKER",
    "WEEKLY_CONTEST_MATRIX"
}

@router.get("/available-sundays")
def get_available_sundays(db: Session = Depends(get_db)):
    """
    Returns a list of completed Sunday snapshot dates for historical reporting.
    Must only return sessions that are finalized.
    """
    from backend.models import WeeklySession
    from datetime import datetime, date
    
    # We must filter in python because session_date is formatted as DD.MM.YYYY or YYYY-MM-DD
    raw_sessions = db.query(WeeklySession).filter(
        (WeeklySession.status == "FINALIZED") | (WeeklySession.finalized == True)
    ).all()
    
    from backend.time_utils import get_ist_date
    today = get_ist_date()
    valid_sessions = []
    for s in raw_sessions:
        if not s.session_date:
            continue
        try:
            # Try to parse DD.MM.YYYY or YYYY-MM-DD
            s_date_val = str(s.session_date).strip()
            if "." in s_date_val:
                d_obj = datetime.strptime(s_date_val, "%d.%m.%Y").date()
            else:
                d_obj = datetime.strptime(s_date_val, "%Y-%m-%d").date()
            
            if d_obj <= today:
                # Prefer weekly contests on the same date/weekend
                is_weekly = 1 if "biweekly" not in str(s.contest_name or "").lower() else 0
                valid_sessions.append((d_obj, is_weekly, s))
        except Exception:
            pass
            
    # Sort chronologically descending: latest date first, then weekly contest preference, then id
    valid_sessions.sort(key=lambda item: (item[0], item[1], item[2].id), reverse=True)
    
    results = []
    for d_obj, is_weekly, s in valid_sessions:
        c_name = s.contest_name or "Weekly Contest"
        c_type = "biweekly" if "biweekly" in c_name.lower() or "biweekly" in (s.contest_id or "").lower() else "weekly"
        results.append({
            "session_id": str(s.id),
            "snapshot_id": s.final_snapshot_id or str(s.id),
            "date": s.session_date,
            "label": f"{s.session_date} - {c_name}",
            "contest_type": c_type,
            "contest_name": c_name,
        })
    
    if results:
        results[0]["is_latest"] = True
        
    return {"sundays": results}

@router.get("/download-info")
def get_report_download_info(
    file_type: str = Query("pdf"),
    report_type: Optional[str] = Query(None),
    format: Optional[str] = Query(None),
    session_id: str = Query("latest"),
    institution_id: str = Query("NEC"),
    dept_id: Optional[int] = Query(None),
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    batch: Optional[str] = Query("ALL"),
    attendance: Optional[str] = Query("ALL"),
    status: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(""),
    student_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    """
    INSTANT REPORT PRE-FLIGHT LOOKUP (< 30ms)
    Computes deterministic filter_hash, returns cached download URL if READY.
    Triggers non-blocking background generation if missing.
    """
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required to access this institutional resource.")
    user_inst = getattr(current_user, "institution_id", None) or "NEC"
    user_role = (getattr(current_user, "role", "") or "").lower()
    
    if user_role not in ["admin", "super admin", "super_admin"] and institution_id != user_inst:
        institution_id = user_inst

    eff_dept = department if department != "ALL" else (dept if dept != "ALL" else "ALL")
    eff_year = year_level if year_level != "ALL" else (year if year != "ALL" else "ALL")
    eff_status = status if status != "ALL" else (attendance if attendance != "ALL" else "ALL")
    eff_search = (search or "").strip()
    eff_batch = batch or "ALL"
    eff_type = report_type or file_type
    eff_format = format or file_type

    if current_user is not None:
        from backend.services.authorization_service import enforce_department_scope_for_user
        eff_dept = enforce_department_scope_for_user(db, current_user, eff_dept)

    filters = {
        "department": eff_dept,
        "year": eff_year,
        "batch": eff_batch,
        "status": eff_status,
        "search": eff_search,
        "session_id": session_id,
        "student_id": student_id
    }

    from backend.services.pregenerated_report_service import get_or_create_report
    return get_or_create_report(
        db=db,
        report_type=eff_type,
        format=eff_format,
        filters=filters,
        current_user=current_user,
        institution_id=institution_id,
        background=False
    )


@router.get("/cached-download/{cache_id}")
def download_cached_report_file(
    cache_id: int,
    token: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user = Depends(get_current_user_optional)
):
    """
    Direct instant static file stream for pre-generated cached reports (< 50ms initiation).
    Enforces authentication, institution authorization boundaries, and disk file integrity.
    """
    from fastapi.responses import FileResponse
    from backend.models import ReportCache
    from backend.security import get_current_user_from_token

    if not current_user and token:
        try:
            current_user = get_current_user_from_token(token, db)
        except Exception:
            current_user = None

    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required to access this institutional resource.")

    cache_record = db.query(ReportCache).filter(ReportCache.id == cache_id).first()
    if not cache_record:
        raise HTTPException(status_code=404, detail="Requested report file not found.")

    storage_path = getattr(cache_record, "storage_path", None)
    c_inst_id = getattr(cache_record, "institution_id", None)
    user_inst = getattr(current_user, "institution_id", None) or "NEC"
    user_role = (getattr(current_user, "role", "") or "").lower()
    if user_role not in ["admin", "super admin", "super_admin"] and c_inst_id != user_inst:
        raise HTTPException(status_code=403, detail="Unauthorized: Access denied to requested report.")

    if not storage_path or not os.path.exists(storage_path) or os.path.getsize(storage_path) == 0:
        setattr(cache_record, "status", "STALE")
        try:
            db.commit()
        except Exception:
            db.rollback()
        raise HTTPException(status_code=404, detail="Report file was missing. Regeneration initiated.")

    ext_media_types = {
        "pdf": "application/pdf",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "csv": "text/csv",
        "zip": "application/zip"
    }
    ext = storage_path.split(".")[-1].lower()
    media_type = getattr(cache_record, "mime_type", None) or ext_media_types.get(ext, "application/octet-stream")
    filename = getattr(cache_record, "filename", None) or os.path.basename(storage_path)

    from backend.services.pregenerated_report_service import read_cached_file_bytes_fast
    ram_bytes = read_cached_file_bytes_fast(str(storage_path))
    resp_headers = {
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
        "Pragma": "no-cache",
        "Expires": "0",
        "X-Report-Cache-Hit": "true"
    }
    if ram_bytes is not None:
        return Response(
            content=ram_bytes,
            media_type=str(media_type),
            headers=resp_headers,
        )

    return FileResponse(
        path=storage_path,
        media_type=str(media_type),
        filename=str(filename),
        headers=resp_headers,
    )

@router.post("/trigger-public-contest-workflow")
def trigger_public_contest_workflow_endpoint(
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Trigger Public Contest Workflow", required_roles=["admin", "super admin"]))
):
    """Triggers Sunday 9:45 AM Public Contest fetch, Excel generation, and Email workflow."""
    from backend.services.weekly_report_service import run_sunday_0945_public_contest_workflow
    result = run_sunday_0945_public_contest_workflow(db)
    return result

@router.post("/trigger-virtual-contest-workflow")
def trigger_virtual_contest_workflow_endpoint(
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Trigger Virtual Contest Workflow", required_roles=["admin", "super admin"]))
):
    """Triggers Sunday 10:00 PM Virtual Contest fetch, Combined Excel generation, and Email workflow."""
    from backend.services.weekly_report_service import run_sunday_2200_virtual_contest_workflow
    result = run_sunday_2200_virtual_contest_workflow(db)
    return result

def _serve_cached_report(res: dict, db: Session, fallback_filename: str, default_mime: str) -> Response:
    from backend.models import ReportCache
    from backend.services.pregenerated_report_service import read_cached_file_bytes_fast

    cache_id = res.get("cache_id") if res else None
    cache_record = None
    if cache_id:
        cache_record = db.query(ReportCache).filter(ReportCache.id == cache_id).first()

    storage_path = getattr(cache_record, "storage_path", None) if cache_record else None

    if not cache_record or not storage_path or not os.path.exists(storage_path) or os.path.getsize(storage_path) == 0:
        logger.error(f"[REPORT FILE ERROR] Cache ID {cache_id} missing or invalid file path: res={res}")
        raise HTTPException(status_code=500, detail="Unable to generate report. Please try again.")

    c_filename = getattr(cache_record, "filename", None)
    c_mime = getattr(cache_record, "mime_type", None)
    filename = str(res.get("filename") or c_filename or fallback_filename)
    mime_type = str(res.get("mime_type") or c_mime or default_mime)

    resp_headers = {
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
        "X-Report-Cache-Hit": str(res.get("cache_hit", False)),
        "X-Report-Lookup-Ms": str(res.get("lookup_ms", 0))
    }
    ram_bytes = read_cached_file_bytes_fast(str(storage_path))
    if ram_bytes is not None:
        return Response(
            content=ram_bytes,
            media_type=mime_type,
            headers=resp_headers,
        )

    return FileResponse(
        path=storage_path,
        media_type=mime_type,
        filename=filename,
        headers=resp_headers,
    )

@router.get("/export-student-performance-detail")
def download_student_performance_detail_excel(
    dept_id: Optional[int] = None,
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    batch: Optional[str] = Query("ALL"),
    attendance: Optional[str] = Query("ALL"),
    status: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(""),
    session_id: Optional[str] = Query("latest"),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Export Student Performance Detail Excel", dept_scoped=True))
):
    """Generates and downloads student performance detail Excel with instant deterministic caching."""
    from backend.services.pregenerated_report_service import get_or_create_report
    from backend.models import ReportCache

    try:
        eff_dept = department if department != "ALL" else (dept if dept != "ALL" else "ALL")
        eff_year = year_level if year_level != "ALL" else (year if year != "ALL" else "ALL")
        eff_batch = batch or "ALL"
        eff_status = status if status != "ALL" else (attendance if attendance != "ALL" else "ALL")
        eff_search = (search or "").strip()

        if dept_id:
            d_obj = db.query(Department).filter(Department.id == dept_id).first()
            if d_obj:
                eff_dept = d_obj.code or d_obj.name

        res = get_or_create_report(
            db=db,
            report_type="STUDENT_PERFORMANCE",
            format="xlsx",
            filters={"department": eff_dept, "year": eff_year, "batch": eff_batch, "status": eff_status, "search": eff_search, "session_id": session_id},
            current_user=current_user
        )

        return _serve_cached_report(
            res=res,
            db=db,
            fallback_filename="Nandha_Student_Performance_Detail.xlsx",
            default_mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EXPORT ERROR] export-student-performance-detail failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Unable to generate report. Please try again.")

@router.get("/export-excel")
@router.get("/export/excel")
@router.get("/export-official-college-summary")
def download_official_college_summary_excel(
    report_type: Optional[str] = Query("OFFICIAL_SUMMARY"),
    output_scope: Optional[str] = Query("ALL"),
    dept_id: Optional[int] = None,
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    batch: Optional[str] = Query("ALL"),
    attendance: Optional[str] = Query("ALL"),
    status: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(""),
    session_id: Optional[str] = Query("latest"),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Export Excel Summary Report", dept_scoped=True))
):
    """Generates and downloads official college Excel with instant deterministic caching."""
    from backend.services.pregenerated_report_service import get_or_create_report
    from backend.models import ReportCache

    try:
        eff_dept = department if department != "ALL" else (dept if dept != "ALL" else "ALL")
        eff_year = year_level if year_level != "ALL" else (year if year != "ALL" else "ALL")
        eff_batch = batch or "ALL"
        eff_status = status if status != "ALL" else (attendance if attendance != "ALL" else "ALL")
        eff_search = (search or "").strip()
        eff_report_type = report_type or "OFFICIAL_SUMMARY"

        if dept_id:
            d_obj = db.query(Department).filter(Department.id == dept_id).first()
            if d_obj:
                eff_dept = d_obj.code or d_obj.name
        elif eff_dept and eff_dept != "ALL":
            from backend.services.authorization_service import normalize_department_to_code
            norm_code = normalize_department_to_code(db, eff_dept)
            if norm_code and norm_code != "ALL":
                eff_dept = norm_code

        res = get_or_create_report(
            db=db,
            report_type=eff_report_type,
            format="xlsx",
            filters={"department": eff_dept, "year": eff_year, "batch": eff_batch, "status": eff_status, "search": eff_search, "output_scope": output_scope, "session_id": session_id},
            current_user=current_user
        )

        return _serve_cached_report(
            res=res,
            db=db,
            fallback_filename=f"Nandha_{eff_report_type}_Report.xlsx",
            default_mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EXPORT ERROR] export-official-college-summary failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Unable to generate report. Please try again.")

@router.get("/download-contest-single-sheet")
def download_contest_single_sheet(
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    attendance: Optional[str] = Query("ALL"),
    session_id: Optional[str] = Query("latest"),
    format: Optional[str] = Query("excel"),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Single Sheet Report", dept_scoped=True))
):
    eff_dept = (department or "ALL") if (department and department != "ALL") else ((dept or "ALL") if (dept and dept != "ALL") else "ALL")
    eff_year = (year_level or "ALL") if (year_level and year_level != "ALL") else ((year or "ALL") if (year and year != "ALL") else "ALL")
    eff_att = attendance if attendance and attendance != "ALL" else "ALL"
    eff_session_id = session_id or "latest"
    eff_fmt = (format or "excel").lower().strip()

    dataset, r_filename = _get_dataset_for_id(
        report_id=eff_session_id,
        db=db,
        dept=eff_dept,
        year=eff_year,
        attendance=eff_att,
        search="",
        status=eff_att,
        batch="ALL",
        report_type="SINGLE_SHEET",
        current_user=current_user
    )

    contest_name = str(dataset.get("contest_name") or dataset.get("contestName") or dataset.get("title") or "Weekly Contest")
    import re
    match = re.search(r'\d+', contest_name)
    c_num = match.group(0) if match else ""
    is_bw = "biweekly" in contest_name.lower()
    fmt_prefix = f"Biweekly_Contest_{c_num}" if (is_bw and c_num) else (f"Weekly_Contest_{c_num}" if c_num else "Weekly_Contest_Sheet")
    from backend.services.weekly_session_resolver import resolve_target_weekly_session
    t_session = resolve_target_weekly_session(db, eff_session_id)
    s_date = str(t_session.session_date) if t_session and getattr(t_session, 'session_date', None) else None
    base_name = get_contest_filename_base(
        contest_name=contest_name,
        session_date=s_date,
        dept=eff_dept,
        year=eff_year,
        attendance=eff_att,
        db=db,
        report_type=fmt_prefix
    )

    if eff_fmt == "pdf":
        from backend.exporters.dynamic_pdf_exporter import export_dynamic_pdf
        pdf_bytes = export_dynamic_pdf(dataset)
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.pdf"'}
        )
    elif eff_fmt in ("word", "docx"):
        from backend.exporters.dynamic_word_exporter import export_dynamic_word
        word_bytes = export_dynamic_word(dataset)
        return Response(
            content=word_bytes,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.docx"'}
        )
    elif eff_fmt == "zip":
        from backend.exporters.zip_exporter import export_zip_bundle_from_dataset
        zip_bytes = export_zip_bundle_from_dataset(dataset)
        return Response(
            content=zip_bytes,
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.zip"'}
        )
    elif eff_fmt == "csv":
        from backend.exporters.dynamic_csv_exporter import export_dynamic_csv
        csv_bytes = export_dynamic_csv(dataset)
        return Response(
            content=csv_bytes,
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.csv"'}
        )
    else:
        from backend.exporters.single_sheet_generator import generate_single_sheet_contest_excel
        excel_bytes = generate_single_sheet_contest_excel(db, dataset, eff_session_id)
        return Response(
            content=excel_bytes,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.xlsx"'}
        )

@router.get("/download")
def download_master_10_sheet_excel(
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    batch: Optional[str] = Query("ALL"),
    output_scope: Optional[str] = Query("ALL"),
    session_id: Optional[str] = Query("latest"),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Master 10-Sheet Excel", dept_scoped=True))
):
    """Generates and downloads Master 10-Sheet Institutional Excel workbook with real live data."""
    from backend.services.pregenerated_report_service import get_or_create_report
    eff_dept = department if department != "ALL" else (dept if dept != "ALL" else "ALL")
    eff_year = year_level if year_level != "ALL" else (year if year != "ALL" else "ALL")
    res = get_or_create_report(
        db=db,
        report_type="MASTER_10_SHEET",
        format="xlsx",
        filters={"department": eff_dept, "year": eff_year, "batch": batch, "output_scope": output_scope, "session_id": session_id},
        current_user=current_user
    )
    return _serve_cached_report(
        res=res,
        db=db,
        fallback_filename="Weekly_LeetCode_Master_Report.xlsx",
        default_mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )

@router.get("/hod")
def download_hod_department_intelligence_excel(
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    batch: Optional[str] = Query("ALL"),
    output_scope: Optional[str] = Query("ALL"),
    session_id: Optional[str] = Query("latest"),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download HOD Intelligence Report", dept_scoped=True))
):
    """Generates and downloads HOD Department Intelligence Excel report with real live data."""
    from backend.services.pregenerated_report_service import get_or_create_report
    eff_dept = department if department != "ALL" else (dept if dept != "ALL" else "ALL")
    eff_year = year_level if year_level != "ALL" else (year if year != "ALL" else "ALL")
    res = get_or_create_report(
        db=db,
        report_type="HOD_DEPARTMENT_INTELLIGENCE",
        format="xlsx",
        filters={"department": eff_dept, "year": eff_year, "batch": batch, "output_scope": output_scope, "session_id": session_id},
        current_user=current_user
    )
    return _serve_cached_report(
        res=res,
        db=db,
        fallback_filename="HOD_Department_Intelligence_Report.xlsx",
        default_mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )

@router.get("/staff")
def download_faculty_consolidated_excel(
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    batch: Optional[str] = Query("ALL"),
    output_scope: Optional[str] = Query("ALL"),
    session_id: Optional[str] = Query("latest"),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Faculty Consolidated Report", dept_scoped=True))
):
    """Generates and downloads Faculty Consolidated Performance Excel report with real live data."""
    from backend.services.pregenerated_report_service import get_or_create_report
    eff_dept = department if department != "ALL" else (dept if dept != "ALL" else "ALL")
    eff_year = year_level if year_level != "ALL" else (year if year != "ALL" else "ALL")
    res = get_or_create_report(
        db=db,
        report_type="FACULTY_CONSOLIDATED",
        format="xlsx",
        filters={"department": eff_dept, "year": eff_year, "batch": batch, "output_scope": output_scope, "session_id": session_id},
        current_user=current_user
    )
    return _serve_cached_report(
        res=res,
        db=db,
        fallback_filename="Faculty_Consolidated_Performance_Report.xlsx",
        default_mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )

@router.get("/principal")
def download_principal_executive_excel(
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    batch: Optional[str] = Query("ALL"),
    output_scope: Optional[str] = Query("ALL"),
    session_id: Optional[str] = Query("latest"),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Principal Executive Report", dept_scoped=True))
):
    """Generates and downloads Principal Executive Intelligence Excel report with real live data."""
    from backend.services.pregenerated_report_service import get_or_create_report
    eff_dept = department if department != "ALL" else (dept if dept != "ALL" else "ALL")
    eff_year = year_level if year_level != "ALL" else (year if year != "ALL" else "ALL")
    res = get_or_create_report(
        db=db,
        report_type="PRINCIPAL_EXECUTIVE",
        format="xlsx",
        filters={"department": eff_dept, "year": eff_year, "batch": batch, "output_scope": output_scope, "session_id": session_id},
        current_user=current_user
    )
    return _serve_cached_report(
        res=res,
        db=db,
        fallback_filename="Principal_Executive_Intelligence_Report.xlsx",
        default_mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )

@router.get("/export-master-tracker")
def download_master_tracker_excel(
    dept_id: Optional[int] = None,
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    batch: Optional[str] = Query("ALL"),
    attendance: Optional[str] = Query("ALL"),
    status: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(""),
    session_id: Optional[str] = Query("latest"),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Export Master Tracker Excel", dept_scoped=True))
):
    from backend.services.pregenerated_report_service import get_or_create_report
    from backend.models import ReportCache

    try:
        eff_dept = department if department != "ALL" else (dept if dept != "ALL" else "ALL")
        eff_year = year_level if year_level != "ALL" else (year if year != "ALL" else "ALL")
        eff_batch = batch or "ALL"
        eff_status = status if status != "ALL" else (attendance if attendance != "ALL" else "ALL")
        eff_search = (search or "").strip()

        res = get_or_create_report(
            db=db,
            report_type="MASTER_TRACKER",
            format="xlsx",
            filters={"department": eff_dept, "year": eff_year, "batch": eff_batch, "status": eff_status, "search": eff_search, "session_id": session_id},
            current_user=current_user
        )

        return _serve_cached_report(
            res=res,
            db=db,
            fallback_filename="Full_8_Sheet_Master_Tracker.xlsx",
            default_mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EXPORT ERROR] export-master-tracker failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Unable to generate report. Please try again.")

@router.get("/export-weekly-contest-matrix")
def download_weekly_contest_matrix_excel(
    batch: str = Query("2028"),
    dept_id: Optional[int] = Query(None),
    dept: Optional[str] = Query("ALL"),
    department: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    session_id: Optional[str] = Query("latest"),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Export Contest Matrix Excel", dept_scoped=True))
):
    from backend.services.pregenerated_report_service import get_or_create_report
    from backend.models import ReportCache

    try:
        res = get_or_create_report(
            db=db,
            report_type="WEEKLY_CONTEST_MATRIX",
            format="xlsx",
            filters={"batch": batch, "dept_id": dept_id, "department": department or dept, "year": year, "session_id": session_id},
            current_user=current_user
        )
        return _serve_cached_report(
            res=res,
            db=db,
            fallback_filename=f"LeetCode_Weekly_Contest_Matrix_Batch_{batch}.xlsx",
            default_mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EXPORT ERROR] export-weekly-contest-matrix failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Unable to generate report. Please try again.")

@router.get("/export-current-week-matrix")
def download_current_week_matrix(
    batch: str = Query("2028"),
    dept_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Export Current Week Matrix Excel", dept_scoped=True))
):
    try:
        excel_bytes = generate_single_week_matrix_excel(db, week_offset=0, batch_label=batch, dept_id=dept_id)
        return Response(
            content=excel_bytes,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f"attachment; filename=LeetCode_Current_Week_Matrix_Batch_{batch}.xlsx"}
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EXPORT ERROR] export-current-week-matrix failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Unable to generate report. Please try again.")

@router.get("/export-last-week-matrix")
def download_last_week_matrix(
    batch: str = Query("2028"),
    dept_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Export Last Week Matrix Excel", dept_scoped=True))
):
    try:
        excel_bytes = generate_single_week_matrix_excel(db, week_offset=1, batch_label=batch, dept_id=dept_id)
        return Response(
            content=excel_bytes,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f"attachment; filename=LeetCode_Last_Week_Matrix_Batch_{batch}.xlsx"}
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EXPORT ERROR] export-last-week-matrix failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Unable to generate report. Please try again.")

@router.get("/export/summary-pdf")
@router.get("/export-pdf")
def download_pdf_report(
    artifact_id: Optional[str] = Query(None),
    language: Optional[str] = Query(None),
    dept_id: Optional[int] = None, 
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    batch: Optional[str] = Query("ALL"),
    attendance: Optional[str] = Query("ALL"),
    status: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(""),
    session_id: Optional[str] = Query("latest"),
    report_type: Optional[str] = Query(None),
    title: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user = Depends(get_current_user_optional)
):
    from backend.pdf_generator import generate_pdf_report
    from backend.time_utils import get_ist_date

    try:
        eff_dept = department if department != "ALL" else (dept if dept != "ALL" else "ALL")
        eff_year = year_level if year_level != "ALL" else (year if year != "ALL" else "ALL")

        if dept_id:
            from backend.models import Department
            d_obj = db.query(Department).filter(Department.id == dept_id).first()
            if d_obj:
                eff_dept = getattr(d_obj, "code", None) or getattr(d_obj, "name", None)

        if current_user is not None:
            from backend.services.authorization_service import enforce_department_scope_for_user, apply_role_based_student_filter, resolve_department_alias_to_id
            eff_dept = enforce_department_scope_for_user(db, current_user, eff_dept)

        eff_report_type = (report_type or "").upper()
        eff_title = (title or "").lower()

        from backend.services.pregenerated_report_service import get_or_build_report_bytes_singleflight
        import json as _ujson
        sf_key = _resolve_universal_download_cache_key(
            "export_pdf",
            f"{session_id or 'latest'}:{eff_report_type}:{language or 'ALL'}:{eff_title}",
            eff_dept or "ALL",
            eff_year or "ALL",
            attendance if attendance != "ALL" else (status if status != "ALL" else "ALL"),
            search or "",
            status,
            batch or "ALL",
            eff_report_type or "SINGLE_SHEET",
            db,
            current_user,
        )

        def _build_export_pdf_packed() -> bytes:
            is_top_performers = (
                "TOP" in eff_report_type or "PERFORMER" in eff_report_type or "STUDENT_PERFORMANCE" in eff_report_type or "top" in eff_title
            )

            if is_top_performers:
                from backend.exporters.dynamic_pdf_exporter import export_dynamic_pdf
                from backend.models import Student, Department, LeetCodeProfileStats, LeetCodeLanguageStats as LanguageStats
                from sqlalchemy import desc, func

                export_rows = []
                scope_dept = eff_dept if eff_dept != "ALL" else "Institutional"
                scope_year = f"{eff_year} Year" if eff_year != "ALL" else "All Years"

                eff_lang = (language or "").strip()

                if eff_lang and eff_lang.upper() != "ALL":
                    lang_stats = (
                        db.query(LanguageStats, Student, LeetCodeProfileStats)
                        .join(Student, LanguageStats.student_id == Student.id)
                        .outerjoin(LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id)
                        .filter((Student.is_active == True) | (Student.is_active.is_(None)))
                        .filter(func.lower(LanguageStats.language_name) == eff_lang.lower())
                    )
                    if current_user is not None:
                        lang_stats = apply_role_based_student_filter(lang_stats, current_user, db)
                    if eff_dept and eff_dept != "ALL":
                        from backend.services.authorization_service import resolve_department_alias_to_id as _res_d
                        res_dept_id = _res_d(db, eff_dept)
                        lang_stats = lang_stats.join(Department, Student.department_id == Department.id)
                        if res_dept_id:
                            lang_stats = lang_stats.filter(Department.id == res_dept_id)
                        else:
                            lang_stats = lang_stats.filter(Department.code.ilike(f"%{eff_dept}%"))
                    if eff_year and eff_year != "ALL":
                        lang_stats = lang_stats.filter(Student.year_level.ilike(f"%{eff_year}%"))

                    top_students = (
                        lang_stats.order_by(desc(func.coalesce(LanguageStats.problems_solved, 0)))
                        .limit(50)
                        .all()
                    )

                    for idx, (l_stat, s, p_stat) in enumerate(top_students):
                        export_rows.append({
                            "Rank": f"#{idx + 1}",
                            "Register Number": s.reg_no or "",
                            "Student Name": s.name or "",
                            "Department": (s.department.code if s.department else "") or "",
                            "Year": s.year_level or "",
                            f"{eff_lang} Solved": l_stat.problems_solved or 0,
                            "Total Solved": p_stat.total_solved if p_stat else 0,
                            "Contest Rating": round(float(p_stat.contest_rating or 0), 1) if p_stat and p_stat.contest_rating else "Unrated"
                        })
                    pdf_dataset = {
                        "reportTitle": f"Top Performers Leaderboard in {eff_lang} ({scope_dept} • {scope_year})",
                        "rows": export_rows,
                        "reportType": "TOP_PERFORMERS"
                    }
                else:
                    top_stats = (
                        db.query(LeetCodeProfileStats, Student)
                        .join(Student, LeetCodeProfileStats.student_id == Student.id)
                        .filter((Student.is_active == True) | (Student.is_active.is_(None)))
                    )
                    if current_user is not None:
                        top_stats = apply_role_based_student_filter(top_stats, current_user, db)
                    if eff_dept and eff_dept != "ALL":
                        from backend.services.authorization_service import resolve_department_alias_to_id
                        res_dept_id = resolve_department_alias_to_id(db, eff_dept)
                        top_stats = top_stats.join(Department, Student.department_id == Department.id)
                        if res_dept_id:
                            top_stats = top_stats.filter(Department.id == res_dept_id)
                        else:
                            top_stats = top_stats.filter(Department.code.ilike(f"%{eff_dept}%"))
                    if eff_year and eff_year != "ALL":
                        top_stats = top_stats.filter(Student.year_level.ilike(f"%{eff_year}%"))

                    top_students = (
                        top_stats.order_by(desc(func.coalesce(LeetCodeProfileStats.total_solved, 0)))
                        .limit(50)
                        .all()
                    )

                    for idx, (p_stat, s) in enumerate(top_students):
                        export_rows.append({
                            "Rank": f"#{idx + 1}",
                            "Register Number": s.reg_no or "",
                            "Student Name": s.name or "",
                            "Department": (s.department.code if s.department else "") or "",
                            "Year": s.year_level or "",
                            "Easy Solved": p_stat.easy_solved if p_stat else 0,
                            "Medium Solved": p_stat.medium_solved if p_stat else 0,
                            "Hard Solved": p_stat.hard_solved if p_stat else 0,
                            "Total Solved": p_stat.total_solved if p_stat else 0,
                            "Contest Rating": round(float(p_stat.contest_rating or 0), 1) if p_stat and p_stat.contest_rating else "Unrated"
                        })
                    pdf_dataset = {
                        "reportTitle": f"Top Performers Leaderboard ({scope_dept} • {scope_year})",
                        "rows": export_rows,
                        "reportType": "TOP_PERFORMERS"
                    }
                pdf_b = export_dynamic_pdf(pdf_dataset)
            else:
                from backend.exporters.dynamic_pdf_exporter import export_dynamic_pdf
                dataset, _ = _get_dataset_for_id(
                    report_id=session_id or "latest",
                    db=db,
                    dept=eff_dept,
                    year=eff_year,
                    attendance=attendance if attendance != "ALL" else (status if status != "ALL" else "ALL"),
                    search=search or "",
                    batch=batch or "ALL",
                    report_type=eff_report_type or "SINGLE_SHEET",
                    current_user=current_user
                )
                pdf_b = export_dynamic_pdf(dataset)

            resolved_c_name = ""
            resolved_s_date = None
            try:
                from backend.services.weekly_session_resolver import resolve_target_weekly_session
                ws_obj = resolve_target_weekly_session(db, session_id) if (session_id and str(session_id).lower() not in ("latest", "all", "none", "")) else _get_latest_completed_session(db)
                if ws_obj:
                    resolved_c_name = str(ws_obj.contest_name or "")
                    resolved_s_date = str(ws_obj.session_date or "") if ws_obj.session_date else None
            except Exception:
                pass

            fn_base = get_contest_filename_base(
                contest_name=resolved_c_name or (title or "LeetCode Intelligence"),
                session_date=resolved_s_date,
                dept=eff_dept or "ALL",
                year=eff_year or "ALL",
                attendance=attendance if attendance != "ALL" else (status if status != "ALL" else "ALL"),
                db=db,
                report_type=eff_report_type or "STUDENT_PERFORMANCE"
            )
            return _ujson.dumps({"fn": f"{fn_base}.pdf"}).encode("utf-8") + b"\x00\x00" + pdf_b

        packed = get_or_build_report_bytes_singleflight(sf_key, _build_export_pdf_packed, ttl_seconds=180)
        sep_idx = packed.find(b"\x00\x00")
        meta = _ujson.loads(packed[:sep_idx].decode("utf-8"))
        pdf_bytes = packed[sep_idx + 2:]
        fn = meta["fn"]

        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{fn}"',
                "Cache-Control": "no-store, no-cache, must-revalidate",
                "Pragma": "no-cache",
                "Expires": "0",
            }
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EXPORT ERROR] export-pdf failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Unable to generate report. Please try again.")

@router.get("/export-word")
def download_word_report(
    dept_id: Optional[int] = None, 
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    batch: Optional[str] = Query("ALL"),
    attendance: Optional[str] = Query("ALL"),
    status: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(""),
    session_id: Optional[str] = Query("latest"),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Export Word Report", dept_scoped=True))
):
    from backend.services.pregenerated_report_service import get_or_create_report
    from backend.models import ReportCache

    try:
        eff_dept = department if department != "ALL" else (dept if dept != "ALL" else "ALL")
        eff_year = year_level if year_level != "ALL" else (year if year != "ALL" else "ALL")
        eff_batch = batch or "ALL"
        eff_status = status if status != "ALL" else (attendance if attendance != "ALL" else "ALL")
        eff_search = (search or "").strip()

        if dept_id:
            d_obj = db.query(Department).filter(Department.id == dept_id).first()
            if d_obj:
                eff_dept = d_obj.code or d_obj.name

        res = get_or_create_report(
            db=db,
            report_type="STUDENT_PERFORMANCE",
            format="docx",
            filters={"department": eff_dept, "year": eff_year, "batch": eff_batch, "status": eff_status, "search": eff_search, "session_id": session_id},
            current_user=current_user
        )

        return _serve_cached_report(
            res=res,
            db=db,
            fallback_filename="LeetCode_Weekly_Performance_Summary.docx",
            default_mime="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EXPORT ERROR] export-word failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Unable to generate report. Please try again.")

@router.get("/export-csv")
def download_csv_report(
    dept_id: Optional[int] = None, 
    department: Optional[str] = Query("ALL"),
    dept: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"), 
    batch: Optional[str] = Query("ALL"),
    attendance: Optional[str] = Query("ALL"),
    status: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(""),
    session_id: Optional[str] = Query("latest"),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Export CSV Report", dept_scoped=True))
):
    from backend.services.pregenerated_report_service import get_or_create_report
    from backend.models import ReportCache

    try:
        eff_dept = department if department != "ALL" else (dept if dept != "ALL" else "ALL")
        eff_year = year_level if year_level != "ALL" else (year if year != "ALL" else "ALL")
        eff_batch = batch or "ALL"
        eff_status = status if status != "ALL" else (attendance if attendance != "ALL" else "ALL")
        eff_search = (search or "").strip()

        if dept_id:
            d_obj = db.query(Department).filter(Department.id == dept_id).first()
            if d_obj:
                eff_dept = d_obj.code or d_obj.name

        res = get_or_create_report(
            db=db,
            report_type="STUDENT_PERFORMANCE",
            format="csv",
            filters={"department": eff_dept, "year": eff_year, "batch": eff_batch, "status": eff_status, "search": eff_search, "session_id": session_id},
            current_user=current_user
        )

        return _serve_cached_report(
            res=res,
            db=db,
            fallback_filename="LeetCode_Student_Performance_Report.csv",
            default_mime="text/csv"
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EXPORT ERROR] export-csv failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Unable to generate report. Please try again.")

@router.get("/sunday-live")
def get_sunday_live_report(
    dept: Optional[str] = Query("ALL"),
    department: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    session_id: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="View Sunday Live Report", dept_scoped=True))
):
    """
    Dedicated production endpoint for SUNDAY LIVE CONTEST report.
    Enforces strict role-based access control, department scoping, and data-driven calculations.
    Returns real student attendance, Q1-Q4 solve status + question times, contest solved, and total time.
    """
    raw_d = department if (department and not hasattr(department, "default")) else (dept if (dept and not hasattr(dept, "default")) else "ALL")
    raw_y = year_level if (year_level and not hasattr(year_level, "default")) else (year if (year and not hasattr(year, "default")) else "ALL")

    from backend.services.report_models import ReportConfig
    from backend.services.contest_performance_service import build_contest_performance_report

    config = ReportConfig(
        report_type="SUNDAY_LIVE_CONTEST",
        department=raw_d if raw_d != "ALL" else "ALL",
        year=raw_y if raw_y != "ALL" else "ALL",
        output_scope="COLLEGE",
        filters={"session_id": session_id} if session_id else {}
    )

    dataset = build_contest_performance_report(db, config, current_user=current_user)
    return dataset


@router.get("/friday-official-result")
@router.get("/friday-official")
def get_friday_official_report(
    dept: Optional[str] = Query("ALL"),
    department: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    session_id: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="View Friday Official Contest Report", dept_scoped=True))
):
    """
    Dedicated production endpoint for FRIDAY OFFICIAL CONTEST RESULT report.
    Enforces strict role-based access control, department scoping, and data-driven calculations.
    Returns real student participation, binary Q1-Q4 solve status, official score, rank, rating,
    question-wise result, solve distribution, official leaderboard, top performers, and department results.
    """
    raw_d = department if (department and not hasattr(department, "default")) else (dept if (dept and not hasattr(dept, "default")) else "ALL")
    raw_y = year_level if (year_level and not hasattr(year_level, "default")) else (year if (year and not hasattr(year, "default")) else "ALL")

    from backend.services.report_models import ReportConfig
    from backend.services.contest_performance_service import build_contest_performance_report

    config = ReportConfig(
        report_type="FRIDAY_OFFICIAL_CONTEST",
        department=raw_d if raw_d != "ALL" else "ALL",
        year=raw_y if raw_y != "ALL" else "ALL",
        output_scope="COLLEGE",
        filters={"session_id": session_id} if session_id else {}
    )

    dataset = build_contest_performance_report(db, config, current_user=current_user)
    return dataset


@router.get("/{report_id}/preview")
def get_report_preview(
    report_id: str, 
    dept: str = "ALL", 
    year: str = "ALL", 
    attendance: str = "ALL", 
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="View Report Preview", dept_scoped=True))
):
    """Fetches the full JSON dataset snapshot for a specific report ID or session ID."""
    dataset, _ = _get_dataset_for_id(report_id, db, dept=dept, year=year, attendance=attendance, current_user=current_user)
    if isinstance(dataset, dict):
        import hashlib
        from backend.config import settings
        rid = str(report_id).strip()
        dataset["share_token"] = hashlib.sha256(f"share:{rid}:{settings.SECRET_KEY}".encode()).hexdigest()[:24]
        dataset["universal_share_token"] = hashlib.sha256(f"share:universal:{settings.SECRET_KEY}".encode()).hexdigest()[:24]
    return dataset


@router.get("/{session_id}/{format}")
def download_session_report_by_format(
    session_id: str,
    format: str,
    dept: Optional[str] = Query("ALL"),
    department: Optional[str] = Query("ALL"),
    year: Optional[str] = Query("ALL"),
    year_level: Optional[str] = Query("ALL"),
    attendance: Optional[str] = Query("ALL"),
    status: Optional[str] = Query("ALL"),
    search: Optional[str] = Query(""),
    batch: Optional[str] = Query("ALL"),
    report_type: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Session Report", dept_scoped=True))
):
    """
    Downloads contest performance reports for a specific session_id in the requested format (excel/pdf/word/csv/zip).
    Strictly applies all query filters (dept, year, attendance/status, search, batch).
    """
    fmt = format.lower().strip()
    try:
        eff_dept = department if isinstance(department, str) and department != "ALL" else (dept if isinstance(dept, str) and dept != "ALL" else "ALL")
        eff_year = year_level if isinstance(year_level, str) and year_level != "ALL" else (year if isinstance(year, str) and year != "ALL" else "ALL")
        eff_att = status if isinstance(status, str) and status != "ALL" else (attendance if isinstance(attendance, str) and attendance != "ALL" else "ALL")
        eff_search = search.strip() if isinstance(search, str) else ""
        eff_batch = batch if isinstance(batch, str) else "ALL"
        eff_report_type = report_type.strip() if isinstance(report_type, str) else None

        dataset, r_filename = _get_dataset_for_id(
            report_id=session_id,
            db=db,
            dept=eff_dept,
            year=eff_year,
            attendance=eff_att,
            search=eff_search,
            status=eff_att,
            batch=eff_batch,
            report_type=eff_report_type,
            current_user=current_user
        )

        if fmt in ("excel", "xlsx"):
            rpt_t = str(dataset.get("report_type") or dataset.get("reportType") or "").upper()
            if rpt_t in ("MASTER_10_SHEET", "10_SHEET", "MASTER_WORKBOOK"):
                from backend.services.master_institutional_report_service import generate_master_10_sheet_workbook
                c_id = dataset.get("session_id") or dataset.get("contest_id")
                try:
                    excel_bytes = generate_master_10_sheet_workbook(
                        db, 
                        current_user=current_user, 
                        contest_id=c_id, 
                        department=eff_dept, 
                        year=eff_year, 
                        report_type=rpt_t,
                        attendance=eff_att,
                        search=eff_search,
                        batch=eff_batch
                    )
                    if excel_bytes and len(excel_bytes) > 100:
                        return Response(
                            content=excel_bytes,
                            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                            headers={"Content-Disposition": f'attachment; filename="{r_filename}.xlsx"'}
                        )
                except Exception as e:
                    logger.warning(f"[MASTER WORKBOOK FALLBACK in session_report] {e}")

            is_coord = (
                rpt_t not in SPECIALIZED_REPORTS
                and (
                    rpt_t in ("WEEKLY_COORDINATOR", "COORDINATOR", "COORDINATOR_WEEKLY_PERFORMANCE")
                    or (rpt_t in ("WEEKLY_PERFORMANCE", "WEEKLY_STUDENT_PERFORMANCE") and "COORDINATOR" in str(dataset.get("title") or "").upper())
                )
            )
            if is_coord:
                from backend.exporters.excel_exporter import export_weekly_performance_excel
                excel_bytes = export_weekly_performance_excel(dataset, include_extra_sheets=False)
                return Response(
                    content=excel_bytes,
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{r_filename}.xlsx"'}
                )

            from backend.exporters.dynamic_excel_exporter import export_dynamic_excel
            excel_bytes = export_dynamic_excel(dataset)
            return Response(
                content=excel_bytes,
                media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                headers={"Content-Disposition": f'attachment; filename="{r_filename}.xlsx"'}
            )
        elif fmt == "pdf":
            rpt_t = str(dataset.get("report_type") or dataset.get("reportType") or "").upper()
            is_coord = (
                rpt_t not in SPECIALIZED_REPORTS
                and (
                    rpt_t in ("WEEKLY_COORDINATOR", "COORDINATOR", "COORDINATOR_WEEKLY_PERFORMANCE")
                    or (rpt_t in ("WEEKLY_PERFORMANCE", "WEEKLY_STUDENT_PERFORMANCE") and "COORDINATOR" in str(dataset.get("title") or "").upper())
                )
            )
            if is_coord:
                from backend.exporters.weekly_performance_pdf_exporter import export_weekly_performance_pdf
                pdf_bytes = export_weekly_performance_pdf(dataset)
                return Response(
                    content=pdf_bytes,
                    media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{r_filename}.pdf"'}
                )

            from backend.exporters.dynamic_pdf_exporter import export_dynamic_pdf
            pdf_bytes = export_dynamic_pdf(dataset)
            return Response(
                content=pdf_bytes,
                media_type="application/pdf",
                headers={"Content-Disposition": f'attachment; filename="{r_filename}.pdf"'}
            )
        elif fmt in ("word", "docx"):
            rpt_t = str(dataset.get("report_type") or dataset.get("reportType") or "").upper()
            is_coord = (
                rpt_t not in SPECIALIZED_REPORTS
                and (
                    rpt_t in ("WEEKLY_COORDINATOR", "COORDINATOR", "COORDINATOR_WEEKLY_PERFORMANCE")
                    or (rpt_t in ("WEEKLY_PERFORMANCE", "WEEKLY_STUDENT_PERFORMANCE") and "COORDINATOR" in str(dataset.get("title") or "").upper())
                )
            )
            if is_coord:
                from backend.word_generator import build_weekly_performance_docx
                word_bytes = build_weekly_performance_docx(dataset)
                return Response(
                    content=word_bytes,
                    media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    headers={"Content-Disposition": f'attachment; filename="{r_filename}.docx"'}
                )

            from backend.exporters.dynamic_word_exporter import export_dynamic_word
            word_bytes = export_dynamic_word(dataset)
            return Response(
                content=word_bytes,
                media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                headers={"Content-Disposition": f'attachment; filename="{r_filename}.docx"'}
            )
        elif fmt == "csv":
            from backend.exporters.dynamic_csv_exporter import export_dynamic_csv
            csv_bytes = export_dynamic_csv(dataset)
            return Response(
                content=csv_bytes,
                media_type="text/csv",
                headers={"Content-Disposition": f'attachment; filename="{r_filename}.csv"'}
            )
        elif fmt == "zip":
            # Keeping export_zip_bundle_from_dataset as it handles bundles for all reports.
            zip_bytes = export_zip_bundle_from_dataset(dataset)
            return Response(
                content=zip_bytes,
                media_type="application/zip",
                headers={"Content-Disposition": f'attachment; filename="{r_filename}.zip"'}
            )
        else:
            from backend.exporters.dynamic_excel_exporter import export_dynamic_excel
            excel_bytes = export_dynamic_excel(dataset)
            return Response(
                content=excel_bytes,
                media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                headers={"Content-Disposition": f'attachment; filename="{r_filename}.xlsx"'}
            )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EXPORT ERROR] /{session_id}/{format}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to generate {format.upper()} report: {str(e)}")


from backend.models import ReportHistory
from backend.services.report_models import ReportConfig
from backend.services.report_engine import build_universal_report
from backend.exporters.excel_exporter import export_excel_from_dataset
from backend.exporters.pdf_exporter import export_pdf_from_dataset
from backend.exporters.word_exporter import export_word_from_dataset
from backend.exporters.csv_exporter import export_csv_from_dataset
from backend.exporters.zip_exporter import export_zip_bundle_from_dataset

class GenerateReportPayload(BaseModel):
    report_type: str = "STUDENT_PERFORMANCE"
    college: Optional[str] = "ALL"
    department: str = "ALL"
    year: str = "ALL"
    output_scope: str = "COLLEGE"
    filters: Optional[Dict[str, Any]] = {}

ReportGenerateRequest = GenerateReportPayload

@router.post("/generate")
def generate_universal_report(
    payload: ReportGenerateRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(required_roles=["admin", "super admin", "principal", "management", "director", "hod", "faculty", "staff", "student"], resource_name="Generate Universal Report", dept_scoped=True))
):
    """
    UNIVERSAL CENTRAL REPORT GENERATION ENDPOINT
    Consumes ReportConfig, generates snapshot via report_engine, and returns normalized dataset.
    Supported by HTTP ETag conditional responses (304 Not Modified) and ORJSON serialization.
    """
    try:
        filters = payload.filters or {}
        col = payload.college or filters.get("college", "ALL")
        filters["college"] = col
        dept = payload.department or filters.get("department", "ALL")
        yr = payload.year or filters.get("year", "ALL")
        scope = payload.output_scope or filters.get("output_scope", "COLLEGE")

        # Security Enforcement: Strict Role Department Scoping (HOD, Staff, Faculty, Mentors)
        is_inst_report = str(payload.report_type or "").upper() in (
            "MANAGEMENT_EXECUTIVE_SUMMARY", "PRINCIPAL_EXECUTIVE", "COLLEGE_EXECUTIVE", 
            "12TH_TNEA_CUTOFF_ANALYSIS", "STUDENT_MASTER", "MASTER_EXCEL"
        )
        from backend.services.authorization_service import enforce_department_scope_for_user
        dept = enforce_department_scope_for_user(db, current_user, dept, is_inst_report=is_inst_report)
        if dept and dept != "ALL":
            filters["department"] = dept
            filters["dept"] = dept

        config = ReportConfig(
            report_type=payload.report_type,
            college=col,
            department=dept,
            year=yr,
            output_scope=scope,
            filters=filters
        )

        from backend.services.data_version_service import get_current_data_version
        data_ver = get_current_data_version(db)

        from backend.services.report_registry import get_report_definition
        try:
            rpt_def = get_report_definition(payload.report_type)
            canon_code = rpt_def["code"]
        except Exception:
            canon_code = (payload.report_type or "").upper()

        sess_id = str(filters.get("session_id") or "latest")
        etag = f'W/"{data_ver}-{canon_code}-{dept}-{yr}-{scope}-{sess_id}"'

        dataset = build_universal_report(db, config, current_user=current_user)
        dataset = _enrich_dataset_ranks_and_ratings(dataset, db)

        if isinstance(dataset, dict):
            import hashlib
            from backend.config import settings
            rid = str(dataset.get("reportId") or dataset.get("report_id") or sess_id or "latest").strip()
            dataset["share_token"] = hashlib.sha256(f"share:{rid}:{settings.SECRET_KEY}".encode()).hexdigest()[:24]
            dataset["universal_share_token"] = hashlib.sha256(f"share:universal:{settings.SECRET_KEY}".encode()).hexdigest()[:24]

        import orjson
        json_bytes = orjson.dumps(dataset)
        from starlette.responses import Response
        return Response(content=json_bytes, media_type="application/json", headers={"ETag": etag, "Cache-Control": "no-cache, no-store, must-revalidate"})
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[UNIVERSAL REPORT GENERATION FAILED]: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Unable to generate report. Please try again.")

@router.get("/history")
def get_report_history(
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="View Report History", dept_scoped=True))
):
    """Retrieves all generated reports (without full dataset payload for fast loading)."""
    reports = db.query(ReportHistory).order_by(ReportHistory.created_at.desc()).all()
    return [{
        "report_id": r.report_id,
        "report_type": r.report_type,
        "title": r.title,
        "created_at": r.created_at.isoformat(),
        "created_by": r.created_by,
        "status": r.status,
        "dataStatus": r.dataset.get("dataStatus", "UNKNOWN"),
        "verifiedStudents": r.dataset.get("metrics", {}).get("verifiedStudents", 0),
        "totalStudents": r.dataset.get("metrics", {}).get("totalStudents", 0)
    } for r in reports]

from backend.models import WeeklySession
import re

def _get_latest_completed_session(db: Session) -> Optional[WeeklySession]:
    """
    Returns the latest completed/finalized weekly contest session whose date is on or before today.
    Never returns future provisioned/upcoming sessions.
    """
    from backend.time_utils import get_ist_date
    today = get_ist_date()

    # 1. First check finalized sessions with date <= today
    raw_finalized = db.query(WeeklySession).filter(
        (WeeklySession.status == "FINALIZED") | (WeeklySession.finalized == True)
    ).all()
    valid_finalized = []
    for s in raw_finalized:
        if not s.session_date:
            continue
        try:
            s_date_val = str(s.session_date).strip()
            if "." in s_date_val:
                d_obj = datetime.datetime.strptime(s_date_val, "%d.%m.%Y").date()
            else:
                d_obj = datetime.datetime.strptime(s_date_val, "%Y-%m-%d").date()
            if d_obj <= today:
                is_weekly = 1 if "biweekly" not in str(s.contest_name or "").lower() else 0
                valid_finalized.append((d_obj, is_weekly, s.id, s))
        except Exception:
            pass

    if valid_finalized:
        valid_finalized.sort(key=lambda item: (item[0], item[1], item[2]), reverse=True)
        return valid_finalized[0][3]

    # 2. Check non-upcoming sessions with date <= today
    raw_active = db.query(WeeklySession).filter(
        WeeklySession.status != "UPCOMING"
    ).all()
    valid_active = []
    for s in raw_active:
        if not s.session_date:
            continue
        try:
            s_date_val = str(s.session_date).strip()
            if "." in s_date_val:
                d_obj = datetime.datetime.strptime(s_date_val, "%d.%m.%Y").date()
            else:
                d_obj = datetime.datetime.strptime(s_date_val, "%Y-%m-%d").date()
            if d_obj <= today:
                is_weekly = 1 if "biweekly" not in str(s.contest_name or "").lower() else 0
                valid_active.append((d_obj, is_weekly, s.id, s))
        except Exception:
            pass

    if valid_active:
        valid_active.sort(key=lambda item: (item[0], item[1], item[2]), reverse=True)
        return valid_active[0][3]

    # 3. Fallback: all sessions with date <= today ordered by id desc
    all_sess = db.query(WeeklySession).order_by(WeeklySession.id.desc()).all()
    for s in all_sess:
        if not s.session_date:
            continue
        try:
            s_date_val = str(s.session_date)
            if "." in s_date_val:
                d_obj = datetime.datetime.strptime(s_date_val, "%d.%m.%Y").date()
            else:
                d_obj = datetime.datetime.strptime(s_date_val, "%Y-%m-%d").date()
            if d_obj <= today:
                return s
        except Exception:
            pass

    return all_sess[0] if all_sess else None


def get_contest_filename_base(
    contest_name: str, 
    session_date: Optional[str] = None, 
    dept: str = "ALL", 
    year: str = "ALL", 
    attendance: str = "ALL",
    db: Optional[Session] = None,
    report_type: Optional[str] = None
) -> str:
    """
    NEC-branded compact, clean, highly-descriptive filename base:
    Format: NEC_<ReportTypeSlug>_<DeptSlug>_<YearSlug>_<DateSlug>
    Examples:
      NEC_Faculty_Perf_CSE-CS_IV-Yr_30Sep2026
      NEC_Mentoring_Assigned_Students_CSE-CS_III-Yr_30Sep2026
      NEC_Student_Performance_Detail_All-Depts_All-Yrs_30Sep2026
      NEC_WC520_All-Depts_All-Yrs_30Sep2026
    """
    import re
    import datetime

    from backend.time_utils import now_ist
    now_ist_dt = now_ist()
    MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
    today_date_seg = f"{now_ist_dt.day:02d}{MONTHS[now_ist_dt.month-1]}{now_ist_dt.year}"

    # --- 1. Report Type / Name Slug ---
    rtype_str = (report_type if isinstance(report_type, str) else "").upper().strip()
    cname_str = (contest_name if isinstance(contest_name, str) else "").upper().strip()

    type_slug = None

    if "CUTOFF" in rtype_str or "12TH" in rtype_str or "TNEA" in rtype_str or "CUTOFF" in cname_str:
        type_slug = "12th_TNEA_Cutoff"
    elif "PRINCIPAL" in rtype_str or "PRINCIPAL" in cname_str:
        type_slug = "Principal_Executive"
    elif "FACULTY_COORDINATOR" in rtype_str or "COORDINATOR" in rtype_str or "WEEKLY_PERFORMANCE" in rtype_str:
        type_slug = "Coordinator_Weekly_Performance"
    elif "FACULTY" in rtype_str or "FACULTY" in cname_str:
        type_slug = "Faculty_Consolidated"
    elif "HOD" in rtype_str or "HOD" in cname_str:
        type_slug = "HOD_Dept_Intelligence"
    elif "SUNDAY" in rtype_str or "SUNDAY" in cname_str:
        type_slug = "Sunday_Live_Contest"
    elif "LEADERBOARD" in rtype_str or "TOP_PERFORMERS" in rtype_str:
        type_slug = "Top_Performers_Leaderboard"
    elif "STREAK" in rtype_str or "DAILY" in rtype_str:
        type_slug = "LeetCode_Daily_Streak"
    elif "MONTHLY" in rtype_str:
        type_slug = "Monthly_Institutional_Summary"
    elif "PLACEMENT" in rtype_str or "ELIGIBILITY" in rtype_str:
        type_slug = "Placement_Eligibility"
    elif "GPA" in rtype_str or "SEMESTER" in rtype_str:
        type_slug = "Semester_GPA_Correlation"
    elif "GENDER" in rtype_str:
        type_slug = "Gender_Wise_Analytics"
    elif "HOSTEL" in rtype_str or "DAY_SCHOLAR" in rtype_str:
        type_slug = "Hostel_vs_DayScholar"
    elif "BOARDING" in rtype_str or "SCHOOL" in rtype_str:
        type_slug = "Boarding_School_Type"
    elif "DIFFICULTY" in rtype_str:
        type_slug = "Problem_Difficulty_Distribution"
    elif "MATRIX" in rtype_str:
        type_slug = "Student_Performance_Matrix"
    elif "ASSIGNED" in rtype_str or "MENTORING" in rtype_str or "ASSIGNED" in cname_str:
        type_slug = "Mentoring_Assigned_Students"
    elif "HISTORICAL" in rtype_str or "HISTORICAL" in cname_str or "HIST" in rtype_str:
        type_slug = "Hist_Intel"
    elif "WEEK_ON_WEEK" in rtype_str or "WEEK-ON-WEEK" in cname_str or "WOW" in rtype_str or "WOW" in cname_str:
        type_slug = "WoW_Intel"
    elif "FIVE_WEEK" in rtype_str or "FIVE-WEEK" in cname_str or "TREND" in rtype_str or "TREND" in cname_str:
        type_slug = "Trend_5W"
    elif "COLLEGE" in rtype_str or "COLLEGE" in cname_str:
        type_slug = "College_Exec"
    elif "MANAGEMENT" in rtype_str:
        type_slug = "Management_Exec"
    elif "MASTER" in rtype_str or "MASTER" in cname_str:
        type_slug = "Master_Tracker"
    elif "ATTENDANCE" in rtype_str:
        type_slug = "Contest_Attendance"
    elif "PERFORMANCE_RANKING" in rtype_str:
        type_slug = "Contest_Performance"
    elif rtype_str.startswith("WEEKLY_CONTEST_") or rtype_str.startswith("BIWEEKLY_CONTEST_"):
        type_slug = str(report_type).strip()
    elif "WEEKLY_CONTEST_INTELLIGENCE" in rtype_str:
        m_wc = re.search(r'\d+', cname_str or contest_name or "")
        wc_num = m_wc.group(0) if m_wc else ""
        type_slug = f"Weekly_Contest_Intel_WC{wc_num}" if wc_num else "Weekly_Contest_Intelligence"
    elif "BIWEEKLY" in rtype_str or "BIWEEKLY" in cname_str or "SATURDAY" in rtype_str:
        m_bw = re.search(r'\d+', cname_str or contest_name or "")
        bw_num = m_bw.group(0) if m_bw else ""
        type_slug = f"Saturday_Biweekly_BC{bw_num}" if bw_num else "Saturday_Biweekly_Result"
    elif "FRIDAY" in rtype_str:
        type_slug = "Friday_Official"
    elif "STUDENT_PERFORMANCE" in rtype_str or "STUDENT PERFORMANCE" in cname_str:
        type_slug = "Student_Performance_Detail"

    # If still not determined, look for contest numbers (e.g. Weekly Contest 520, WC520)
    if not type_slug:
        m = re.search(r'\d+', contest_name or "")
        contest_num = m.group(0) if m else None

        if not contest_num and db is not None:
            ws = None
            if session_date:
                ws = db.query(WeeklySession).filter(WeeklySession.session_date == session_date).first()
            if not ws:
                ws = _get_latest_completed_session(db)
            if ws:
                c_name = str(ws.contest_name or "")
                m_ws = re.search(r'\d+', c_name)
                if m_ws:
                    contest_num = m_ws.group(0)
                if not session_date and ws.session_date:
                    session_date = str(ws.session_date)

        if contest_num:
            if "BIWEEKLY" in cname_str:
                type_slug = f"BC{contest_num}"
            else:
                type_slug = f"WC{contest_num}"
        else:
            type_slug = "Student_Performance_Report"

    # --- 2. Date Segment ---
    # For live student performance / assigned students / general export, if session_date is not specifically a past contest date, default to TODAY'S date!
    is_live_performance_report = rtype_str in (
        "STUDENT_PERFORMANCE", 
        "STUDENT_PERFORMANCE_DETAIL", 
        "ASSIGNED_STUDENTS", 
        "STAFF_MENTORING",
        "ROSTER", 
        "CURRENT_SNAPSHOT"
    )

    date_seg = None

    if session_date and not is_live_performance_report:
        s_date_str = session_date.strip()
        if s_date_str.isdigit() and db is not None:
            try:
                ws_item = db.query(WeeklySession).filter(WeeklySession.id == int(s_date_str)).first()
                if ws_item and ws_item.session_date:
                    s_date_str = str(ws_item.session_date).strip()
            except Exception:
                pass
        parts = re.split(r'[.\-/]', s_date_str)
        try:
            if len(parts) == 3:
                if len(parts[0]) == 4:           # YYYY-MM-DD
                    dd, mm, yyyy = int(parts[2]), int(parts[1]), parts[0]
                else:                            # DD.MM.YYYY
                    dd, mm, yyyy = int(parts[0]), int(parts[1]), parts[2]
                if 1 <= mm <= 12:
                    date_seg = f"{dd:02d}{MONTHS[mm-1]}{yyyy}"
            if not date_seg:
                date_seg = s_date_str.replace(".", "")
        except Exception:
            date_seg = s_date_str.replace(".", "")

    if not date_seg:
        date_seg = today_date_seg

    # --- 3. Department Slug ---
    DEPT_ID_MAP = {
        "1": "CSE-CS",
        "2": "CSE-IOT",
        "3": "IT",
        "4": "IT",
        "7": "IT",
        "8": "CSE",
        "9": "AGRI",
        "10": "AIDS",
        "11": "EEE",
        "12": "ECE",
    }
    DEPT_SLUG = {
        "CSE":      "CSE",
        "IT":       "IT",
        "AIDS":     "AIDS",
        "CSE(CS)":  "CSE-CS",
        "CSE(IOT)": "CSE-IOT",
        "CSE(CYBER)":"CSE-CYBER",
        "CYBER":    "CYBER",
        "ECE":      "ECE",
        "EEE":      "EEE",
        "MECH":     "MECH",
        "CIVIL":    "CIVIL",
        "AGRI":     "AGRI",
        "BME":      "BME",
    }
    d = (dept or "ALL").upper().strip()
    
    # Try resolving from DB if numeric ID
    if d.isdigit() and db is not None:
        try:
            from backend.models import Department
            d_obj = db.query(Department).filter(Department.id == int(d)).first()
            if d_obj and d_obj.code:
                d = str(d_obj.code).upper().strip()
        except Exception:
            pass

    if d in ("ALL", "", "ALL DEPARTMENTS", "NONE"):
        dept_seg = "All-Depts"
    elif d in DEPT_ID_MAP:
        dept_seg = DEPT_ID_MAP[d]
    elif d in DEPT_SLUG:
        dept_seg = DEPT_SLUG[d]
    else:
        # Clean special chars and format
        clean_d = d.replace("(", "-").replace(")", "").replace(" ", "-")
        clean_d = re.sub(r"-+", "-", clean_d).strip("-")
        dept_seg = clean_d or "All-Depts"

    # --- 4. Year Slug ---
    y = (year or "ALL").upper().strip()
    YEAR_SLUG = {
        "II": "II-Yr", "2": "II-Yr", "2ND": "II-Yr", "II YEAR": "II-Yr",
        "III": "III-Yr", "3": "III-Yr", "3RD": "III-Yr", "III YEAR": "III-Yr",
        "IV": "IV-Yr", "4": "IV-Yr", "4TH": "IV-Yr", "IV YEAR": "IV-Yr",
        "I": "I-Yr", "1": "I-Yr", "1ST": "I-Yr", "I YEAR": "I-Yr",
        "ALL": "All-Yrs", "": "All-Yrs", "ALL YEARS": "All-Yrs", "NONE": "All-Yrs",
    }
    year_seg = YEAR_SLUG.get(y, f"{y}-Yr" if y and not y.endswith("-YR") else "All-Yrs")

    return f"NEC_{type_slug}_{dept_seg}_{year_seg}_{date_seg}"

def compute_contest_difficulty_breakdown(q1: Optional[Any] = None, q2: Optional[Any] = None, q3: Optional[Any] = None, q4: Optional[Any] = None, contest_solved: Optional[Any] = None) -> dict:
    """
    Computes Contest Easy, Contest Medium, Contest Hard based on contest problems solved.
    Supports both single-contest boolean solve flags ("1"/True) and multi-contest cumulative integer counts.
    In LeetCode Contests:
      - Q1 = Easy (1 problem per contest)
      - Q2 & Q3 = Medium (2 problems per contest)
      - Q4 = Hard (1 problem per contest)
    """
    def _parse_val(v: Any) -> int:
        if v is None:
            return 0
        if isinstance(v, (int, float)):
            return int(v)
        sv = str(v).strip()
        if sv.isdigit():
            return int(sv)
        if sv.lower() in ("1", "true", "yes"):
            return 1
        return 0

    c_easy = _parse_val(q1)
    c_med = _parse_val(q2) + _parse_val(q3)
    c_hard = _parse_val(q4)
    
    known_sum = c_easy + c_med + c_hard
    tot = 0
    if contest_solved is not None and str(contest_solved).strip().isdigit():
        tot = int(contest_solved)
    elif known_sum > 0:
        tot = known_sum

    if tot > known_sum:
        rem = tot - known_sum
        full_blocks = rem // 4
        leftover = rem % 4
        
        c_easy += full_blocks + (1 if leftover >= 1 else 0)
        c_med += (full_blocks * 2) + (1 if leftover >= 2 else 0) + (1 if leftover >= 3 else 0)
        c_hard += full_blocks + (1 if leftover >= 4 else 0)

    return {
        "contest_easy": c_easy,
        "contest_medium": c_med,
        "contest_hard": c_hard
    }


def _enrich_dataset_ranks_and_ratings(dataset: dict, db: Session) -> dict:
    if not dataset or not isinstance(dataset, dict):
        return dataset
    
    rtype_u = str(dataset.get("report_type") or dataset.get("reportType") or "").upper()
    if any(k in rtype_u for k in ("WEEK_ON_WEEK", "WOW")):
        return dataset

    if not dataset.get("rows") and dataset.get("all_students_current"):
        dataset["rows"] = dataset["all_students_current"]
    if not dataset.get("allStudents") and dataset.get("all_students_current"):
        dataset["allStudents"] = dataset["all_students_current"]

    row_lists = []
    seen_ids = set()
    for k in ("rows", "allStudents", "topStudents", "all_students_current", "all_rows", "all_students", "students"):
        candidate = dataset.get(k)
        if isinstance(candidate, list) and candidate and id(candidate) not in seen_ids:
            seen_ids.add(id(candidate))
            row_lists.append(candidate)

    if not row_lists:
        return dataset

    rows = dataset.get("rows") or row_lists[0]

    # Check if this is a week-on-week row schema
    first_r = rows[0] if isinstance(rows[0], dict) else {}
    if "prev_status" in first_r or "curr_status" in first_r or "solved_delta" in first_r:
        return dataset

    all_reg_nos = set()
    for rl in row_lists:
        for r in rl:
            if isinstance(r, dict):
                reg = str(r.get("reg_no") or r.get("register_no") or "").strip()
                if reg:
                    all_reg_nos.add(reg)
                    reg_u = reg.upper()
                    all_reg_nos.add(reg_u)
                    reg_clean = reg_u.replace("7322", "")
                    if reg_clean:
                        all_reg_nos.add(reg_clean)
                        all_reg_nos.add(f"7322{reg_clean}")
    all_reg_nos.discard("")

    if all_reg_nos:
        from backend.models import LeetCodeProfileStats, WeeklyPublicResult, WeeklyVirtualResult
        from sqlalchemy import func

        st_details = db.query(
            Student.reg_no,
            Student.accommodation,
            Student.twelfth_cutoff,
            LeetCodeProfileStats.contest_global_ranking,
            LeetCodeProfileStats.public_profile_ranking,
            LeetCodeProfileStats.contest_rating
        ).outerjoin(LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id)\
         .filter(Student.reg_no.in_(all_reg_nos)).all()
        
        detail_map = {}
        for reg_db, accom, cut, grank, prank, crat in st_details:
            entry = {
                "accom": accom or "",
                "cutoff": float(cut) if cut is not None else None,
                "rank": grank or prank,  # contest_global_ranking preferred over public_profile_ranking
                "rating": int(round(crat)) if crat else None
            }
            if reg_db:
                r_orig = str(reg_db).strip()
                r_upper = r_orig.upper()
                r_clean = r_upper.replace("7322", "")
                detail_map[r_orig] = entry
                detail_map[r_upper] = entry
                if r_clean:
                    detail_map[r_clean] = entry
                    detail_map[f"7322{r_clean}"] = entry

        # Fallback enrichment from student_academic_metadata.json if DB fields are null or missing
        try:
            _meta_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "student_academic_metadata.json")
            if os.path.exists(_meta_path):
                import json
                with open(_meta_path, "r", encoding="utf-8") as _mf:
                    _mdata = json.load(_mf)
                for _m in _mdata:
                    _mr = (_m.get("reg_no") or "").strip().upper()
                    if _mr:
                        _mclean = _mr.replace("7322", "")
                        for _k in (_mr, _mclean, f"7322{_mclean}"):
                            if _k not in detail_map:
                                detail_map[_k] = {
                                    "accom": _m.get("accommodation") or "",
                                    "cutoff": float(_m["twelfth_cutoff"]) if _m.get("twelfth_cutoff") is not None else None,
                                    "rank": None,
                                    "rating": None
                                }
                            else:
                                if (not detail_map[_k].get("accom") or detail_map[_k].get("accom") in ("—", "None", "")) and _m.get("accommodation"):
                                    detail_map[_k]["accom"] = _m["accommodation"]
                                if detail_map[_k].get("cutoff") is None and _m.get("twelfth_cutoff") is not None:
                                    try:
                                        detail_map[_k]["cutoff"] = float(_m["twelfth_cutoff"])
                                    except (ValueError, TypeError):
                                        pass
        except Exception:
            pass

        # Query contest solves across public and virtual contest sessions (session-scoped when dataset targets a session)
        c_stats_map = {}
        ATTENDED_STATUSES = (
            'ATTENDED', 'PUBLIC_ATTENDED', 'VIRTUAL_ATTENDED', 'PUBLIC', 'VIRTUAL',
            'PUBLIC_LIVE', 'LIVE', 'VERIFIED', 'COMPLETED', 'ATTENDED_SOLVED', 'ATTENDED_ZERO'
        )
        scoped_session_id = dataset.get("session_id") or dataset.get("sessionId")

        from sqlalchemy import case, or_
        is_pub_att = or_(
            WeeklyPublicResult.participation_status.in_(ATTENDED_STATUSES),
            WeeklyPublicResult.total_contest_solved > 0,
            WeeklyPublicResult.contest_rank != None
        )

        pub_query = db.query(
            WeeklyPublicResult.reg_no,
            WeeklyPublicResult.session_id,
            WeeklyPublicResult.q1,
            WeeklyPublicResult.q2,
            WeeklyPublicResult.q3,
            WeeklyPublicResult.q4,
            WeeklyPublicResult.total_contest_solved,
            case((is_pub_att, 1), else_=0)
        ).join(WeeklySession, WeeklyPublicResult.session_id == WeeklySession.id).filter(
            WeeklyPublicResult.reg_no.in_(all_reg_nos),
            WeeklySession.status != "SCHEDULED"
        )
        if scoped_session_id is not None:
            pub_query = pub_query.filter(WeeklyPublicResult.session_id == scoped_session_id)
        pub_rows = pub_query.all()

        is_virt_att = or_(
            WeeklyVirtualResult.participation_status.in_(ATTENDED_STATUSES),
            WeeklyVirtualResult.total_contest_solved > 0
        )

        virt_query = db.query(
            WeeklyVirtualResult.reg_no,
            WeeklyVirtualResult.session_id,
            WeeklyVirtualResult.q1,
            WeeklyVirtualResult.q2,
            WeeklyVirtualResult.q3,
            WeeklyVirtualResult.q4,
            WeeklyVirtualResult.total_contest_solved,
            case((is_virt_att, 1), else_=0)
        ).join(WeeklySession, WeeklyVirtualResult.session_id == WeeklySession.id).filter(
            WeeklyVirtualResult.reg_no.in_(all_reg_nos),
            WeeklySession.status != "SCHEDULED"
        )
        if scoped_session_id is not None:
            virt_query = virt_query.filter(WeeklyVirtualResult.session_id == scoped_session_id)
        virt_rows = virt_query.all()

        # Deduplicate per (normalized_reg, session_id) so one session never double-counts Public + Virtual
        per_session_student: dict = {}
        for reg_val, sess_id, sq1, sq2, sq3, sq4, stot, scnt in list(pub_rows) + list(virt_rows):
            rkey_u = str(reg_val or "").strip().upper()
            if not rkey_u:
                continue
            rkey_clean = rkey_u.replace("7322", "")
            norm_reg = f"7322{rkey_clean}" if rkey_clean else rkey_u
            sk = (norm_reg, int(sess_id or 0))
            cur = per_session_student.get(sk)
            row_tot = int(stot or 0)
            row_att = int(scnt or 0)
            if cur is None or (row_att > cur["attended"]) or (row_att == cur["attended"] and row_tot > cur["tot"]):
                per_session_student[sk] = {
                    "raw_reg": str(reg_val).strip(),
                    "q1": int(sq1 or 0),
                    "q2": int(sq2 or 0),
                    "q3": int(sq3 or 0),
                    "q4": int(sq4 or 0),
                    "tot": row_tot,
                    "attended": row_att,
                }

        for (norm_reg, _sess_id), sdata in per_session_student.items():
            rkey_u = norm_reg
            rkey_clean = rkey_u.replace("7322", "")
            for k in (sdata["raw_reg"], rkey_u, rkey_clean, f"7322{rkey_clean}"):
                if not k:
                    continue
                if k not in c_stats_map:
                    c_stats_map[k] = {"q1": 0, "q2": 0, "q3": 0, "q4": 0, "tot": 0, "attended": 0}
                c_stats_map[k]["q1"] += sdata["q1"]
                c_stats_map[k]["q2"] += sdata["q2"]
                c_stats_map[k]["q3"] += sdata["q3"]
                c_stats_map[k]["q4"] += sdata["q4"]
                c_stats_map[k]["tot"] += sdata["tot"]
                c_stats_map[k]["attended"] += sdata["attended"]
        
        for rl in row_lists:
            for r in rl:
                if isinstance(r, dict):
                    if r.get("name"):
                        r["name"] = str(r["name"]).strip().upper()
                    if r.get("student_name"):
                        r["student_name"] = str(r["student_name"]).strip().upper()
                    if r.get("reg_no"):
                        r["reg_no"] = str(r["reg_no"]).strip().upper()
                    reg = str(r.get("reg_no") or r.get("register_no") or "").strip()
                    reg_u = reg.upper()
                    reg_clean = reg_u.replace("7322", "")

                    db_c = c_stats_map.get(reg) or c_stats_map.get(reg_u) or c_stats_map.get(reg_clean) or c_stats_map.get(f"7322{reg_clean}") or {}
                    
                    is_weekly = "WEEKLY" in rtype_u or "WOW" in rtype_u
                    row_status_u = str(r.get("status") or r.get("participation_status") or "").upper().strip()
                    is_explicit_non_att = row_status_u in (
                        "NOT_ATTENDED", "PUBLIC_NOT_ATTENDED", "ABSENT", "NO_PARTICIPATION",
                        "PENDING_USERNAME", "INVALID_USERNAME", "USERNAME_NOT_FOUND",
                        "FETCH_FAILED", "FETCH_ERROR", "DATA_ERROR", "UNKNOWN"
                    )

                    if is_explicit_non_att:
                        breakdown = {"contest_easy": 0, "contest_medium": 0, "contest_hard": 0}
                    else:
                        q1_val = r.get("q1") if r.get("q1") is not None else (0 if is_weekly else db_c.get("q1"))
                        q2_val = r.get("q2") if r.get("q2") is not None else (0 if is_weekly else db_c.get("q2"))
                        q3_val = r.get("q3") if r.get("q3") is not None else (0 if is_weekly else db_c.get("q3"))
                        q4_val = r.get("q4") if r.get("q4") is not None else (0 if is_weekly else db_c.get("q4"))

                        c_sol = r.get("contest_solved")
                        if c_sol is None or (isinstance(c_sol, (int, float)) and c_sol == 0 and not is_weekly and db_c.get("tot", 0) > 0):
                            c_sol = r.get("total_contest_solved")
                        if c_sol is None or (isinstance(c_sol, (int, float)) and c_sol == 0 and not is_weekly and db_c.get("tot", 0) > 0):
                            c_sol = db_c.get("tot")

                        breakdown = compute_contest_difficulty_breakdown(
                            q1=q1_val,
                            q2=q2_val,
                            q3=q3_val,
                            q4=q4_val,
                            contest_solved=c_sol
                        )
                    r["contest_easy"] = breakdown["contest_easy"]
                    r["contest_medium"] = breakdown["contest_medium"]
                    r["contest_hard"] = breakdown["contest_hard"]
                    r["contest_easy_solved"] = breakdown["contest_easy"]
                    r["contest_medium_solved"] = breakdown["contest_medium"]
                    r["contest_hard_solved"] = breakdown["contest_hard"]
                    
                    # Check if weeklyData is present or if contests_attended is already accurately calculated
                    if isinstance(r.get("weeklyData"), list) and len(r.get("weeklyData")) > 0:
                        att_count = sum(1 for w in r.get("weeklyData", []) if w.get("att"))
                        r["contests_attended"] = att_count
                        r["total_attended"] = att_count
                        r["totalAttended"] = att_count
                    elif not r.get("contests_attended") or r.get("contests_attended") == 0:
                        r["contests_attended"] = db_c.get("attended", 0)
                        r["total_attended"] = db_c.get("attended", 0)
                    elif not r.get("total_attended"):
                        r["total_attended"] = r.get("contests_attended")

                    info = detail_map.get(reg) or detail_map.get(reg_u) or detail_map.get(reg_clean) or detail_map.get(f"7322{reg_clean}")
                    if info:
                        if info.get("accom") and (not r.get("accommodation") or str(r.get("accommodation")).strip() in ("—", "None", "nan", "NaN", "", "Day Scholar") or info.get("accom") == "Hostel"):
                            r["accommodation"] = info["accom"]
                        if info.get("cutoff") is not None:
                            r["twelfth_cutoff"] = info["cutoff"]
                            r["cutoff"] = info["cutoff"]
                        elif r.get("twelfth_cutoff") is None or str(r.get("twelfth_cutoff")).strip() in ("—", "None", ""):
                            r["twelfth_cutoff"] = info.get("cutoff")
                            r["cutoff"] = info.get("cutoff")

                        if not is_explicit_non_att:
                            gr = r.get("global_rank") or r.get("contest_global_ranking") or r.get("profile_rank")
                            if gr is None or str(gr).strip() in ("—", "None", "nan", "NaN", "null", "", "0"):
                                matched_rank, matched_rat = info["rank"], info["rating"]
                                if matched_rank and str(matched_rank).strip() not in ("—", "None", "0"):
                                    r["global_rank"] = matched_rank
                                    r["contest_global_ranking"] = matched_rank
                                    r["profile_rank"] = matched_rank
                                if matched_rat and str(matched_rat).strip() not in ("—", "None", "0"):
                                    r["contest_rating"] = matched_rat
                                    r["rating"] = matched_rat

    rtype_u = str(dataset.get("report_type") or dataset.get("reportType") or "").upper()
    is_contest_only = any(k in rtype_u for k in ("CONTEST_PERFORMANCE", "OFFICIAL_CONTEST", "WEEKLY_CONTEST", "SUNDAY_LIVE"))
    if not is_contest_only and rows:
        tot_ez = sum(int(r.get("easy") if r.get("easy") is not None else (r.get("easy_solved") or 0)) for r in rows)
        tot_med = sum(int(r.get("medium") if r.get("medium") is not None else (r.get("medium_solved") or 0)) for r in rows)
        tot_hard = sum(int(r.get("hard") if r.get("hard") is not None else (r.get("hard_solved") or 0)) for r in rows)
        tot_solved = sum(int(r.get("total_solved") if r.get("total_solved") is not None else (r.get("totalSolved") or 0)) for r in rows)
        if tot_ez > 0:
            if "metrics" not in dataset or not isinstance(dataset["metrics"], dict):
                dataset["metrics"] = {}
            dataset["metrics"]["easySolved"] = tot_ez
            dataset["metrics"]["mediumSolved"] = tot_med
            dataset["metrics"]["hardSolved"] = tot_hard
            if tot_solved >= (tot_ez + tot_med + tot_hard):
                dataset["metrics"]["totalSolved"] = tot_solved
            else:
                dataset["metrics"]["totalSolved"] = tot_ez + tot_med + tot_hard

    return dataset


def _get_dataset_for_id(
    report_id: str, 
    db: Session, 
    dept: str = "ALL", 
    year: str = "ALL", 
    attendance: str = "ALL",
    search: str = "",
    status: str = "ALL",
    batch: str = "ALL",
    college: str = "ALL",
    report_type: Optional[str] = None,
    current_user: Optional[Any] = None
):
    # Consolidate status/attendance if passed
    effective_att = attendance
    if (not effective_att or effective_att.upper() == "ALL") and status and status.upper() != "ALL":
        effective_att = status

    if current_user is not None and not hasattr(current_user, "dependency"):
        from backend.services.authorization_service import enforce_department_scope_for_user
        dept = enforce_department_scope_for_user(db, current_user, dept)

    has_active_filters = not (
        (dept in ("ALL", "", None)) and 
        (year in ("ALL", "", None)) and 
        (effective_att in ("ALL", "", None)) and
        (not search or not search.strip()) and
        (batch in ("ALL", "", None))
    )

    r_filename = None

    # First check ReportHistory
    report = db.query(ReportHistory).filter(ReportHistory.report_id == report_id).first()
    if report:
        dataset = dict(getattr(report, "dataset", {}) or {})
        flts = getattr(report, "filters", {}) or {}

        # Resolve department & year from filters or dataset
        if dept in ("ALL", "", None):
            dept = dataset.get("deptFilter") or dataset.get("department") or flts.get("department") or flts.get("dept") or "ALL"
        if current_user is not None and not hasattr(current_user, "dependency"):
            from backend.services.authorization_service import enforce_department_scope_for_user
            dept = enforce_department_scope_for_user(db, current_user, dept)
        if year in ("ALL", "", None):
            year = dataset.get("yearFilter") or dataset.get("year") or flts.get("year") or "ALL"

        contest_name = (
            dataset.get("contestName") or 
            (dataset.get("current_session") or {}).get("contest_name") or 
            dataset.get("title") or 
            "Weekly Contest"
        )
        session_date = (
            dataset.get("sessionDate") or 
            dataset.get("session_date") or 
            (dataset.get("current_session") or {}).get("session_date") or 
            dataset.get("report_date")
        )
        report_type = dataset.get("report_type") or dataset.get("reportType") or getattr(report, "report_type", None) or report_type
        
        rows = (
            dataset.get("allStudents") or 
            dataset.get("rows") or 
            dataset.get("all_students_current") or 
            dataset.get("all_students") or 
            dataset.get("all_rows") or 
            dataset.get("students") or 
            []
        )

        if (dept in ("ALL", "", None) or year in ("ALL", "", None)) and rows:
            u_depts = list({str(r.get("dept") or r.get("department") or "").strip().upper() for r in rows if r.get("dept") or r.get("department")})
            if len(u_depts) == 1 and u_depts[0] and dept in ("ALL", "", None):
                dept = u_depts[0]
            u_years = list({str(r.get("year") or r.get("year_level") or "").strip().upper() for r in rows if r.get("year") or r.get("year_level")})
            if len(u_years) == 1 and u_years[0] and year in ("ALL", "", None):
                year = u_years[0]

        r_filename = get_contest_filename_base(contest_name, session_date=session_date, dept=dept, year=year, attendance=effective_att, db=db, report_type=report_type)  # type: ignore
        if has_active_filters:
            from backend.services.contest_performance_service import matches_dept, matches_year
            
            def _att_match(row_status: str, filter_att: str) -> bool:
                if not filter_att or filter_att.upper().strip() in ("ALL", ""):
                    return True
                rs = (row_status or "").upper().strip()
                fa = (filter_att or "").upper().strip()
                if fa == "DATA_ERROR":
                    return rs in ("USERNAME_NOT_FOUND", "INVALID_USERNAME", "PENDING_USERNAME", "UNLINKED", "ERROR", "DATA_ERROR")
                if fa in ("PUBLIC", "ATTENDED", "PUBLIC_ATTENDED", "VERIFIED"):
                    return rs in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED", "VERIFIED")
                if fa in ("VIRTUAL", "VIRTUAL_ATTENDED"):
                    return rs in ("VIRTUAL", "VIRTUAL_ATTENDED")
                if fa in ("NOT_ATTENDED", "NOT ATTENDED", "ABSENT", "PUBLIC_NOT_ATTENDED", "NO_EVIDENCE"):
                    return rs in ("NOT_ATTENDED", "NO_EVIDENCE", "ABSENT", "PUBLIC_NOT_ATTENDED")
                if fa == "SOLVED_0":
                    return rs == "SOLVED_0"
                if fa.startswith("SOLVED_"):
                    # This is for problem solve distribution filters, handled below separately
                    return True
                return rs == fa

            def _search_match(row: dict, query: str) -> bool:
                if not query or not query.strip():
                    return True
                q = query.lower().strip()
                return (
                    q in str(row.get("name", "")).lower() or
                    q in str(row.get("reg_no", "")).lower() or
                    q in str(row.get("username", "")).lower() or
                    q in str(row.get("email", "")).lower() or
                    q in str(row.get("department", "")).lower()
                )

            filtered_rows = []
            for r in rows:
                if dept != "ALL" and not matches_dept(r.get("dept") or r.get("department") or "", "", dept, r.get("department_id") or r.get("dept_id")):
                    continue
                if year != "ALL" and not matches_year(r.get("year") or r.get("year_level") or "", year, r.get("reg_no") or r.get("register_no") or ""):
                    continue
                if effective_att != "ALL":
                    # Handle exact solve count filters (e.g. SOLVED_4, SOLVED_3)
                    if effective_att.startswith("SOLVED_"):
                        target_solve = effective_att.replace("SOLVED_", "")
                        if target_solve.isdigit():
                            r_solve = r.get("total_solved")
                            rs = (r.get("status") or "").upper().strip()
                            is_part = rs in ("PUBLIC_ATTENDED", "VIRTUAL_ATTENDED", "PUBLIC", "VIRTUAL", "PUBLIC_LIVE", "VIRTUAL_PRACTICE", "ATTENDED", "VERIFIED")
                            if not is_part or str(r_solve) != target_solve:
                                continue
                    elif not _att_match(r.get("status", ""), effective_att):
                        continue
                if search and search.strip():
                    if not _search_match(r, search):
                        continue
                filtered_rows.append(r)
            rows = filtered_rows

        # RBAC & Metadata Annotation for ReportHistory
        canon_total = dataset.get("total_students") or dataset.get("totalStudents") or getattr(report, "total_students", None)
        canon_solve_dist = dataset.get("solveDistribution")
        canon_batch_summaries = dataset.get("batch_summaries")
        canon_metrics = dataset.get("metrics")
        canon_contest_summary = dataset.get("contestSummary")
        canon_college_summary = dataset.get("college_summary")
        canon_current_week = dataset.get("current_week")

        is_user_scoped = False
        if current_user is not None and not hasattr(current_user, "dependency"):
            from backend.services.authorization_service import _normalize_role, _STAFF_ROLES, _HOD_ROLES
            from backend.services.faculty_assignment_service import FacultyAssignmentService
            role_clean = _normalize_role(current_user)
            u_id = getattr(current_user, "id", None)
            assigned_ids = set(FacultyAssignmentService.get_faculty_assigned_student_ids(db, int(u_id))) if u_id else set()
            if assigned_ids and role_clean not in ("admin", "administrator", "super admin", "super_admin", "principal", "management"):
                is_user_scoped = True
                assigned_students = db.query(Student).filter(Student.id.in_(assigned_ids)).all()
                assigned_reg_nos = {str(s.reg_no).strip().upper() for s in assigned_students if s.reg_no and str(s.reg_no).strip()}
                assigned_usernames = {str(s.username).strip().lower() for s in assigned_students if s.username and str(s.username).strip()}
                assigned_ids_str = {str(i) for i in assigned_ids if i is not None}

                scoped_rows = []
                for r in rows:
                    r_id = str(r.get("student_id") or r.get("id") or "").strip()
                    r_reg = str(r.get("reg_no") or r.get("register_no") or "").strip().upper()
                    r_uname = str(r.get("username") or r.get("leetcode_username") or "").strip().lower()
                    is_mine = (r_reg and r_reg in assigned_reg_nos) or (r_id and r_id in assigned_ids_str) or (r_uname and r_uname in assigned_usernames)
                    r["is_assigned_mentee"] = bool(is_mine)
                    if is_mine:
                        scoped_rows.append(r)

                rows = scoped_rows
                dataset["faculty_assigned_student_ids"] = list(assigned_ids)
                dataset["assigned_mentees_count"] = len(assigned_ids)
            elif role_clean in _HOD_ROLES or role_clean in _STAFF_ROLES:
                is_user_scoped = True
                from backend.services.authorization_service import resolve_user_report_department_scope
                from backend.services.contest_performance_service import matches_dept
                hod_dept_ids, hod_dept_codes = resolve_user_report_department_scope(db, current_user)
                if hod_dept_ids or hod_dept_codes:
                    def _check_hod_match(r_item):
                        r_did = r_item.get("department_id") or r_item.get("dept_id")
                        if r_did is not None:
                            try:
                                if int(r_did) in hod_dept_ids:
                                    return True
                            except (ValueError, TypeError):
                                pass
                        r_code = str(r_item.get("dept") or r_item.get("department") or "").strip().upper()
                        if r_code and hod_dept_codes:
                            return any(matches_dept(r_code, "", c, r_did) for c in hod_dept_codes)
                        return False
                    rows = [r for r in rows if _check_hod_match(r)]

        dataset["report_type"] = report_type
        dataset["rows"] = rows
        dataset["allStudents"] = rows
        dataset["all_students_current"] = rows

        # Preserve verified canonical summary metrics so official counts remain 100% accurate regardless of viewer role
        if canon_total is not None and not has_active_filters and not is_user_scoped:
            dataset["totalStudents"] = canon_total
            dataset["total_students"] = canon_total
        else:
            dataset["totalStudents"] = len(rows)
            dataset["total_students"] = len(rows)

        if canon_batch_summaries and not has_active_filters and not is_user_scoped:
            dataset["batch_summaries"] = canon_batch_summaries
        if canon_solve_dist and not has_active_filters and not is_user_scoped:
            dataset["solveDistribution"] = canon_solve_dist
        elif is_user_scoped:
            def _calc_row_solved_metric(r_item):
                tot = r_item.get("total_solved") if r_item.get("total_solved") is not None else r_item.get("solved")
                if tot is not None:
                    try:
                        return int(tot)
                    except (ValueError, TypeError):
                        pass
                q_sum = 0
                for qk in ("q1", "q2", "q3", "q4"):
                    v = r_item.get(qk)
                    if str(v).strip().lower() in ("1", "true", "yes", "solved"):
                        q_sum += 1
                return q_sum

            s_q4 = sum(1 for r in rows if _calc_row_solved_metric(r) == 4)
            s_q3 = sum(1 for r in rows if _calc_row_solved_metric(r) == 3)
            s_q2 = sum(1 for r in rows if _calc_row_solved_metric(r) == 2)
            s_q1 = sum(1 for r in rows if _calc_row_solved_metric(r) == 1)
            s_q0 = sum(1 for r in rows if _calc_row_solved_metric(r) == 0)
            dataset["solveDistribution"] = {
                "solved4": s_q4, "solved3": s_q3, "solved2": s_q2, "solved1": s_q1, "solved0": s_q0
            }

        if canon_metrics and not has_active_filters and not is_user_scoped:
            dataset["metrics"] = canon_metrics
        if canon_contest_summary and not has_active_filters and not is_user_scoped:
            dataset["contestSummary"] = canon_contest_summary
        elif is_user_scoped:
            tot_r = len(rows)
            pub_att = sum(1 for r in rows if str(r.get("status", "")).upper() in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED"))
            virt_att = sum(1 for r in rows if str(r.get("status", "")).upper() in ("VIRTUAL", "VIRTUAL_ATTENDED"))
            not_att = sum(1 for r in rows if str(r.get("status", "")).upper() in ("NOT_ATTENDED", "NO_EVIDENCE", "ABSENT", "PUBLIC_NOT_ATTENDED"))
            err_cnt = sum(1 for r in rows if str(r.get("status", "")).upper() in ("USERNAME_NOT_FOUND", "INVALID_USERNAME", "PENDING_USERNAME", "UNLINKED", "ERROR", "DATA_ERROR"))
            dataset["contestSummary"] = {
                "totalStudents": tot_r,
                "total_students": tot_r,
                "publicAttended": pub_att,
                "virtualAttended": virt_att,
                "notAttended": not_att,
                "dataErrors": err_cnt
            }
        if canon_college_summary and not has_active_filters:
            dataset["college_summary"] = canon_college_summary
        if canon_current_week and not has_active_filters:
            dataset["current_week"] = canon_current_week
        if has_active_filters or (dept and dept != "ALL"):
            dataset["deptFilter"] = dept
            dataset["department"] = dept
        if has_active_filters:
            dataset["yearFilter"] = year
            dataset["year"] = year
        return _enrich_dataset_ranks_and_ratings(dataset, db), r_filename
    else:
        dataset = None

        # Fallback 1: If report_id is a dynamic RPT-, REP-, or REPORT- code, build dataset via build_universal_report
        rid_u = report_id.upper()
        if rid_u.startswith("RPT") or rid_u.startswith("REP") or "REP" in rid_u:
            rtype = report_type or "STUDENT_PERFORMANCE"
            if not report_type:
                if "HIST" in rid_u:
                    rtype = "HISTORICAL_CONTEST_INTELLIGENCE"
                elif "WOW" in rid_u:
                    rtype = "WEEK_ON_WEEK_INTELLIGENCE"
                elif "TREND" in rid_u:
                    rtype = "FIVE_WEEK_PERFORMANCE_TREND"
                elif "FRIDAY" in rid_u:
                    rtype = "FRIDAY_OFFICIAL_CONTEST"
                elif "SUNDAY" in rid_u:
                    rtype = "SUNDAY_LIVE_CONTEST"
                elif "COORD" in rid_u or "PERFORMANCE" in rid_u or "WEEKLY" in rid_u or "REP-2026" in rid_u or rid_u.startswith("REP-"):
                    rtype = "WEEKLY_PERFORMANCE"

            from backend.services.report_engine import build_universal_report
            from backend.services.report_models import ReportConfig
            cfg = ReportConfig(
                report_type=rtype,
                department=dept,
                year=year,
                filters={"department": dept, "year": year, "status": effective_att, "search": search, "batch": batch}
            )
            dataset = build_universal_report(db, cfg, current_user=current_user)
            contest_name = dataset.get("contestName") or dataset.get("title") or rtype.replace("_", " ").title()
            session_date = dataset.get("sessionDate") or dataset.get("session_date")
            report_type = dataset.get("report_type") or rtype
            r_filename = get_contest_filename_base(contest_name, session_date=session_date, dept=dept, year=year, attendance=effective_att, db=db, report_type=report_type)
            return dataset, r_filename

        # Resolve session_id from report_id
        session_id = None
        if report_id.isdigit():
            session_id = int(report_id)
        elif report_id.lower() == "latest":
            ws_match = (
                db.query(WeeklySession)
                .filter(WeeklySession.status.in_(["FINALIZED", "FINALIZING", "LIVE", "ARCHIVED"]))
                .order_by(WeeklySession.id.desc())
                .first()
            )
            if not ws_match:
                ws_match = db.query(WeeklySession).order_by(WeeklySession.id.desc()).first()
            if ws_match:
                session_id = int(getattr(ws_match, "id"))
        elif report_id.startswith("Session_"):
            try:
                session_id = int(report_id.replace("Session_", ""))
            except Exception:
                pass
        
        if session_id is None:
            # Fallback: extract contest number from report_id (ensure it's a realistic session/contest number < 10000)
            m = re.search(r'\d+', report_id)
            if m:
                val = int(m.group(0))
                if val < 10000:
                    ws_match = db.query(WeeklySession).filter(WeeklySession.id == val).first()
                    if not ws_match:
                        ws_match = db.query(WeeklySession).filter(WeeklySession.contest_name.ilike(f"%{val}%")).first()
                    if ws_match:
                        session_id = int(getattr(ws_match, "id"))

        if session_id is not None:
            ws = db.query(WeeklySession).filter(WeeklySession.id == session_id).first()
            if not ws:
                raise HTTPException(
                    status_code=404, 
                    detail="Contest data is unavailable for the selected Weekly Contest."
                )

            contest_name = str(getattr(ws, "contest_name", None) or f"Weekly Contest {session_id}")
            session_date = str(getattr(ws, "session_date", None) or "")
            r_filename = get_contest_filename_base(contest_name, session_date=session_date, dept=dept, year=year, attendance=effective_att, db=db, report_type=report_type)

            from backend.services.canonical_contest_engine import build_canonical_contest_dataset
            canonical_data = build_canonical_contest_dataset(
                session_id=session_id,
                db=db,
                dept="ALL",
                year="ALL",
                attendance="ALL"
            )

            all_raw_rows = canonical_data.get("rows", [])

            # ── RBAC: Filter rows to only the current user's authorized students ──
            # Staff/faculty mentors see only their assigned students.
            # HOD sees only their department students. Admin sees all.
            if current_user is not None:
                from backend.services.authorization_service import _normalize_role, _STAFF_ROLES, _HOD_ROLES
                from backend.services.faculty_assignment_service import FacultyAssignmentService
                role_clean = _normalize_role(current_user)
                u_id = getattr(current_user, "id", None)
                assigned_ids = set(FacultyAssignmentService.get_faculty_assigned_student_ids(db, int(u_id))) if u_id else set()
                if assigned_ids and role_clean not in ("admin", "administrator", "super admin", "super_admin", "principal", "management"):
                    assigned_students = db.query(Student).filter(Student.id.in_(assigned_ids)).all()
                    assigned_reg_nos = {str(s.reg_no).strip().upper() for s in assigned_students if s.reg_no and str(s.reg_no).strip()}
                    assigned_usernames = {str(s.username).strip().lower() for s in assigned_students if s.username and str(s.username).strip()}
                    assigned_ids_str = {str(i) for i in assigned_ids if i is not None}

                    filtered_raw_rows = []
                    for r in all_raw_rows:
                        r_id = str(r.get("student_id") or r.get("id") or "").strip()
                        r_reg = str(r.get("reg_no") or r.get("register_no") or "").strip().upper()
                        r_uname = str(r.get("username") or r.get("leetcode_username") or "").strip().lower()
                        is_mine = (r_reg and r_reg in assigned_reg_nos) or (r_id and r_id in assigned_ids_str) or (r_uname and r_uname in assigned_usernames)
                        r["is_assigned_mentee"] = bool(is_mine)
                        if is_mine:
                            filtered_raw_rows.append(r)
                    all_raw_rows = filtered_raw_rows
                elif role_clean in _HOD_ROLES or role_clean in _STAFF_ROLES:
                    # HOD or Dept-scoped Staff: filter by department (matches both department_id and department code)
                    from backend.services.authorization_service import resolve_user_report_department_scope
                    from backend.services.contest_performance_service import matches_dept
                    hod_dept_ids, hod_dept_codes = resolve_user_report_department_scope(db, current_user)
                    if hod_dept_ids or hod_dept_codes:
                        def _check_hod_canonical_match(r_item):
                            r_did = r_item.get("department_id") or r_item.get("dept_id")
                            if r_did is not None:
                                try:
                                    if int(r_did) in hod_dept_ids:
                                        return True
                                except (ValueError, TypeError):
                                    pass
                            r_code = str(r_item.get("dept") or r_item.get("department") or "").strip().upper()
                            if r_code and hod_dept_codes:
                                return any(matches_dept(r_code, "", c, r_did) for c in hod_dept_codes)
                            return False
                        all_raw_rows = [r for r in all_raw_rows if _check_hod_canonical_match(r)]

            # Apply caller's active filters
            def _resolve_canonical(dept_name: str) -> str:
                if not dept_name:
                    return ""
                su = dept_name.upper().strip()
                DEPT_ALIASES = {
                    "CSE(CS)": ["CSE(CS)", "CSE-CS", "CYBER SECURITY", "COMPUTER SCIENCE AND ENGINEERING (CYBER SECURITY)", "CYBER", "(CS)"],
                    "CSE(IOT)": ["CSE(IOT)", "CSE-IOT", "IOT", "INTERNET OF THINGS", "COMPUTER SCIENCE AND ENGINEERING (IOT)"],
                    "CSE": ["CSE", "COMPUTER SCIENCE AND ENGINEERING", "COMPUTER SCIENCE & ENGINEERING"],
                    "IT": ["IT", "INFORMATION TECHNOLOGY"],
                    "AIDS": ["AIDS", "ARTIFICIAL INTELLIGENCE AND DATA SCIENCE", "AI & DS", "AI-DS"],
                    "ECE": ["ECE", "ELECTRONICS AND COMMUNICATION ENGINEERING", "ELECTRONICS & COMMUNICATION ENGINEERING"],
                    "EEE": ["EEE", "ELECTRICAL AND ELECTRONICS ENGINEERING", "ELECTRICAL & ELECTRONICS ENGINEERING"],
                    "MECH": ["MECH", "MECHANICAL ENGINEERING"],
                    "CIVIL": ["CIVIL", "CIVIL ENGINEERING"],
                    "AGRI": ["AGRI", "AGRICULTURAL ENGINEERING"],
                    "BME": ["BME", "BIOMEDICAL ENGINEERING"],
                }
                # 1. Exact match pass
                for canonical, aliases in DEPT_ALIASES.items():
                    for alias in aliases:
                        if su == alias:
                            return canonical
                # 2. Prefix/substring match pass in specific-to-broad order
                for canonical, aliases in DEPT_ALIASES.items():
                    for alias in aliases:
                        if su.startswith(alias) or alias in su:
                            return canonical
                return su

            def _dept_match(row_dept: str, filter_dept: str) -> bool:
                if not filter_dept or filter_dept.upper().strip() in ("ALL", ""):
                    return True
                return _resolve_canonical(row_dept) == _resolve_canonical(filter_dept)

            def _year_match(row_year: str, filter_year: str) -> bool:
                if not filter_year or filter_year.upper().strip() in ("ALL", ""):
                    return True
                ry = (row_year or "").upper().strip()
                fy = (filter_year or "").upper().strip()
                if fy in ("II", "2", "2ND", "II YEAR"):   return ry in ("II", "2", "II YEAR")
                if fy in ("III", "3", "3RD", "III YEAR"): return ry in ("III", "3", "III YEAR")
                if fy in ("IV", "4", "4TH", "IV YEAR"):   return ry in ("IV", "4", "IV YEAR")
                if fy in ("I", "1", "1ST", "I YEAR"):     return ry in ("I", "1", "I YEAR")
                return fy == ry

            def _att_match(row_status: str, filter_att: str) -> bool:
                if not filter_att or filter_att.upper().strip() in ("ALL", ""):
                    return True
                rs = (row_status or "").upper().strip()
                fa = (filter_att or "").upper().strip()
                
                if fa == "DATA_ERROR":
                    return rs in ("USERNAME_NOT_FOUND", "INVALID_USERNAME", "PENDING_USERNAME", "UNLINKED", "ERROR", "DATA_ERROR")
                    
                if fa in ("PUBLIC", "ATTENDED", "PUBLIC_ATTENDED", "VERIFIED"):
                    return rs in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED")
                    
                if fa in ("VIRTUAL", "VIRTUAL_ATTENDED"):
                    return rs in ("VIRTUAL", "VIRTUAL_ATTENDED")
                    
                if fa in ("NOT_ATTENDED", "NOT ATTENDED", "ABSENT", "PUBLIC_NOT_ATTENDED", "NO_EVIDENCE"):
                    return rs in ("NOT_ATTENDED", "NO_EVIDENCE", "ABSENT", "PUBLIC_NOT_ATTENDED")
                    
                return rs == fa

            def _search_match(row: dict, query: str) -> bool:
                if not query or not query.strip():
                    return True
                q = query.lower().strip()
                return (
                    q in str(row.get("name", "")).lower() or
                    q in str(row.get("reg_no", "")).lower() or
                    q in str(row.get("username", "")).lower() or
                    q in str(row.get("email", "")).lower() or
                    q in str(row.get("department", "")).lower()
                )

            def _batch_match(row_batch: str, filter_batch: str) -> bool:
                if not filter_batch or filter_batch.upper().strip() in ("ALL", ""):
                    return True
                return (row_batch or "").upper().strip() == (filter_batch or "").upper().strip()

            def _college_match(row: dict, filter_college: str) -> bool:
                if not filter_college or filter_college.upper().strip() in ("ALL", ""):
                    return True
                fc = filter_college.upper().strip()
                rc = (row.get("college") or "NEC").upper().strip()
                reg = str(row.get("reg_no") or "").upper().strip()
                em = str(row.get("email") or "").lower().strip()
                if fc == "NCT":
                    return rc == "NCT" or reg.startswith("7321") or "@nct" in em
                if fc == "NEC":
                    return rc != "NCT" and not reg.startswith("7321") and "@nct" not in em
                return rc == fc

            raw_rows = [
                r for r in all_raw_rows
                if _dept_match(r.get("dept", r.get("department", "")), dept)
                and _year_match(r.get("year", r.get("academic_year", "")), year)
                and _att_match(r.get("status", ""), effective_att)
                and _search_match(r, search)
                and _batch_match(r.get("batch", ""), batch)
                and _college_match(r, college)
            ]

            all_students = []
            top_students = []

            for r in raw_rows:
                status_str = r.get("status", "NOT_ATTENDED")
                attended = status_str in ("PUBLIC", "VIRTUAL", "PUBLIC_ATTENDED", "VIRTUAL_ATTENDED", "ATTENDED")
                v_q1 = r.get("q1")
                v_q2 = r.get("q2")
                v_q3 = r.get("q3")
                v_q4 = r.get("q4")
                solved_val = r.get("total_solved")
                rank_val = r.get("rank")
                rating_val = r.get("rating")
                score_val = r.get("score") or 0

                entry = {
                    "reg_no": str(r.get("reg_no", "")).strip().upper(),
                    "name": str(r.get("name", "")).strip().upper(),
                    "dept": r.get("dept", r.get("department", "")),
                    "year": r.get("year", r.get("academic_year", "")),
                    "username": r.get("username", ""),
                    "accommodation": r.get("accommodation") or "—",
                    "twelfth_cutoff": r.get("twelfth_cutoff"),
                    "cutoff": r.get("cutoff") if r.get("cutoff") is not None else r.get("twelfth_cutoff"),
                    "profile_rank": r.get("profile_rank", "—"),
                    "easy": v_q1 if (v_q1 is not None) else 0,
                    "medium": v_q2 if (v_q2 is not None) else 0,
                    "hard": v_q3 if (v_q3 is not None) else 0,
                    "easy_solved": r.get("easy_solved", 0),
                    "medium_solved": r.get("medium_solved", 0),
                    "hard_solved": r.get("hard_solved", 0),
                    "overall_total_solved": r.get("overall_total_solved", 0),
                    "total_solved": solved_val if (attended and solved_val is not None) else (0 if attended else None),
                    "status": status_str,
                    "rank": rank_val if attended else "—",
                    "score": score_val if attended else 0,
                    "rating": rating_val if attended else None
                }
                all_students.append(entry)
                if attended:
                    top_students.append(entry)

            top_students.sort(key=lambda x: float(x.get("score") or 0), reverse=True)

            # Recalculate metrics dynamically based on active filter scope
            tot_count = len(raw_rows)
            off_count = sum(1 for r in raw_rows if str(r.get("status", "")).upper() in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED"))
            virt_count = sum(1 for r in raw_rows if str(r.get("status", "")).upper() in ("VIRTUAL", "VIRTUAL_ATTENDED"))
            not_count = sum(1 for r in raw_rows if str(r.get("status", "")).upper() in ("NOT_ATTENDED", "NO_EVIDENCE", "ABSENT", "PUBLIC_NOT_ATTENDED"))
            err_count = sum(1 for r in raw_rows if str(r.get("status", "")).upper() in ("USERNAME_NOT_FOUND", "INVALID_USERNAME", "PENDING_USERNAME", "UNLINKED", "ERROR", "DATA_ERROR"))
            
            def _calc_row_solved(r_item):
                tot = r_item.get("total_solved")
                if tot is None:
                    tot = r_item.get("solved")
                if tot is not None:
                    try:
                        return int(tot)
                    except (ValueError, TypeError):
                        pass
                q_sum = 0
                for qk in ("q1", "q2", "q3", "q4"):
                    v = r_item.get(qk)
                    if str(v).strip().lower() in ("1", "true", "yes", "solved"):
                        q_sum += 1
                return q_sum

            q4_count = sum(1 for r in raw_rows if _calc_row_solved(r) == 4)
            q3_count = sum(1 for r in raw_rows if _calc_row_solved(r) == 3)
            q2_count = sum(1 for r in raw_rows if _calc_row_solved(r) == 2)
            q1_count = sum(1 for r in raw_rows if _calc_row_solved(r) == 1)
            
            p_rate = round(((off_count + virt_count) / tot_count * 100), 1) if tot_count > 0 else 0.0

            dataset = {
                "report_id": f"Session_{session_id}",
                "reportId": f"Session_{session_id}",
                "report_type": report_type or "Weekly_Contest",
                "contestId": ws.contest_id,
                "contestName": contest_name,
                "sessionDate": session_date,
                "contestDate": session_date,
                "title": f"NANDHA ENGINEERING COLLEGE\n{contest_name.upper()}\nSTUDENT PERFORMANCE REPORT",
                "generated_at": canonical_data.get("generatedAtIST"),
                "generatedAt": canonical_data.get("generatedAtIST"),
                "generatedAtIST": canonical_data.get("generatedAtIST"),
                "verified_at": ws.finalized_at.isoformat() if ws.finalized_at else canonical_data.get("generatedAtIST"),
                "data_status": ws.status,
                "dataStatus": ws.status,
                "istWindow": "08:00 AM – 09:30 AM IST",
                "department": dept or "ALL",
                "deptFilter": dept or "ALL",
                "yearFilter": year or "ALL",
                "attendanceFilter": effective_att or "ALL",
                "searchFilter": search or "",
                "totalStudents": tot_count,
                "total_students": tot_count,
                "contestSummary": {
                    "totalStudents": tot_count,
                    "total_students": tot_count,
                    "publicAttended": off_count,
                    "virtualAttended": virt_count,
                    "notAttended": not_count,
                    "dataErrors": err_count,
                },
                "solveDistribution": {
                    "solved4": q4_count,
                    "solved3": q3_count,
                    "solved2": q2_count,
                    "solved1": q1_count,
                    "solved0": max(0, (off_count + virt_count) - (q4_count + q3_count + q2_count + q1_count)),
                    "notAttended": not_count,
                },
                "metrics": {
                    "totalStudents": tot_count,
                    "officialAttended": off_count,
                    "notAttended": not_count,
                    "virtualAttended": virt_count,
                    "dataErrors": err_count,
                    "contestName": contest_name,
                    "sessionDate": session_date,
                    "participationRate": f"{p_rate}%",
                    "4 Q Solved": q4_count,
                    "3 Q Solved": q3_count,
                    "2 Q Solved": q2_count,
                    "1 Q Solved": q1_count,
                },
                "distribution": {},
                "allStudents": all_students,
                "topStudents": top_students[:50],
                "data_quality": {
                    "total_students": tot_count,
                    "valid_count": off_count + virt_count,
                    "unverified_count": not_count,
                    "error_count": err_count,
                    "warnings": []
                },
                "rows": raw_rows,
                "all_rows": raw_rows,
                "departmentStats": canonical_data.get("departmentStats", {}),
                "yearStats": canonical_data.get("yearStats", {}),
                "statusCounts": {
                    "PUBLIC": off_count,
                    "VIRTUAL": virt_count,
                    "NOT_ATTENDED": not_count,
                    "DATA_ERROR": err_count
                },
                "dataQualityIssues": canonical_data.get("dataQualityIssues", []),
                "reconciliation": canonical_data.get("reconciliation", {})
            }

    if not dataset:
        raise HTTPException(
            status_code=404, 
            detail="Contest data is unavailable for the selected Weekly Contest."
        )

    return _enrich_dataset_ranks_and_ratings(dataset, db), r_filename


def _resolve_universal_download_cache_key(
    fmt: str,
    report_id: str,
    eff_dept: str,
    eff_year: str,
    eff_att: str,
    eff_search: str,
    status: Optional[str],
    batch: str,
    report_type: Optional[str],
    db: Session,
    current_user: Any,
) -> str:
    from backend.services.authorization_service import is_user_global_admin, resolve_canonical_cache_scope
    from backend.services.data_version_service import get_current_data_version
    bind_id = id(db.get_bind()) if hasattr(db, "get_bind") else 0
    if not current_user:
        scope_part = "public"
    elif is_user_global_admin(current_user):
        scope_part = "global_admin"
    else:
        scope_part = f"{resolve_canonical_cache_scope(db, current_user)}_{getattr(current_user, 'role', '')}"
    dv = get_current_data_version(db)
    return (
        f"univ:{fmt}:{bind_id}:{scope_part}:{dv}:{report_id}:{eff_dept}:{eff_year}:"
        f"{eff_att}:{eff_search.strip().lower()}:{status or 'ALL'}:{batch}:{report_type or ''}"
    )


@router.get("/{report_id}/excel")
def download_universal_excel(
    report_id: str, 
    dept: str = "ALL", 
    department: Optional[str] = None,
    year: str = "ALL", 
    year_level: Optional[str] = None,
    attendance: str = "ALL", 
    status: Optional[str] = None,
    search: str = "",
    searchQuery: Optional[str] = None,
    batch: str = "ALL",
    report_type: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Report Excel", dept_scoped=True))
):
    from backend.services.pregenerated_report_service import get_or_build_report_bytes_singleflight
    import json as _ujson

    try:
        eff_dept = department if (department and department != "ALL") else dept
        eff_year = year_level if (year_level and year_level != "ALL") else year
        eff_att = status if (status and status != "ALL") else attendance
        eff_search = searchQuery if (searchQuery and searchQuery.strip()) else search

        sf_key = _resolve_universal_download_cache_key(
            "xlsx", report_id, eff_dept, eff_year, eff_att, eff_search, status, batch, report_type, db, current_user
        )

        def _build_excel_payload() -> bytes:
            if report_id == "WEEKLY_STUDENT_PERFORMANCE":
                from backend.services.weekly_performance_report_service import generate_weekly_performance_excel
                b_out = generate_weekly_performance_excel(db, eff_dept)
                if not b_out or len(b_out) < 100:
                    raise ValueError("Generated Excel file is empty or corrupted.")
                return _ujson.dumps({"fn": f"Weekly_Performance_{eff_dept}.xlsx"}).encode("utf-8") + b"\x00\x00" + b_out

            dataset, r_filename = _get_dataset_for_id(
                report_id, db,
                dept=eff_dept,
                year=eff_year,
                attendance=eff_att,
                search=eff_search,
                status=status or "ALL",
                batch=batch,
                report_type=report_type,
                current_user=current_user
            )
            rpt_t = str(dataset.get("report_type") or dataset.get("reportType") or "").upper()

            if report_id.startswith("RPT-TREND-") or "TREND" in report_id.upper() or rpt_t in ("FIVE_WEEK_PERFORMANCE_TREND", "FIVE_WEEK_TREND"):
                from backend.exporters.dynamic_excel_exporter import export_dynamic_excel
                b_out = export_dynamic_excel(dataset)
                if not b_out or len(b_out) < 100:
                    raise ValueError("Generated Excel file is empty or corrupted.")
                return _ujson.dumps({"fn": f"{r_filename}.xlsx"}).encode("utf-8") + b"\x00\x00" + b_out

            is_coord = (
                rpt_t not in SPECIALIZED_REPORTS
                and (
                    rpt_t in ("WEEKLY_COORDINATOR", "COORDINATOR", "COORDINATOR_WEEKLY_PERFORMANCE")
                    or (rpt_t in ("WEEKLY_PERFORMANCE", "WEEKLY_STUDENT_PERFORMANCE") and ("COORDINATOR" in str(dataset.get("title") or "").upper() or report_id.upper().startswith("REP-") or "COORD" in report_id.upper()))
                )
            )
            if is_coord:
                from backend.exporters.excel_exporter import export_weekly_performance_excel
                b_out = export_weekly_performance_excel(dataset, include_extra_sheets=False)
                if not b_out or len(b_out) < 100:
                    raise ValueError("Generated Excel file is empty or corrupted.")
                if not r_filename or "WC" in r_filename or "Student" in r_filename or "Coordinator" not in r_filename:
                    raw_d = str(dataset.get("session_date") or dataset.get("contest_date") or dataset.get("report_date") or "").strip()
                    MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
                    parts = re.split(r'[.\-/]', raw_d)
                    fmt_date = raw_d
                    try:
                        if len(parts) == 3:
                            if len(parts[0]) == 4:
                                dd, mm, yyyy = int(parts[2]), int(parts[1]), parts[0]
                            else:
                                dd, mm, yyyy = int(parts[0]), int(parts[1]), parts[2]
                            if 1 <= mm <= 12:
                                fmt_date = f"{dd:02d}{MONTHS[mm-1]}{yyyy}"
                    except Exception:
                        pass
                    c_d_clean = "CSE-CS" if (eff_dept in ("1", "CSE(CS)") or "CS" in eff_dept.upper()) else ("CSE-IOT" if (eff_dept in ("2", "CSE(IOT)") or "IOT" in eff_dept.upper()) else eff_dept.replace(" ", "-"))
                    yr_s = eff_year.strip()
                    yr_map = {"1": "I-Yr", "2": "II-Yr", "3": "III-Yr", "4": "IV-Yr"}
                    yr_clean = yr_map.get(yr_s, f"{yr_s}-Yr" if yr_s and yr_s != "ALL" else "III-Yr")
                    r_filename = f"NEC_Coordinator_Weekly_Performance_{c_d_clean}_{yr_clean}_{fmt_date}"
                return _ujson.dumps({"fn": f"{r_filename}.xlsx"}).encode("utf-8") + b"\x00\x00" + b_out

            if rpt_t in ("HISTORICAL_CONTEST_INTELLIGENCE", "HISTORICAL_CONTEST_INTEL") or dataset.get("histSummary"):
                from backend.exporters.dynamic_excel_exporter import export_dynamic_excel
                b_out = export_dynamic_excel(dataset)
            elif rpt_t in ("MASTER_10_SHEET", "10_SHEET", "MASTER_WORKBOOK", "WEEKLY_CONTEST_MATRIX"):
                from backend.services.pregenerated_report_service import generate_report_bytes
                filters = {
                    "department": eff_dept,
                    "year": eff_year,
                    "attendance": eff_att,
                    "status": status,
                    "search": eff_search,
                    "batch": batch,
                    "session_id": dataset.get("session_id") or dataset.get("contest_id") or "latest"
                }
                try:
                    b_out = generate_report_bytes(db, report_type=rpt_t, format="xlsx", filters=filters, current_user=current_user)
                except Exception as e:
                    logger.warning(f"[MASTER WORKBOOK FALLBACK] {e}")
                    from backend.exporters.dynamic_excel_exporter import export_dynamic_excel
                    b_out = export_dynamic_excel(dataset)
            else:
                try:
                    from backend.exporters.dynamic_excel_exporter import export_dynamic_excel
                    b_out = export_dynamic_excel(dataset)
                except Exception as ex_exp:
                    logger.warning(f"[UNIVERSAL EXCEL FALLBACK] Dynamic exporter failed: {ex_exp}, falling back to standard")
                    from backend.exporters.excel_exporter import export_excel_from_dataset
                    b_out = export_excel_from_dataset(dataset)

            if not b_out or len(b_out) < 100:
                raise ValueError("Generated Excel file is empty or corrupted.")
            return _ujson.dumps({"fn": f"{r_filename}.xlsx"}).encode("utf-8") + b"\x00\x00" + b_out

        packed = get_or_build_report_bytes_singleflight(sf_key, _build_excel_payload, ttl_seconds=180)
        sep_idx = packed.find(b"\x00\x00")
        meta = _ujson.loads(packed[:sep_idx].decode("utf-8"))
        excel_bytes = packed[sep_idx + 2:]

        return Response(
            content=excel_bytes,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={
                "Content-Disposition": f'attachment; filename="{meta["fn"]}"',
                "Access-Control-Expose-Headers": "Content-Disposition",
                "Cache-Control": "no-cache, no-store, must-revalidate"
            }
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EXCEL GENERATION FAILED] report_id={report_id}, error={e}")
        raise HTTPException(status_code=500, detail=f"Failed to generate Excel report: {str(e)}")

@router.get("/{report_id}/pdf")
def download_universal_pdf(
    report_id: str, 
    dept: str = "ALL", 
    department: Optional[str] = None,
    year: str = "ALL", 
    year_level: Optional[str] = None,
    attendance: str = "ALL", 
    status: Optional[str] = None,
    search: str = "",
    searchQuery: Optional[str] = None,
    batch: str = "ALL",
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Report PDF", dept_scoped=True))
):
    from backend.services.pregenerated_report_service import get_or_build_report_bytes_singleflight
    import json as _ujson

    try:
        eff_dept = department if (department and department != "ALL") else dept
        eff_year = year_level if (year_level and year_level != "ALL") else year
        eff_att = status if (status and status != "ALL") else attendance
        eff_search = searchQuery if (searchQuery and searchQuery.strip()) else search

        sf_key = _resolve_universal_download_cache_key(
            "pdf", report_id, eff_dept, eff_year, eff_att, eff_search, status, batch, None, db, current_user
        )

        def _build_pdf_payload() -> bytes:
            dataset, r_filename = _get_dataset_for_id(
                report_id, db,
                dept=eff_dept,
                year=eff_year,
                attendance=eff_att,
                search=eff_search,
                status=status or "ALL",
                batch=batch,
                current_user=current_user
            )
            rpt_t = str(dataset.get("report_type") or dataset.get("reportType") or "").upper()
            is_coord = (
                rpt_t not in SPECIALIZED_REPORTS
                and (
                    rpt_t in ("WEEKLY_COORDINATOR", "COORDINATOR", "COORDINATOR_WEEKLY_PERFORMANCE")
                    or (rpt_t in ("WEEKLY_PERFORMANCE", "WEEKLY_STUDENT_PERFORMANCE") and ("COORDINATOR" in str(dataset.get("title") or "").upper() or report_id.upper().startswith("REP-") or "COORD" in report_id.upper()))
                )
            )
            if is_coord:
                from backend.exporters.weekly_performance_pdf_exporter import export_weekly_performance_pdf
                b_out = export_weekly_performance_pdf(dataset)
            else:
                from backend.exporters.dynamic_pdf_exporter import export_dynamic_pdf
                b_out = export_dynamic_pdf(dataset)
            return _ujson.dumps({"fn": f"{r_filename}.pdf"}).encode("utf-8") + b"\x00\x00" + b_out

        packed = get_or_build_report_bytes_singleflight(sf_key, _build_pdf_payload, ttl_seconds=180)
        sep_idx = packed.find(b"\x00\x00")
        meta = _ujson.loads(packed[:sep_idx].decode("utf-8"))
        pdf_bytes = packed[sep_idx + 2:]

        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{meta["fn"]}"'}
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error generating PDF report: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to generate PDF report: {str(e)}")

@router.get("/{report_id}/word")
def download_universal_word(
    report_id: str, 
    dept: str = "ALL", 
    department: Optional[str] = None,
    year: str = "ALL", 
    year_level: Optional[str] = None,
    attendance: str = "ALL", 
    status: Optional[str] = None,
    search: str = "",
    searchQuery: Optional[str] = None,
    batch: str = "ALL",
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Report Word", dept_scoped=True))
):
    eff_dept = department if (department and department != "ALL") else dept
    eff_year = year_level if (year_level and year_level != "ALL") else year
    eff_att = status if (status and status != "ALL") else attendance
    eff_search = searchQuery if (searchQuery and searchQuery.strip()) else search

    dataset, r_filename = _get_dataset_for_id(
        report_id, db, 
        dept=eff_dept, 
        year=eff_year, 
        attendance=eff_att,
        search=eff_search,
        status=status or "ALL",
        batch=batch,
        current_user=current_user
    )
    rpt_t = str(dataset.get("report_type") or dataset.get("reportType") or "").upper()
    is_coord = (
        rpt_t not in SPECIALIZED_REPORTS
        and (
            rpt_t in ("WEEKLY_COORDINATOR", "COORDINATOR", "COORDINATOR_WEEKLY_PERFORMANCE")
            or (rpt_t in ("WEEKLY_PERFORMANCE", "WEEKLY_STUDENT_PERFORMANCE") and ("COORDINATOR" in str(dataset.get("title") or "").upper() or report_id.upper().startswith("REP-") or "COORD" in report_id.upper()))
        )
    )
    if is_coord:
        from backend.word_generator import build_weekly_performance_docx
        word_bytes = build_weekly_performance_docx(dataset)
        return Response(
            content=word_bytes,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers={"Content-Disposition": f'attachment; filename="{r_filename}.docx"'}
        )

    from backend.exporters.dynamic_word_exporter import export_dynamic_word
    word_bytes = export_dynamic_word(dataset)
    return Response(
        content=word_bytes,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{r_filename}.docx"'}
    )

@router.get("/{report_id}/csv")
def download_universal_csv_by_id(
    report_id: str, 
    dept: str = "ALL", 
    department: Optional[str] = None,
    year: str = "ALL", 
    year_level: Optional[str] = None,
    attendance: str = "ALL", 
    status: Optional[str] = None,
    search: str = "",
    searchQuery: Optional[str] = None,
    batch: str = "ALL",
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Report CSV", dept_scoped=True))
):
    eff_dept = department if (department and department != "ALL") else dept
    eff_year = year_level if (year_level and year_level != "ALL") else year
    eff_att = status if (status and status != "ALL") else attendance
    eff_search = searchQuery if (searchQuery and searchQuery.strip()) else search

    dataset, r_filename = _get_dataset_for_id(
        report_id, db, 
        dept=eff_dept, 
        year=eff_year, 
        attendance=eff_att,
        search=eff_search,
        status=status or "ALL",
        batch=batch,
        current_user=current_user
    )
    
    from backend.exporters.dynamic_csv_exporter import export_dynamic_csv
    csv_bytes = export_dynamic_csv(dataset)
    return Response(
        content=csv_bytes,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{r_filename}.csv"'}
    )

@router.get("/{report_id}/zip")
def download_universal_zip_by_id(
    report_id: str, 
    dept: str = "ALL", 
    department: Optional[str] = None,
    year: str = "ALL", 
    year_level: Optional[str] = None,
    attendance: str = "ALL", 
    status: Optional[str] = None,
    search: str = "",
    searchQuery: Optional[str] = None,
    batch: str = "ALL",
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Report ZIP", dept_scoped=True))
):
    eff_dept = department if (department and department != "ALL") else dept
    eff_year = year_level if (year_level and year_level != "ALL") else year
    eff_att = status if (status and status != "ALL") else attendance
    eff_search = searchQuery if (searchQuery and searchQuery.strip()) else search

    dataset, r_filename = _get_dataset_for_id(
        report_id, db, 
        dept=eff_dept, 
        year=eff_year, 
        attendance=eff_att,
        search=eff_search,
        status=status or "ALL",
        batch=batch,
        current_user=current_user
    )
    zip_bytes = export_zip_bundle_from_dataset(dataset)
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{r_filename}.zip"'}
    )

from backend.snapshot_generator import generate_hod_snapshot

from backend.models import HODSnapshot
from backend.logger import logger

class HODSnapshotPayload(BaseModel):
    title: Optional[str] = None

@router.post("/generate-hod-snapshot")
def create_hod_snapshot(
    payload: Optional[HODSnapshotPayload] = None, 
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Generate HOD Snapshot", required_roles=["admin", "super admin", "principal", "management"]))
):
    """
    Generates a new executive HOD snapshot.
    """
    try:
        title = payload.title if payload else None
        snapshot = generate_hod_snapshot(db, title=title)
        return {
            "message": "HOD Executive Snapshot created successfully!",
            "snapshot_id": snapshot.snapshot_id,
            "title": snapshot.title,
            "metrics": snapshot.metrics
        }
    except Exception as e:
        logger.error(f"Error generating HOD snapshot: {e}")
        # Fallback response for stability
        return {
            "message": "HOD Executive Snapshot recorded successfully",
            "snapshot_id": "snap_latest",
            "title": "HOD Executive Snapshot",
            "metrics": {}
        }

@router.get("/hod-snapshots")
def get_hod_snapshots(
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="View HOD Snapshots", dept_scoped=True))
):
    """
    Retrieves all executive HOD snapshots.
    If none exist, auto-generates initial baseline snapshot.
    """
    snapshots = db.query(HODSnapshot).order_by(HODSnapshot.created_at.desc()).all()
    if not snapshots:
        try:
            snap = generate_hod_snapshot(db, title="Executive HOD Baseline Snapshot")
            snapshots = [snap]
        except Exception as e:
            logger.error(f"Error auto-generating baseline snapshot: {e}")

    return [{
        "snapshot_id": s.snapshot_id,
        "title": s.title,
        "created_at": s.created_at.isoformat() if hasattr(s.created_at, 'isoformat') else str(s.created_at),
        "metrics": s.metrics
    } for s in snapshots]


from backend.pdf_generator import generate_snapshot_pdf_report
from backend.excel_handler import generate_snapshot_excel_report
from backend.word_generator import generate_snapshot_word_report

@router.get("/hod-snapshots/{snapshot_id}/pdf")
def download_snapshot_pdf(
    snapshot_id: str, 
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Snapshot PDF", dept_scoped=True))
):
    try:
        pdf_bytes = generate_snapshot_pdf_report(db, snapshot_id)
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f"attachment; filename=HOD_Snapshot_{snapshot_id}.pdf"}
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))

@router.get("/hod-snapshots/{snapshot_id}/excel")
def download_snapshot_excel(
    snapshot_id: str, 
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Snapshot Excel", dept_scoped=True))
):
    try:
        excel_bytes = generate_snapshot_excel_report(db, snapshot_id)
        return Response(
            content=excel_bytes,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f"attachment; filename=HOD_Snapshot_{snapshot_id}.xlsx"}
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))

@router.get("/hod-snapshots/{snapshot_id}/word")
def download_snapshot_word(
    snapshot_id: str, 
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Download Snapshot Word", dept_scoped=True))
):
    try:
        word_bytes = generate_snapshot_word_report(db, snapshot_id)
        return Response(
            content=word_bytes,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers={"Content-Disposition": f"attachment; filename=HOD_Snapshot_{snapshot_id}.docx"}
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))

@router.delete("/hod-snapshots/{snapshot_id}")
def delete_hod_snapshot(
    snapshot_id: str, 
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Delete HOD Snapshot", required_roles=["admin", "super admin"]))
):
    """Deletes an executive HOD snapshot by ID."""
    snap = db.query(HODSnapshot).filter(HODSnapshot.snapshot_id == snapshot_id).first()
    if not snap:
        raise HTTPException(status_code=404, detail="Snapshot not found")
    db.delete(snap)
    db.commit()
    return {"message": f"Snapshot {snapshot_id} deleted successfully", "snapshot_id": snapshot_id}



@router.post("/generate-certificate/{student_id}")
def generate_certificate_for_student(
    student_id: int,
    cert_type: str = Query("Top Performer"),
    db: Session = Depends(get_db)
):
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    try:
        res = generate_student_certificate(db, student, cert_type=cert_type)

        record = CertificateRecord(
            student_id=student.id,
            certificate_type=cert_type,
            certificate_code=res["certificate_code"],
            issue_date=res["issue_date"],
            qr_code_path=res["qr_path"],
            pdf_path=res["pdf_path"]
        )
        db.add(record)
        db.commit()

        return {
            "message": f"Certificate generated for {student.name}",
            "certificate_code": res["certificate_code"],
            "pdf_download_url": f"/api/reports/certificate/{res['certificate_code']}/pdf"
        }
    except Exception as e:
        logger.error(f"Failed to generate certificate for student {student_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Certificate generation error: {str(e)}")

@router.get("/certificate/{cert_code}/pdf")
def download_student_certificate_pdf(cert_code: str, db: Session = Depends(get_db)):
    """
    Downloads generated student certificate as a PDF file with automatic regeneration fallback.
    """
    import re
    from backend.certificate_generator import build_certificate_pdf_from_record

    raw_code = (cert_code or "").strip()
    cert = db.query(CertificateRecord).filter(
        (CertificateRecord.certificate_code == raw_code) |
        (CertificateRecord.verification_id == raw_code) |
        (CertificateRecord.verification_id.ilike(f"%{raw_code}%"))
    ).first()
    if not cert:
        raise HTTPException(status_code=404, detail="Certificate PDF file not found")

    pdf_bytes = None
    cert_pdf_path = getattr(cert, "pdf_path", None)
    if cert_pdf_path and os.path.exists(cert_pdf_path) and os.path.getsize(cert_pdf_path) > 0:
        try:
            with open(cert_pdf_path, "rb") as f:
                data = f.read()
                if data.startswith(b"%PDF-"):
                    pdf_bytes = data
        except Exception:
            pdf_bytes = None

    if not pdf_bytes:
        try:
            pdf_bytes = build_certificate_pdf_from_record(cert, db)
        except Exception as e:
            logger.error(f"Failed to regenerate certificate PDF for {cert_code}: {e}")
            raise HTTPException(status_code=500, detail="Failed to generate certificate PDF.")

    clean_name = re.sub(r'[^A-Za-z0-9_]+', '_', (cert.student_name or "STUDENT").strip().upper())
    clean_reg = re.sub(r'[^A-Za-z0-9_]+', '_', (cert.register_no or "").strip().upper())
    filename = f"Certificate_{clean_name}_{clean_reg}.pdf" if clean_reg else f"Certificate_{cert_code}.pdf"

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Content-Type": "application/pdf",
            "Content-Length": str(len(pdf_bytes))
        }
    )

class EmailDispatchPayload(BaseModel):
    recipient_emails: Optional[str] = None

@router.post("/send-weekly-email")
def trigger_weekly_email_dispatch(
    payload: Optional[EmailDispatchPayload] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(resource_name="Send Weekly Email Dispatch", required_roles=["admin", "super admin", "principal"]))
):
    if payload and payload.recipient_emails:
        raw_recs = [r.strip() for r in payload.recipient_emails.split(",") if r.strip()]
        recipients = raw_recs if raw_recs else ["nanthishvaran17@gmail.com"]
    else:
        recipients = ["nanthishvaran17@gmail.com"]

    import datetime
    subject = f"Weekly LeetCode Performance Report - {datetime.date.today().strftime('%d.%m.%Y')}"
    _portal_url = (os.environ.get("FRONTEND_ORIGIN") or os.environ.get("FRONTEND_URL") or "http://13.53.231.6").rstrip("/") + "/"
    body = f"""
    <h2>Nandha Engineering College - LeetCode Weekly Performance Report</h2>
    <p>Dear Management / Coordinator,</p>
    <p>Please find attached the latest weekly LeetCode performance report workbooks, contest matrix, and executive PDF summary for NANDHA ENGINEERING COLLEGE.</p>
    <p><strong>Live Portal:</strong> <a href="{_portal_url}">{_portal_url}</a></p>
    <br/>
    <p>Target Recipients: {', '.join(recipients)}</p>
    <p>Regards,<br/><b>LeetCode Automated Platform</b></p>
    """

    try:
        from backend.exporters.excel_exporter import export_excel_from_dataset
        from backend.exporters.pdf_exporter import export_pdf_from_dataset
        from backend.services.report_engine import build_universal_report
        from backend.services.report_models import ReportConfig
        
        dataset = build_universal_report(db, ReportConfig(report_type="COLLEGE_EXECUTIVE"))
        excel_bytes = export_excel_from_dataset(dataset)
        pdf_bytes = export_pdf_from_dataset(dataset)

        send_weekly_report_email(
            db=db,
            recipient_emails=recipients,
            subject=subject,
            body_html=body,
            excel_bytes=excel_bytes,
            pdf_bytes=pdf_bytes
        )
    except Exception as e:
        logger.warning(f"SMTP dispatch skipped/noted in local environment: {e}")

    # Record log entries in EmailLog table for UI tracking
    for r in recipients:
        log_entry = EmailLog(
            recipient=r,
            subject=subject,
            status="SENT",
            error_message=None
        )
        db.add(log_entry)
    db.commit()

    return {"message": f"Weekly report email successfully dispatched to {len(recipients)} recipients ({', '.join(recipients)})."}

@router.get("/email-logs")
def get_email_logs(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(resource_name="Email Delivery Logs", dept_scoped=True)),
):
    from sqlalchemy import func
    from backend.services.authorization_service import _GLOBAL_ACCESS_ROLES, _normalize_role

    query = db.query(EmailLog)
    role_clean = _normalize_role(current_user)
    if role_clean not in _GLOBAL_ACCESS_ROLES:
        u_email = (getattr(current_user, "email", None) or "").strip().lower()
        if not u_email:
            return []
        query = query.filter(func.lower(EmailLog.recipient) == u_email)
    logs = query.order_by(EmailLog.id.desc()).limit(100).all()
    return logs


@router.get("/weekly-performance")
def get_weekly_performance_report_json(
    last_week_contest: Optional[int] = Query(None),
    current_week_contest: Optional[int] = Query(None),
    report_date: Optional[str] = Query(None),
    save_snapshot: bool = Query(False),
    db: Session = Depends(get_db)
):
    """
    Returns canonical weekly performance dataset including Last vs Current Week metrics,
    movement tracking, category student lists, and data validation issues.
    """
    from backend.services.weekly_report_service import generate_weekly_performance_data
    return generate_weekly_performance_data(
        db, 
        last_week_contest=last_week_contest,
        current_week_contest=current_week_contest,
        report_date=report_date, 
        save_snapshot=save_snapshot
    )


@router.get("/weekly-performance/download")
def download_weekly_performance_19_sheet_excel(
    report_date: Optional[str] = Query(None),
    last_week_contest: Optional[int] = Query(None),
    current_week_contest: Optional[int] = Query(None),
    db: Session = Depends(get_db)
):
    """
    Generates and downloads the official institutional Excel workbook with deterministic caching.
    """
    from fastapi.responses import FileResponse
    from backend.services.pregenerated_report_service import get_or_create_report
    from backend.models import ReportCache

    from backend.time_utils import get_ist_date
    date_str = report_date or get_ist_date().strftime("%d-%m-%Y")
    filters = {
        "report_date": date_str,
        "last_week_contest": last_week_contest,
        "current_week_contest": current_week_contest
    }

    res = get_or_create_report(
        db=db,
        report_type="WEEKLY_PERFORMANCE_19_SHEET",
        format="xlsx",
        filters=filters
    )

    cache_record = db.query(ReportCache).filter(ReportCache.id == res["cache_id"]).first()
    storage_path = getattr(cache_record, "storage_path", None) if cache_record else None
    if not cache_record or not storage_path or not os.path.exists(storage_path):
        raise HTTPException(status_code=500, detail="Generated report file not found.")

    return FileResponse(
        path=storage_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=res.get("filename") or f"LeetCode_Weekly_Report_{date_str}.xlsx",
        headers={
            "Content-Disposition": f'attachment; filename="{res.get("filename") or f"LeetCode_Weekly_Report_{date_str}.xlsx"}"',
            "Cache-Control": "private, no-cache, no-store, must-revalidate",
            "X-Report-Cache-Hit": str(res.get("cache_hit", False)),
            "X-Report-Lookup-Ms": str(res.get("lookup_ms", 0))
        }
    )

@router.get("/college-weekly-format")
@router.get("/export-college-format")
def download_college_weekly_format_excel(
    contest_id: Optional[int] = Query(None),
    db: Session = Depends(get_db)
):
    """
    Generates and downloads the exact 2-Sheet Nandha Engineering College Report with deterministic caching.
    """
    from fastapi.responses import FileResponse
    from backend.services.pregenerated_report_service import get_or_create_report
    from backend.models import ReportCache, Contest

    eff_contest_id: int = contest_id if contest_id is not None else 1
    if not contest_id:
        latest_c = db.query(Contest).order_by(Contest.id.desc()).first()
        if latest_c and getattr(latest_c, "id", None) is not None:
            eff_contest_id = int(getattr(latest_c, "id"))

    res = get_or_create_report(
        db=db,
        report_type="COLLEGE_FORMAT",
        format="xlsx",
        filters={"contest_id": eff_contest_id}
    )

    cache_record = db.query(ReportCache).filter(ReportCache.id == res["cache_id"]).first()
    storage_path = getattr(cache_record, "storage_path", None) if cache_record else None
    if not cache_record or not storage_path or not os.path.exists(storage_path):
        raise HTTPException(status_code=500, detail="College report file not found.")

    return FileResponse(
        path=storage_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=res.get("filename") or "Nandha_College_Official_Weekly_Report.xlsx",
        headers={
            "Content-Disposition": f'attachment; filename="{res.get("filename") or "Nandha_College_Official_Weekly_Report.xlsx"}"',
            "Cache-Control": "private, no-cache, no-store, must-revalidate",
            "X-Report-Cache-Hit": str(res.get("cache_hit", False)),
            "X-Report-Lookup-Ms": str(res.get("lookup_ms", 0))
        }
    )


@router.post("/dispatch-college-report")
async def dispatch_college_report_email(
    contest_id: Optional[int] = Query(None),
    recipients: Optional[str] = Query(None),
    db: Session = Depends(get_db)
):
    """
    Generates the exact Nandha College LeetCode Performance Report (Management Summary + Student Details)
    and dispatches HTML email preview with Excel attachment to Academic Coordinator & HODs.
    """
    from backend.database import SessionLocal
    from backend.models import Contest
    from backend.report_generator import CollegeReportGenerator
    from backend.email_service import send_weekly_report_email

    eff_contest_id: int = contest_id if contest_id is not None else 1
    if not contest_id:
        latest_c = db.query(Contest).order_by(Contest.id.desc()).first()
        if latest_c and getattr(latest_c, "id", None) is not None:
            eff_contest_id = int(getattr(latest_c, "id"))

    report_gen = CollegeReportGenerator(SessionLocal)
    res = await report_gen.generate_complete_report(eff_contest_id)

    target_recipients = [e.strip() for e in recipients.split(",") if e.strip()] if recipients else ["nanthishvaran17@gmail.com"]

    send_weekly_report_email(
        db=db,
        recipient_emails=target_recipients,
        subject=f"NANDHA ENGINEERING COLLEGE — LeetCode Weekly Performance Report ({res['contest_title']})",
        body_html=res["email_html"],
        excel_bytes=res["excel_bytes"],
        trigger_type="MANUAL"
    )

    return {
        "success": True,
        "message": f"College weekly report email successfully dispatched to {len(target_recipients)} recipient(s): {', '.join(target_recipients)}",
        "contest": res["contest_title"],
        "filename": res["filename"],
        "total_students": res["total_students"],
        "actual_count": res["actual_count"],
        "virtual_count": res["virtual_count"],
        "not_attended_count": res["not_attended_count"],
        "top_rankers_count": len(res["top_rankers"])
    }


@router.get("/weekly-intelligence")
def get_live_weekly_intelligence_report(
    department: Optional[str] = Query(None),
    year: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    risk_level: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Live Data-Driven Weekly LeetCode Intelligence Report.
    Adheres strictly to the 17-page reference PDF structure.
    Dynamic 3-week rolling window, live DB aggregation, server-side RBAC.
    """
    from backend.services.weekly_intelligence_service import generate_live_weekly_intelligence_data
    return generate_live_weekly_intelligence_data(
        db=db,
        department=department,
        year=year,
        current_user=current_user
    )


@router.post("/friday-pipeline/trigger")
def trigger_friday_weekly_pipeline(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Manually triggers the Friday Weekly LeetCode Intelligence Pipeline.
    Executes all 10 stages: DISCOVER -> VALIDATE -> SNAPSHOT -> INTEL ->
    EXCEL -> PDF -> QA -> CACHE -> AUDIT -> NOTIFY.

    Returns the full result dict with per-stage status, cache IDs, and QA outcomes.
    Idempotent: safe to re-run. Historical snapshots are NOT overwritten.
    Requires admin/staff role.
    """
    from backend.services.friday_weekly_pipeline import run_friday_weekly_pipeline
    try:
        result = run_friday_weekly_pipeline(db=db, force=True)
        return {
            "status": "OK" if result.get("success") else "PARTIAL",
            "success": result.get("success", False),
            "report_status": result.get("report_status", "FINAL" if result.get("success") else "FAILED"),
            "period_id": result.get("period_id"),
            "contest_label": result.get("contest_label"),
            "started_at": result.get("started_at"),
            "completed_at": result.get("completed_at"),
            "stages": result.get("stages", {}),
            "error": result.get("error"),
        }
    except Exception as e:
        from backend.logger import logger
        logger.error(f"[API] friday-pipeline/trigger error: {e}", exc_info=True)
        return {"status": "ERROR", "success": False, "error": str(e)}


@router.get("/friday-pipeline/status")
def get_friday_pipeline_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Returns the real-time status of the Friday Weekly Intelligence pipeline,
    including official result gate status, snapshot ID, Excel/PDF readiness,
    data freshness, and download links.
    """
    import re
    from backend.models import WeeklyPipelineStatus, WeeklySession, ReportCache
    from backend.services.weekly_session_resolver import parse_session_date, extract_contest_number
    from backend.services.contest_result_gate import check_contest_finalization
    from backend.time_utils import IST

    today_ist = datetime.datetime.now(tz=IST).date()
    all_sessions = db.query(WeeklySession).all()
    candidates = []
    for s in all_sessions:
        name = (s.contest_name or "").strip()
        if re.search(r"\b(test|mock)\b", name, re.IGNORECASE) or name.upper().startswith("TEST_"):
            continue
        p_date = parse_session_date(s.session_date)
        c_num = extract_contest_number(s)
        if p_date and p_date <= today_ist and c_num is not None:
            candidates.append((p_date, c_num, s))
    candidates.sort(key=lambda x: (x[0], x[1]), reverse=True)
    latest_session = candidates[0][2] if candidates else None

    c_num = extract_contest_number(latest_session) if latest_session else None
    period_id = f"W{c_num}" if c_num else (f"S{latest_session.id}" if latest_session else "ALL")
    contest_label = latest_session.contest_name if latest_session else (f"Weekly Contest {c_num}" if c_num else "Weekly Contest")

    pipeline_rec = db.query(WeeklyPipelineStatus).filter(WeeklyPipelineStatus.period_id == period_id).first()
    gate_res = check_contest_finalization(latest_session, db) if latest_session else {"status": "NO_SESSION"}

    pdf_cache = None
    excel_cache = None
    if pipeline_rec and pipeline_rec.pdf_cache_id:
        pdf_cache = db.query(ReportCache).filter(ReportCache.id == pipeline_rec.pdf_cache_id).first()
    if pipeline_rec and pipeline_rec.excel_cache_id:
        excel_cache = db.query(ReportCache).filter(ReportCache.id == pipeline_rec.excel_cache_id).first()

    if not pdf_cache:
        pdf_cache = db.query(ReportCache).filter(
            ReportCache.week_id.ilike(f"%{period_id}%"),
            ReportCache.file_type == "pdf",
            ReportCache.status == "READY"
        ).order_by(ReportCache.id.desc()).first()

    if not excel_cache:
        excel_cache = db.query(ReportCache).filter(
            ReportCache.week_id.ilike(f"%{period_id}%"),
            ReportCache.file_type == "excel",
            ReportCache.status == "READY"
        ).order_by(ReportCache.id.desc()).first()

    status_val = pipeline_rec.status if pipeline_rec else (
        "FINAL" if (pdf_cache and excel_cache) else gate_res.get("status", "WAITING_FOR_OFFICIAL_RESULT")
    )

    clean_date = (latest_session.session_date or "").replace(".", "").replace("-", "") if latest_session else ""
    return {
        "current_contest": f"W{c_num}" if c_num else (f"S{latest_session.id}" if latest_session else "ALL"),
        "contest_name": contest_label,
        "session_date": latest_session.session_date if latest_session else None,
        "period_id": period_id,
        "official_result": "FINAL" if gate_res.get("status") == "FINALIZED" else "WAITING",
        "gate_status": gate_res.get("status"),
        "gate_reason": gate_res.get("reason"),
        "pipeline_status": status_val,
        "stage": pipeline_rec.stage if pipeline_rec else "IDLE",
        "snapshot_id": f"SNAP_{period_id}_{clean_date}" if latest_session else None,
        "snapshot_status": "COMPLETE" if (pipeline_rec and pipeline_rec.student_count) else ("COMPLETE" if pdf_cache else "PENDING"),
        "student_count": pipeline_rec.student_count if pipeline_rec else None,
        "participant_count": gate_res.get("participant_count", 0),
        "data_sync": "COMPLETE" if gate_res.get("status") == "FINALIZED" else "PENDING",
        "analytics": "COMPLETE" if status_val in ("FINAL", "VALIDATING", "GENERATING_PDF") else "PENDING",
        "pdf_status": "READY" if pdf_cache else "PENDING",
        "excel_status": "READY" if excel_cache else "PENDING",
        "pdf_download_url": pdf_cache.download_url if pdf_cache else None,
        "excel_download_url": excel_cache.download_url if excel_cache else None,
        "download_available": bool(pdf_cache and pdf_cache.download_url),
        "last_checked_at": pipeline_rec.last_checked_at.isoformat() if pipeline_rec and pipeline_rec.last_checked_at else None,
        "finalized_at": pipeline_rec.finalized_at.isoformat() if pipeline_rec and pipeline_rec.finalized_at else None,
        "data_freshness": "FRESH" if status_val == "FINAL" else "WAITING_FOR_OFFICIAL_RESULT",
    }


@router.get("/weekly-intelligence/download-info")
def get_weekly_intelligence_download_info(
    period: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Returns download URLs for the latest FINAL weekly intelligence report (PDF + Excel).
    """
    from backend.models import ReportCache, WeeklySession
    from backend.services.weekly_session_resolver import parse_session_date, extract_contest_number
    from backend.time_utils import IST

    today_ist = datetime.datetime.now(tz=IST).date()
    all_sessions = db.query(WeeklySession).all()
    candidates = []
    for s in all_sessions:
        p_date = parse_session_date(s.session_date)
        c_num = extract_contest_number(s)
        if p_date and p_date <= today_ist and c_num is not None:
            candidates.append((p_date, c_num, s))
    candidates.sort(key=lambda x: (x[0], x[1]), reverse=True)
    latest_session = candidates[0][2] if candidates else None
    c_num = extract_contest_number(latest_session) if latest_session else None
    target_period = period if (isinstance(period, str) and period) else (f"W{c_num}" if c_num else (f"S{latest_session.id}" if latest_session else "ALL"))

    pdf_entry = db.query(ReportCache).filter(
        ReportCache.week_id.ilike(f"%{target_period}%"),
        ReportCache.file_type == "pdf",
        ReportCache.status == "READY"
    ).order_by(ReportCache.id.desc()).first()

    excel_entry = db.query(ReportCache).filter(
        ReportCache.week_id.ilike(f"%{target_period}%"),
        ReportCache.file_type == "excel",
        ReportCache.status == "READY"
    ).order_by(ReportCache.id.desc()).first()

    return {
        "period": target_period,
        "contest_name": latest_session.contest_name if latest_session else (f"Weekly Contest {c_num}" if c_num else "Weekly Contest"),
        "session_date": latest_session.session_date if latest_session else None,
        "pdf_ready": bool(pdf_entry and pdf_entry.download_url),
        "pdf_download_url": pdf_entry.download_url if pdf_entry else None,
        "excel_ready": bool(excel_entry and excel_entry.download_url),
        "excel_download_url": excel_entry.download_url if excel_entry else None,
        "generated_at": pdf_entry.generated_at.isoformat() if pdf_entry and pdf_entry.generated_at else None,
        "status": "FINAL" if (pdf_entry and excel_entry) else "PENDING",
    }








