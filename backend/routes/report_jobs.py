import os
import datetime
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, BackgroundTasks
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from typing import Optional

from backend.database import get_db
from backend.models import ReportJob
from backend.security import require_security_access, get_current_user_optional
from backend.logger import logger
from backend.forensic_pdf_generator import generate_forensic_audit_pdf
from backend.routes.data_issues import generate_data_issues_excel_bytes, generate_data_issues_csv_bytes

router = APIRouter(prefix="/api/report-jobs", tags=["Report Jobs"])

def generate_report_background_task(job_id: str, payload: dict, institution_id: str):
    from backend.database import SessionLocal
    from backend.services.pregenerated_report_service import get_or_create_report
    
    db = SessionLocal()
    try:
        # Mark as processing
        job = db.query(ReportJob).filter(ReportJob.job_id == job_id).first()
        if job:
            job.status = "PROCESSING"  # type: ignore
            job.started_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore
            db.commit()
            
        report_type = payload.get("report_type") or "UNKNOWN"
        format_ext = payload.get("format") or "xlsx"
        filters = payload.get("filters", {})
        
        from backend.models import User
        user_req = job.requested_by if job else None
        real_user = None
        if user_req:
            real_user = db.query(User).filter(
                (User.email.ilike(user_req)) | 
                (User.username.ilike(user_req))
            ).first()

        class AuthorizedJobContext:
            def __init__(self, inst_id, dept_id, role, email, user_id=None):
                self.institution_id = inst_id
                self.department_id = dept_id
                self.role = role
                self.email = email
                self.id = user_id
                self.override_role = None

        current_user_context = real_user or AuthorizedJobContext(
            job.institution_id if job else institution_id,
            job.department_id if job else None,
            job.role if job else "faculty",
            job.requested_by if job else "unknown",
            user_id=real_user.id if real_user else None
        )
        
        # This is where the long synchronous task happens
        if report_type in ("FORENSIC_PDF", "CERTIFICATE_FORENSIC_PDF"):
            from backend.forensic_pdf_generator import generate_forensic_audit_pdf
            from backend.models import Student, CertificateRecord

            student_id_param = filters.get("student_id")
            reg_no_param = filters.get("reg_no") or filters.get("register_no")
            username_param = filters.get("username") or filters.get("leetcode_username")
            search = filters.get("search") or payload.get("identifier")
            session_id = filters.get("session_id") or filters.get("contest_id")
            trace_id = filters.get("trace_id") or (str(search) if search and (str(search).startswith("trace_") or str(search).startswith("CERT-")) else None)

            student = None

            # 1. Direct student_id lookup
            if student_id_param:
                clean_st_id = str(student_id_param).strip()
                if clean_st_id.isdigit():
                    student = db.query(Student).filter(Student.id == int(clean_st_id)).first()
                elif clean_st_id.startswith("CERT-"):
                    trace_id = clean_st_id

            # 2. Direct reg_no lookup
            if not student and reg_no_param:
                clean_reg = str(reg_no_param).strip()
                student = db.query(Student).filter(Student.reg_no.ilike(clean_reg)).first()

            # 3. Direct username lookup
            if not student and username_param:
                clean_u = str(username_param).strip()
                student = db.query(Student).filter(Student.username.ilike(clean_u)).first()

            # 4. Search parameter lookup against Student table
            if not student and search:
                clean_search = str(search).strip()
                if clean_search.isdigit():
                    student = db.query(Student).filter(
                        (Student.id == int(clean_search)) |
                        (Student.reg_no == clean_search)
                    ).first()

                if not student:
                    student = db.query(Student).filter(
                        (Student.reg_no.ilike(clean_search)) |
                        (Student.username.ilike(clean_search)) |
                        (Student.name.ilike(clean_search))
                    ).first()

            # 5. Trace ID or CertificateRecord exact match lookup
            if not student and trace_id:
                cert = db.query(CertificateRecord).filter(
                    (CertificateRecord.verification_id == trace_id) |
                    (CertificateRecord.certificate_code == trace_id)
                ).first()
                if cert and cert.student_id:
                    student = db.query(Student).filter(Student.id == cert.student_id).first()

            if not student and search:
                clean_search = str(search).strip()
                cert = db.query(CertificateRecord).filter(
                    (CertificateRecord.verification_id == clean_search) |
                    (CertificateRecord.certificate_code == clean_search)
                ).first()
                if cert and cert.student_id:
                    student = db.query(Student).filter(Student.id == cert.student_id).first()

            if not student:
                raise ValueError("No student record found for forensic report generation.")

            sess_id_int = int(session_id) if session_id and str(session_id).isdigit() else None
            student_id_val = int(student.id) if student else None  # type: ignore
            pdf_bytes = generate_forensic_audit_pdf(db, student_id=student_id_val, session_id=sess_id_int, trace_id=trace_id or (str(search) if search else None))

            cache_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "reports_cache")
            os.makedirs(cache_dir, exist_ok=True)

            filename = f"forensic_{job_id}.pdf"
            file_path = os.path.join(cache_dir, filename)
            with open(file_path, "wb") as f:
                f.write(pdf_bytes)

            job = db.query(ReportJob).filter(ReportJob.job_id == job_id).first()
            if job:
                job.status = "COMPLETED"  # type: ignore
                job.progress = 100  # type: ignore
                job.file_path = file_path  # type: ignore
                job.completed_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore
                db.commit()
            return

        elif report_type == "DATA_ISSUES_EXCEL":
            department = filters.get("department", "all")
            year_level = filters.get("year_level", "all")
            issue_type = filters.get("issue_type", "all")
            search = filters.get("search", None)
            college = filters.get("college", "all")
            student_ids = filters.get("student_ids", None)
            
            file_bytes = generate_data_issues_excel_bytes(
                db=db, department=department, year_level=year_level, 
                issue_type=issue_type, search=search, student_ids=student_ids, college=college
            )
            cache_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "reports_cache")
            os.makedirs(cache_dir, exist_ok=True)
            filename = f"data_issues_{job_id}.xlsx"
            file_path = os.path.join(cache_dir, filename)
            with open(file_path, "wb") as f:
                f.write(file_bytes)
            
            job = db.query(ReportJob).filter(ReportJob.job_id == job_id).first()
            if job:
                job.status = "COMPLETED"  # type: ignore
                job.progress = 100  # type: ignore
                job.file_path = file_path  # type: ignore
                job.completed_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore
                db.commit()
            return
            
        elif report_type == "DATA_ISSUES_CSV":
            department = filters.get("department", "all")
            year_level = filters.get("year_level", "all")
            issue_type = filters.get("issue_type", "all")
            search = filters.get("search", None)
            college = filters.get("college", "all")
            student_ids = filters.get("student_ids", None)
            
            file_bytes = generate_data_issues_csv_bytes(
                db=db, department=department, year_level=year_level, 
                issue_type=issue_type, search=search, student_ids=student_ids, college=college
            )
            cache_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "reports_cache")
            os.makedirs(cache_dir, exist_ok=True)
            filename = f"data_issues_{job_id}.csv"
            file_path = os.path.join(cache_dir, filename)
            with open(file_path, "wb") as f:
                f.write(file_bytes)
            
            job = db.query(ReportJob).filter(ReportJob.job_id == job_id).first()
            if job:
                job.status = "COMPLETED"  # type: ignore
                job.progress = 100  # type: ignore
                job.file_path = file_path  # type: ignore
                job.completed_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore
                db.commit()
            return
            
        res = get_or_create_report(
            db=db,
            report_type=report_type,  # type: ignore
            format=format_ext,  # type: ignore
            filters=filters,
            current_user=current_user_context,
            institution_id=institution_id,
            background=False # We are ALREADY in the background thread
        )
        
        cache_id = res.get("cache_id")
        if not cache_id:
            raise Exception("No cache_id returned from get_or_create_report")
            
        from backend.models import ReportCache
        cache_record = db.query(ReportCache).filter(ReportCache.id == cache_id).first()
        
        if not cache_record or not cache_record.storage_path:
            raise Exception("Cache record or storage path missing")
            
        job = db.query(ReportJob).filter(ReportJob.job_id == job_id).first()
        if job:
            job.status = "COMPLETED"  # type: ignore
            job.progress = 100  # type: ignore
            job.file_path = cache_record.storage_path
            job.completed_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore
            db.commit()
            
    except Exception as e:
        logger.error(f"[ReportJob Engine] Task {job_id} failed: {e}", exc_info=True)
        job = db.query(ReportJob).filter(ReportJob.job_id == job_id).first()
        if job:
            job.status = "FAILED"  # type: ignore
            job.error_message = str(e)  # type: ignore
            job.completed_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore
            db.commit()
    finally:
        db.close()


@router.api_route("", methods=["GET", "POST"])
@router.api_route("/", methods=["GET", "POST"])
def create_report_job(
    background_tasks: BackgroundTasks,
    payload: Optional[dict] = None,
    report_type: Optional[str] = Query(None),
    format: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    session_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user = Depends(get_current_user_optional)
):
    """
    Creates an asynchronous report generation job and returns the job ID immediately.
    Supports both POST JSON payload and GET query params for maximum client compatibility.
    """
    if not payload:
        payload = {}
    if report_type and "report_type" not in payload:
        payload["report_type"] = report_type
    if format and "format" not in payload:
        payload["format"] = format
    if "filters" not in payload:
        payload["filters"] = {}
    if search:
        payload["filters"]["search"] = search
    if session_id:
        payload["filters"]["session_id"] = session_id

    rep_type = payload.get("report_type", "UNKNOWN")

    # Forensic audit reports are publicly accessible verification artifacts (QR code & mobile friendly)
    if not current_user:
        if rep_type in ("FORENSIC_PDF", "CERTIFICATE_FORENSIC_PDF"):
            user_identifier = "public_verifier"
            institution_id = "NEC"
            department_id = None
            role = "student"
        else:
            raise HTTPException(
                status_code=401,
                detail="Authentication required to create this report job",
                headers={"WWW-Authenticate": "Bearer"}
            )
    else:
        user_identifier = (getattr(current_user, "email", None) or getattr(current_user, "username", None) or "public_user")
        institution_id = getattr(current_user, "institution_id", "NEC")
        department_id = getattr(current_user, "department_id", None)
        role = getattr(current_user, "role", None)

    job_id = f"EXP-{uuid.uuid4().hex[:8].upper()}"
    
    new_job = ReportJob(
        job_id=job_id,
        report_type=rep_type,
        requested_by=user_identifier,
        institution_id=institution_id,
        department_id=department_id,
        role=role,
        status="QUEUED",
        progress=0,
        created_at=datetime.datetime.now(datetime.timezone.utc)
    )
    
    # Fast-path check: Is this report already pre-generated and READY in ReportCache?
    format_ext = payload.get("format", "xlsx")
    filters_dict = payload.get("filters", {})
    if rep_type not in ("FORENSIC_PDF", "CERTIFICATE_FORENSIC_PDF", "DATA_ISSUES_EXCEL", "DATA_ISSUES_CSV"):
        try:
            from backend.services.pregenerated_report_service import get_or_create_report
            from backend.models import ReportCache
            
            cached_info = get_or_create_report(
                db=db,
                report_type=rep_type,
                format=format_ext,
                filters=filters_dict,
                current_user=current_user,
                institution_id=institution_id,
                background=True  # Read-only check
            )
            
            if cached_info and cached_info.get("status") == "READY" and cached_info.get("cache_id"):
                cache_rec = db.query(ReportCache).filter(ReportCache.id == cached_info["cache_id"]).first()
                if cache_rec and cache_rec.storage_path and os.path.exists(str(cache_rec.storage_path)) and os.path.getsize(str(cache_rec.storage_path)) > 0:
                    new_job.status = "COMPLETED"  # type: ignore
                    new_job.progress = 100  # type: ignore
                    new_job.file_path = cache_rec.storage_path  # type: ignore
                    new_job.completed_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore
                    db.add(new_job)
                    db.commit()
                    logger.info(f"[ReportJob Engine] Instant cache hit for job {job_id} ({rep_type})")
                    return {"job_id": job_id, "status": "COMPLETED"}
        except Exception as e:
            logger.warning(f"[ReportJob Engine] Fast-path cache lookup failed: {e}")

    db.add(new_job)
    db.commit()
    
    # Schedule the actual heavy work on the background thread
    background_tasks.add_task(generate_report_background_task, job_id, payload, institution_id)
    
    return {"job_id": job_id, "status": "QUEUED"}


@router.api_route("/{job_id}", methods=["GET", "POST"])
def get_report_job_status(
    job_id: str,
    db: Session = Depends(get_db),
    current_user = Depends(get_current_user_optional)
):
    """
    Polls the status of a report generation job.
    """
    job = db.query(ReportJob).filter(ReportJob.job_id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    # Forensic reports are publicly verifiable
    is_public_report = job.report_type in ("FORENSIC_PDF", "CERTIFICATE_FORENSIC_PDF")
    if not is_public_report:
        if not current_user:
            raise HTTPException(status_code=401, detail="Authentication required")
            
        # Security Check
        user_role = str(getattr(current_user, "role", "")).lower().strip()
        role_alias = {"super admin": "admin", "super_admin": "admin", "administrator": "admin",
                      "faculty mentor": "faculty", "staff mentor": "staff", "department hod": "hod"}
        user_role = role_alias.get(user_role, user_role)
        user_email = str(getattr(current_user, "email", "") or "").lower().strip()
        user_username = str(getattr(current_user, "username", "") or "").lower().strip()
        job_requested_by = str(job.requested_by or "").lower().strip()

        if user_role not in ["admin", "super admin", "super_admin"]:
            if job.institution_id and job.institution_id != getattr(current_user, "institution_id", ""):
                raise HTTPException(status_code=403, detail="Cross-institution report access forbidden")
            if user_role == "hod" and job.department_id and job.department_id != getattr(current_user, "department_id", ""):
                raise HTTPException(status_code=403, detail="Cross-department report access forbidden")
            # Faculty / Staff / Student: must be the job owner (email or username match, case-insensitive)
            if user_role in ["faculty", "staff", "student"]:
                is_owner = (
                    (user_email and user_email == job_requested_by) or
                    (user_username and user_username == job_requested_by)
                )
                if not is_owner:
                    raise HTTPException(status_code=403, detail="Cannot access reports generated by other users")

            
    return {
        "job_id": job.job_id,
        "status": job.status,
        "progress": job.progress,
        "error_message": job.error_message,
        "created_at": job.created_at,
        "completed_at": job.completed_at
    }


@router.api_route("/{job_id}/download", methods=["GET", "POST"])
def download_report_job_file(
    job_id: str,
    db: Session = Depends(get_db),
    current_user = Depends(get_current_user_optional)
):
    """
    Downloads the completed file for a given job.
    """
    job = db.query(ReportJob).filter(ReportJob.job_id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
        
    is_public_report = job.report_type in ("FORENSIC_PDF", "CERTIFICATE_FORENSIC_PDF")
    if not is_public_report:
        if not current_user:
            raise HTTPException(status_code=401, detail="Authentication required")

        # Security Check
        user_role = str(getattr(current_user, "role", "")).lower().strip()
        role_alias = {"super admin": "admin", "super_admin": "admin", "administrator": "admin",
                      "faculty mentor": "faculty", "staff mentor": "staff", "department hod": "hod"}
        user_role = role_alias.get(user_role, user_role)
        user_email = str(getattr(current_user, "email", "") or "").lower().strip()
        user_username = str(getattr(current_user, "username", "") or "").lower().strip()
        job_requested_by = str(job.requested_by or "").lower().strip()

        if user_role not in ["admin", "super admin", "super_admin"]:
            if job.institution_id and job.institution_id != getattr(current_user, "institution_id", ""):
                raise HTTPException(status_code=403, detail="Cross-institution report access forbidden")
            if user_role == "hod" and job.department_id and job.department_id != getattr(current_user, "department_id", ""):
                raise HTTPException(status_code=403, detail="Cross-department report access forbidden")
            if user_role in ["faculty", "staff", "student"]:
                is_owner = (
                    (user_email and user_email == job_requested_by) or
                    (user_username and user_username == job_requested_by)
                )
                if not is_owner:
                    raise HTTPException(status_code=403, detail="Cannot access reports generated by other users")

            
    if job.status != "COMPLETED":
        raise HTTPException(status_code=400, detail="Job is not completed yet")
        
    if not job.file_path:
        raise HTTPException(status_code=404, detail="Report file missing from job record")
        
    canonical_path = os.path.realpath(str(job.file_path))
    if not os.path.exists(canonical_path) or not os.path.isfile(canonical_path):
        raise HTTPException(status_code=404, detail="Report file missing from disk")
        
    from backend.models import ReportCache
    cache_rec = db.query(ReportCache).filter(ReportCache.storage_path == job.file_path).first()
    if cache_rec and cache_rec.filename:
        raw_filename = str(cache_rec.filename)
    else:
        raw_filename = os.path.basename(str(job.file_path))
        
    clean_filename = os.path.basename(raw_filename).replace('"', '').replace('\r', '').replace('\n', '').strip() or "report"
    ext = clean_filename.split(".")[-1].lower() if "." in clean_filename else ""
    
    ext_media_types = {
        "pdf": "application/pdf",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "csv": "text/csv",
        "zip": "application/zip",
        "png": "image/png"
    }
    media_type = ext_media_types.get(ext, "application/octet-stream")
    
    return FileResponse(
        path=canonical_path,
        media_type=media_type,
        filename=clean_filename,
        headers={
            "Content-Disposition": f'attachment; filename="{clean_filename}"',
            "Cache-Control": "private, no-cache, no-store, must-revalidate",
        }
    )
