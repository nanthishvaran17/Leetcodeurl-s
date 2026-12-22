"""
Realtime Sync Service
Unified helper for sub-second cache invalidation and WebSocket event broadcasting
across all user roles whenever staff, students, or allocations change in the database.
"""

from __future__ import annotations

import time
from typing import Any, Dict, Iterable, Optional
from sqlalchemy.orm import Session
from backend.logger import logger

_DEFAULT_CACHE_TAGS = (
    "students",
    "leaderboard",
    "intelligence",
    "staff_list",
    "admin",
    "analytics",
    "dashboard",
    "super_admin",
    "data_issues",
    "sessions",
    "operations",
    "settings",
    "global",
)


def invalidate_all_runtime_caches(
    user_ids: Optional[Iterable[int]] = None,
    bump_db: Optional[Session] = None,
) -> None:
    """
    Purges every backend in-memory / Redis / ASGI edge cache affected by
    staff, student, allocation, or department mutations so every role gets
    fresh database state on the very next read (<1ms).
    """
    # 1. Core FastCache / RedisCache (leaderboard-fast, staff-list, auth, etc.)
    try:
        from backend.cache import cache
        for tag in _DEFAULT_CACHE_TAGS:
            cache.invalidate_tag(tag)
        if user_ids:
            for uid in user_ids:
                if uid is None:
                    continue
                cache.invalidate_tag(f"user_auth_{uid}")
                cache.delete(f"auth_res_{uid}")
                cache.delete_pattern(f"*user_{uid}*")
    except Exception as e:
        logger.debug(f"[REALTIME_SYNC] FastCache invalidation note: {e}")

    # 2. CacheService (Command Center & Super Admin dashboard)
    try:
        from backend.services.cache_service import cache_service
        cache_service.invalidate("dash:super_admin")
        for tag in ("analytics", "dashboard", "super_admin", "global"):
            cache_service.invalidate_tag(tag)
        if cache_service._is_redis_available and cache_service._redis_client:
            try:
                for key in cache_service._redis_client.scan_iter("cmd_center_summary*"):
                    cache_service._redis_client.delete(key)
            except Exception:
                pass
    except Exception as e:
        logger.debug(f"[REALTIME_SYNC] CacheService invalidation note: {e}")

    # 3. High-concurrency analytics response cache
    try:
        from backend.services.high_concurrency_cache import global_response_cache
        global_response_cache.invalidate_all()
    except Exception as e:
        logger.debug(f"[REALTIME_SYNC] global_response_cache invalidation note: {e}")

    # 4. Pure-ASGI UnifiedFastAPIGateway edge RAM cache (per-user cached GET responses)
    try:
        from backend.main import purge_api_memory_cache
        purge_api_memory_cache()
    except Exception as e:
        logger.debug(f"[REALTIME_SYNC] ASGI edge cache purge note: {e}")

    # 5. Report / Roster caches + authoritative data version bump
    if bump_db is not None:
        try:
            from backend.services.data_version_service import bump_data_version
            bump_data_version(bump_db)
        except Exception as e:
            logger.debug(f"[REALTIME_SYNC] Data version bump note: {e}")
    else:
        try:
            from backend.services.report_engine import clear_universal_dataset_cache
            clear_universal_dataset_cache()
        except Exception:
            pass
        try:
            from backend.services.report_data_service import clear_roster_cache
            clear_roster_cache()
        except Exception:
            pass


def serialize_student_ws_payload(student: Any) -> Dict[str, Any]:
    """Serializes a Student ORM object into a complete live-patch WS payload."""
    if not student:
        return {}
    dept_obj = getattr(student, "department", None)
    sec_obj = getattr(student, "section", None)
    stats_obj = getattr(student, "stats", None)
    payload: Dict[str, Any] = {
        "id": student.id,
        "name": student.name,
        "reg_no": student.reg_no,
        "department_id": student.department_id,
        "department": {
            "id": dept_obj.id,
            "name": dept_obj.name,
            "code": dept_obj.code,
        } if dept_obj else None,
        "year_level": student.year_level,
        "section_id": student.section_id,
        "section": sec_obj.name if sec_obj else None,
        "username": student.username,
        "leetcode_url": student.leetcode_url,
        "profile_url": student.leetcode_url,
        "email": student.email,
        "phone_number": student.phone_number or "",
        "institutional_email": student.institutional_email,
        "allocation": getattr(student, "allocation", None),
        "accommodation": getattr(student, "accommodation", None),
        "gender": getattr(student, "gender", None),
        "twelfth_cutoff": getattr(student, "twelfth_cutoff", None),
        "college": getattr(student, "college", None) or "NEC",
        "is_active": student.is_active,
        "version": getattr(student, "version", 1),
    }
    if stats_obj is not None:
        payload["stats"] = {
            "total_solved": stats_obj.total_solved,
            "easy_solved": stats_obj.easy_solved,
            "medium_solved": stats_obj.medium_solved,
            "hard_solved": stats_obj.hard_solved,
            "contest_rating": stats_obj.contest_rating,
            "contest_global_ranking": stats_obj.contest_global_ranking,
            "sync_status": stats_obj.sync_status,
            "status": stats_obj.status,
            "last_verified_at": (
                stats_obj.last_verified_at.isoformat()
                if getattr(stats_obj, "last_verified_at", None)
                else None
            ),
        }
    return payload


def serialize_staff_ws_payload(db: Optional[Session], staff_user: Any) -> Dict[str, Any]:
    """Serializes a Staff/User ORM object into a live-patch WS payload."""
    if not staff_user:
        return {}
    hod_dept_ids = []
    if db is not None:
        try:
            from backend.models import HODDepartmentAllocation
            hod_dept_ids = [
                a.department_id
                for a in db.query(HODDepartmentAllocation)
                .filter(HODDepartmentAllocation.user_id == staff_user.id)
                .all()
            ]
        except Exception:
            pass
    meta = getattr(staff_user, "profile_metadata", None) or {}
    return {
        "id": staff_user.id,
        "institutional_id": staff_user.institutional_id,
        "full_name": staff_user.full_name or staff_user.username,
        "username": staff_user.username,
        "email": staff_user.email,
        "phone_number": staff_user.phone_number or "",
        "designation": staff_user.designation or "",
        "date_of_birth": str(staff_user.date_of_birth or ""),
        "role": staff_user.role,
        "department_id": staff_user.department_id,
        "hod_department_ids": hod_dept_ids,
        "academic_year": staff_user.academic_year or "",
        "assigned_sections": meta.get("assigned_sections") or "",
        "mentoring_role": staff_user.mentoring_role or "",
        "is_active": bool(staff_user.is_active),
        "receive_email_reports": bool(meta.get("receive_email_reports", True)),
        "reporting_manager_id": staff_user.reporting_manager_id,
        "reporting_manager_ids": meta.get("reporting_manager_ids")
        or ([staff_user.reporting_manager_id] if staff_user.reporting_manager_id else []),
        "profile_photo": getattr(staff_user, "profile_photo", None) or "",
    }


def publish_realtime_event(
    db: Optional[Session],
    event_type: str,
    payload: Optional[Dict[str, Any]] = None,
    invalidate_user_ids: Optional[Iterable[int]] = None,
    bump_version: bool = True,
) -> None:
    """
    Invalidates all backend caches BEFORE emitting the WebSocket broadcast
    so any connected role client that immediately refetches receives committed DB data.
    """
    invalidate_all_runtime_caches(
        user_ids=invalidate_user_ids,
        bump_db=db if bump_version else None,
    )
    try:
        from backend.websocket_manager import connection_manager
        msg: Dict[str, Any] = {
            "type": event_type,
            "server_timestamp": int(time.time() * 1000),
        }
        if payload:
            msg.update(payload)
        connection_manager.broadcast_sync(msg)
    except Exception as e:
        logger.warning(f"[REALTIME_SYNC] WebSocket broadcast failed for {event_type}: {e}")
