"""
Unified Pre-Generated & Cached Report Service
Implements a Storage-First, Idempotent, Deterministic Filter-Hashed Architecture.
Guarantees < 500ms (typically < 50ms) download initiation on cache hits.
Idempotent multi-worker single-flight locking, persistent disk storage, and zero-wait download execution.
"""
import os
import io
import json
import time
import hashlib
import datetime
import threading
from typing import Dict, Any, Optional, Tuple, List
from sqlalchemy import or_, and_
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from backend.database import SessionLocal
from backend.models import ReportCache, Student, Department, Contest
from backend.services.data_version_service import get_current_data_version
from backend.services.report_models import ReportConfig
from backend.logger import logger

# Single-flight thread locking map (In-process concurrency guard)
# Key: filter_hash -> threading.Lock
_GENERATION_LOCKS: Dict[str, threading.Lock] = {}
_GLOBAL_LOCK = threading.Lock()

# Ultra-fast in-memory RAM cache for generated report bytes & small files (eliminates 100x duplicate PDF/Excel CPU)
_REPORT_BYTES_CACHE: Dict[str, Tuple[float, bytes]] = {}
_REPORT_BYTES_LOCKS: Dict[str, threading.Lock] = {}
_REPORT_BYTES_MASTER_LOCK = threading.Lock()
_MAX_REPORT_BYTES_ENTRIES = 64
_MAX_REPORT_BYTES_ITEM_SIZE = 8 * 1024 * 1024  # 8 MB max per RAM-cached file


def get_or_build_report_bytes_singleflight(
    cache_key: str,
    builder_fn,
    ttl_seconds: int = 180,
) -> bytes:
    """
    Executes `builder_fn()` at most once per concurrent burst on the same `cache_key`
    and serves subsequent/simultaneous downloads straight from RAM (< 1ms).
    """
    now_t = time.time()
    with _REPORT_BYTES_MASTER_LOCK:
        entry = _REPORT_BYTES_CACHE.get(cache_key)
        if entry is not None and entry[0] > now_t:
            return entry[1]
        key_lock = _REPORT_BYTES_LOCKS.get(cache_key)
        if key_lock is None:
            key_lock = threading.Lock()
            _REPORT_BYTES_LOCKS[cache_key] = key_lock

    with key_lock:
        now_t = time.time()
        with _REPORT_BYTES_MASTER_LOCK:
            entry = _REPORT_BYTES_CACHE.get(cache_key)
            if entry is not None and entry[0] > now_t:
                return entry[1]

        built_bytes = builder_fn()
        if built_bytes and len(built_bytes) <= _MAX_REPORT_BYTES_ITEM_SIZE:
            with _REPORT_BYTES_MASTER_LOCK:
                if len(_REPORT_BYTES_CACHE) >= _MAX_REPORT_BYTES_ENTRIES:
                    # Evict expired first, then oldest expiry
                    expired = [k for k, v in _REPORT_BYTES_CACHE.items() if v[0] <= now_t]
                    for k in expired:
                        _REPORT_BYTES_CACHE.pop(k, None)
                    if len(_REPORT_BYTES_CACHE) >= _MAX_REPORT_BYTES_ENTRIES:
                        oldest_k = min(_REPORT_BYTES_CACHE.keys(), key=lambda k: _REPORT_BYTES_CACHE[k][0])
                        _REPORT_BYTES_CACHE.pop(oldest_k, None)
                _REPORT_BYTES_CACHE[cache_key] = (now_t + ttl_seconds, built_bytes)
        return built_bytes


def read_cached_file_bytes_fast(storage_path: str) -> Optional[bytes]:
    """Reads cached report files <= 8MB from RAM by (path, mtime_ns, size) for zero-disk-I/O concurrency."""
    try:
        st = os.stat(storage_path)
        if st.st_size <= 0 or st.st_size > _MAX_REPORT_BYTES_ITEM_SIZE:
            return None
        f_key = f"file:{storage_path}:{st.st_mtime_ns}:{st.st_size}"
        now_t = time.time()
        with _REPORT_BYTES_MASTER_LOCK:
            entry = _REPORT_BYTES_CACHE.get(f_key)
            if entry is not None and entry[0] > now_t:
                return entry[1]
        with open(storage_path, "rb") as fh:
            data = fh.read()
        if data and len(data) <= _MAX_REPORT_BYTES_ITEM_SIZE:
            with _REPORT_BYTES_MASTER_LOCK:
                if len(_REPORT_BYTES_CACHE) >= _MAX_REPORT_BYTES_ENTRIES:
                    oldest_k = min(_REPORT_BYTES_CACHE.keys(), key=lambda k: _REPORT_BYTES_CACHE[k][0])
                    _REPORT_BYTES_CACHE.pop(oldest_k, None)
                _REPORT_BYTES_CACHE[f_key] = (now_t + 300.0, data)
        return data
    except Exception:
        return None


def purge_report_bytes_cache() -> None:
    with _REPORT_BYTES_MASTER_LOCK:
        _REPORT_BYTES_CACHE.clear()

BASE_STORAGE_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "storage", "reports")
os.makedirs(BASE_STORAGE_DIR, exist_ok=True)

EXT_MEDIA_TYPES = {
    "pdf": ("pdf", "application/pdf"),
    "excel": ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "xlsx": ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "official_summary": ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "student_detail": ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "master_tracker": ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "weekly_contest_matrix": ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "contest_attendance_participation": ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "weekly_performance": ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "college_format": ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "word": ("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    "docx": ("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    "csv": ("csv", "text/csv"),
    "zip": ("zip", "application/zip")
}


def compute_report_filter_hash(
    report_type: str,
    format: str,
    filters: Optional[Dict[str, Any]] = None,
    user_scope: str = "ALL",
    institution_id: str = "NEC",
    data_version: str = "v1"
) -> str:
    """
    Computes a normalized SHA-256 hash for deterministic report matching.
    Includes report type, format, sorted & normalized filter parameters, user/role scope, institution, and data version.
    """
    normalized_filters = {}
    if filters:
        for k, v in sorted(filters.items()):
            if v is not None and v != "" and v != "ALL":
                normalized_filters[str(k).lower().strip()] = str(v).strip()  # type: ignore

    payload = {
        "report_type": str(report_type).upper().strip(),  # type: ignore
        "format": str(format).lower().strip(),  # type: ignore
        "filters": normalized_filters,
        "user_scope": str(user_scope).strip(),  # type: ignore
        "institution_id": str(institution_id).upper().strip(),  # type: ignore
        "data_version": str(data_version).strip()  # type: ignore
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _get_storage_path(institution_id: str, report_type: str, filter_hash: str, ext: str) -> str:
    dir_path = os.path.join(BASE_STORAGE_DIR, institution_id, report_type.lower())
    os.makedirs(dir_path, exist_ok=True)
    return os.path.join(dir_path, f"{filter_hash}.{ext}")


def get_cached_report_info(
    db: Session,
    week_id: str = "latest",
    file_type: str = "pdf",
    institution_id: str = "NEC",
    filters: Optional[Dict[str, Any]] = None,
    current_user: Optional[Any] = None
) -> Dict[str, Any]:
    """
    Fast pre-flight lookup for pre-generated cached report metadata.
    Target execution time: < 30ms.
    Verifies disk file integrity. If missing or stale, triggers background generation.
    """
    return get_or_create_report(
        db=db,
        report_type=file_type,
        format=file_type,
        filters=filters or {"week_id": week_id},
        current_user=current_user,
        institution_id=institution_id,
        background=True
    )


def get_or_create_report(
    db: Session,
    report_type: str,
    format: str = "xlsx",
    filters: Optional[Dict[str, Any]] = None,
    current_user: Optional[Any] = None,
    institution_id: str = "NEC",
    force_refresh: bool = False,
    background: bool = False
) -> Dict[str, Any]:
    """
    Core Deterministic Report Resolution Pipeline:
    1. Calculate deterministic filter_hash.
    2. Check if identical READY report exists in cache with valid file on disk.
    3. If hit: Returns immediately (< 50ms).
    4. If miss & background=True: triggers non-blocking thread, returns status: 'GENERATING'.
    5. If miss & background=False: generates synchronously under single-flight lock, stores to disk & cache, returns READY.
    """
    start_ts = time.time()
    curr_version = get_current_data_version(db)
    clean_filters = filters or {}

    user_role = (getattr(current_user, "role", "") or "").lower().strip()
    user_dept = str(getattr(current_user, "department_id", "ALL"))
    u_id = getattr(current_user, "id", None)
    has_assigned_mentees = False
    if u_id and user_role not in ("admin", "administrator", "super admin", "super_admin", "principal", "management"):
        from backend.services.faculty_assignment_service import FacultyAssignmentService
        mentee_ids = FacultyAssignmentService.get_faculty_assigned_student_ids(db, int(u_id))
        if mentee_ids:
            has_assigned_mentees = True
            user_scope = f"faculty_mentees:user_{u_id}"

    from backend.services.authorization_service import (
        _STAFF_ROLES,
        normalize_department_to_code,
        resolve_user_report_department_scope,
        enforce_department_scope_for_user,
    )
    raw_target_dept = clean_filters.get("department") or clean_filters.get("dept")
    enforced_dept = enforce_department_scope_for_user(db, current_user, raw_target_dept) if current_user else (
        normalize_department_to_code(db, raw_target_dept) if raw_target_dept and str(raw_target_dept).upper() not in ("ALL", "", "NONE") else "ALL"
    )
    if enforced_dept and enforced_dept != "ALL":
        clean_filters["department"] = enforced_dept
        clean_filters["dept"] = enforced_dept
    elif raw_target_dept and str(raw_target_dept).upper() not in ("ALL", "", "NONE"):
        clean_filters["department"] = enforced_dept or "ALL"
        clean_filters["dept"] = enforced_dept or "ALL"

    if not has_assigned_mentees:
        if user_role in ("hod", "department hod", "department_hod", "head of department"):
            h_ids, auth_codes = resolve_user_report_department_scope(db, current_user)
            user_dept = ",".join(map(str, sorted(h_ids))) if h_ids else user_dept
            if auth_codes and not enforced_dept:
                clean_filters["department"] = "ALL"
                clean_filters["dept"] = "ALL"
            user_scope = f"hod:{user_dept}"
        elif user_role in _STAFF_ROLES or user_role in ("faculty", "staff", "faculty coordinator", "staff coordinator", "mentor"):
            s_ids, _ = resolve_user_report_department_scope(db, current_user)
            s_dept = ",".join(map(str, sorted(s_ids))) if s_ids else user_dept
            # Staff without custom assigned mentees share cohort report cache safely across same department
            user_scope = f"{user_role}:dept_{s_dept}"
        else:
            user_scope = f"{user_role}:{user_dept}" if current_user else "ALL"

    ext_info = EXT_MEDIA_TYPES.get(format.lower().strip(), ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
    ext, mime_type = ext_info

    filter_hash = compute_report_filter_hash(
        report_type=report_type,
        format=format,
        filters=clean_filters,
        user_scope=user_scope,
        institution_id=institution_id,
        data_version=curr_version
    )

    # 1. Check existing READY cache record
    cached = None
    if not force_refresh:
        cached = db.query(ReportCache).filter(
            ReportCache.filter_hash == filter_hash,
            ReportCache.status == "READY",
            ReportCache.data_version == curr_version
        ).order_by(ReportCache.id.desc()).first()

        # Fallback to legacy lookup by institution_id + week_id + file_type ONLY if no active filters are requested and not a mentee-scoped user
        has_specific_filters = any(
            str(clean_filters.get(k) or "").upper() not in ("ALL", "", "NONE")
            for k in ("department", "dept", "year", "year_level", "attendance", "status", "search")
        )
        if not cached and not has_specific_filters and not has_assigned_mentees:
            clean_week_id = str(clean_filters.get("week_id") or clean_filters.get("session_id") or "latest").lower().strip()
            cached = db.query(ReportCache).filter(
                ReportCache.institution_id == institution_id,
                ReportCache.week_id == clean_week_id,
                ReportCache.report_type == report_type,
                ReportCache.user_scope == user_scope,
                ReportCache.file_type == format,
                ReportCache.status == "READY",
                ReportCache.data_version == curr_version
            ).order_by(ReportCache.id.desc()).first()
  # type: ignore
    lookup_ms = round((time.time() - start_ts) * 1000, 2)

    # 2. Check disk file validity
    if cached and cached.storage_path and os.path.exists(cached.storage_path) and os.path.getsize(cached.storage_path) > 0:  # type: ignore
        logger.info(f"[REPORT_CACHE_HIT] {report_type} ({format}) hash={filter_hash[:8]} (lookup: {lookup_ms}ms)")
        return {
            "status": "READY",  # type: ignore
            "cache_hit": True,
            "cache_id": cached.id,
            "filter_hash": filter_hash,
            "filename": cached.filename or os.path.basename(cached.storage_path),  # type: ignore
            "download_url": f"/api/reports/cached-download/{cached.id}",
            "data_version": curr_version,
            "generated_at": cached.generated_at.isoformat() if cached.generated_at else None,
            "file_size_bytes": cached.file_size_bytes,
            "mime_type": cached.mime_type or mime_type,
            "lookup_ms": lookup_ms
        }  # type: ignore

    if cached:
        logger.warning(f"[REPORT_CACHE_CORRUPTED] File missing at {cached.storage_path}. Invalidating.")
        cached.status = "STALE"  # type: ignore
        try:
            db.commit()
        except Exception:
            db.rollback()

    logger.info(f"[REPORT_CACHE_MISS] {report_type} ({format}) hash={filter_hash[:8]} (lookup: {lookup_ms}ms)")

    # 3. Handle Generation (Synchronous or Background)
    if background:
        trigger_background_report_generation(
            report_type=report_type,
            format=format,
            filters=clean_filters,
            user_scope=user_scope,
            institution_id=institution_id,
            data_version=curr_version,
            current_user=current_user
        )
        return {
            "status": "GENERATING",
            "cache_hit": False,
            "cache_id": None,
            "filter_hash": filter_hash,
            "download_url": None,
            "data_version": curr_version,
            "message": "Report is being prepared in the background.",
            "lookup_ms": lookup_ms
        }
    else:
        # Synchronous execution with per-hash single-flight lock + double-check so
        # 100+ simultaneous download bursts generate the report file ONCE cleanly.
        with _GLOBAL_LOCK:
            sf_lock = _GENERATION_LOCKS.get(filter_hash)
            if sf_lock is None:
                sf_lock = threading.Lock()
                _GENERATION_LOCKS[filter_hash] = sf_lock

        with sf_lock:
            if not force_refresh:
                cached_after_wait = db.query(ReportCache).filter(
                    ReportCache.filter_hash == filter_hash,
                    ReportCache.status == "READY",
                    ReportCache.data_version == curr_version
                ).order_by(ReportCache.id.desc()).first()
                if cached_after_wait and cached_after_wait.storage_path and os.path.exists(cached_after_wait.storage_path) and os.path.getsize(cached_after_wait.storage_path) > 0:  # type: ignore
                    return {
                        "status": "READY",
                        "cache_hit": True,
                        "cache_id": cached_after_wait.id,
                        "filter_hash": filter_hash,
                        "filename": cached_after_wait.filename or os.path.basename(cached_after_wait.storage_path),  # type: ignore
                        "download_url": f"/api/reports/cached-download/{cached_after_wait.id}",
                        "data_version": curr_version,
                        "generated_at": cached_after_wait.generated_at.isoformat() if cached_after_wait.generated_at else None,
                        "file_size_bytes": cached_after_wait.file_size_bytes,
                        "mime_type": cached_after_wait.mime_type or mime_type,
                        "lookup_ms": round((time.time() - start_ts) * 1000, 2)
                    }

            return _build_and_store_report_sync(
                db=db,
                report_type=report_type,
                format=format,
                filters=clean_filters,
                user_scope=user_scope,
                institution_id=institution_id,
                data_version=curr_version,
                filter_hash=filter_hash,
                current_user=current_user,
                lookup_ms=lookup_ms
            )

  # type: ignore
def trigger_background_report_generation(  # type: ignore
    week_id: str = "latest",
    file_type: str = "pdf",
    report_type: str = None,  # type: ignore
    format: str = None,  # type: ignore
    filters: Optional[Dict[str, Any]] = None,
    user_scope: str = "ALL",
    institution_id: str = "NEC",
    data_version: str = None,  # type: ignore
    current_user: Optional[Any] = None
):
    """
    Idempotently triggers a background worker thread.
    Guarantees exactly one worker runs for a given filter_hash.
    """
    rpt_type = report_type or file_type
    fmt = format or file_type
    clean_filters = dict(filters) if filters else {"week_id": week_id}

    db = SessionLocal()
    try:
        curr_version = data_version or get_current_data_version(db)
        filter_hash = compute_report_filter_hash(
            report_type=rpt_type,
            format=fmt,
            filters=clean_filters,
            user_scope=user_scope,
            institution_id=institution_id,
            data_version=curr_version
        )

        with _GLOBAL_LOCK:
            if filter_hash in _GENERATION_LOCKS:
                logger.info(f"[SINGLE_FLIGHT] Generation already active for {filter_hash[:8]}")
                return
            lock = threading.Lock()
            _GENERATION_LOCKS[filter_hash] = lock

        thread = threading.Thread(
            target=_build_and_store_report_worker,
            args=(institution_id, rpt_type, fmt, clean_filters, user_scope, curr_version, filter_hash, current_user),
            daemon=True
        )
        thread.start()
    finally:
        db.close()


def _build_and_store_report_worker(
    institution_id: str,
    report_type: str,
    format: str,
    filters: Dict[str, Any],
    user_scope: str,
    data_version: str,
    filter_hash: str,
    current_user: Optional[Any] = None
):
    from backend.database import execute_with_db_retry
    try:
        execute_with_db_retry(lambda db: _build_and_store_report_sync(
            db=db,
            report_type=report_type,
            format=format,
            filters=filters,
            user_scope=user_scope,
            institution_id=institution_id,
            data_version=data_version,
            filter_hash=filter_hash,
            current_user=current_user
        ))
    except Exception as e:
        logger.exception(f"[REPORT_GEN_ERROR] Failed to build {report_type} ({format}) hash={filter_hash[:8]}: {e}")
    finally:
        with _GLOBAL_LOCK:
            _GENERATION_LOCKS.pop(filter_hash, None)


def _build_and_store_report_sync(
    db: Session,
    report_type: str,
    format: str,
    filters: Dict[str, Any],
    user_scope: str,
    institution_id: str,
    data_version: str,
    filter_hash: str,
    current_user: Optional[Any] = None,
    lookup_ms: Optional[float] = None
) -> Dict[str, Any]:
    """
    Executes actual report byte generation, saves file to storage, and registers ReportCache.
    """
    start_ts = time.time()
    ext_info = EXT_MEDIA_TYPES.get(format.lower().strip(), ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
    ext, mime_type = ext_info

    storage_path = _get_storage_path(institution_id, report_type, filter_hash, ext)

    from backend.routes.reports import get_contest_filename_base
    clean_week = filters.get("week_id") or filters.get("session_id") or "latest"
    dept_label = filters.get("department") or filters.get("dept") or "ALL"
    year_label = filters.get("year") or filters.get("year_level") or "ALL"
    filename = f"{get_contest_filename_base(str(clean_week), dept=dept_label, year=year_label, db=db, report_type=report_type)}.{ext}"

    logger.info(f"[REPORT_GEN_START] Building {report_type} ({format}) hash={filter_hash[:8]}")

    file_bytes = generate_report_bytes(
        db=db,
        report_type=report_type,
        format=format,
        filters=filters,
        current_user=current_user
    )

    if not file_bytes:
        raise ValueError(f"Report generator returned empty bytes for {report_type} ({format})")

    with open(storage_path, "wb") as f:
        f.write(file_bytes)

    file_size = len(file_bytes)
    gen_time_ms = round((time.time() - start_ts) * 1000, 2)

    # Update or insert into ReportCache
    safe_week_id = f"{clean_week}_{filter_hash[:8]}"
    safe_file_type = f"{report_type}_{format}_{filter_hash[:8]}"

    cache_entry = db.query(ReportCache).filter(
        or_(
            ReportCache.filter_hash == filter_hash,
            and_(
                ReportCache.institution_id == institution_id,
                ReportCache.week_id == safe_week_id,
                ReportCache.file_type == safe_file_type,
                ReportCache.data_version == data_version
            )
        )
    ).first()

    if not cache_entry:
        cache_entry = ReportCache(
            institution_id=institution_id,
            week_id=safe_week_id,
            file_type=safe_file_type,
            filter_hash=filter_hash,
            report_type=report_type,
            format=format,
            filters_json=json.dumps(filters),
            user_scope=user_scope,
            filename=filename,
            mime_type=mime_type,
            storage_path=storage_path,
            data_version=data_version,
            status="READY",
            generated_at=datetime.datetime.now(datetime.timezone.utc),
            generation_time_ms=gen_time_ms,
            file_size_bytes=file_size
        )  # type: ignore
        db.add(cache_entry)  # type: ignore
    else:  # type: ignore
        cache_entry.status = "READY"  # type: ignore
        cache_entry.storage_path = storage_path  # type: ignore
        cache_entry.filename = filename  # type: ignore
        cache_entry.mime_type = mime_type  # type: ignore
        cache_entry.data_version = data_version  # type: ignore
        cache_entry.generated_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore
        cache_entry.generation_time_ms = gen_time_ms  # type: ignore
        cache_entry.file_size_bytes = file_size  # type: ignore
        cache_entry.error_message = None  # type: ignore

    from backend.database import commit_with_retry
    try:
        commit_with_retry(db)
        db.refresh(cache_entry)
    except Exception as e:
        db.rollback()
        # Fallback query if concurrent insert occurred  # type: ignore
        cache_entry = db.query(ReportCache).filter(ReportCache.filter_hash == filter_hash).first()  # type: ignore
        if cache_entry:  # type: ignore
            cache_entry.status = "READY"  # type: ignore
            cache_entry.storage_path = storage_path  # type: ignore
            cache_entry.file_size_bytes = file_size  # type: ignore
            try:
                commit_with_retry(db)
                db.refresh(cache_entry)
            except Exception:
                db.rollback()
  # type: ignore
    download_url = f"/api/reports/cached-download/{cache_entry.id}" if cache_entry else f"/api/reports/cached-download/0"
    if cache_entry:
        cache_entry.download_url = download_url  # type: ignore
        try:
            commit_with_retry(db)
        except Exception:
            pass

    logger.info(f"[REPORT_GEN_SUCCESS] {report_type} ready in {gen_time_ms}ms ({file_size} bytes) -> {storage_path}")

    return {
        "status": "READY",
        "cache_hit": False,
        "cache_id": cache_entry.id if cache_entry else None,
        "filter_hash": filter_hash,
        "filename": filename,
        "download_url": download_url,
        "data_version": data_version,
        "generated_at": cache_entry.generated_at.isoformat() if cache_entry and cache_entry.generated_at else None,
        "file_size_bytes": file_size,
        "mime_type": mime_type,
        "generation_time_ms": gen_time_ms,
        "lookup_ms": lookup_ms if lookup_ms is not None else gen_time_ms
    }


def generate_report_bytes(
    db: Session,
    report_type: str,
    format: str = "xlsx",
    filters: Optional[Dict[str, Any]] = None,
    current_user: Optional[Any] = None
) -> bytes:
    """
    Central dispatcher that invokes the dedicated generator for the given report type and format.
    """
    rpt = report_type.upper().strip()
    fmt = format.lower().strip()
    flt = filters or {}

    dept = flt.get("department") or flt.get("dept") or "ALL"
    year = flt.get("year") or flt.get("year_level") or "ALL"
    batch = flt.get("batch") or "ALL"
    status = flt.get("status") or flt.get("attendance") or "ALL"
    search = flt.get("search") or ""
    session_id = flt.get("session_id") or flt.get("week_id") or "latest"

    # 1. Weekly Performance Institutional Workbook
    if rpt in ("WEEKLY_PERFORMANCE", "WEEKLY_PERFORMANCE_19_SHEET", "WEEKLY_COORDINATOR", "COORDINATOR"):
        from backend.services.weekly_report_service import generate_weekly_performance_data
        from backend.exporters.excel_exporter import export_weekly_performance_excel

        dept_val = dept if dept != "ALL" else (flt.get("department") or flt.get("dept") or "ALL")
        year_val = year if year != "ALL" else (flt.get("year") or flt.get("year_level") or "ALL")
        from backend.time_utils import get_ist_date
        date_str = flt.get("report_date") or get_ist_date().strftime("%d-%m-%Y")
        data = generate_weekly_performance_data(
            db,
            last_week_contest=flt.get("last_week_contest"),
            current_week_contest=flt.get("current_week_contest"),
            report_date=date_str,
            save_snapshot=False,
            dept_filter=dept_val,
            year_filter=year_val,
            batch_filter=batch,
            session_id=flt.get("session_id"),
            current_user=current_user
        )
        if fmt == "pdf":
            from backend.exporters.weekly_performance_pdf_exporter import export_weekly_performance_pdf
            return export_weekly_performance_pdf(data)
        elif fmt in ("word", "docx"):
            from backend.word_generator import build_weekly_performance_docx
            return build_weekly_performance_docx(data)
        return export_weekly_performance_excel(data, include_extra_sheets=False)

    # 2. College 2-Sheet OpenPyXL Format
    if rpt in ("COLLEGE_FORMAT", "COLLEGE_WEEKLY_FORMAT"):
        from backend.report_generator import CollegeReportGenerator
        latest_c = db.query(Contest).order_by(Contest.id.desc()).first()
        contest_id = flt.get("contest_id") or (latest_c.id if latest_c else 1)
        import asyncio
        report_gen = CollegeReportGenerator(SessionLocal)
        # Run async generation safely
        try:
            loop = asyncio.get_event_loop()
            if loop.is_running():  # type: ignore
                import concurrent.futures
                with concurrent.futures.ThreadPoolExecutor() as executor:  # type: ignore
                    res = executor.submit(asyncio.run, report_gen.generate_complete_report(contest_id)).result()  # type: ignore
            else:  # type: ignore
                res = loop.run_until_complete(report_gen.generate_complete_report(contest_id))  # type: ignore
        except Exception:
            res = asyncio.run(report_gen.generate_complete_report(contest_id))  # type: ignore
        return res["excel_bytes"]

    # 2.5 Historical Contest Intelligence Engine
    if rpt in ("HISTORICAL_CONTEST_INTELLIGENCE", "HISTORICAL_CONTEST_INTEL"):
        from backend.services.hist_intel_service import build_hist_intel_report
        from backend.exporters.dynamic_excel_exporter import export_dynamic_excel
        from backend.exporters.dynamic_pdf_exporter import export_dynamic_pdf
        from backend.exporters.dynamic_word_exporter import export_dynamic_word
        from backend.exporters.dynamic_csv_exporter import export_dynamic_csv
        config = ReportConfig(
            report_type="HISTORICAL_CONTEST_INTELLIGENCE",
            department=dept,
            year=year,
            filters=flt
        )
        ds = build_hist_intel_report(db, config, current_user=current_user)
        if fmt in ("excel", "xlsx"):
            return export_dynamic_excel(ds)
        elif fmt == "pdf":
            return export_dynamic_pdf(ds)
        elif fmt in ("word", "docx"):
            return export_dynamic_word(ds)
        elif fmt == "csv":
            return export_dynamic_csv(ds)

    # 3. Master Institutional Workbook Engine (ONLY for Master 10-Sheet Workbook)
    if fmt in ("excel", "xlsx") and rpt in ("MASTER_10_SHEET", "10_SHEET", "MASTER_WORKBOOK", "WEEK_ON_WEEK_INTELLIGENCE"):
        from backend.services.master_institutional_report_service import generate_master_10_sheet_workbook
        c_id = flt.get("session_id") or flt.get("contest_id")
        return generate_master_10_sheet_workbook(db, current_user=current_user, contest_id=c_id, department=dept, year=year, report_type=rpt)

    # 4. Master 8-Sheet Tracker Fallback
    if rpt in ("MASTER_TRACKER", "8_SHEET_MASTER_TRACKER"):
        from backend.excel_handler import generate_8_sheet_master_tracker
        return generate_8_sheet_master_tracker(db, current_user=current_user)

    # 5. Weekly Contest Matrix / Contest Attendance & Participation
    if rpt in ("WEEKLY_CONTEST_MATRIX", "CONTEST_ATTENDANCE_PARTICIPATION"):
        from backend.excel_handler import generate_weekly_contest_matrix_excel
        return generate_weekly_contest_matrix_excel(db, batch_label=batch if batch != "ALL" else "2028", current_user=current_user)

    # 5. Universal Report Engine (Student Performance, Official College Summary, Session Contests)
    from backend.services.report_engine import build_universal_report
    from backend.exporters.excel_exporter import export_excel_from_dataset
    from backend.exporters.pdf_exporter import export_pdf_from_dataset
    from backend.exporters.word_exporter import export_word_from_dataset
    from backend.exporters.csv_exporter import export_csv_from_dataset
    from backend.exporters.zip_exporter import export_zip_bundle_from_dataset

    config_type = "WEEKLY_STUDENT_PERFORMANCE" if rpt in ("STUDENT", "STUDENT_PERFORMANCE", "STUDENT_DETAIL", "OFFICIAL_SUMMARY", "EXCEL", "PDF", "WORD", "CSV") else rpt
    config = ReportConfig(
        report_type=config_type,
        department=dept,
        year=year,
        filters={"search": search, "batch": batch, "status": status, "session_id": session_id, "student_id": flt.get("student_id")}
    )

    dataset = build_universal_report(db, config, current_user=current_user)
    from backend.routes.reports import _enrich_dataset_ranks_and_ratings
    dataset = _enrich_dataset_ranks_and_ratings(dataset, db)

    if fmt in ("excel", "xlsx"):
        if flt.get("student_id"):
            from backend.exporters.student_excel_exporter import export_student_excel_from_dataset
            return export_student_excel_from_dataset(dataset, rpt)
        from backend.exporters.dynamic_excel_exporter import export_dynamic_excel
        return export_dynamic_excel(dataset)
    elif fmt == "pdf":
        if flt.get("student_id"):
            from backend.exporters.student_pdf_exporter import export_student_pdf_from_dataset
            return export_student_pdf_from_dataset(dataset, rpt)
        from backend.exporters.dynamic_pdf_exporter import export_dynamic_pdf
        return export_dynamic_pdf(dataset)
    elif fmt == "both":
        if flt.get("student_id"):
            from backend.exporters.zip_exporter import export_student_zip_bundle_from_dataset
            rows = dataset.get("rows", [])
            s_name = rows[0].get("name") if rows else "Student"
            s_reg = rows[0].get("reg_no") or rows[0].get("register_no") if rows else str(flt.get("student_id"))
            
            prefix = 'Student_Report'
            if rpt == 'OFFICIAL_SUMMARY': prefix = 'Student_Summary'
            if rpt == 'WEEKLY_CONTEST_MATRIX': prefix = 'Student_Contest_Matrix'
            
            return export_student_zip_bundle_from_dataset(dataset, s_name, s_reg, prefix)
        from backend.exporters.zip_exporter import export_zip_bundle_from_dataset
        return export_zip_bundle_from_dataset(dataset)
    elif fmt in ("word", "docx"):
        return export_word_from_dataset(dataset)
    elif fmt == "csv":
        return export_csv_from_dataset(dataset)
    elif fmt == "zip":
        return export_zip_bundle_from_dataset(dataset)
    else:
        return export_excel_from_dataset(dataset)


def pregenerate_all_weekly_reports(db: Session, institution_id: str = "NEC"):
    """
    Pre-generates core institutional reports in background.
    Call on startup, post-sync, or after Sunday contests.
    """
    from backend.services.report_engine import build_universal_report

    core_report_types = [
        "WEEK_ON_WEEK_INTELLIGENCE",
        "WEEKLY_STUDENT_PERFORMANCE",
        "FRIDAY_OFFICIAL_CONTEST",
        "SUNDAY_LIVE_CONTEST",
        "HOD_DEPARTMENT_INTELLIGENCE",
        "FACULTY_CONSOLIDATED",
        "PRINCIPAL_EXECUTIVE",
        "MANAGEMENT_EXECUTIVE_SUMMARY"
    ]

    for r_type in core_report_types:
        try:
            cfg = ReportConfig(report_type=r_type, department="ALL", year="ALL", output_scope="COLLEGE")
            build_universal_report(db, cfg)
        except Exception as _pw_err:
            logger.warning(f"[PREGEN_PREWARM_NOTE] {r_type}: {_pw_err}")

    formats = ["pdf", "excel", "official_summary", "student_detail", "master_tracker", "weekly_performance", "student_performance", "weekly_contest_matrix"]
    curr_version = get_current_data_version(db)
    for ft in formats:
        trigger_background_report_generation(
            week_id="latest",
            file_type=ft,
            report_type=ft,
            format="xlsx" if ft != "pdf" else "pdf",
            institution_id=institution_id,
            data_version=curr_version
        )

