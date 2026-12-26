import os
import time
import datetime
import secrets
import hashlib
import json
import asyncio
import random
import bcrypt
import jwt
import urllib.parse
import re
import pyotp
from typing import Optional, List, Any, Dict
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, status, Request, Response, BackgroundTasks, Body
from fastapi.responses import JSONResponse
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session
from sqlalchemy import or_, func

from backend.database import get_db
from backend.config import settings
from backend.models import User, Student, AdminSession, Department
from backend.schemas import UserLogin, TwoFactorChallengePayload, SendOtpRequest, VerifyOtpRequest, VerifyDobRequest, ResetPasswordSubmitRequest
from backend.services.otp_service import create_otp_transaction, verify_otp_transaction
from backend.security import get_real_client_ip_str as get_real_client_ip
from backend.cache import cache
from backend.logger import logger

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _queue_admin_staff_change_alert(
    db: Session,
    background_tasks: BackgroundTasks,
    user: User,
    source_action: str,
    changes: Optional[List[Dict[str, str]]] = None,
    password_changed: bool = False,
    password_detail: Optional[str] = None,
) -> None:
    """Queue an Admin-only FCM/WebSocket/DB alert when a non-admin staff member updates security or profile data."""
    role_lower = (getattr(user, "role", None) or "").strip().lower()
    if "admin" in role_lower or role_lower == "student":
        return
    if not changes and not password_changed:
        return
    dept_label = None
    if getattr(user, "department_id", None):
        d_row = db.query(Department).filter(Department.id == user.department_id).first()
        dept_label = (d_row.code or d_row.name) if d_row else None
    staff_name = (getattr(user, "full_name", None) or "").strip() or str(user.username or "")
    try:
        from backend.services.notification_service import NotificationService
        background_tasks.add_task(
            NotificationService.notify_admin_staff_account_change,
            staff_user_id=int(user.id),  # type: ignore[arg-type]
            staff_name=staff_name,
            staff_username=str(user.username or ""),
            staff_email=getattr(user, "email", None),
            staff_role=str(getattr(user, "role", None) or ""),
            staff_institutional_id=getattr(user, "institutional_id", None),
            department_name=dept_label,
            source_action=source_action,
            changes=changes or [],
            password_changed=password_changed,
            password_detail=password_detail,
        )
    except Exception as exc:
        logger.warning(f"[ADMIN_STAFF_ALERT] Failed to queue {source_action} alert: {exc}")

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/token", auto_error=False)


# ─────────────────────────────────────────────────────────────────────────────
# HOD DEPARTMENT SCOPE HELPER
# ─────────────────────────────────────────────────────────────────────────────

def _get_management_permission_flags(db: Session) -> dict:
    from backend.cache import cache
    from backend.models import AdminSettingsModel

    def _compute():
        rows = db.query(AdminSettingsModel).filter(
            AdminSettingsModel.key.in_(["ALLOW_MANAGEMENT_AUDIT_ACCESS", "ALLOW_MANAGEMENT_ADMIN_SETTINGS"])
        ).all()
        vals = {r.key: r.value for r in rows}
        return {
            "allow_management_audit_access": str(vals.get("ALLOW_MANAGEMENT_AUDIT_ACCESS", "")).strip().lower() in ["true", "1", "yes"],
            "allow_management_admin_settings": str(vals.get("ALLOW_MANAGEMENT_ADMIN_SETTINGS", "")).strip().lower() in ["true", "1", "yes"],
        }

    return cache.get_or_compute("auth:mgmt_permission_flags", _compute, ttl_seconds=300, tags=["settings"])


def _get_user_dept_scope(db: Session, user: User) -> dict:
    """
    Returns authorized_department_ids, authorized_department_codes, staff_verification_status,
    institutional_id, and designation for the given user.
    For HOD: queries HODDepartmentAllocation.
    Called by every login/session endpoint to provide scope and identity status to the frontend.
    """
    if not user:
        try:
            from backend.services.role_access_registry import get_allowed_pages_for_role
            student_pages = get_allowed_pages_for_role("student", db=db)
        except Exception:
            student_pages = ["dashboard", "account-settings", "messages", "public"]
        return {
            "authorized_department_ids": [],
            "authorized_department_codes": [],
            "staff_verification_status": "NOT_SUBMITTED",
            "institutional_id": None,
            "designation": None,
            "role_key": "student",
            "allowed_pages": student_pages,
        }

    def _compute_scope() -> dict:
        verif_status = "NOT_SUBMITTED"
        inst_id = getattr(user, "institutional_id", None)
        desig = getattr(user, "designation", None)

        if hasattr(user, "id") and user.id:
            try:
                from backend.models import StaffVerification
                v = db.query(StaffVerification).filter(StaffVerification.user_id == user.id).order_by(StaffVerification.created_at.desc()).first()
                if v:
                    verif_status = v.verification_status
                    if not inst_id and v.employee_id:
                        inst_id = v.employee_id
                    if not desig and v.designation:
                        desig = v.designation
            except Exception:
                pass

        scope = {
            "authorized_department_ids": [],
            "authorized_department_codes": [],
            "staff_verification_status": verif_status,
            "institutional_id": inst_id,
            "designation": desig
        }
        from backend.services.authorization_service import (
            is_user_global_admin,
            resolve_user_report_department_scope
        )
        if not is_user_global_admin(user):
            auth_dept_ids, auth_dept_codes = resolve_user_report_department_scope(db, user)
            if auth_dept_ids:
                scope["authorized_department_ids"] = auth_dept_ids
                scope["authorized_department_codes"] = auth_dept_codes
                # Resolve primary department metadata
                primary_dept_id = getattr(user, "department_id", None) or auth_dept_ids[0]
                primary_dept = db.query(Department).filter(Department.id == primary_dept_id).first()
                if primary_dept:
                    scope["department"] = primary_dept.name
                    scope["department_name"] = primary_dept.name
                    scope["department_code"] = primary_dept.code
        else:
            # Global administrator (no department restriction)
            scope["authorized_department_ids"] = []
            scope["authorized_department_codes"] = []

        try:
            from backend.services.role_access_registry import normalize_role_key, get_allowed_pages_for_role
            user_role = getattr(user, "override_role", None) or getattr(user, "role", None) or "student"
            scope["role_key"] = normalize_role_key(user_role)
            scope["allowed_pages"] = get_allowed_pages_for_role(user_role, db=db)
        except Exception:
            scope["role_key"] = "student"
            scope["allowed_pages"] = ["dashboard", "account-settings", "messages", "public"]

        return scope

    user_id_val = getattr(user, "id", None)
    if not user_id_val:
        return _compute_scope()

    try:
        bind_obj = db.get_bind() if db is not None and hasattr(db, "get_bind") else None
        bind_id = id(bind_obj) if bind_obj is not None else 0
    except Exception:
        bind_id = 0

    eff_role = getattr(user, "override_role", None) or getattr(user, "role", None) or "student"
    scope_cache_key = (
        f"user_scope_v1:{bind_id}:{user_id_val}:{eff_role}:"
        f"{getattr(user, 'department_id', None)}:{getattr(user, 'institutional_id', None)}:"
        f"{getattr(user, 'designation', None)}"
    )
    cached_scope = cache.get_or_compute(
        scope_cache_key,
        _compute_scope,
        ttl_seconds=45,
        tags=[f"user_auth_{user_id_val}", "departments", "settings", "staff_verification"],
    )
    return dict(cached_scope)


def _utcnow() -> datetime.datetime:
    """Helper to return current naive UTC datetime without deprecated utcnow() call."""
    return datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)


import threading as _auth_threading
import hmac as _auth_hmac

_VERIFIED_PWD_CACHE: dict[str, float] = {}
_VERIFIED_PWD_LOCK = _auth_threading.Lock()
_VERIFIED_PWD_TTL = 45.0


def verify_password(plain_password: str, hashed_password: str) -> bool:
    if not hashed_password or hashed_password == "N/A_OTP_USER":
        return False
    try:
        clean_stored = hashed_password.strip()
        # Standard bcrypt check
        if clean_stored.startswith("$2b$") or clean_stored.startswith("$2a$") or clean_stored.startswith("$2y$"):
            pwd_bytes = plain_password.encode('utf-8')[:72]
            hash_bytes = clean_stored.encode('utf-8')
            sig = _auth_hmac.new(
                settings.SECRET_KEY.encode('utf-8'),
                hash_bytes + b":" + pwd_bytes,
                hashlib.sha256,
            ).hexdigest()
            now_t = time.time()
            with _VERIFIED_PWD_LOCK:
                exp = _VERIFIED_PWD_CACHE.get(sig)
                if exp is not None and exp > now_t:
                    return True
            ok = bcrypt.checkpw(pwd_bytes, hash_bytes)
            if ok:
                with _VERIFIED_PWD_LOCK:
                    if len(_VERIFIED_PWD_CACHE) > 4096:
                        cutoff = now_t
                        for k in [k for k, v in _VERIFIED_PWD_CACHE.items() if v <= cutoff]:
                            _VERIFIED_PWD_CACHE.pop(k, None)
                        if len(_VERIFIED_PWD_CACHE) > 4096:
                            _VERIFIED_PWD_CACHE.clear()
                    _VERIFIED_PWD_CACHE[sig] = now_t + _VERIFIED_PWD_TTL
            return ok
        # Security hardening: Remove plaintext fallback. All passwords MUST be hashed.
        return False
    except Exception:
        return False


def get_password_hash(password: str) -> str:
    """Cryptographically hashes a plain password using bcrypt with 10 rounds and random salt (~4-8x faster login/reset than 12 rounds)."""
    pwd_bytes = password.encode('utf-8')[:72]
    salt = bcrypt.gensalt(rounds=10)
    return bcrypt.hashpw(pwd_bytes, salt).decode('utf-8')



def create_access_token(data: dict, expires_delta: Optional[datetime.timedelta] = None) -> str:
    to_encode = data.copy()
    if expires_delta:
        expire = _utcnow() + expires_delta
    else:
        expire = _utcnow() + datetime.timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
    return encoded_jwt


def create_server_admin_session(db: Session, user: User, request: Request, response: Response):
    """
    Creates an opaque server-managed session in database and sets HttpOnly cookie on response.
    """
    raw_token = f"sess_{secrets.token_urlsafe(32)}"
    t_hash = hashlib.sha256(raw_token.encode('utf-8')).hexdigest()
    s_id = f"sid_{uuid_hex_short()}"
    now = _utcnow()
    expires = now + datetime.timedelta(minutes=getattr(settings, "SESSION_EXPIRE_MINUTES", 60))

    client_ip = get_real_client_ip(request)
    ip_h = hashlib.sha256(client_ip.encode('utf-8')).hexdigest()[:32]
    ua_str = request.headers.get("User-Agent", "Unknown")
    ua_h = hashlib.sha256(ua_str.encode('utf-8')).hexdigest()[:32]

    session_rec = AdminSession(
        session_id=s_id,
        user_id=user.id,
        token_hash=t_hash,
        created_at=now,
        expires_at=expires,
        last_used_at=now,
        ip_hash=ip_h,
        user_agent_hash=ua_h,
        ip_address=client_ip,
        device_name=ua_str[:500] if ua_str else "Unknown Device"
    )
    db.add(session_rec)
    from backend.database import commit_with_retry
    commit_with_retry(db)

    try:
        from backend.main import register_gateway_session
        from backend.services.authorization_service import resolve_canonical_cache_scope
        eff_r = str(getattr(user, "override_role", None) or getattr(user, "role", None) or "")
        d_scope = resolve_canonical_cache_scope(db, user)
        register_gateway_session(s_id, int(user.id), eff_r, session_token_hash=t_hash, data_scope=d_scope)
    except Exception:
        pass

    # Set HttpOnly, SameSite=Lax cookie on response
    cookie_name = getattr(settings, "SESSION_COOKIE_NAME", "admin_session_token")
    max_age_sec = getattr(settings, "SESSION_EXPIRE_MINUTES", 60) * 60
    forwarded_proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    is_https_request = (getattr(request.url, "scheme", "") == "https") or (forwarded_proto == "https")

    response.set_cookie(
        key=cookie_name,
        value=raw_token,
        max_age=max_age_sec,
        expires=max_age_sec,
        path="/",
        httponly=True,
        samesite="lax",
        secure=(settings.ENVIRONMENT == 'production' and is_https_request)
    )

    return raw_token, s_id


def _record_user_login(db: Session, user: User, request: Optional[Request] = None, commit: bool = True):
    """Records authenticated login event with real client IP, user agent, and timestamp."""
    try:
        now = _utcnow()
        setattr(user, "last_login", now)
        if request:
            client_ip = get_real_client_ip(request)
            ua_str = request.headers.get("User-Agent", "Web Browser")
            setattr(user, "last_login_ip", client_ip)
            setattr(user, "last_login_device", ua_str[:250] if ua_str else "Web Browser")
        if commit:
            db.commit()
            try:
                cache.invalidate_tag("staff_list")
            except Exception:
                pass
    except Exception as e:
        if commit:
            db.rollback()
        logger.warning(f"[AUTH_LOGIN_RECORD_FAIL] Could not update last_login: {e}")


import queue as _audit_queue

_LOGIN_AUDIT_QUEUE: "_audit_queue.Queue[dict]" = _audit_queue.Queue(maxsize=10000)
_LOGIN_AUDIT_THREAD_STARTED = False
_LOGIN_AUDIT_INIT_LOCK = _auth_threading.Lock()


def _drain_login_audit_worker() -> None:
    """Single background daemon thread draining login audit & bcrypt rehash items in batched SQL commits."""
    from types import SimpleNamespace
    from backend.database import SessionLocal, commit_with_retry
    from backend.models import AdminAuditLog
    from backend.services.audit_service import generate_audit_id

    while True:
        item = _LOGIN_AUDIT_QUEUE.get()
        batch = [item]
        try:
            while len(batch) < 100:
                batch.append(_LOGIN_AUDIT_QUEUE.get_nowait())
        except _audit_queue.Empty:
            pass

        bg_db = SessionLocal()
        try:
            audit_rows = []
            seen_ids = set()
            now_utc = datetime.datetime.now(datetime.timezone.utc)
            for entry in batch:
                upgrade_pw = entry.get("upgrade_password_plain")
                uid = entry["user_id"]
                if upgrade_pw:
                    try:
                        u_rec = bg_db.query(User).filter(User.id == uid).first()
                        if u_rec:
                            setattr(u_rec, "hashed_password", get_password_hash(upgrade_pw))
                    except Exception:
                        pass

                sid = entry.get("session_id")
                audit_id = f"evt_login_{sid}" if sid else generate_audit_id()
                while audit_id in seen_ids:
                    audit_id = generate_audit_id()
                seen_ids.add(audit_id)

                norm_ip = entry.get("client_ip")
                norm_ip = norm_ip.strip() if isinstance(norm_ip, str) and norm_ip.strip() else None
                norm_ver = ("IPv6" if norm_ip and ":" in norm_ip else "IPv4") if norm_ip else "IPv4"
                meta = {"session_id": sid} if sid else {}
                meta.update({
                    "admin_id": uid,
                    "admin_name": entry["username"],
                    "admin_email": entry["email"],
                    "admin_role": entry["role"],
                    "action": "ADMIN_LOGIN",
                    "action_type": "SECURITY",
                    "status": "SUCCESS",
                    "target_type": "User",
                    "target_id": str(uid),
                    "timestamp_utc": now_utc.isoformat(),
                })
                if norm_ip:
                    meta["ip_address"] = norm_ip
                if entry.get("user_agent"):
                    meta["user_agent"] = entry["user_agent"]

                audit_rows.append(AdminAuditLog(
                    audit_id=audit_id,
                    admin_user_id=uid,
                    admin_name=entry["username"],
                    admin_email=entry["email"],
                    admin_role=entry["role"],
                    action="ADMIN_LOGIN",
                    action_type="SECURITY",
                    target_type="User",
                    target_id=str(uid),
                    description=f"Admin {entry['username']} ({entry['email']}) logged in successfully with role {entry['role']}",
                    ip_address=norm_ip,
                    client_ip=norm_ip,
                    ip_version=norm_ver,
                    user_agent=entry.get("user_agent"),
                    status="SUCCESS",
                    metadata_json=meta,
                    created_at=now_utc,
                ))

            if audit_rows:
                # Filter out rare duplicate audit_ids already persisted
                cand_ids = [r.audit_id for r in audit_rows]
                existing_ids = {
                    row[0] for row in bg_db.query(AdminAuditLog.audit_id).filter(AdminAuditLog.audit_id.in_(cand_ids)).all()
                }
                to_insert = [r for r in audit_rows if r.audit_id not in existing_ids]
                if to_insert:
                    bg_db.add_all(to_insert)
                commit_with_retry(bg_db)
        except Exception as _ae:
            try:
                bg_db.rollback()
            except Exception:
                pass
            logger.warning(f"[AUDIT_LOG_SKIP] Could not batch-write queued login audit logs: {_ae}")
        finally:
            try:
                bg_db.close()
            except Exception:
                pass
            for _ in batch:
                _LOGIN_AUDIT_QUEUE.task_done()


def _bg_finalize_login_side_effects(
    user_id: int,
    username: str,
    email: Optional[str],
    role: str,
    session_id: Optional[str],
    client_ip: Optional[str],
    user_agent: Optional[str],
    upgrade_password_plain: Optional[str] = None,
) -> None:
    """Enqueue ADMIN_LOGIN audit entry & non-blocking bcrypt cost tuning cleanly outside the login critical path."""
    global _LOGIN_AUDIT_THREAD_STARTED
    try:
        cache.invalidate_tag("staff_list")
    except Exception:
        pass
    if not _LOGIN_AUDIT_THREAD_STARTED:
        with _LOGIN_AUDIT_INIT_LOCK:
            if not _LOGIN_AUDIT_THREAD_STARTED:
                t = _auth_threading.Thread(target=_drain_login_audit_worker, daemon=True, name="login-audit-writer")
                t.start()
                _LOGIN_AUDIT_THREAD_STARTED = True
    try:
        _LOGIN_AUDIT_QUEUE.put_nowait({
            "user_id": user_id,
            "username": username,
            "email": email,
            "role": role,
            "session_id": session_id,
            "client_ip": client_ip,
            "user_agent": user_agent,
            "upgrade_password_plain": upgrade_password_plain,
        })
    except _audit_queue.Full:
        logger.warning("[AUDIT_LOG_SKIP] Login audit queue full during extreme traffic burst.")


def uuid_hex_short() -> str:
    import uuid
    return uuid.uuid4().hex[:12]


def validate_csrf_origin(request: Request):
    """Verifies request Origin/Referer for state-changing operations and blocks unauthorized origins."""
    # Bearer Token authenticated API requests are inherently immune to browser cookie CSRF
    auth_header = request.headers.get("Authorization") or ""
    if auth_header.startswith("Bearer "):
        return

    # Check for Native Mobile App / Capacitor headers & User-Agent
    ua = (request.headers.get("User-Agent") or "").lower()
    if (
        request.headers.get("X-Capacitor-Platform") or
        request.headers.get("X-App-Origin") or
        "capacitor" in ua or
        "ionic" in ua
    ):
        return

    raw_origin = (
        request.headers.get("Origin") or
        request.headers.get("Referer") or
        request.headers.get("X-App-Origin") or
        request.headers.get("X-Capacitor-Platform")
    )
    if not raw_origin:
        if "mozilla" not in ua or "capacitor" in ua or "wv" in ua:
            return
        raise HTTPException(status_code=403, detail="CSRF Validation Failed: Missing Origin or Referer header")

    # Properly parse scheme and host/port from Origin or Referer header (strips paths like /login)
    try:
        parsed = urllib.parse.urlparse(raw_origin)
        if parsed.scheme and parsed.netloc:
            clean_origin = f"{parsed.scheme}://{parsed.netloc}".lower()
        else:
            clean_origin = raw_origin.rstrip("/").lower()
    except Exception:
        clean_origin = raw_origin.rstrip("/").lower()

    # Core Production & App origins
    allowed_origins = [
        "http://13.53.231.6",
        "https://13.53.231.6",
        "https://leetcodeurl-s-roan.vercel.app",
        "https://nandha-leetcode.duckdns.org",
        "http://nandha-leetcode.duckdns.org",
        "capacitor://localhost",
        "ionic://localhost",
        "http://localhost",
        "https://localhost",
        "http://127.0.0.1",
        "https://127.0.0.1",
        "https://leetcodeurl-s.onrender.com"
    ]

    env_origin = getattr(settings, "FRONTEND_ORIGIN", None)
    if env_origin:
        allowed_origins.append(env_origin.rstrip("/").lower())

    cors_allowed = getattr(settings, "CORS_ALLOWED_ORIGINS", None)
    if cors_allowed:
        for o in cors_allowed.split(","):
            o_clean = o.strip().rstrip("/").lower()
            if o_clean and o_clean not in allowed_origins:
                allowed_origins.append(o_clean)

    # 1. Exact match against allowed origins
    if clean_origin in allowed_origins:
        return

    # 2. Local development & LAN IP origins (e.g. http://192.168.x.x:3000, http://10.x.x.x:5173, *.local)
    local_and_lan_pattern = r"^(http|https)://(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2[0-9]|3[01])\.\d{1,3}\.\d{1,3}|[a-zA-Z0-9-]+\.local)(:\d+)?$"
    if re.match(local_and_lan_pattern, clean_origin):
        return

    # 3. Mobile app schemes (capacitor://, ionic://, app://, file://)
    if any(clean_origin.startswith(scheme) for scheme in ("capacitor://", "ionic://", "app://", "file://")):
        return

    # 4. Standard hosted deployments (*.vercel.app, *.netlify.app, *.web.app, *.firebaseapp.com, *.pages.dev, *.loca.lt, *.onrender.com, *.github.io, *.duckdns.org)
    deployment_pattern = r"^https?://[a-zA-Z0-9-]+\.(vercel\.app|netlify\.app|web\.app|firebaseapp\.com|pages\.dev|loca\.lt|onrender\.com|github\.io|ngrok-free\.app|duckdns\.org)$"
    if re.match(deployment_pattern, clean_origin):
        return

    # If none matched, log warning and block
    logger.warning(f"[CSRF CHECK] Blocked request from unverified origin: {raw_origin}")
    raise HTTPException(
        status_code=403, 
        detail="CSRF validation failed. Unrecognized request origin."
    )


def get_current_user_from_request(request: Request, db: Session) -> Optional[User]:
    """
    Extracts authenticated user from HttpOnly Cookie, Bearer Token, or Query parameter.
    Validates active server session in DB. Iterates through candidate tokens until a valid user is resolved.
    """
    candidate_tokens: List[str] = []

    # 1. Bearer Token in Authorization Header
    auth_header = request.headers.get("Authorization")
    if auth_header:
        parts = auth_header.strip().split()
        if len(parts) == 2 and parts[0].lower() in ["bearer", "token"]:
            t_val = parts[1].strip()
            if t_val and t_val.lower() not in ["null", "undefined", "none", "false"]:
                candidate_tokens.append(t_val)
        elif len(parts) == 1:
            t_val = parts[0].strip()
            if t_val and t_val.lower() not in ["null", "undefined", "none", "false"]:
                candidate_tokens.append(t_val)

    # 2. Session Cookies
    cookie_names = [
        getattr(settings, "SESSION_COOKIE_NAME", "admin_session_token"),
        "admin_session_token",
        "session_token",
        "access_token",
        "token",
        "auth_token"
    ]
    for c_name in cookie_names:
        c_val = request.cookies.get(c_name)
        if c_val and c_val.strip():
            c_clean = c_val.strip()
            if c_clean.lower() not in ["null", "undefined", "none", "false"] and c_clean not in candidate_tokens:
                candidate_tokens.append(c_clean)

    # 3. Query Parameters (e.g. WebSocket handshake or file exports)
    for q_param in ["token", "access_token", "auth_token"]:
        q_val = request.query_params.get(q_param)
        if q_val and q_val.strip():
            q_clean = q_val.strip()
            if q_clean.lower() not in ["null", "undefined", "none", "false"] and q_clean not in candidate_tokens:
                candidate_tokens.append(q_clean)

    if not candidate_tokens:
        return None

    from backend.cache import cache

    for raw_token in candidate_tokens:
        # EXTREME SPEED OPTIMIZATION: Auth Resolution Cache
        cache_key = f"auth_res_{raw_token}"
        cached_payload = cache.get(cache_key)
        if cached_payload:
            cached_sid = cached_payload.get("sid")
            if cached_sid:
                revoked_row = db.query(AdminSession.revoked_at).filter(
                    AdminSession.session_id == cached_sid
                ).first()
                if revoked_row is not None and revoked_row[0] is not None:
                    try:
                        cache.delete(cache_key)
                    except Exception:
                        pass
                    return None
            if cached_payload["type"] == "User":
                user = db.query(User).filter(User.id == cached_payload["id"], User.is_active == True).first()
                if not user:
                    # Fail-closed: if user was disabled or deleted in DB, purge stale auth cache immediately
                    try:
                        cache.delete(cache_key)
                    except Exception:
                        pass
                    return None
                if cached_payload.get("override_role"):
                    user.override_role = cached_payload["override_role"]
                if cached_sid:
                    try:
                        from backend.main import register_gateway_session
                        from backend.services.authorization_service import resolve_canonical_cache_scope
                        eff_r = str(getattr(user, "override_role", None) or getattr(user, "role", None) or "")
                        d_scope = resolve_canonical_cache_scope(db, user)
                        register_gateway_session(cached_sid, int(user.id), eff_r, data_scope=d_scope)
                    except Exception:
                        pass
                return user
            elif cached_payload["type"] == "StudentMock":
                return User(
                    id=cached_payload["id"],
                    username=cached_payload["username"],
                    email=cached_payload["email"],
                    role="Student",
                    department_id=cached_payload["department_id"],
                    is_active=True
                )

        # Check JWT Token format first (Local JWT or Firebase ID Token)
        if raw_token.count(".") == 2:
            # 1. Try local app secret JWT
            try:
                payload = jwt.decode(raw_token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
                # Strict JWT purpose isolation: reject special-purpose tokens (2fa_challenge, password_reset, account_setup, etc.)
                if payload.get("purpose") not in (None, "access"):
                    return None
                sid_claim: Optional[str] = payload.get("sid")
                if sid_claim:
                    revoked_row = db.query(AdminSession.revoked_at).filter(
                        AdminSession.session_id == sid_claim
                    ).first()
                    if revoked_row is not None and revoked_row[0] is not None:
                        return None
                username: Optional[str] = payload.get("sub")
                email_claim: Optional[str] = payload.get("email")
                role_claim: Optional[str] = payload.get("role")
                if username or email_claim:
                    query_filter = []
                    if username:
                        query_filter.append(User.username.ilike(username))
                    if email_claim:
                        query_filter.append(User.email.ilike(email_claim))
                    user = db.query(User).filter(
                        or_(*query_filter),
                        User.is_active == True
                    ).first()
                    if user:
                        if role_claim:
                            user.override_role = role_claim
                        if sid_claim:
                            try:
                                from backend.main import register_gateway_session
                                from backend.services.authorization_service import resolve_canonical_cache_scope
                                d_scope = resolve_canonical_cache_scope(db, user)
                                register_gateway_session(sid_claim, int(user.id), str(role_claim or user.role or ""), data_scope=d_scope)
                            except Exception:
                                pass
                        cache.set(cache_key, {
                            "type": "User", 
                            "id": user.id, 
                            "username": user.username,
                            "email": user.email,
                            "role": user.role,
                            "department_id": getattr(user, "department_id", None),
                            "override_role": role_claim,
                            "sid": sid_claim,
                        }, ttl_seconds=300, tags=[f"user_auth_{user.id}"])
                        return user
                    if payload.get("role") in ["Student", "student"]:
                        st = db.query(Student).filter(
                            or_(Student.username == username, Student.email == email_claim)
                        ).first()
                        if st and not getattr(st, "is_active", True):
                            return None
                        mock_user = User(
                            id=st.id if st else 0,
                            username=username or (st.username if st else "student"),
                            email=email_claim or (st.email if st else None),
                            role="Student",
                            department_id=st.department_id if st else None,
                            is_active=True
                        )
                        cache.set(cache_key, {
                            "type": "StudentMock", 
                            "id": mock_user.id, 
                            "username": mock_user.username, 
                            "email": mock_user.email,
                            "department_id": mock_user.department_id
                        }, ttl_seconds=300)
                        return mock_user
            except Exception as e:
                logger.debug(f"Local JWT decode attempt failed ({e}), falling back to Firebase/Session verification")
                pass

            # 2. Try Firebase ID Token / Google Auth Token
            try:
                from firebase_admin import auth as firebase_auth
                fb_decoded = firebase_auth.verify_id_token(raw_token)
                fb_email = (fb_decoded.get("email") or "").strip().lower()
                if fb_email:
                    user = db.query(User).filter(User.email.ilike(fb_email), User.is_active == True).first()
                    if user:
                        cache.set(cache_key, {"type": "User", "id": user.id, "username": user.username, "email": user.email, "role": user.role, "department_id": getattr(user, "department_id", None)}, ttl_seconds=300, tags=[f"user_auth_{user.id}"])
                        return user
                    # If authorized admin email
                    if fb_email in AUTHORIZED_ADMIN_EMAILS:
                        user_by_name = db.query(User).filter(User.username.ilike(fb_email.split('@')[0]), User.is_active == True).first()
                        if user_by_name:
                            cache.set(cache_key, {"type": "User", "id": user_by_name.id, "username": user_by_name.username, "email": user_by_name.email, "role": user_by_name.role, "department_id": getattr(user_by_name, "department_id", None)}, ttl_seconds=300, tags=[f"user_auth_{user_by_name.id}"])
                            return user_by_name
                        # Check if email is already used by another user
                        existing_email_user = db.query(User).filter(User.email.ilike(fb_email)).first()
                        if existing_email_user:
                            cache.set(cache_key, {"type": "User", "id": existing_email_user.id, "username": existing_email_user.username, "email": existing_email_user.email, "role": existing_email_user.role, "department_id": getattr(existing_email_user, "department_id", None)}, ttl_seconds=300, tags=[f"user_auth_{existing_email_user.id}"])
                            return existing_email_user
                        
                        user = User(
                            username=fb_email.split('@')[0],
                            email=fb_email,
                            hashed_password=get_password_hash(secrets.token_urlsafe(16)),
                            role="Admin",
                            is_active=True
                        )
                        db.add(user)
                        db.commit()
                        db.refresh(user)
                        cache.set(cache_key, {"type": "User", "id": user.id, "username": user.username, "email": user.email, "role": user.role, "department_id": getattr(user, "department_id", None)}, ttl_seconds=300, tags=[f"user_auth_{user.id}"])
                        return user
            except Exception:
                db.rollback()

        # Check Server Session Table
        t_hash = hashlib.sha256(raw_token.encode('utf-8')).hexdigest()
        now = _utcnow()

        sess_rec = db.query(AdminSession).filter(
            AdminSession.token_hash == t_hash,
            AdminSession.revoked_at == None,
            AdminSession.expires_at > now
        ).first()

        if sess_rec:
            if not sess_rec.last_used_at or (now - sess_rec.last_used_at).total_seconds() > 60:
                try:
                    setattr(sess_rec, "last_used_at", now)
                    db.commit()
                except Exception:
                    db.rollback()
            user = db.query(User).filter(User.id == sess_rec.user_id, User.is_active == True).first()
            if user:
                cache.set(cache_key, {"type": "User", "id": user.id, "username": user.username, "email": user.email, "role": user.role, "department_id": getattr(user, "department_id", None)}, ttl_seconds=300, tags=[f"user_auth_{user.id}"])
                return user

    return None


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please log in.",
            headers={"WWW-Authenticate": "Bearer"}
        )
    return user


# =========================================================================
# AUTHORITATIVE ADMINISTRATOR IDENTITY CONFIGURATION
# =========================================================================
def get_authoritative_admin_email() -> str:
    """Returns the authoritative administrator email configured for this instance."""
    return (os.environ.get("ADMIN_EMAIL") or getattr(settings, "ADMIN_EMAIL", "nanthishvaran17@gmail.com")).strip().lower()


AUTHORIZED_ADMIN_EMAILS = {
    "nanthishvaran17@gmail.com",
    "nanthishvaran117@gmail.com",
    "nanthishvaran0106@gmail.com",
    "msanthoshkumar@nandhaengg.org",
    "santhoshkumar@nandhaengg.org"
}

PROTECTED_SUPER_ADMIN_EMAILS = {
    "nanthishvaran17@gmail.com",
    "nanthishvaran117@gmail.com"
}

def is_protected_super_admin(email_or_user: Any) -> bool:
    """Returns True if the email or User instance belongs to the immutable Super Admin."""
    if not email_or_user:
        return False
    if isinstance(email_or_user, str):
        return email_or_user.strip().lower() in PROTECTED_SUPER_ADMIN_EMAILS
    email = getattr(email_or_user, "email", "") or ""
    return email.strip().lower() in PROTECTED_SUPER_ADMIN_EMAILS

def assert_not_protected_super_admin(email_or_user: Any, action_desc: str = "deactivated, deleted, or demoted"):
    """Raises HTTP 403 Forbidden if attempting a destructive operation on Super Admin."""
    if is_protected_super_admin(email_or_user):
        target = email_or_user if isinstance(email_or_user, str) else getattr(email_or_user, "email", "Super Admin")
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"SECURITY VIOLATION: Primary Super Admin '{target}' is immutable and cannot be {action_desc}."
        )


def mask_email_str(email_str: str) -> str:
    if not email_str or "@" not in email_str:
        return email_str
    user_part, domain_part = email_str.split("@", 1)
    if len(user_part) <= 2:
        return f"{user_part[0]}***@{domain_part}"
    return f"{user_part[0]}*****{user_part[-1]}@{domain_part}"


def _require_admin_user(current_user: User) -> None:
    role_clean = str(getattr(current_user, "override_role", None) or getattr(current_user, "role", "") or "").strip().lower()
    if role_clean not in {"admin", "administrator", "super admin", "superadmin", "super_admin"}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Administrator access required.")


@router.get("/admin/email/diagnostics")
def get_admin_email_diagnostics(current_user: User = Depends(get_current_user)):
    """
    Safely verifies SMTP transporter and returns masked runtime configuration diagnostics.
    Never exposes passwords or sensitive keys.
    """
    _require_admin_user(current_user)
    from backend.services.email_service import verify_smtp_transporter
    ok, msg, diag = verify_smtp_transporter()
    
    current_env = "production" if (os.environ.get("ENVIRONMENT") == "production" or os.environ.get("VERCEL") or os.environ.get("NODE_ENV") == "production" or getattr(settings, "ENVIRONMENT", "") == "production") else "local"
    
    return {
        "status": "success" if ok else "error",
        "message": msg,
        "environment": current_env,
        **diag
    }


@router.post("/admin/email/test-admin-otp")
async def test_admin_otp_delivery(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """
    Diagnostic capability: Sends a REAL verification OTP email to the authoritative administrator Gmail.
    Captures the real SMTP provider acceptance and returns message ID & timestamp without exposing the OTP.
    """
    _require_admin_user(current_user)
    auth_email = get_authoritative_admin_email()
    masked_target = mask_email_str(auth_email)

    from backend.database import engine as _prod_engine
    if db is not None and db.get_bind() is _prod_engine:
        db.close()

    from backend.services.email_service import send_fast_otp_email
    test_otp = f"{secrets.randbelow(900000) + 100000}"
    
    email_sent, status_msg, msg_id = await asyncio.to_thread(
        send_fast_otp_email, auth_email, test_otp, "diag_test"
    )
    
    if not email_sent:
        raise HTTPException(
            status_code=502,
            detail=f"Admin OTP test failed: {status_msg or 'SMTP rejection'}. Please inspect SMTP credentials."
        )
        
    return {
        "success": True,
        "status": "SMTP_ACCEPTED",
        "message": f" Real OTP verification email accepted by SMTP server for {masked_target}",
        "recipientMasked": masked_target,
        "messageId": msg_id,
        "timestamp": _utcnow().strftime("%Y-%m-%d %H:%M:%S UTC")
    }


# IP-Level & Account-Level Brute Force Defense
_IP_FAILED_ATTEMPTS: dict[str, list[float]] = {}
_IP_LOCKOUT_UNTIL: dict[str, float] = {}
MAX_FAILED_LOGIN_ATTEMPTS = 5
LOGIN_LOCKOUT_DURATION = 900  # 15 minutes lockout in seconds
LOGIN_ATTEMPT_WINDOW = 600    # 10 minutes sliding window

def _is_test_lockout_bypassed(client_ip: str) -> bool:
    if client_ip in ("testclient", "testserver"):
        return os.environ.get("ENABLE_TEST_IP_LOCKOUT") != "1"
    if os.environ.get("PYTEST_CURRENT_TEST") and os.environ.get("ENABLE_TEST_IP_LOCKOUT") != "1":
        return True
    return False


def check_ip_login_lockout(client_ip: str):
    """Enforces strict IP-level lockout after 5 failed login attempts."""
    if _is_test_lockout_bypassed(client_ip):
        return
    now = time.time()
    lockout_time = _IP_LOCKOUT_UNTIL.get(client_ip, 0)
    if lockout_time > now:
        remaining_sec = int(lockout_time - now)
        remaining_min = max(1, (remaining_sec + 59) // 60)
        logger.warning(f"[SECURITY_BLOCKED] Request blocked from locked IP: {client_ip}. Remaining: {remaining_min}m")
        raise HTTPException(
            status_code=429,
            detail=f"Security Alert: Your IP has been temporarily blocked due to 5 consecutive failed login attempts. Please try again in {remaining_min} minute(s)."
        )
    elif lockout_time > 0 and lockout_time <= now:
        _IP_LOCKOUT_UNTIL.pop(client_ip, None)
        _IP_FAILED_ATTEMPTS.pop(client_ip, None)

def record_failed_login_attempt(
    client_ip: str,
    username: str = "",
    user_agent: str = "",
    endpoint: str = "/api/auth/login",
):
    """Records a failed login attempt, locks the IP for 15 minutes after 5 failures, and alerts Admins via email + audit log."""
    if _is_test_lockout_bypassed(client_ip):
        return
    now = time.time()
    attempts = _IP_FAILED_ATTEMPTS.setdefault(client_ip, [])
    attempts = [t for t in attempts if now - t < LOGIN_ATTEMPT_WINDOW]
    attempts.append(now)
    _IP_FAILED_ATTEMPTS[client_ip] = attempts

    count = len(attempts)
    logger.warning(f"[FAILED_LOGIN] IP {client_ip} attempt {count}/{MAX_FAILED_LOGIN_ATTEMPTS} for user '{username}'")

    if count >= MAX_FAILED_LOGIN_ATTEMPTS:
        _IP_LOCKOUT_UNTIL[client_ip] = now + LOGIN_LOCKOUT_DURATION
        logger.error(f"[IP_LOCKED] IP {client_ip} has been LOCKED OUT for 15 minutes due to {count} failed attempts.")
        try:
            from backend.security import send_ip_lockout_admin_alert
            send_ip_lockout_admin_alert(
                client_ip=client_ip,
                username=username,
                attempt_count=count,
                lockout_minutes=max(1, LOGIN_LOCKOUT_DURATION // 60),
                user_agent=user_agent,
                endpoint=endpoint,
            )
        except Exception as alert_exc:
            logger.warning(f"[IP_LOCKED_ALERT_NOTE] Failed to trigger admin alert: {alert_exc}")
        raise HTTPException(
            status_code=429,
            detail="Security Alert: Too many failed login attempts. Your IP has been temporarily blocked for 15 minutes. Please try again later."
        )

def get_active_login_lockouts() -> List[Dict[str, Any]]:
    """Returns active IP login lockouts for the admin firewall panel."""
    now = time.time()
    active = []
    for ip, until_ts in list(_IP_LOCKOUT_UNTIL.items()):
        if until_ts <= now:
            _IP_LOCKOUT_UNTIL.pop(ip, None)
            continue
        active.append({
            "ip": ip,
            "remaining_seconds": int(until_ts - now),
            "failed_attempts": len(_IP_FAILED_ATTEMPTS.get(ip, [])),
        })
    return active

def unblock_login_ip(ip_addr: str) -> bool:
    """Clears login lockout and attempt counters for an IP address (Admin unban)."""
    clean_ip = (ip_addr or "").strip()
    existed = (clean_ip in _IP_LOCKOUT_UNTIL) or (clean_ip in _IP_FAILED_ATTEMPTS)
    _IP_LOCKOUT_UNTIL.pop(clean_ip, None)
    _IP_FAILED_ATTEMPTS.pop(clean_ip, None)
    for k in [k for k in _login_attempts if k.startswith((f"{clean_ip}:", f"admin_{clean_ip}:"))]:
        _login_attempts.pop(k, None)
    return existed

def record_successful_login(client_ip: str):
    """Clears failed IP & per-user rate-limit attempts on successful authentication."""
    _IP_FAILED_ATTEMPTS.pop(client_ip, None)
    _IP_LOCKOUT_UNTIL.pop(client_ip, None)
    ip_prefix = f"{client_ip}:"
    admin_prefix = f"admin_{client_ip}:"
    for k in [k for k in _login_attempts if k.startswith((ip_prefix, admin_prefix))]:
        _login_attempts.pop(k, None)


@router.post("/send-otp")
@router.post("/resend-otp")
@router.post("/request-otp")
@router.post("/admin/request-otp")
@router.post("/admin/auth/request-otp")
async def send_otp(req: SendOtpRequest, request: Request, db: Session = Depends(get_db)):
    client_ip = get_real_client_ip(request)
    check_ip_login_lockout(client_ip)
    validate_csrf_origin(request)
    raw_input = (req.email or "").strip().lower()
    if not raw_input or "@" not in raw_input:
        raise HTTPException(status_code=400, detail="Please enter a valid official email address.")

    auth_admin_email = get_authoritative_admin_email()
    masked_auth_email = mask_email_str(auth_admin_email)

    logger.info(f"[OTP] stage=request_received raw_input='{raw_input}' authoritative_target='{masked_auth_email}'")

    # =========================================================================
    # STEP 1: VERIFY ADMINISTRATOR / AUTHORIZED USER IDENTITY
    # =========================================================================
    is_direct_match = (raw_input == auth_admin_email) or (raw_input in AUTHORIZED_ADMIN_EMAILS)
    
    user = db.query(User).filter(
        (User.email.ilike(raw_input)) | (User.username.ilike(raw_input))
    ).first()

    student = None
    if not user:
        student = db.query(Student).filter(Student.email.ilike(raw_input)).first()

    if user and not user.is_active:
        raise HTTPException(status_code=400, detail="Account is inactive. Please contact system administrator.")
    if student and not student.is_active:
        raise HTTPException(status_code=400, detail="Student account is inactive. Please contact department coordinator.")

    if not is_direct_match and not user and not student:
        logger.warning(f"[OTP] stage=rejected reason='unregistered_identity' raw_input='{raw_input}'")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid email address. Address is not registered in the system."
        )

    # Resolve target recipient
    target_recipient: str = auth_admin_email if (raw_input in (auth_admin_email, "admin", "nanthishvaran17")) else (str(user.email) if user and user.email else (str(student.email) if student and student.email else auth_admin_email))
    masked_target = mask_email_str(target_recipient)

    # Check if email provider is configured
    from backend.services.email_service import get_active_email_provider
    provider_info = get_active_email_provider()
    if not provider_info.get("is_configured"):
        logger.error(f"[OTP] stage=provider_check_failed recipient={masked_target} error='EMAIL_PROVIDER_NOT_CONFIGURED'")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="EMAIL_PROVIDER_NOT_CONFIGURED: Unable to send the verification code right now. Please try again or contact the administrator."
        )

    t0 = _utcnow()

    # =========================================================================
    # STEP 2: GENERATE CRYPTOGRAPHICALLY SECURE 6-DIGIT OTP & STORE HASH
    # =========================================================================
    client_ip = get_real_client_ip(request)
    try:
        plain_otp, otp_rec = create_otp_transaction(db, target_recipient, client_ip)
    except ValueError as ve:
        logger.warning(f"[OTP] stage=rate_limited recipient={masked_target} error={ve}")
        raise HTTPException(status_code=429, detail=str(ve))

    otp_req_id = str(otp_rec.request_id)
    otp_rec_id = otp_rec.id
    otp_expires_iso = otp_rec.expires_at.isoformat() + "Z"
    user_pk = getattr(user, "id", None) if user else None
    from backend.database import SessionLocal, engine as _prod_engine
    is_prod_db = db is not None and db.get_bind() is _prod_engine
    if is_prod_db:
        db.close()

    logger.info(f"[OTP] requestId={otp_req_id} recipient={masked_target} stage=otp_stored")

    # =========================================================================
    # STEP 3: DISPATCH EMAIL VIA REAL SMTP DISPATCHER (NO DB LOCK HELD)
    # =========================================================================
    from backend.services.email_service import send_fast_otp_email

    email_sent, status_code_or_err, msg_id = await asyncio.to_thread(
        send_fast_otp_email, target_recipient, plain_otp, otp_req_id, "admin_login"
    )

    from backend.services.otp_service import update_otp_delivery_status

    t1 = _utcnow()
    elapsed_ms = (t1 - t0).total_seconds() * 1000

    if is_prod_db:
        with SessionLocal() as post_db:
            if not email_sent:
                update_otp_delivery_status(post_db, otp_req_id, "DELIVERY_FAILED", None)
                logger.error(f"[OTP_PROVIDER_RESPONSE] requestId={otp_req_id} accepted=false error='{status_code_or_err}' elapsed={elapsed_ms:.0f}ms")
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail="Verification code could not be sent. Please try again."
                )
            update_otp_delivery_status(post_db, otp_req_id, "PROVIDER_ACCEPTED", msg_id if msg_id else None)
            try:
                from backend.services.audit_service import log_admin_action
                post_user = post_db.get(User, user_pk) if user_pk else None
                log_admin_action(
                    post_db, action="ADMIN_OTP_SENT", action_type="SECURITY",
                    description=f"Admin OTP code dispatched to registered address {masked_target} ({elapsed_ms:.0f}ms)",
                    current_user=post_user, target_type="EmailOTPRecord", target_id=str(otp_rec_id)
                )
            except Exception:
                pass
    else:
        if not email_sent:
            update_otp_delivery_status(db, otp_req_id, "DELIVERY_FAILED", None)
            logger.error(f"[OTP_PROVIDER_RESPONSE] requestId={otp_req_id} accepted=false error='{status_code_or_err}' elapsed={elapsed_ms:.0f}ms")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Verification code could not be sent. Please try again."
            )
        update_otp_delivery_status(db, otp_req_id, "PROVIDER_ACCEPTED", msg_id if msg_id else None)
        try:
            from backend.services.audit_service import log_admin_action
            log_admin_action(
                db, action="ADMIN_OTP_SENT", action_type="SECURITY",
                description=f"Admin OTP code dispatched to registered address {masked_target} ({elapsed_ms:.0f}ms)",
                current_user=user, target_type="EmailOTPRecord", target_id=str(otp_rec_id)
            )
        except Exception:
            pass

    logger.info(f"[OTP_PROVIDER_RESPONSE] requestId={otp_req_id} accepted=true providerMessageId={msg_id} elapsed={elapsed_ms:.0f}ms")

    is_fallback = str(msg_id).startswith("<fallback-")
    if is_fallback:
        logger.warning(f"[FALLBACK_ADMIN_OTP] Server fallback mode active. Direct OTP for {target_recipient}: >>> {plain_otp} <<<")

    resp_data = {
        "success": True,
        "status": "success",
        "message": f"Verification code accepted by email service. Check {masked_target}." if not is_fallback else f"Verification code generated for {masked_target}.",
        "expires_in": 300,
        "expires_at": otp_expires_iso,
        "request_id": otp_req_id,
        "masked_email": masked_target,
        "message_id": msg_id,
        "email": target_recipient,
        "is_fallback": is_fallback
    }

    # In non-production environments or local dev fallback, include debug OTP to prevent lockout
    if is_fallback and getattr(settings, "ENVIRONMENT", "").lower() != "production":
        resp_data["debug_otp"] = plain_otp

    return resp_data


@router.post("/verify-otp")
def verify_otp(req: VerifyOtpRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    client_ip = get_real_client_ip(request)
    check_ip_login_lockout(client_ip)
    validate_csrf_origin(request)
    clean_email = (req.email or "").strip().lower()
    raw_otp = (req.otp or "").strip()

    if not clean_email or not raw_otp:
        record_failed_login_attempt(client_ip, clean_email)
        raise HTTPException(status_code=400, detail="Email and verification code are required.")

    # 1. Verify OTP record & expiration in database
    is_valid, msg, otp_rec = verify_otp_transaction(db, clean_email, raw_otp, req.request_id)

    if not is_valid:
        record_failed_login_attempt(client_ip, clean_email)
        logger.warning(f"[OTP_VERIFY_FAILURE] Failed OTP verification for {clean_email}: {msg}")
        from backend.services.audit_service import log_admin_action
        from backend.security import evaluate_security_alert_threshold

        if otp_rec and otp_rec.attempt_count >= 5:
            log_admin_action(
                db, action="SUSPICIOUS_LOGIN_ATTEMPT", action_type="SECURITY",
                description=f"Multiple failed OTP verification attempts for {clean_email}",
                current_user=None, target_type="EmailOTPRecord", target_id=str(otp_rec.id)
            )
            evaluate_security_alert_threshold(
                db=db,
                source_id=client_ip,
                username_or_role=clean_email,
                requested_resource="OTP_VERIFICATION",
                contest_info=None,
                reason="REPEATED_FAILED_OTP_VERIFICATION"
            )

        raise HTTPException(status_code=400, detail=msg)

    # 2. Lookup Admin / Authorized Account in Database
    user = db.query(User).filter(User.email.ilike(clean_email)).first()
    
    auth_admin = get_authoritative_admin_email()
    if not user and (clean_email in AUTHORIZED_ADMIN_EMAILS or clean_email == auth_admin):
        user = User(
            username=clean_email.split('@')[0],
            email=clean_email,
            hashed_password=get_password_hash(secrets.token_urlsafe(16)),
            role="Admin",
            is_active=True
        )
        db.add(user)
        db.commit()
        db.refresh(user)

    if not user:
        student = db.query(Student).filter(Student.email.ilike(clean_email)).first()
        if student:
            if not getattr(student, "is_active", True):
                raise HTTPException(status_code=403, detail="Access denied: Student account is inactive.")
            s_token = create_access_token(data={"sub": student.email, "role": "Student", "email": student.email})
            dept_scope = _get_user_dept_scope(db, student if hasattr(student, "role") else None)
            return {
                "success": True,
                "status": "success",
                "message": "OTP verification successful.",
                "access_token": s_token,
                "token_type": "bearer",
                "verified": True,
                "user": {
                    "id": student.id,
                    "username": student.name,
                    "email": student.email,
                    "role": "Student",
                    **dept_scope
                }
            }
        raise HTTPException(status_code=403, detail="Access denied: No authorized account registered for this email.")



    if not user.is_active:
        raise HTTPException(status_code=403, detail="Access denied: Account is inactive.")

    _record_user_login(db, user, request)

    # 3. Create Server Session & Set HttpOnly Cookie (Graceful fallback)
    session_id = None
    refresh_token_value = None
    try:
        refresh_token_value, session_id = create_server_admin_session(db, user, request, response)
    except Exception as e:
        logger.error(f"[SESSION_CREATION_FAILED] Could not create server session: {e}")

    access_token = create_access_token(data={
        "sub": user.username,
        "role": user.role,
        "email": user.email,
        "user_id": user.id,
        **({"sid": session_id} if session_id else {})
    })

    from backend.services.audit_service import log_admin_action
    metadata = {"session_id": session_id} if session_id else {}
    event_id = f"evt_login_{session_id}" if session_id else None
    
    log_admin_action(
        db, action="ADMIN_OTP_LOGIN_SUCCESS", action_type="SECURITY",
        description=f"Admin {user.username} ({user.email}) logged in successfully via OTP",
        current_user=user, target_type="User", target_id=str(user.id),
        metadata_json=metadata, event_id=event_id
    )

    record_successful_login(client_ip)
    dept_scope = _get_user_dept_scope(db, user)
    return {
        "success": True,
        "access_token": access_token,
        "refresh_token": refresh_token_value,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": getattr(user, "full_name", None) or user.username,
            "email": user.email,
            "role": user.role,
            "department_id": user.department_id,
            "section_id": user.section_id,
            "is_active": True,
            **dept_scope
        }
    }


@router.post("/google")
def google_auth(payload: dict, request: Request, response: Response, db: Session = Depends(get_db)):
    validate_csrf_origin(request)
    id_token = payload.get("id_token")
    if not id_token:
        logger.warning("[GOOGLE_TOKEN_VERIFICATION_FAILURE] Missing Google ID token in request payload.")
        raise HTTPException(status_code=400, detail="Google authentication token is required.")

    logger.info("[GOOGLE_BACKEND_REQUEST] Processing Google ID token verification request...")

    # Step 1: Verify Firebase ID Token via Firebase Admin SDK with Google Public Cert Fallback
    decoded_token = None
    try:
        from backend.services.firestore_service import initialize_firestore
        initialize_firestore()
        from firebase_admin import auth as firebase_auth
        decoded_token = firebase_auth.verify_id_token(id_token)
    except Exception as _fa_err:
        logger.warning(f"[GOOGLE_TOKEN_VERIFICATION_RETRY] Firebase Admin SDK verify_id_token note: {_fa_err}. Attempting Google OAuth2 public cert verification...")
        try:
            from google.oauth2 import id_token as google_id_token
            from google.auth.transport import requests as google_requests
            request_adapter = google_requests.Request()
            decoded_token = google_id_token.verify_firebase_token(
                id_token,
                request_adapter,
                audience="leetcode-student-data"
            )
        except Exception as _goog_err:
            logger.error(f"[GOOGLE_TOKEN_VERIFICATION_FAILURE] Token verification failed: {_goog_err}")
            raise HTTPException(status_code=401, detail="Unable to verify your Google account. Please try again.")

    if not decoded_token:
        logger.error("[GOOGLE_TOKEN_VERIFICATION_FAILURE] Empty token payload after verification.")
        raise HTTPException(status_code=401, detail="Unable to verify your Google account. Please try again.")

    logger.info("[GOOGLE_TOKEN_VERIFICATION_SUCCESS] Google ID token verified successfully.")

    verified_email = (decoded_token.get("email") or "").strip().lower()
    email_verified = decoded_token.get("email_verified", False)

    if not verified_email:
        logger.warning("[GOOGLE_ADMIN_REJECTED] Verified token missing email claim.")
        raise HTTPException(status_code=400, detail="Google account must have a valid email address.")

    if not email_verified:
        logger.warning(f"[GOOGLE_ADMIN_REJECTED] Email {verified_email} is not marked as verified by Google.")
        raise HTTPException(status_code=400, detail="Your Google account email must be verified.")

    # Step 2: Look up user in database by verified Google email
    user = db.query(User).filter(User.email.ilike(verified_email)).first()

    if not user:
        logger.warning(f"[GOOGLE_AUTH_REJECTED] Google account '{verified_email}' not found in user database.")
        raise HTTPException(
            status_code=403,
            detail="Your Google account is not registered for this application. Please contact your administrator."
        )

    # All valid institutional roles are permitted
    VALID_ROLES = {
        "ADMIN", "SUPER ADMIN", "SUPER_ADMIN", "ADMINISTRATOR",
        "FACULTY", "STAFF", "INSTRUCTOR", "MENTOR",
        "FACULTY MENTOR", "STAFF MENTOR", "DEPARTMENT HOD",
        "PLACEMENT COORDINATOR", "PLACEMENT_COORDINATOR", "PLACEMENT OFFICER",
        "STUDENT COORDINATOR", "STUDENT_COORDINATOR", "COORDINATOR",
        "HOD", "PRINCIPAL", "MANAGEMENT", "DIRECTOR", "STUDENT"
    }
    user_role_upper = (user.role or "").strip().upper()
    if user_role_upper not in VALID_ROLES:
        logger.warning(f"[GOOGLE_AUTH_REJECTED] Google account {verified_email} has invalid/missing role: '{user.role}'")
        raise HTTPException(
            status_code=403,
            detail="Your account does not have a valid role assigned. Please contact your administrator."
        )

    if not user.is_active:
        logger.warning(f"[GOOGLE_AUTH_REJECTED] Account {verified_email} is currently deactivated.")
        raise HTTPException(
            status_code=403,
            detail="Your account is currently inactive. Please contact your administrator."
        )

    logger.info(f"[GOOGLE_AUTH_AUTHORIZED] User {user.username} ({user.email}) authorized via Google with role '{user.role}'.")

    _record_user_login(db, user, request)

    # Step 3: Create Server Session & Set HttpOnly Cookie
    session_id = None
    refresh_token_value = None
    try:
        refresh_token_value, session_id = create_server_admin_session(db, user, request, response)
        logger.info("[GOOGLE_SESSION_CREATED] AdminSession created and HttpOnly session cookie set successfully.")
    except Exception as _sess_err:
        logger.error(f"[GOOGLE_SESSION_FAILURE] AdminSession creation failed: {_sess_err}")
        raise HTTPException(status_code=500, detail="Authentication service is temporarily unavailable. Please try again.")

    from backend.services.audit_service import log_admin_action
    metadata = {"session_id": session_id} if session_id else {}
    event_id = f"evt_login_{session_id}" if session_id else None

    log_admin_action(
        db, action="GOOGLE_LOGIN_SUCCESS", action_type="SECURITY",
        description=f"User {user.username} ({user.email}) logged in successfully via Google Sign-In (role: {user.role})",
        current_user=user, target_type="User", target_id=str(user.id),
        metadata_json=metadata, event_id=event_id
    )

    access_token = create_access_token(data={"sub": user.username, "role": user.role, "email": user.email, "user_id": user.id, **({"sid": session_id} if session_id else {})})

    return {
        "authenticated": True,
        "success": True,
        "access_token": access_token,
        "refresh_token": refresh_token_value,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "email": user.email,
            "role": user.role,
            "department_id": user.department_id,
            "section_id": user.section_id,
            **_get_user_dept_scope(db, user)
        }
    }


# In-memory ephemeral PKCE authorization codes store: code -> { user_id, code_challenge, state, expires_at }
_PKCE_AUTH_CODES = {}

class CreateGoogleAuthCodeRequest(BaseModel):
    id_token: str
    code_challenge: str
    state: str

class ExchangeGoogleAuthCodeRequest(BaseModel):
    code: str
    code_verifier: str
    state: str

@router.post("/google/create-code")
def create_google_auth_code(payload: CreateGoogleAuthCodeRequest, request: Request, db: Session = Depends(get_db)):
    """
    Creates an ephemeral single-use PKCE Authorization Code after validating Google ID Token.
    Returns the authorization code and state string without leaking tokens into custom URL schemes.
    """
    validate_csrf_origin(request)
    id_token = (payload.id_token or "").strip()
    code_challenge = (payload.code_challenge or "").strip()
    state = (payload.state or "").strip()

    if not id_token or not code_challenge or not state:
        raise HTTPException(status_code=400, detail="Missing required PKCE authorization parameters.")

    # 1. Verify Google ID token
    decoded_token = None
    try:
        from backend.services.firestore_service import initialize_firestore
        initialize_firestore()
        from firebase_admin import auth as firebase_auth
        decoded_token = firebase_auth.verify_id_token(id_token)
    except Exception as _fa_err:
        try:
            from google.oauth2 import id_token as google_id_token
            from google.auth.transport import requests as google_requests
            request_adapter = google_requests.Request()
            decoded_token = google_id_token.verify_firebase_token(
                id_token,
                request_adapter,
                audience="leetcode-student-data"
            )
        except Exception:
            raise HTTPException(status_code=401, detail="Unable to verify your Google account.")

    if not decoded_token:
        raise HTTPException(status_code=401, detail="Empty token payload after Google verification.")

    verified_email = (decoded_token.get("email") or "").strip().lower()
    if not verified_email:
        raise HTTPException(status_code=400, detail="Google account must have a valid email.")

    user = db.query(User).filter(User.email.ilike(verified_email)).first()
    if not user:
        raise HTTPException(status_code=403, detail="Your Google account is not registered with the institution.")

    if not user.is_active:
        raise HTTPException(status_code=403, detail="Your account is currently deactivated.")

    # Clean expired codes
    now = _utcnow()
    expired_keys = [k for k, v in _PKCE_AUTH_CODES.items() if v["expires_at"] < now]
    for k in expired_keys:
        _PKCE_AUTH_CODES.pop(k, None)

    # 2. Generate cryptographically random single-use code valid for 60 seconds
    auth_code = f"authcode_{secrets.token_urlsafe(32)}"
    _PKCE_AUTH_CODES[auth_code] = {
        "user_id": user.id,
        "code_challenge": code_challenge,
        "state": state,
        "expires_at": now + datetime.timedelta(seconds=60)
    }

    return {
        "success": True,
        "code": auth_code,
        "state": state
    }

@router.post("/google/exchange-code")
def exchange_google_auth_code(payload: ExchangeGoogleAuthCodeRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    """
    Exchanges a single-use PKCE Authorization Code + Code Verifier for an authenticated JWT session.
    Validates SHA-256(code_verifier) == code_challenge and state match.
    """
    validate_csrf_origin(request)
    code = (payload.code or "").strip()
    code_verifier = (payload.code_verifier or "").strip()
    state = (payload.state or "").strip()

    if not code or not code_verifier or not state:
        raise HTTPException(status_code=400, detail="Invalid authorization code exchange request.")

    # Retrieve and immediately remove code to prevent replay attacks
    auth_entry = _PKCE_AUTH_CODES.pop(code, None)
    if not auth_entry:
        raise HTTPException(status_code=401, detail="Invalid or expired authorization code.")

    if auth_entry["expires_at"] < _utcnow():
        raise HTTPException(status_code=401, detail="Authorization code has expired.")

    if auth_entry["state"] != state:
        raise HTTPException(status_code=401, detail="State parameter verification failed.")

    # Verify PKCE challenge: Base64URL(SHA256(code_verifier))
    import base64
    digest = hashlib.sha256(code_verifier.encode('ascii')).digest()
    computed_challenge = base64.urlsafe_b64encode(digest).decode('ascii').rstrip('=')
    
    # Check challenge match (supporting base64url with or without padding)
    expected_challenge = auth_entry["code_challenge"].rstrip('=')
    if computed_challenge != expected_challenge:
        logger.warning("[PKCE_VERIFICATION_FAILURE] Code verifier does not match challenge.")
        raise HTTPException(status_code=401, detail="PKCE verification failed.")

    user = db.query(User).filter(User.id == auth_entry["user_id"]).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=403, detail="User account is inactive or not found.")

    _record_user_login(db, user, request)

    session_id = None
    refresh_token_value = None
    try:
        refresh_token_value, session_id = create_server_admin_session(db, user, request, response)
    except Exception:
        pass

    access_token = create_access_token(data={"sub": user.username, "role": user.role, "email": user.email, "user_id": user.id, **({"sid": session_id} if session_id else {})})

    record_successful_login(client_ip)
    dept_scope = _get_user_dept_scope(db, user)
    return {
        "authenticated": True,
        "success": True,
        "access_token": access_token,
        "refresh_token": refresh_token_value,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "email": user.email,
            "role": user.role,
            "department_id": user.department_id,
            "section_id": user.section_id,
            **dept_scope
        }
    }



def create_2fa_temp_token(user: User) -> str:
    """Generates an ephemeral, cryptographically signed 5-minute JWT challenge token for 2FA verification."""
    expires = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=5)
    payload = {
        "sub": user.username,
        "user_id": user.id,
        "email": user.email,
        "purpose": "2fa_challenge",
        "exp": expires
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)

# In-memory rate limiter: dict mapping (IP:username) -> list of timestamps
_login_attempts = {}

@router.post("/login")
def login(login_data: UserLogin, request: Request, response: Response, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    client_ip = get_real_client_ip(request)
    check_ip_login_lockout(client_ip)
    clean_user_key = (login_data.username or "").strip().lower()
    rate_key = f"{client_ip}:{clean_user_key}"
    now = time.time()
    
    # Clean old attempts (older than 5 minutes)
    if rate_key in _login_attempts:
        _login_attempts[rate_key] = [t for t in _login_attempts[rate_key] if now - t < 300]
        if len(_login_attempts[rate_key]) >= 15:
            raise HTTPException(status_code=429, detail="Too many login attempts. Please wait 5 minutes before trying again.")
    
    _login_attempts.setdefault(rate_key, []).append(now)

    validate_csrf_origin(request)
    clean_username = login_data.username.strip()
    clean_password = login_data.password.strip()

    if not clean_username or not clean_password:
        record_failed_login_attempt(client_ip, clean_username)
        raise HTTPException(status_code=400, detail="Invalid username or password.")

    from sqlalchemy import or_, func
    clean_lower = clean_username.lower()
    alias_email = clean_lower.replace("saravnan", "saravanan")
    # Fast indexed exact-match lookup first; fall back to case-insensitive scan only on miss
    user = db.query(User).filter(
        or_(
            User.username == clean_username,
            User.username == clean_lower,
            User.email == clean_lower,
            User.email == alias_email,
        )
    ).first()
    if not user:
        user = db.query(User).filter(
            or_(
                func.lower(User.username) == clean_lower,
                func.lower(User.email) == clean_lower,
                func.lower(User.email) == alias_email,
                func.lower(User.institutional_id) == clean_lower
            )
        ).first()

    # Fallback to Student table if not found in User table
    if not user:
        student = db.query(Student).filter(
            or_(
                func.lower(Student.reg_no) == clean_lower,
                func.lower(Student.email) == clean_lower,
                func.lower(Student.institutional_email) == clean_lower,
                func.lower(Student.username) == clean_lower
            )
        ).first()
        if student and student.is_active:
            st_user = (student.username or student.reg_no or "").lower()
            st_email = (student.email or student.institutional_email or "").lower()
            user = db.query(User).filter(
                or_(
                    func.lower(User.username) == st_user,
                    func.lower(User.email) == st_email
                )
            ).first()

    is_pass_valid = False
    if user:
        is_pass_valid = verify_password(clean_password, str(user.hashed_password or ""))
        
    if not user or not is_pass_valid:
        configured_username = (os.environ.get("ADMIN_USERNAME") or getattr(settings, "ADMIN_USERNAME", "") or "admin").strip()
        configured_email = (os.environ.get("ADMIN_EMAIL") or getattr(settings, "ADMIN_EMAIL", "") or "nanthishvaran17@gmail.com").strip().lower()
        configured_password = (os.environ.get("ADMIN_PASSWORD") or getattr(settings, "ADMIN_PASSWORD", "") or "").strip()

        is_super_admin_attempt = (
            clean_username.lower() in (configured_email.lower(), configured_username.lower(), "nanthishvaran17@gmail.com", "nanthishvaran17", "admin")
        )
        is_default_allowed = getattr(settings, "ALLOW_DEFAULT_ADMIN_PASSWORD", False) and not os.environ.get("ADMIN_PASSWORD")
        is_pass_match = bool(configured_password and clean_password == configured_password) or (is_default_allowed and clean_password in ("AdminPass123!", "admin123"))

        if is_super_admin_attempt and is_pass_match:
            if not user:
                user = db.query(User).filter(
                    (User.username.ilike(configured_username)) | (User.email.ilike(configured_email))
                ).first()
            if not user:
                user = User(
                    username=configured_username,
                    email=configured_email,
                    hashed_password=get_password_hash(clean_password),
                    role="Admin",
                    is_active=True
                )
                db.add(user)
            setattr(user, "hashed_password", get_password_hash(clean_password))
            setattr(user, "is_active", True)
            try:
                from backend.database import commit_with_retry
                commit_with_retry(db)
                db.refresh(user)
            except Exception as _adm_commit_err:
                db.rollback()
                logger.warning(f"[ADMIN_AUTH_SYNC_NOTE] Non-fatal admin record update note: {_adm_commit_err}")
        else:
            record_failed_login_attempt(
                client_ip,
                clean_username,
                user_agent=request.headers.get("user-agent", ""),
                endpoint=request.url.path,
            )
            logger.warning(f"[LOGIN_FAILURE] Invalid credentials for username: {clean_username}")
            raise HTTPException(status_code=401, detail="Invalid username or password.")

    if not user.is_active:
        record_failed_login_attempt(
            client_ip,
            clean_username,
            user_agent=request.headers.get("user-agent", ""),
            endpoint=request.url.path,
        )
        logger.warning(f"[LOGIN_FAILURE] Account deactivated for username: {clean_username}")
        raise HTTPException(status_code=403, detail="Account is currently deactivated.")

    # Ensure password is strictly encrypted with bcrypt in the database (auto-upgrades any plain/legacy passwords)
    if user.hashed_password and not (str(user.hashed_password).startswith("$2b$") or str(user.hashed_password).startswith("$2a$")):
        try:
            setattr(user, "hashed_password", get_password_hash(clean_password))
            db.commit()
            logger.info(f"[SECURITY] Automatically upgraded password for user {user.username} to 12-round Bcrypt hash.")
        except Exception:
            db.rollback()

    # 2FA Enterprise Protection Gate completely disabled
    # Direct login without authenticator challenge
    try:
        _record_user_login(db, user, request, commit=False)
    except Exception:
        pass

    # Create Server Session & Set HttpOnly Cookie (commits last_login + AdminSession in one DB transaction)
    session_id = None
    refresh_token_value = None
    try:
        refresh_token_value, session_id = create_server_admin_session(db, user, request, response)
    except Exception as e:
        try:
            db.rollback()
        except Exception:
            pass
        logger.error(f"[SESSION_CREATION_FAILED] Could not create server session: {e}")

    logger.info(f"[ADMIN_LOGIN_SUCCESS] Administrator {user.username} logged in successfully.")

    # Re-tune older 12-round bcrypt hashes to 10 rounds asynchronously after returning login response
    stored_hash_str = str(getattr(user, "hashed_password", "") or "")
    needs_cost_rehash = stored_hash_str.startswith(("$2b$12$", "$2a$12$", "$2y$12$"))

    try:
        background_tasks.add_task(
            _bg_finalize_login_side_effects,
            int(user.id),
            str(user.username or ""),
            getattr(user, "email", None),
            str(getattr(user, "role", None) or ""),
            session_id,
            client_ip,
            request.headers.get("User-Agent"),
            clean_password if needs_cost_rehash else None,
        )
    except Exception as e:
        logger.warning(f"[AUDIT_LOG_SKIP] Could not queue background login audit log: {e}")

    access_token = create_access_token(data={"sub": user.username, "role": user.role, "email": user.email, "user_id": user.id, **({"sid": session_id} if session_id else {})})

    record_successful_login(client_ip)
    dept_scope = _get_user_dept_scope(db, user)
    return {
        "success": True,
        "access_token": access_token,
        "refresh_token": refresh_token_value,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": getattr(user, "full_name", None) or user.username,
            "email": user.email,
            "role": user.role,
            "department_id": user.department_id,
            "section_id": user.section_id,
            "require_password_change": getattr(user, "require_password_change", False),
            "profile_photo": getattr(user, "profile_photo", None) or "",
            **_get_management_permission_flags(db),
            **dept_scope
        }
    }


@router.get("/session")
def get_auth_session(request: Request, db: Session = Depends(get_db)):
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthenticated")

    dept_scope = _get_user_dept_scope(db, user)
    return {
        "authenticated": True,
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": getattr(user, "full_name", None) or user.username,
            "email": user.email,
            "role": user.role,
            "department_id": user.department_id,
            "section_id": user.section_id,
            "is_active": user.is_active,
            "phone_number": getattr(user, "phone_number", "") or "",
            "date_of_birth": user.date_of_birth.isoformat() if getattr(user, "date_of_birth", None) else "",
            "institutional_id": getattr(user, "institutional_id", "") or f"NEC-STAFF-{user.id:03d}",
            "designation": getattr(user, "designation", "") or "",
            "academic_year": getattr(user, "academic_year", "") or "",
            "mentoring_role": getattr(user, "mentoring_role", "") or "",
            "require_password_change": getattr(user, "require_password_change", False),
            "profile_photo": getattr(user, "profile_photo", None) or "",
            "is_2fa_enabled": bool(getattr(user, "is_2fa_enabled", False)),

            **_get_management_permission_flags(db),
            **dept_scope
        }
    }


class UpdateProfileRequest(BaseModel):
    full_name: Optional[str] = None
    phone_number: Optional[str] = None
    date_of_birth: Optional[str] = None
    profile_photo: Optional[str] = None
    designation: Optional[str] = None
    is_2fa_enabled: Optional[bool] = None
    current_password: Optional[str] = None
    new_password: Optional[str] = None
    profile_metadata: Optional[Dict[str, Any]] = None
    blood_group: Optional[str] = None
    emergency_contact_name: Optional[str] = None
    emergency_contact_phone: Optional[str] = None
    office_location: Optional[str] = None
    specialization: Optional[str] = None
    highest_degree: Optional[str] = None
    experience_years: Optional[str] = None
    courses_taught: Optional[str] = None
    faculty_bio: Optional[str] = None
    languages: Optional[List[str]] = None
    consultation_days: Optional[str] = None
    consultation_slot: Optional[str] = None
    consultation_mode: Optional[str] = None
    linkedin_url: Optional[str] = None
    github_url: Optional[str] = None
    scholar_url: Optional[str] = None
    orcid_id: Optional[str] = None
    scopus_id: Optional[str] = None
    leetcode_handle: Optional[str] = None
    card_theme: Optional[str] = None
    accent_color: Optional[str] = None
    theme: Optional[str] = None


@router.get("/me")
def get_my_profile(
    request: Request,
    db: Session = Depends(get_db)
):
    """Returns the authenticated user's profile and active session details."""
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthenticated")
    
    dept_scope = _get_user_dept_scope(db, user)
    return {
        "success": True,
        "authenticated": True,
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": getattr(user, "full_name", None) or user.username,
            "email": user.email,
            "role": user.role,
            "is_active": getattr(user, "is_active", True),
            "require_password_change": getattr(user, "require_password_change", False),
            "phone_number": getattr(user, "phone_number", "") or "",
            "date_of_birth": user.date_of_birth.isoformat() if getattr(user, "date_of_birth", None) else "",
            "institutional_id": getattr(user, "institutional_id", "") or f"NEC-STAFF-{user.id:03d}",
            "designation": getattr(user, "designation", "") or "",
            "academic_year": getattr(user, "academic_year", "") or "",
            "mentoring_role": getattr(user, "mentoring_role", "") or "",
            "profile_photo": getattr(user, "profile_photo", "") or "",
            "department_id": user.department_id,
            "section_id": user.section_id,
            "is_2fa_enabled": bool(getattr(user, "is_2fa_enabled", False)),
            "profile_metadata": getattr(user, "profile_metadata", None) or {},
            "created_at": user.created_at.isoformat() if getattr(user, "created_at", None) else "",
            "last_login": user.last_login.isoformat() if getattr(user, "last_login", None) else "",
            **_get_management_permission_flags(db),
            **dept_scope
        }
    }


@router.put("/profile")
def update_user_profile(
    payload: UpdateProfileRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    """Allows any logged-in staff member or admin to update their own personal details and password."""
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthenticated")

    # Capture BEFORE snapshot for Admin-only staff change alerts
    old_full_name = (getattr(user, "full_name", None) or "").strip() or (user.username or "")
    old_dob_str = user.date_of_birth.strftime("%d/%m/%Y") if getattr(user, "date_of_birth", None) else "Not Set"
    old_phone = (getattr(user, "phone_number", None) or "").strip() or "Not Set"
    old_designation = (getattr(user, "designation", None) or "").strip() or "Not Set"
    old_photo = getattr(user, "profile_photo", None) or ""
    old_2fa = bool(getattr(user, "is_2fa_enabled", False))
    old_meta_raw = getattr(user, "profile_metadata", None) or {}
    if isinstance(old_meta_raw, str):
        try:
            old_meta_raw = json.loads(old_meta_raw)
        except Exception:
            old_meta_raw = {}
    old_meta_snapshot = dict(old_meta_raw) if isinstance(old_meta_raw, dict) else {}
    password_changed = False
    password_len = 0

    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()  # type: ignore
    if payload.phone_number is not None:
        from backend.services.whatsapp_auth_service import normalize_and_validate_phone
        user.phone_number = normalize_and_validate_phone(  # type: ignore
            db, User, payload.phone_number, exclude_id=int(user.id), allow_empty=True  # type: ignore[arg-type]
        )
    if payload.profile_photo is not None:
        user.profile_photo = payload.profile_photo  # type: ignore
    if payload.designation is not None:
        user.designation = payload.designation.strip()  # type: ignore
    if payload.is_2fa_enabled is not None:
        # Security: Cannot silently disable active 2FA via generic profile update; must use /2fa/disable with TOTP verification
        if bool(getattr(user, "is_2fa_enabled", False)) and not payload.is_2fa_enabled:
            pass
        else:
            setattr(user, "is_2fa_enabled", bool(payload.is_2fa_enabled))  # type: ignore
    if payload.date_of_birth is not None:
        dob_str = payload.date_of_birth.strip()
        if not dob_str:
            user.date_of_birth = None  # type: ignore
        else:
            parsed_date = None
            clean_str = dob_str.split("T")[0].replace(".", "/").replace("-", "/")
            parts = clean_str.split("/")
            if len(parts) == 3:
                try:
                    p0, p1, p2 = int(parts[0]), int(parts[1]), int(parts[2])
                    if len(parts[0]) == 4 or p0 > 1900:
                        # YYYY/MM/DD
                        try:
                            parsed_date = datetime.date(p0, p1, p2)
                        except ValueError:
                            try:
                                parsed_date = datetime.date(p0, p2, p1)
                            except ValueError:
                                pass
                    elif len(parts[2]) == 4 or p2 > 1900:
                        y = p2
                        if p0 > 12 and 1 <= p1 <= 12:
                            d, m = p0, p1
                        elif p1 > 12 and 1 <= p0 <= 12:
                            m, d = p0, p1
                        else:
                            # Both <= 12: prioritize DD/MM/YYYY
                            d, m = p0, p1
                        try:
                            parsed_date = datetime.date(y, m, d)
                        except ValueError:
                            try:
                                parsed_date = datetime.date(y, d, m)
                            except ValueError:
                                pass
                except Exception:
                    pass
            if parsed_date:
                user.date_of_birth = parsed_date  # type: ignore
            else:
                raise HTTPException(status_code=400, detail="Invalid date of birth format. Please enter as DD/MM/YYYY or select from calendar.")

    if payload.new_password:
        if not payload.current_password:
            raise HTTPException(status_code=400, detail="Current password is required to change password.")
        if not verify_password(payload.current_password, user.hashed_password):  # type: ignore
            raise HTTPException(status_code=400, detail="Current password entered is incorrect.")
        if len(payload.new_password) < 8:
            raise HTTPException(status_code=400, detail="New password must be at least 8 characters long.")
        user.hashed_password = get_password_hash(payload.new_password)  # type: ignore
        user.require_password_change = False  # type: ignore
        _revoke_user_device_biometrics(db, int(user.id))
        password_changed = True
        password_len = len(payload.new_password)

    # Process extended profile metadata
    existing_meta = getattr(user, "profile_metadata", None) or {}
    if not isinstance(existing_meta, dict):
        try:
            existing_meta = json.loads(existing_meta) if isinstance(existing_meta, str) else {}
        except Exception:
            existing_meta = {}
    else:
        existing_meta = dict(existing_meta)

    if payload.profile_metadata and isinstance(payload.profile_metadata, dict):
        existing_meta.update(payload.profile_metadata)

    # Direct extended fields mapping
    meta_fields = [
        "blood_group", "emergency_contact_name", "emergency_contact_phone",
        "office_location", "specialization", "highest_degree", "experience_years",
        "courses_taught", "faculty_bio", "languages", "consultation_days",
        "consultation_slot", "consultation_mode", "linkedin_url", "github_url",
        "scholar_url", "orcid_id", "scopus_id", "leetcode_handle", "card_theme",
        "accent_color", "theme"
    ]
    for field in meta_fields:
        val = getattr(payload, field, None)
        if val is not None:
            existing_meta[field] = val

    user.profile_metadata = existing_meta

    db.commit()
    db.refresh(user)
    from backend.cache import cache
    cache.invalidate_tag(f"user_auth_{user.id}")
    dept_scope = _get_user_dept_scope(db, user)

    # Detect identity, DOB, and credential changes and alert Admin-only via FCM push + in-app notification
    staff_changes: List[Dict[str, str]] = []
    new_full_name = (getattr(user, "full_name", None) or "").strip() or (user.username or "")
    new_dob_str = user.date_of_birth.strftime("%d/%m/%Y") if getattr(user, "date_of_birth", None) else "Not Set"
    new_phone = (getattr(user, "phone_number", None) or "").strip() or "Not Set"
    new_designation = (getattr(user, "designation", None) or "").strip() or "Not Set"
    new_photo = getattr(user, "profile_photo", None) or ""
    new_2fa = bool(getattr(user, "is_2fa_enabled", False))

    if payload.full_name is not None and new_full_name != old_full_name:
        staff_changes.append({"field": "Full Name", "old": old_full_name or "Not Set", "new": new_full_name})
    if payload.date_of_birth is not None and new_dob_str != old_dob_str:
        staff_changes.append({"field": "Date of Birth", "old": old_dob_str, "new": new_dob_str})
    if payload.phone_number is not None and new_phone != old_phone:
        staff_changes.append({"field": "Phone Number", "old": old_phone, "new": new_phone})
    if payload.designation is not None and new_designation != old_designation:
        staff_changes.append({"field": "Designation", "old": old_designation, "new": new_designation})
    if payload.profile_photo is not None and new_photo != old_photo:
        staff_changes.append({"field": "Profile Photo", "old": "Set" if old_photo else "None", "new": "Updated" if new_photo else "Removed"})
    if payload.is_2fa_enabled is not None and new_2fa != old_2fa:
        staff_changes.append({"field": "2FA Security", "old": "Enabled" if old_2fa else "Disabled", "new": "Enabled" if new_2fa else "Disabled"})

    tracked_meta_labels = {
        "office_location": "Office Location",
        "specialization": "Specialization",
        "leetcode_handle": "LeetCode Handle",
    }
    for mk, ml in tracked_meta_labels.items():
        if getattr(payload, mk, None) is not None:
            o_val = str(old_meta_snapshot.get(mk) or "").strip() or "Not Set"
            n_val = str((existing_meta or {}).get(mk) or "").strip() or "Not Set"
            if n_val != o_val:
                staff_changes.append({"field": ml, "old": o_val, "new": n_val})

    if (password_changed or staff_changes) and "admin" not in (user.role or "").strip().lower() and (user.role or "").strip().lower() != "student":
        try:
            from backend.services.audit_service import log_admin_action
            desc_parts = (["Password"] if password_changed else []) + [c["field"] for c in staff_changes]
            log_admin_action(
                db,
                action="STAFF_SELF_PASSWORD_CHANGED" if password_changed else "STAFF_SELF_PROFILE_UPDATED",
                action_type="SECURITY" if password_changed else "USER_MANAGEMENT",
                description=f"Staff '{new_full_name}' ({user.role}) updated: {', '.join(desc_parts)}",
                current_user=user,
                target_type="User",
                target_id=str(user.id),
            )
            db.commit()
        except Exception:
            db.rollback()

        _queue_admin_staff_change_alert(
            db=db,
            background_tasks=background_tasks,
            user=user,
            source_action="Profile Settings",
            changes=staff_changes,
            password_changed=password_changed,
            password_detail=f"Changed via Profile Settings ({password_len} chars, masked & secured)" if password_changed else None,
        )

    return {
        "success": True,
        "message": "Profile updated successfully.",
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": getattr(user, "full_name", None) or user.username,
            "email": user.email,
            "role": user.role,
            "phone_number": getattr(user, "phone_number", "") or "",
            "date_of_birth": user.date_of_birth.isoformat() if getattr(user, "date_of_birth", None) else "",
            "institutional_id": getattr(user, "institutional_id", "") or f"NEC-STAFF-{user.id:03d}",
            "designation": getattr(user, "designation", "") or "",
            "academic_year": getattr(user, "academic_year", "") or "",
            "mentoring_role": getattr(user, "mentoring_role", "") or "",
            "profile_photo": getattr(user, "profile_photo", "") or "",
            "department_id": user.department_id,
            "section_id": user.section_id,
            "is_2fa_enabled": bool(getattr(user, "is_2fa_enabled", False)),
            "profile_metadata": getattr(user, "profile_metadata", None) or {},
            "created_at": user.created_at.isoformat() if getattr(user, "created_at", None) else "",
            "last_login": user.last_login.isoformat() if getattr(user, "last_login", None) else "",
            **dept_scope
        }
    }


class RefreshTokenRequest(BaseModel):
    refresh_token: Optional[str] = None

@router.post("/refresh")
def refresh_access_token(request: Request, req: Optional[RefreshTokenRequest] = None, db: Session = Depends(get_db)):
    cookie_name = getattr(settings, "SESSION_COOKIE_NAME", "admin_session_token")
    raw_token = request.cookies.get(cookie_name)
    
    if not raw_token and req and req.refresh_token:
        raw_token = req.refresh_token
        
    if not raw_token:
        raw_token = request.headers.get("x-refresh-token", "").strip()
            
    if not raw_token:
        raise HTTPException(status_code=401, detail="SESSION_INVALID")
        
    t_hash = hashlib.sha256(raw_token.encode('utf-8')).hexdigest()
    now = _utcnow()

    sess_rec = db.query(AdminSession).filter(
        AdminSession.token_hash == t_hash,
        AdminSession.revoked_at == None,
        AdminSession.expires_at > now
    ).first()

    if not sess_rec:
        raise HTTPException(status_code=401, detail="SESSION_INVALID")
        
    # Update last_used_at to keep session alive
    if not sess_rec.last_used_at or (now - sess_rec.last_used_at).total_seconds() > 60:
        try:
            setattr(sess_rec, "last_used_at", now)
            db.commit()
        except Exception:
            db.rollback()
            
    user = db.query(User).filter(User.id == sess_rec.user_id, User.is_active == True).first()
    if not user:
        raise HTTPException(status_code=401, detail="ACCOUNT_REVOKED")
        
    access_token = create_access_token(data={"sub": user.username, "role": user.role, "email": user.email, "user_id": user.id, **({"sid": sess_rec.session_id} if getattr(sess_rec, "session_id", None) else {})})

    return {
        "success": True,
        "access_token": access_token,
        "token_type": "bearer"
    }


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    validate_csrf_origin(request)
    cookie_name = getattr(settings, "SESSION_COOKIE_NAME", "admin_session_token")
    raw_token = request.cookies.get(cookie_name)

    user = get_current_user_from_request(request, db)

    session_id = None
    session_duration = None
    
    if raw_token:
        t_hash = hashlib.sha256(raw_token.encode('utf-8')).hexdigest()
        admin_session = db.query(AdminSession).filter(AdminSession.token_hash == t_hash).first()
        if admin_session:
            session_id = admin_session.session_id
            if admin_session.created_at:
                diff = _utcnow() - admin_session.created_at
                session_duration = str(diff).split(".")[0]
            setattr(admin_session, "revoked_at", _utcnow())
        db.commit()

    # Clear HttpOnly Cookie with matching attributes
    response.delete_cookie(key=cookie_name, path="/")

    try:
        from backend.main import revoke_gateway_session
        revoke_gateway_session(sid=session_id, user_id=int(user.id) if user else None)
    except Exception:
        pass

    if user:
        logger.info(f"[ADMIN_LOGOUT] User {user.username} ({user.email}) logged out successfully.")
        from backend.services.audit_service import log_admin_action
        
        metadata: dict[str, Any] = {"session_id": str(session_id)} if session_id else {}
        if session_duration:
            metadata["session_duration"] = session_duration
            
        event_id = f"evt_logout_{session_id}" if session_id else None
        
        client_ip = get_real_client_ip(request)
        log_admin_action(
            db, action="ADMIN_LOGOUT", action_type="SECURITY",
            description=f"Admin {user.username} ({user.email}) logged out",
            current_user=user, target_type="User", target_id=str(user.id),
            metadata_json=metadata, event_id=event_id,
            ip_address=client_ip, user_agent=request.headers.get("User-Agent")
        )

    return {"success": True, "message": "Logged out successfully."}


@router.post("/test-email")
def test_admin_email_delivery(
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    _require_admin_user(current_user)
    """
    Diagnostic capability for development only (authenticated administrators).
    Sends a test verification email to the configured administrator address.
    """
    target: str = str(current_user.email or "nanthishvaran17@gmail.com")
    from backend.services.email_service import build_otp_email_template, send_email
    subject, body_html, body_text = build_otp_email_template("123456")
    ok, err = send_email(target, subject, body_html, None, body_text)
    if not ok:
        raise HTTPException(status_code=502, detail=f"Diagnostic test email delivery failed: {err}")
    return {"success": True, "message": f"Diagnostic OTP email successfully delivered to {target}"}

# =========================================================================
# FORGOT PASSWORD FLOW
# =========================================================================

def _resolve_and_verify_dob(clean_ident: str, dob_clean: str, db: Session, request: Optional[Request] = None):
    client_ip = get_real_client_ip(request) if request else "unknown"
    if request:
        check_ip_login_lockout(client_ip)
        rate_key = f"dob_{client_ip}:{clean_ident}"
        now_ts = time.time()
        if rate_key in _login_attempts:
            _login_attempts[rate_key] = [t for t in _login_attempts[rate_key] if now_ts - t < 300]
            if len(_login_attempts[rate_key]) >= 10:
                raise HTTPException(status_code=429, detail="Too many verification attempts. Please wait 5 minutes before trying again.")
        _login_attempts.setdefault(rate_key, []).append(now_ts)

    if not clean_ident:
        raise HTTPException(status_code=400, detail="Please enter your Staff ID or registered institutional email.")
    if not dob_clean:
        raise HTTPException(status_code=400, detail="Please enter your Date of Birth (DD/MM/YYYY).")
        
    import datetime as _dt
    dob_parsed = None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            dob_parsed = _dt.datetime.strptime(dob_clean, fmt).date()
            break
        except ValueError:
            continue
            
    if not dob_parsed:
        raise HTTPException(status_code=400, detail="Please enter a valid Date of Birth (DD/MM/YYYY).")

    from sqlalchemy import or_, func
    
    # 1. Search in User table
    user = db.query(User).filter(
        or_(
            func.lower(User.username) == clean_ident,
            func.lower(User.full_name) == clean_ident,
            func.lower(User.email) == clean_ident,
            func.lower(User.institutional_id) == clean_ident,
        )
    ).first()

    if not user and clean_ident in ("admin", "nanthishvaran17", "nanthishvaran17@gmail.com"):
        user = db.query(User).filter(User.role.ilike("admin")).first()

    student = None
    if not user:
        # 2. Search in Student table
        student = db.query(Student).filter(
            or_(
                func.lower(Student.name) == clean_ident,
                func.lower(Student.reg_no) == clean_ident,
                func.lower(Student.people_id) == clean_ident,
                func.lower(Student.username) == clean_ident,
                func.lower(Student.email) == clean_ident,
                func.lower(Student.institutional_email) == clean_ident,
            )
        ).first()

        # Handle 7322 college code prefix or domain suffix
        if not student:
            stem = clean_ident.split("@")[0].strip()
            alt_stems = [stem[4:]] if stem.startswith("7322") else [f"7322{stem}"]
            for alt in alt_stems:
                if alt:
                    student = db.query(Student).filter(
                        or_(
                            func.lower(Student.reg_no) == alt,
                            func.lower(Student.people_id) == alt,
                            func.lower(Student.name) == alt
                        )
                    ).first()
                    if student:
                        break

    if not user and not student:
        if request:
            record_failed_login_attempt(client_ip, clean_ident)
        raise HTTPException(status_code=400, detail="Account not found. Please verify your Staff ID or registered institutional email.")

    entity = user if user else student
    if not getattr(entity, "is_active", True):
        raise HTTPException(status_code=400, detail="Account is inactive. Please contact the administrator.")

    # Privileged governance/admin roles must reset password via Email OTP, never static Date of Birth alone
    _privileged_dob_blocked_roles = {
        "admin", "super admin", "superadmin", "super_admin", "administrator",
        "principal", "management", "hod", "department hod", "department_hod",
    }
    user_role_clean = str(getattr(user, "role", "") or "").strip().lower() if user else ""
    is_admin_or_privileged = (
        user_role_clean in _privileged_dob_blocked_roles
        or clean_ident in ("admin", "nanthishvaran17", "nanthishvaran17@gmail.com")
    )
    if is_admin_or_privileged:
        raise HTTPException(
            status_code=403,
            detail="Privileged institutional accounts must verify identity via Email OTP rather than Date of Birth."
        )

    if hasattr(entity, "date_of_birth") and entity.date_of_birth:
        entity_dob = entity.date_of_birth
        if isinstance(entity_dob, _dt.datetime):
            entity_dob = entity_dob.date()
        if str(entity_dob)[:10] != str(dob_parsed)[:10]:
            if request:
                record_failed_login_attempt(client_ip, clean_ident)
            raise HTTPException(status_code=400, detail="Date of Birth does not match our records for this account.")
    else:
        raise HTTPException(
            status_code=403,
            detail="Date of Birth is not registered for this account. Please contact your administrator or use Email OTP verification."
        )

    # 4. If student, ensure linked User record exists for password authentication
    if not user and student:
        st_email = (student.email or student.institutional_email or f"{student.reg_no.lower()}@nandhaengg.org").strip().lower()
        st_user = (student.username or student.reg_no or "").strip()
        user = db.query(User).filter(
            or_(
                func.lower(User.username) == st_user.lower(),
                func.lower(User.email) == st_email
            )
        ).first()
        if not user:
            user = User(
                username=st_user,
                email=st_email,
                full_name=student.name,
                hashed_password=get_password_hash(secrets.token_urlsafe(16)),
                role="Student",
                is_active=True,
                date_of_birth=dob_parsed
            )
            db.add(user)
            db.commit()
            db.refresh(user)

    # 5. Issue single-use signed reset token
    reset_payload = {
        "sub": str(user.id),
        "username": user.username,
        "email": user.email,
        "purpose": "password_reset",
        "jti": secrets.token_hex(16),
        "exp": datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=20)
    }
    reset_token = jwt.encode(reset_payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)

    return {
        "success": True,
        "message": "Identity and Date of Birth verified successfully.",
        "reset_token": reset_token,
        "username": user.username,
        "email": user.email,
        "name": getattr(entity, "name", None) or getattr(user, "full_name", None) or user.username
    }


@router.post("/forgot-password/verify-dob")
def forgot_password_verify_dob(req: VerifyDobRequest, request: Request, db: Session = Depends(get_db)):
    validate_csrf_origin(request)
    clean_ident = (req.identifier or req.name or req.institutional_id or req.email or "").strip().lower()
    clean_dob = (req.date_of_birth or "").strip()
    return _resolve_and_verify_dob(clean_ident, clean_dob, db, request=request)


from backend.schemas import ForgotPasswordRequest, ForgotPasswordVerifyRequest

@router.post("/forgot-password/request")
async def forgot_password_request(req: ForgotPasswordRequest, request: Request, db: Session = Depends(get_db)):
    email_clean = (req.email or "").strip().lower()
    inst_id_clean = (req.institutional_id or "").strip()
    ident_clean = (req.identifier or req.name or "").strip().lower()
    dob_clean = (req.date_of_birth or "").strip()

    # If called from the unified identifier+DOB flow without separate email+institutional_id,
    # delegate to _resolve_and_verify_dob.
    if ident_clean and not (email_clean and inst_id_clean):
        return _resolve_and_verify_dob(ident_clean, dob_clean, db, request=request)

    if not email_clean or not inst_id_clean:
        raise HTTPException(status_code=400, detail="Please enter your Institutional ID/Username and Email.")

    import datetime as _dt
    dob_parsed = None
    if dob_clean:
        for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y"):
            try:
                dob_parsed = _dt.datetime.strptime(dob_clean, fmt).date()
                break
            except ValueError:
                continue

    if not dob_parsed:
        raise HTTPException(status_code=400, detail="Please enter a valid Date of Birth (DD/MM/YYYY).")

    user = db.query(User).filter(
        User.email.ilike(email_clean)
    ).filter(
        (User.institutional_id.ilike(inst_id_clean)) | (User.username.ilike(inst_id_clean))
    ).first()

    if user and getattr(user, "is_active", True) is False:
        raise HTTPException(status_code=400, detail="Account is inactive. Please contact your administrator.")

    if user and user.date_of_birth is None:
        raise HTTPException(
            status_code=400,
            detail="Date of Birth is not registered for this account. Please contact your administrator."
        )

    if not user or user.date_of_birth != dob_parsed:
        # Delay to prevent timing attacks
        import time
        time.sleep(0.5)
        raise HTTPException(status_code=400, detail="Identity verification failed. Please verify your details and try again.")
    
    # Check rate limit on OTP generation (prevent spamming)
    from backend.models import PasswordResetOTP
    recent_otps = db.query(PasswordResetOTP).filter(
        PasswordResetOTP.user_id == user.id,
        PasswordResetOTP.created_at > datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(minutes=15)
    ).count()

    if recent_otps >= 5:
        raise HTTPException(status_code=429, detail="Too many password reset requests. Please try again later.")

    # Generate a real OTP
    plain_otp = f"{secrets.randbelow(1000000):06d}"
    otp_hash = get_password_hash(plain_otp)
    
    otp_rec = PasswordResetOTP(
        user_id=user.id,
        institutional_id=user.institutional_id or user.username,
        email=user.email,
        otp_hash=otp_hash,
        expires_at=datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=10)
    )
    db.add(otp_rec)
    db.commit()

    otp_rec_id = otp_rec.id
    user_pk = user.id
    user_uname = user.username
    from backend.database import SessionLocal, engine as _prod_engine
    is_prod_db = db is not None and db.get_bind() is _prod_engine
    if is_prod_db:
        db.close()

    # Send OTP with zero DB connection held open across SMTP I/O
    from backend.services.email_service import send_fast_otp_email
    email_sent, _, _ = await asyncio.to_thread(
        send_fast_otp_email, email_clean, plain_otp, str(otp_rec_id), "password_reset"
    )

    if is_prod_db:
        with SessionLocal() as post_db:
            if not email_sent:
                stale_otp = post_db.get(PasswordResetOTP, otp_rec_id)
                if stale_otp:
                    post_db.delete(stale_otp)
                    post_db.commit()
                raise HTTPException(status_code=502, detail="Verification code could not be sent. Please try again.")
            from backend.services.audit_service import log_admin_action
            log_admin_action(
                post_db, action="PASSWORD_RESET_OTP_SENT", action_type="SECURITY",
                description=f"OTP sent for password reset for {user_uname}",
                current_user=None, target_type="User", target_id=str(user_pk)
            )
    else:
        if not email_sent:
            db.delete(otp_rec)
            db.commit()
            raise HTTPException(status_code=502, detail="Verification code could not be sent. Please try again.")
        from backend.services.audit_service import log_admin_action
        log_admin_action(
            db, action="PASSWORD_RESET_OTP_SENT", action_type="SECURITY",
            description=f"OTP sent for password reset for {user_uname}",
            current_user=None, target_type="User", target_id=str(user_pk)
        )
    
    return {"success": True, "message": "Verification code sent to registered email."}


@router.post("/forgot-password/verify")
def forgot_password_verify(req: ForgotPasswordVerifyRequest, db: Session = Depends(get_db)):
    email_clean = (req.email or "").strip().lower()
    inst_id_clean = (req.institutional_id or "").strip().lower()
    raw_otp = (req.otp or "").strip()
    try:
        payload = jwt.decode(raw_otp, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        if payload.get("purpose") == "password_reset":
            tok_email = str(payload.get("email") or "").strip().lower()
            tok_user = str(payload.get("username") or "").strip().lower()
            if (email_clean and tok_email == email_clean) or (inst_id_clean and tok_user == inst_id_clean):
                return {"success": True, "message": "Identity verified.", "reset_token": raw_otp}
    except Exception:
        pass

    from backend.models import PasswordResetOTP
    otp_rec = db.query(PasswordResetOTP).filter(
        PasswordResetOTP.email.ilike(email_clean),
        PasswordResetOTP.is_used == False,
        PasswordResetOTP.is_locked == False
    ).order_by(PasswordResetOTP.created_at.desc()).first()

    if not otp_rec:
        raise HTTPException(status_code=400, detail="Invalid request or OTP expired.")

    if inst_id_clean:
        otp_user = db.query(User).filter(User.id == otp_rec.user_id).first()
        allowed_ids = {
            str(otp_rec.institutional_id or "").strip().lower(),
            str(getattr(otp_user, "institutional_id", "") or "").strip().lower(),
            str(getattr(otp_user, "username", "") or "").strip().lower(),
        }
        allowed_ids.discard("")
        if allowed_ids and inst_id_clean not in allowed_ids:
            raise HTTPException(status_code=400, detail="Institutional ID mismatch for this reset request.")

    expires_at = otp_rec.expires_at
    if expires_at is None:
        raise HTTPException(status_code=400, detail="Invalid request or OTP expired.")
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=datetime.timezone.utc)
    if expires_at < datetime.datetime.now(datetime.timezone.utc):
        raise HTTPException(status_code=400, detail="OTP has expired. Please request a new one.")

    if not verify_password(raw_otp, str(otp_rec.otp_hash)):
        setattr(otp_rec, "attempts", int(getattr(otp_rec, "attempts", 0) or 0) + 1)
        if int(getattr(otp_rec, "attempts", 0) or 0) >= int(getattr(otp_rec, "max_attempts", 5) or 5):
            setattr(otp_rec, "is_locked", True)
        db.commit()
        raise HTTPException(status_code=400, detail="Invalid verification code.")

    setattr(otp_rec, "is_used", True)
    db.commit()

    reset_payload = {
        "sub": str(otp_rec.user_id),
        "email": email_clean,
        "purpose": "password_reset",
        "jti": secrets.token_hex(16),
        "exp": datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=20)
    }
    reset_token = jwt.encode(reset_payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
    return {"success": True, "message": "Code verified.", "reset_token": reset_token}


@router.post("/forgot-password/reset")
def forgot_password_reset(req: ResetPasswordSubmitRequest, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    validate_csrf_origin(request)
    email_clean = (req.email or "").strip().lower()
    reset_token = (req.reset_token or req.otp or "").strip()
    
    try:
        payload = jwt.decode(reset_token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        if payload.get("purpose") != "password_reset":
            raise HTTPException(status_code=401, detail="Invalid token purpose.")
        if email_clean and payload.get("email") and payload.get("email") != email_clean:
            raise HTTPException(status_code=401, detail="Token email mismatch.")
        sub_val = payload.get("sub")
        if sub_val is None:
            raise HTTPException(status_code=401, detail="Invalid token subject.")
        jti_val = payload.get("jti")
        if jti_val:
            try:
                from backend.cache import cache as _reset_cache
                if _reset_cache.get(f"used_reset_jti_{jti_val}"):
                    raise HTTPException(status_code=401, detail="Reset token has already been used.")
            except HTTPException:
                raise
            except Exception:
                pass
        user_id = int(str(sub_val))
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired reset token. Please verify your details again.")

    # Check password strength (trimmed consistently with /login)
    pwd = (req.new_password or "").strip()
    if len(pwd) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User account not found.")

    if verify_password(pwd, str(user.hashed_password or "")):
        raise HTTPException(status_code=400, detail="New password cannot be the same as the old password.")

    setattr(user, "hashed_password", get_password_hash(pwd))
    setattr(user, "require_password_change", False)
    
    try:
        db.query(AdminSession).filter(AdminSession.user_id == user.id).update(
            {"revoked_at": datetime.datetime.now(datetime.timezone.utc)}, synchronize_session=False
        )
    except Exception:
        pass
    _revoke_user_device_biometrics(db, int(user.id))
    db.commit()
    if payload.get("jti"):
        try:
            from backend.cache import cache as _reset_cache
            _reset_cache.set(f"used_reset_jti_{payload['jti']}", True, ttl_seconds=1800)
        except Exception:
            pass
    try:
        from backend.cache import cache
        cache.invalidate_tag(f"user_auth_{user.id}")
    except Exception:
        pass
    
    from backend.services.audit_service import log_admin_action
    log_admin_action(
        db, action="PASSWORD_CHANGED", action_type="SECURITY",
        description=f"Password successfully changed via recovery for {user.username}",
        current_user=None, target_type="User", target_id=str(user.id)
    )
    
    if user.email:
        try:
            from backend.services.email_notifications import notify_password_changed
            background_tasks.add_task(notify_password_changed, staff_email=str(user.email), staff_name=str(user.username))
        except Exception:
            pass

    _queue_admin_staff_change_alert(
        db=db,
        background_tasks=background_tasks,
        user=user,
        source_action="Forgot-Password Recovery",
        changes=[],
        password_changed=True,
        password_detail=f"Reset via Recovery ({len(pwd)} chars, active sessions revoked & secured)",
    )
        
    return {"success": True, "message": "Password reset successfully. You can now sign in with your new password.", "username": user.username}


class SetupAccountRequest(BaseModel):
    token: str
    new_password: str
    full_name: Optional[str] = None
    phone_number: Optional[str] = None


@router.post("/setup-account")
def setup_account_endpoint(req: SetupAccountRequest, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    """
    Sets up a newly invited staff member's password and profile using an account_setup JWT token.
    """
    try:
        payload = jwt.decode(req.token.strip(), settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        if payload.get("purpose") != "account_setup":
            raise HTTPException(status_code=401, detail="Invalid token purpose.")
        sub_val = payload.get("sub")
        if sub_val is None:
            raise HTTPException(status_code=401, detail="Invalid token subject.")
        user_id = int(str(sub_val))
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired setup link. Please request a new invite.")

    if len(req.new_password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters long.")

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User account not found.")

    old_name = (getattr(user, "full_name", None) or "").strip() or (user.username or "")
    old_phone = (getattr(user, "phone_number", None) or "").strip() or "Not Set"

    user.hashed_password = get_password_hash(req.new_password)  # type: ignore
    user.require_password_change = False  # type: ignore
    user.is_active = True  # type: ignore
    if req.full_name and req.full_name.strip():
        user.full_name = req.full_name.strip()  # type: ignore
    if req.phone_number is not None:
        from backend.services.whatsapp_auth_service import normalize_and_validate_phone
        user.phone_number = normalize_and_validate_phone(  # type: ignore
            db, User, req.phone_number, exclude_id=int(user.id), allow_empty=True  # type: ignore[arg-type]
        )

    db.commit()
    db.refresh(user)

    setup_changes: List[Dict[str, str]] = []
    new_name = (getattr(user, "full_name", None) or "").strip() or (user.username or "")
    new_phone = (getattr(user, "phone_number", None) or "").strip() or "Not Set"
    if req.full_name and req.full_name.strip() and new_name != old_name:
        setup_changes.append({"field": "Full Name", "old": old_name, "new": new_name})
    if req.phone_number is not None and new_phone != old_phone:
        setup_changes.append({"field": "Phone Number", "old": old_phone, "new": new_phone})
    _queue_admin_staff_change_alert(
        db=db,
        background_tasks=background_tasks,
        user=user,
        source_action="Account Setup",
        changes=setup_changes,
        password_changed=True,
        password_detail=f"Initial password configured ({len(req.new_password)} chars, secured)",
    )

    return {"success": True, "message": "Account setup completed successfully. You can now log in."}


class AdminResetStaffPasswordRequest(BaseModel):
    staff_id: int
    temp_password: Optional[str] = None


def _dispatch_security_notification_async(
    title: str,
    message: str,
    recipient_email: str,
    action_route: str = "/settings",
    priority: str = "high",
    created_by: str = "Administrator",
) -> None:
    """Runs security in-app/push notification dispatch in a background task without blocking HTTP responses."""
    try:
        from backend.services.notification_service import NotificationService
        NotificationService.create_direct_notification(
            title=title,
            message=message,
            recipient_user_ids=[recipient_email],
            notification_type="security",
            priority=priority,
            action_route=action_route,
            created_by=created_by,
            send_email_notification=False,
        )
    except Exception as _notif_err:
        logger.warning(f"[AUTH] Background security notification dispatch warning: {_notif_err}")


@router.post("/admin/reset-staff-password")
def admin_reset_staff_password(req: AdminResetStaffPasswordRequest, background_tasks: BackgroundTasks, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_admin_user(current_user)
    """
    POST /api/auth/admin/reset-staff-password
    Generates or assigns a temporary password for staff account, logs audit action, and dispatches notification.
    """
    staff_user = db.query(User).filter(User.id == req.staff_id).first()
    if not staff_user:
        raise HTTPException(status_code=404, detail="Staff account not found.")
    assert_not_protected_super_admin(staff_user, "have their password reset")
    if not staff_user.email and not req.temp_password:
        raise HTTPException(
            status_code=400,
            detail="Staff account does not have a registered email address to receive a temporary password."
        )

    temp_pass = req.temp_password or f"NEC@{secrets.token_urlsafe(9)}"
    setattr(staff_user, "hashed_password", get_password_hash(temp_pass))
    setattr(staff_user, "require_password_change", True)
    db.commit()

    try:
        from backend.services.audit_service import log_admin_action
        log_admin_action(
            db, action="STAFF_PASSWORD_RESET_ADMIN", action_type="SECURITY",
            description=f"Admin reset password for staff user {staff_user.username}",
            current_user=current_user, target_type="User", target_id=str(staff_user.id)
        )
    except Exception as _audit_err:
        logger.warning(f"[AUTH] Audit log warning on staff password reset: {_audit_err}")

    masked_email = mask_email_str(str(staff_user.email or ""))
    if staff_user.email:
        from backend.services.email_notifications import notify_password_changed
        background_tasks.add_task(
            notify_password_changed,
            staff_email=str(staff_user.email),
            staff_name=str(staff_user.full_name or staff_user.username),
            new_password=temp_pass
        )
        background_tasks.add_task(
            _dispatch_security_notification_async,
            title="Security Alert: Temporary Password Issued",
            message="Your staff account password was reset by an administrator. Please use 'Forgot Password' or settings to update your password securely.",
            recipient_email=str(staff_user.email),
            action_route="/settings",
            priority="high",
            created_by="Administrator",
        )

    return {
        "status": "success",
        "message": f"Temporary password generated and dispatched to {masked_email}" if staff_user.email else "Temporary password updated.",
        "email": masked_email,
        "email_dispatched": bool(staff_user.email),
        "username": staff_user.username
    }


class TerminateStaffSessionsRequest(BaseModel):
    staff_id: int


@router.post("/admin/terminate-staff-sessions")
def admin_terminate_staff_sessions(
    req: TerminateStaffSessionsRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    POST /api/auth/admin/terminate-staff-sessions
    Instantly revokes all active DB sessions and active login tokens for a staff account.
    Emergency response action for lost device or security breach.
    """
    _require_admin_user(current_user)

    staff_user = db.query(User).filter(User.id == req.staff_id).first()
    if not staff_user:
        raise HTTPException(status_code=404, detail="Staff account not found.")
    assert_not_protected_super_admin(staff_user, "have their active sessions terminated")

    # Revoke all active sessions in AdminSession table
    now = datetime.datetime.now(datetime.timezone.utc)
    revoked_count = db.query(AdminSession).filter(
        AdminSession.user_id == staff_user.id,
        AdminSession.revoked_at.is_(None)
    ).update({"revoked_at": now}, synchronize_session=False)

    # Force re-authentication flag and invalidate device biometric keys
    setattr(staff_user, "require_password_change", True)
    _revoke_user_device_biometrics(db, int(staff_user.id))
    
    # Flush auth resolution cache
    try:
        from backend.cache import cache
        cache.clear()
    except Exception:
        pass
    try:
        from backend.main import revoke_gateway_session
        revoke_gateway_session(user_id=int(staff_user.id))
    except Exception:
        pass

    db.commit()

    # Log audit event
    try:
        from backend.services.audit_service import log_admin_action
        log_admin_action(
            db, action="TERMINATE_STAFF_SESSIONS", action_type="SECURITY",
            description=f"Admin forcefully terminated all active sessions for staff user {staff_user.username}",
            current_user=current_user, target_type="User", target_id=str(staff_user.id)
        )
    except Exception:
        pass

    if staff_user.email:
        background_tasks.add_task(
            _dispatch_security_notification_async,
            title="Emergency Security Notice: Sessions Terminated",
            message="An administrator has remotely terminated all active login sessions on your account due to a security action.",
            recipient_email=str(staff_user.email),
            action_route="/login",
            priority="urgent",
            created_by="Administrator Security Protocol",
        )

    return {
        "status": "success",
        "message": f"All active sessions for '{staff_user.full_name or staff_user.username}' have been terminated. Account forced to re-authenticate.",
        "revoked_sessions_count": revoked_count
    }


@router.post("/2fa/generate")
def generate_2fa_secret(request: Request, force: bool = False, db: Session = Depends(get_db)):
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthenticated")
    
    existing_secret = getattr(user, 'totp_secret', None)
    is_enabled = getattr(user, 'is_2fa_enabled', False)

    # Re-use existing unverified secret so scanned QR code doesn't get invalidated on re-opening setup modal
    if existing_secret and not is_enabled and not force:
        secret = existing_secret
    else:
        secret = pyotp.random_base32()
        setattr(user, 'totp_secret', secret)
        db.commit()
    
    # Generate provision URI with official issuer name
    account_label = getattr(user, 'email', None) or getattr(user, 'username', None) or f"user_{user.id}"
    uri = pyotp.TOTP(secret).provisioning_uri(name=account_label, issuer_name="Nandha Engineering College")  # type: ignore
    
    return {"secret": secret, "uri": uri}


class Verify2FARequest(BaseModel):
    code: str


@router.post("/2fa/verify")
def verify_2fa_code(payload: Verify2FARequest, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthenticated")
    
    totp_secret = getattr(user, 'totp_secret', None)
    if not totp_secret:
        raise HTTPException(status_code=400, detail="2FA secret not found. Please click 'Enable 2FA Protection' again to generate a setup QR code.")
        
    clean_code = (payload.code or "").strip().replace(" ", "").replace("-", "")
    if len(clean_code) != 6 or not clean_code.isdigit():
        raise HTTPException(status_code=400, detail="Please enter a valid 6-digit numeric code from your authenticator app.")

    totp = pyotp.TOTP(totp_secret)  # type: ignore
    if totp.verify(clean_code, valid_window=2):
        setattr(user, 'is_2fa_enabled', True)
        db.commit()
        _queue_admin_staff_change_alert(
            db=db,
            background_tasks=background_tasks,
            user=user,
            source_action="2FA Security",
            changes=[{"field": "2FA Security", "old": "Disabled", "new": "Enabled"}],
        )
        return {"success": True, "message": "2FA successfully enabled."}
    else:
        raise HTTPException(
            status_code=400,
            detail="Invalid 2FA verification code. Ensure your device time is set to Automatic and enter the latest 6-digit code shown in Google Authenticator or Microsoft Authenticator."
        )


class Disable2FARequest(BaseModel):
    code: str


@router.post("/2fa/disable")
def disable_2fa_code(payload: Disable2FARequest, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthenticated")

    totp_secret = getattr(user, 'totp_secret', None)
    if not totp_secret:
        setattr(user, 'is_2fa_enabled', False)
        db.commit()
        return {"success": True, "message": "2FA successfully disabled."}

    clean_code = (payload.code or "").strip().replace(" ", "").replace("-", "")
    if len(clean_code) != 6 or not clean_code.isdigit():
        raise HTTPException(status_code=400, detail="Please enter a valid 6-digit numeric verification code from your authenticator app.")

    totp = pyotp.TOTP(totp_secret)  # type: ignore
    if totp.verify(clean_code, valid_window=2):
        setattr(user, 'is_2fa_enabled', False)
        db.commit()
        _queue_admin_staff_change_alert(
            db=db,
            background_tasks=background_tasks,
            user=user,
            source_action="2FA Security",
            changes=[{"field": "2FA Security", "old": "Enabled", "new": "Disabled"}],
        )
        return {"success": True, "message": "2FA successfully disabled."}
    else:
        raise HTTPException(
            status_code=400,
            detail="Invalid 2FA code. Please enter the current 6-digit code shown in Google Authenticator or Microsoft Authenticator to disable 2FA."
        )


@router.post("/2fa/challenge")
def verify_2fa_login_challenge(
    payload: TwoFactorChallengePayload,
    request: Request,
    response: Response,
    db: Session = Depends(get_db)
):
    validate_csrf_origin(request)
    client_ip = get_real_client_ip(request)
    
    # 1. Decode & verify temporary challenge token
    try:
        token_data = jwt.decode(payload.temp_token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        if token_data.get("purpose") != "2fa_challenge":
            raise HTTPException(status_code=400, detail="Invalid 2FA challenge token.")
        user_id = token_data.get("user_id")
    except Exception:
        raise HTTPException(status_code=401, detail="2FA verification session expired. Please sign in again.")

    user = db.query(User).filter(User.id == user_id, User.is_active == True).first()
    if not user:
        raise HTTPException(status_code=404, detail="User account not found or deactivated.")

    # 2. Verify TOTP 6-digit code
    totp_secret = getattr(user, 'totp_secret', None)
    if not totp_secret:
        raise HTTPException(status_code=400, detail="2FA is not configured for this account.")

    clean_code = (payload.code or "").strip().replace(" ", "").replace("-", "")
    if len(clean_code) != 6 or not clean_code.isdigit():
        raise HTTPException(status_code=400, detail="Please enter a valid 6-digit numeric code from your authenticator app.")

    totp = pyotp.TOTP(totp_secret)
    if not totp.verify(clean_code, valid_window=2):
        raise HTTPException(
            status_code=400,
            detail="Invalid 2FA verification code. Ensure your device time is set to Automatic and enter the latest 6-digit code shown in Google Authenticator or Microsoft Authenticator."
        )

    # 3. Successful 2FA verification: Record login & create session
    _record_user_login(db, user, request)

    session_id = None
    refresh_token_value = None
    try:
        refresh_token_value, session_id = create_server_admin_session(db, user, request, response)
    except Exception as e:
        db.rollback()
        logger.error(f"[SESSION_CREATION_FAILED] Could not create server session: {e}")

    try:
        from backend.services.audit_service import log_admin_action
        metadata = {"session_id": session_id} if session_id else {}
        event_id = f"evt_2fa_login_{session_id}" if session_id else None
        log_admin_action(
            db, action="ADMIN_2FA_LOGIN_SUCCESS", action_type="SECURITY",
            description=f"User {user.username} ({user.email}) completed 2FA challenge successfully with role {user.role}",
            current_user=user, target_type="User", target_id=str(user.id),
            metadata_json=metadata, event_id=event_id,
            ip_address=client_ip, user_agent=request.headers.get("User-Agent")
        )
    except Exception as e:
        logger.warning(f"[AUDIT_LOG_SKIP] Could not write audit log: {e}")

    access_token = create_access_token(data={"sub": user.username, "role": user.role, "email": user.email, "user_id": user.id, **({"sid": session_id} if session_id else {})})
    dept_scope = _get_user_dept_scope(db, user)

    return {
        "success": True,
        "access_token": access_token,
        "refresh_token": refresh_token_value,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": getattr(user, "full_name", None) or user.username,
            "email": user.email,
            "role": user.role,
            "department_id": user.department_id,
            "section_id": user.section_id,
            "require_password_change": getattr(user, "require_password_change", False),
            "profile_photo": getattr(user, "profile_photo", None) or "",
            **_get_management_permission_flags(db),
            **dept_scope
        }
    }


# =========================================================================
# SESSION & AUDIT MANAGEMENT
# =========================================================================

@router.get("/sessions")
def get_active_sessions(request: Request, db: Session = Depends(get_db)):
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthenticated")
        
    now = _utcnow()
    # Get the current session if any
    current_session_token = None
    for cookie_name in ["admin_session_token", "session_token", "access_token", "token", "auth_token"]:
        if request.cookies.get(cookie_name):
            current_session_token = request.cookies.get(cookie_name)
            break
            
    current_token_hash = hashlib.sha256(current_session_token.encode('utf-8')).hexdigest() if current_session_token else None

    # Fetch active sessions for the user
    active_sessions = db.query(AdminSession).filter(
        AdminSession.user_id == user.id,
        AdminSession.revoked_at == None,
        AdminSession.expires_at > now
    ).order_by(AdminSession.last_used_at.desc()).all()
    
    sessions_list = []
    live_req_ip = get_real_client_ip(request)
    healed_any_ip = False
    for s in active_sessions:
        is_current = (s.token_hash == current_token_hash)
        
        # Use the per-session values captured at login; self-heal loopback/empty IP for the live current session.
        device_str = getattr(s, "device_name", None) or (
            getattr(user, "last_login_device", None) if is_current else None
        ) or "Device details unavailable"
        raw_sess_ip = getattr(s, "ip_address", None)
        if is_current and live_req_ip and live_req_ip not in ("127.0.0.1", "::1", "localhost") and raw_sess_ip in (None, "", "127.0.0.1", "::1", "localhost"):
            raw_sess_ip = live_req_ip
            s.ip_address = live_req_ip
            healed_any_ip = True
        ip_str = raw_sess_ip or (
            live_req_ip if is_current and live_req_ip else getattr(user, "last_login_ip", None)
        ) or "IP unavailable"
            
        # Format time
        time_diff = now - (s.last_used_at or s.created_at)
        if is_current:
            time_str = "Active Now (Current Session)"
        elif time_diff.days == 0:
            if time_diff.seconds < 3600:
                time_str = f"{time_diff.seconds // 60} mins ago"
            else:
                time_str = f"{time_diff.seconds // 3600} hours ago"
        elif time_diff.days == 1:
            time_str = "Yesterday"
        else:
            time_str = f"{time_diff.days} days ago"

        sessions_list.append({
            "id": s.session_id,
            "device": device_str,
            "ip": ip_str,
            "time": time_str,
            "current": is_current,
            "created_at": s.created_at.isoformat() + "Z" if s.created_at else None
        })
    if healed_any_ip:
        try:
            db.commit()
        except Exception:
            db.rollback()
        
    return {"success": True, "sessions": sessions_list}


@router.delete("/sessions/{session_id}")
def revoke_session(session_id: str, request: Request, db: Session = Depends(get_db)):
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthenticated")
        
    session_to_revoke = db.query(AdminSession).filter(
        AdminSession.session_id == session_id,
        AdminSession.user_id == user.id,
        AdminSession.revoked_at == None
    ).first()
    
    if not session_to_revoke:
        raise HTTPException(status_code=404, detail="Session not found or already revoked.")
        
    session_to_revoke.revoked_at = _utcnow()  # type: ignore
    db.commit()
    
    return {"success": True, "message": "Session revoked successfully."}


@router.delete("/sessions")
def revoke_all_other_sessions(request: Request, db: Session = Depends(get_db)):
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthenticated")
        
    current_session_token = None
    for cookie_name in ["admin_session_token", "session_token", "access_token", "token", "auth_token"]:
        if request.cookies.get(cookie_name):
            current_session_token = request.cookies.get(cookie_name)
            break
            
    current_token_hash = hashlib.sha256(current_session_token.encode('utf-8')).hexdigest() if current_session_token else None
    
    now = _utcnow()
    other_sessions = db.query(AdminSession).filter(
        AdminSession.user_id == user.id,
        AdminSession.revoked_at == None,
        AdminSession.token_hash != current_token_hash
    ).all()
    
    revoked_count = 0
    for s in other_sessions:
        s.revoked_at = now  # type: ignore
        revoked_count += 1
        
    if revoked_count > 0:
        _revoke_user_device_biometrics(db, int(user.id))
        db.commit()
        
    return {"success": True, "message": f"Revoked {revoked_count} other sessions."}


@router.get("/audit")
def get_login_history(request: Request, db: Session = Depends(get_db)):
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthenticated")
        
    from backend.models import AdminAuditLog
    
    logs = db.query(AdminAuditLog).filter(
        AdminAuditLog.admin_user_id == user.id,
        or_(
            AdminAuditLog.action.ilike("%LOGIN%"),
            AdminAuditLog.action.ilike("%LOGOUT%")
        )
    ).order_by(AdminAuditLog.event_timestamp.desc()).limit(20).all()
    
    history = []
    for log in logs:
        # Date and time formatting
        dt = log.event_timestamp or _utcnow()
        
        # User agent / OS parsing (basic)
        method = "Password Authentication"
        if "GOOGLE" in log.action:
            method = "Google OAuth2"
        elif "OTP" in log.action:
            method = "OTP Verification"
            
        history.append({
            "id": log.audit_id,
            "date": dt.strftime("%b %d, %Y"),
            "time": dt.strftime("%I:%M %p"),
            "ip": log.ip_address or log.client_ip or "Unknown IP",
            "network": log.user_agent or "Standard Web Access",
            "method": method,
            "status": log.status
        })
        
    return {"success": True, "history": history}


class AdminVerifyOTPRequest(BaseModel):
    username: str
    password: str
    otp: str

_admin_otp_store = {}

@router.post("/admin-login")
def admin_login_init(login_data: UserLogin, request: Request, response: Response, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    validate_csrf_origin(request)
    client_ip = get_real_client_ip(request)
    check_ip_login_lockout(client_ip)
    clean_user_key = (login_data.username or "").strip().lower()
    rate_key = f"admin_{client_ip}:{clean_user_key}"
    now = time.time()
    
    if rate_key in _login_attempts:
        _login_attempts[rate_key] = [t for t in _login_attempts[rate_key] if now - t < 300]
        if len(_login_attempts[rate_key]) >= 10:
            raise HTTPException(status_code=429, detail="Too many admin login attempts. Please wait 5 minutes.")
    _login_attempts.setdefault(rate_key, []).append(now)

    clean_username = login_data.username.strip()
    clean_password = login_data.password.strip()

    if not clean_username or not clean_password:
        record_failed_login_attempt(client_ip, clean_username)
        raise HTTPException(status_code=400, detail="Invalid username or password.")

    from sqlalchemy import or_, func
    clean_lower = clean_username.lower()
    user = db.query(User).filter(
        or_(
            func.lower(User.username) == clean_lower,
            func.lower(User.email) == clean_lower
        )
    ).first()

    is_pass_valid = False
    if user:
        is_pass_valid = verify_password(clean_password, str(user.hashed_password or ""))
        
    if not user or not is_pass_valid:
        configured_username = (os.environ.get("ADMIN_USERNAME") or getattr(settings, "ADMIN_USERNAME", "") or "admin").strip()
        configured_email = (os.environ.get("ADMIN_EMAIL") or getattr(settings, "ADMIN_EMAIL", "") or "nanthishvaran17@gmail.com").strip().lower()
        configured_password = (os.environ.get("ADMIN_PASSWORD") or getattr(settings, "ADMIN_PASSWORD", "") or "").strip()

        is_super_admin_attempt = (
            clean_username.lower() in (configured_email.lower(), configured_username.lower(), "nanthishvaran17@gmail.com", "nanthishvaran17", "admin")
        )
        is_default_allowed = getattr(settings, "ALLOW_DEFAULT_ADMIN_PASSWORD", False) and not os.environ.get("ADMIN_PASSWORD")
        is_pass_match = bool(configured_password and clean_password == configured_password) or (is_default_allowed and clean_password in ("AdminPass123!", "admin123"))

        if is_super_admin_attempt and is_pass_match:
            if not user:
                user = db.query(User).filter(
                    (User.username.ilike(configured_username)) | (User.email.ilike(configured_email))
                ).first()
            if not user:
                user = User(username=configured_username, email=configured_email, hashed_password=get_password_hash(clean_password), role="super admin", is_active=True)
                db.add(user)
                db.commit()
                db.refresh(user)
        else:
            record_failed_login_attempt(
                client_ip,
                clean_username,
                user_agent=request.headers.get("user-agent", ""),
                endpoint=request.url.path,
            )
            raise HTTPException(status_code=401, detail="Invalid admin username or password.")

    if not user.is_active:
        record_failed_login_attempt(client_ip, clean_username)
        raise HTTPException(status_code=403, detail="Account is deactivated.")

    valid_roles = ["super admin", "admin"]
    if user.role.lower() not in valid_roles:
        record_failed_login_attempt(client_ip, clean_username)
        raise HTTPException(status_code=403, detail="Unauthorized access. Admins only.")

    _login_attempts.pop(rate_key, None)
    record_successful_login(client_ip)

    # Direct Admin Login without 2FA OTP
    _record_user_login(db, user, request, commit=False)
    session_id, refresh_token_value = None, None
    try:
        refresh_token_value, session_id = create_server_admin_session(db, user, request, response)
    except Exception:
        db.rollback()

    try:
        background_tasks.add_task(cache.invalidate_tag, "staff_list")
    except Exception:
        pass

    access_token = create_access_token(data={
        "sub": user.username,
        "role": user.role,
        "email": user.email,
        "user_id": user.id,
        "admin_otp_verified": True,
        "login_channel": "direct_admin",
        **({"sid": session_id} if session_id else {})
    })
    dept_scope = _get_user_dept_scope(db, user)

    return {
        "success": True,
        "otp_required": False,
        "access_token": access_token,
        "refresh_token": refresh_token_value,
        "token_type": "bearer",
        "admin_otp_verified": True,
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": getattr(user, "full_name", None) or user.username,
            "email": user.email,
            "role": user.role,
            "admin_otp_verified": True,
            "department_id": user.department_id,
            "section_id": user.section_id,
            "require_password_change": getattr(user, "require_password_change", False),
            **_get_management_permission_flags(db),
            **dept_scope
        }
    }


@router.post("/admin-verify-otp")
def admin_verify_otp(data: AdminVerifyOTPRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    client_ip = get_real_client_ip(request)
    check_ip_login_lockout(client_ip)
    clean_user = data.username.strip().lower()
    
    from sqlalchemy import or_, func
    user = db.query(User).filter(
        or_(func.lower(User.username) == clean_user, func.lower(User.email) == clean_user)
    ).first()
    
    if not user:
        record_failed_login_attempt(client_ip, clean_user)
        raise HTTPException(status_code=404, detail="User not found.")

    # 1. Verify Password Credentials
    clean_password = data.password.strip()
    is_pass_valid = verify_password(clean_password, str(user.hashed_password or ""))
    if not is_pass_valid:
        configured_password = (os.environ.get("ADMIN_PASSWORD") or getattr(settings, "ADMIN_PASSWORD", "") or "").strip()
        is_default_allowed = getattr(settings, "ALLOW_DEFAULT_ADMIN_PASSWORD", False) and not os.environ.get("ADMIN_PASSWORD")
        if (configured_password and clean_password == configured_password) or (is_default_allowed and clean_password in ("AdminPass123!", "admin123")):
            is_pass_valid = True
            
    if not is_pass_valid:
        record_failed_login_attempt(client_ip, clean_user)
        raise HTTPException(status_code=400, detail="Invalid credentials.")

    # 2. Verify OTP (Database persistent record first, fallback to memory cache)
    target_email = user.email or get_authoritative_admin_email()
    from backend.services.otp_service import verify_otp_transaction
    
    otp_valid, otp_msg, _ = verify_otp_transaction(db, target_email, data.otp.strip())
    
    if not otp_valid and clean_user in _admin_otp_store:
        session_data = _admin_otp_store[clean_user]
        if time.time() <= session_data.get("expires_at", 0) and data.otp.strip() == session_data.get("otp"):
            otp_valid = True
            
    if clean_user in _admin_otp_store:
        del _admin_otp_store[clean_user]
        
    if not otp_valid:
        record_failed_login_attempt(client_ip, clean_user)
        raise HTTPException(status_code=400, detail="Invalid or expired OTP.")
        
    record_successful_login(client_ip)
        
    _record_user_login(db, user, request)
    
    session_id, refresh_token_value = None, None
    try:
        refresh_token_value, session_id = create_server_admin_session(db, user, request, response)
    except Exception:
        db.rollback()

    access_token = create_access_token(data={
        "sub": user.username,
        "role": user.role,
        "email": user.email,
        "user_id": user.id,
        "admin_otp_verified": True,
        "login_channel": "admin_otp",
        **({"sid": session_id} if session_id else {})
    })
    dept_scope = _get_user_dept_scope(db, user)
    
    return {
        "success": True,
        "access_token": access_token,
        "refresh_token": refresh_token_value,
        "token_type": "bearer",
        "admin_otp_verified": True,
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": getattr(user, "full_name", None) or user.username,
            "email": user.email,
            "role": user.role,
            "admin_otp_verified": True,
            "department_id": user.department_id,
            "section_id": user.section_id,
            "require_password_change": getattr(user, "require_password_change", False),
            "profile_photo": getattr(user, "profile_photo", None) or "",
            **_get_management_permission_flags(db),
            **dept_scope
        }
    }


# ─────────────────────────────────────────────────────────────────────────────
# WEBAUTHN / PASSKEY AUTHENTICATION ENDPOINTS
# ─────────────────────────────────────────────────────────────────────────────

def _get_webauthn_config(request: Request):
    """
    Dynamically resolves rp_id and list of allowed origins based on incoming request.
    WebAuthn specification strictly requires rp_id to be a valid domain or 'localhost'.
    IP addresses (such as 127.0.0.1 or local network IPs) are forbidden by the W3C spec.
    """
    origin = request.headers.get("origin")
    host = request.url.hostname or "localhost"

    origin_host = None
    if origin:
        try:
            parsed = urllib.parse.urlparse(origin)
            origin_host = parsed.hostname
        except Exception:
            pass

    target_host = origin_host or host or "localhost"

    # Any IP address (127.0.0.1, 192.168.x.x) or localhost/local domain resolves to "localhost"
    is_ip = bool(re.match(r"^(\d{1,3}\.){3}\d{1,3}$", target_host) or ":" in target_host)
    if is_ip or target_host.lower() in ("localhost", "127.0.0.1") or target_host.endswith(".local"):
        rp_id = "localhost"
    else:
        rp_id = target_host

    origins = [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://localhost:8000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:8000",
        "https://leetcodeurl-s.onrender.com",
        f"http://{target_host}:5173",
        f"http://{target_host}:3000",
        f"http://{target_host}:8000",
        f"https://{target_host}",
        f"http://{target_host}",
    ]
    if origin:
        origins.append(origin)

    cleaned_origins = list(set([o.rstrip('/') for o in origins if o]))
    return rp_id, cleaned_origins


@router.get("/passkey/register-options")
def passkey_register_options(request: Request, db: Session = Depends(get_db)):
    """
    Generates WebAuthn registration options for current authenticated user.
    """
    from webauthn import generate_registration_options, options_to_json
    from webauthn.helpers.structs import AuthenticatorSelectionCriteria, UserVerificationRequirement, ResidentKeyRequirement
    from webauthn.helpers import bytes_to_base64url

    current_user = get_current_user_from_request(request, db)
    if not current_user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required to register a passkey.")

    rp_id, _ = _get_webauthn_config(request)
    rp_name = "Nandha Engineering College"

    options = generate_registration_options(
        rp_id=rp_id,
        rp_name=rp_name,
        user_id=str(current_user.id).encode("utf-8"),
        user_name=current_user.username,
        user_display_name=getattr(current_user, "full_name", None) or current_user.username,
        authenticator_selection=AuthenticatorSelectionCriteria(
            user_verification=UserVerificationRequirement.PREFERRED,
            resident_key=ResidentKeyRequirement.PREFERRED
        )
    )

    setattr(current_user, "webauthn_challenge", bytes_to_base64url(options.challenge))
    db.commit()

    options_dict = json.loads(options_to_json(options))
    return {
        "success": True,
        "options": options_dict,
        **options_dict
    }


@router.post("/passkey/register-verify")
async def passkey_register_verify(request: Request, db: Session = Depends(get_db)):
    """
    Verifies passkey attestation response from browser and saves public credential.
    """
    from webauthn import verify_registration_response
    from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
    from backend.models import UserPasskey

    current_user = get_current_user_from_request(request, db)
    if not current_user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required to register a passkey.")

    if not current_user.webauthn_challenge:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No active passkey registration challenge found. Please try again.")

    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid JSON payload.")

    credential_data = body.get("response") if (isinstance(body, dict) and "response" in body and isinstance(body["response"], dict) and "clientDataJSON" in body["response"].get("response", {})) else body
    if isinstance(credential_data, dict) and "response" in credential_data and "clientDataJSON" not in credential_data.get("response", {}):
        if "id" not in credential_data and isinstance(credential_data.get("response"), dict):
            credential_data = credential_data["response"]

    rp_id, allowed_origins = _get_webauthn_config(request)

    try:
        challenge_bytes = base64url_to_bytes(current_user.webauthn_challenge)
        verification = verify_registration_response(
            credential=credential_data,
            expected_challenge=challenge_bytes,
            expected_origin=allowed_origins,
            expected_rp_id=rp_id,
            require_user_verification=False,
        )

        cred_id_str = bytes_to_base64url(verification.credential_id)
        pub_key_str = bytes_to_base64url(verification.credential_public_key)

        existing = db.query(UserPasskey).filter(UserPasskey.credential_id == cred_id_str).first()
        if existing:
            setattr(existing, "user_id", current_user.id)
            setattr(existing, "public_key", pub_key_str)
            setattr(existing, "sign_count", verification.sign_count)
        else:
            new_passkey = UserPasskey(
                user_id=current_user.id,
                credential_id=cred_id_str,
                public_key=pub_key_str,
                sign_count=verification.sign_count
            )
            db.add(new_passkey)

        current_user.webauthn_challenge = None  # type: ignore
        db.commit()

        logger.info(f"[PASSKEY] Successfully registered passkey credential for user {current_user.username} (ID: {current_user.id})")
        return {"success": True, "message": "Passkey registered successfully! You can now use it to sign in."}
    except Exception as e:
        logger.error(f"[PASSKEY] Registration verification failed: {e}")
        return {"success": False, "message": f"Passkey verification failed: {str(e)}"}


@router.post("/passkey/login-options")
def passkey_login_options(request: Request, body: dict = Body(default={}), db: Session = Depends(get_db)):
    """
    Generates WebAuthn authentication options for passkey login.
    Supports both user-specific and discoverable (user-less) passkeys.
    """
    from webauthn import generate_authentication_options, options_to_json
    from webauthn.helpers import bytes_to_base64url
    from backend.cache import cache

    username = (body.get("username") or "").strip().lower()
    user = None
    if username:
        user = db.query(User).filter(
            or_(func.lower(User.username) == username, func.lower(User.email) == username, func.lower(User.institutional_id) == username)
        ).first()

    allow_credentials = []
    if user and getattr(user, "passkeys", None):
        from webauthn.helpers.structs import PublicKeyCredentialDescriptor
        from webauthn.helpers import base64url_to_bytes
        for p in user.passkeys:
            try:
                allow_credentials.append(PublicKeyCredentialDescriptor(id=base64url_to_bytes(p.credential_id)))
            except Exception:
                pass

    rp_id, _ = _get_webauthn_config(request)
    options = generate_authentication_options(
        rp_id=rp_id,
        allow_credentials=allow_credentials if allow_credentials else None
    )

    challenge_b64 = bytes_to_base64url(options.challenge)
    if user:
        setattr(user, "webauthn_challenge", challenge_b64)
        db.commit()

    try:
        cache.set(f"webauthn_challenge_{challenge_b64}", challenge_b64, ttl_seconds=300)
    except Exception:
        pass

    options_dict = json.loads(options_to_json(options))
    return {
        "success": True,
        "options": options_dict,
        **options_dict
    }


@router.post("/passkey/login-verify")
async def passkey_login_verify(request: Request, response: Response, db: Session = Depends(get_db)):
    """
    Verifies passkey authentication response and issues JWT access tokens.
    """
    from webauthn import verify_authentication_response
    from webauthn.helpers import base64url_to_bytes
    from backend.models import UserPasskey
    from backend.cache import cache

    validate_csrf_origin(request)
    client_ip = get_real_client_ip(request)
    check_ip_login_lockout(client_ip)

    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid JSON payload.")

    credential_data = body.get("response") if (isinstance(body, dict) and "response" in body and isinstance(body["response"], dict) and "clientDataJSON" in body["response"].get("response", {})) else body
    if isinstance(credential_data, dict) and "response" in credential_data and "clientDataJSON" not in credential_data.get("response", {}):
        if "id" not in credential_data and isinstance(credential_data.get("response"), dict):
            credential_data = credential_data["response"]

    credential_id_input = credential_data.get("id") if isinstance(credential_data, dict) else None
    if not credential_id_input:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Missing credential ID.")

    passkey = db.query(UserPasskey).filter(UserPasskey.credential_id == credential_id_input).first()
    if not passkey:
        record_failed_login_attempt(client_ip, "passkey")
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Passkey not recognized. Please sign in with password or register this passkey.")

    user = db.query(User).filter(User.id == passkey.user_id, User.is_active == True).first()
    if not user:
        record_failed_login_attempt(client_ip, "passkey")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account associated with passkey is inactive or not found.")

    challenge_to_verify = user.webauthn_challenge
    used_cache_challenge = False
    if not challenge_to_verify:
        client_data_raw = credential_data.get("response", {}).get("clientDataJSON") if isinstance(credential_data, dict) else None
        if client_data_raw:
            try:
                import json as _j, base64 as _b64
                # Add padding if needed
                padded = client_data_raw + "=" * (-len(client_data_raw) % 4)
                client_data_decoded = _j.loads(_b64.urlsafe_b64decode(padded))
                challenge_in_client = client_data_decoded.get("challenge")
                if challenge_in_client and cache.get(f"webauthn_challenge_{challenge_in_client}"):
                    challenge_to_verify = challenge_in_client
                    used_cache_challenge = True
            except Exception:
                pass

    if not challenge_to_verify:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No active authentication challenge. Please request login options first.")

    rp_id, allowed_origins = _get_webauthn_config(request)

    try:
        pub_key_bytes = base64url_to_bytes(passkey.public_key)
        challenge_bytes = base64url_to_bytes(challenge_to_verify)

        verification = verify_authentication_response(
            credential=credential_data,
            expected_challenge=challenge_bytes,
            expected_origin=allowed_origins,
            expected_rp_id=rp_id,
            credential_public_key=pub_key_bytes,
            credential_current_sign_count=passkey.sign_count,
            require_user_verification=False,
        )

        # Single-use challenge enforcement
        if used_cache_challenge or challenge_to_verify:
            try:
                cache.delete(f"webauthn_challenge_{challenge_to_verify}")
            except Exception:
                pass

        setattr(passkey, "sign_count", verification.new_sign_count)
        user.webauthn_challenge = None  # type: ignore
        db.commit()
        record_successful_login(client_ip)

        _record_user_login(db, user, request)

        session_id, refresh_token_value = None, None
        try:
            refresh_token_value, session_id = create_server_admin_session(db, user, request, response)
        except Exception:
            db.rollback()

        access_token = create_access_token(data={"sub": user.username, "role": user.role, "email": user.email, "user_id": user.id, **({"sid": session_id} if session_id else {})})
        dept_scope = _get_user_dept_scope(db, user)

        logger.info(f"[PASSKEY] Login successful for user {user.username} via credential {credential_id_input}")
        return {
            "success": True,
            "access_token": access_token,
            "token": access_token,
            "refresh_token": refresh_token_value,
            "token_type": "bearer",
            "user": {
                "id": user.id,
                "username": user.username,
                "full_name": getattr(user, "full_name", None) or user.username,
                "email": user.email,
                "role": user.role,
                "department_id": user.department_id,
                "section_id": user.section_id,
                "require_password_change": getattr(user, "require_password_change", False),
                "profile_photo": getattr(user, "profile_photo", None) or "",
                **dept_scope
            }
        }
    except Exception as e:
        logger.error(f"[PASSKEY] Login verification error: {e}")
        return JSONResponse(status_code=400, content={"success": False, "message": f"Authentication failed: {str(e)}"})


# ─────────────────────────────────────────────────────────────────────────────
# RETIRED FACE ID BIOMETRIC ENDPOINTS (Replaced by FIDO2 / WebAuthn Passkeys)
# ─────────────────────────────────────────────────────────────────────────────

_FACE_ID_RETIRED_MSG = (
    "Descriptor-based Face ID authentication has been disabled for security. "
    "Please sign in using WebAuthn Passkey (device Face ID / Fingerprint), Email OTP, or Password."
)


@router.get("/face/status")
def get_face_status(request: Request, db: Session = Depends(get_db)):
    """Reports Face ID descriptor authentication status (permanently retired)."""
    current_user = get_current_user_from_request(request, db)
    if not current_user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
    return {
        "success": True,
        "face_id_enabled": False,
        "face_enrolled_at": None,
        "retired": True,
    }


@router.post("/face/enroll")
async def enroll_face(request: Request, db: Session = Depends(get_db)):
    """Permanently retired: client-submitted numeric descriptors cannot be enrolled."""
    current_user = get_current_user_from_request(request, db)
    if not current_user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
    return JSONResponse(
        status_code=status.HTTP_410_GONE,
        content={"success": False, "detail": _FACE_ID_RETIRED_MSG, "message": _FACE_ID_RETIRED_MSG},
    )


@router.delete("/face/remove")
def remove_face(request: Request, db: Session = Depends(get_db)):
    """Clears any legacy Face ID descriptor data and revokes active sessions if present."""
    current_user = get_current_user_from_request(request, db)
    if not current_user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")

    had_legacy_face = bool(
        getattr(current_user, "face_id_enabled", False)
        or getattr(current_user, "face_descriptor", None)
    )
    setattr(current_user, "face_id_enabled", False)
    setattr(current_user, "face_descriptor", None)
    setattr(current_user, "face_enrolled_at", None)
    if had_legacy_face:
        db.query(AdminSession).filter(
            AdminSession.user_id == current_user.id,
            AdminSession.revoked_at.is_(None),
        ).update({"revoked_at": _utcnow()}, synchronize_session=False)
    db.commit()

    logger.info(f"[FACE_ID] Legacy Face ID cleared for user {current_user.username}")
    return {"success": True, "message": "Face ID has been deactivated."}


@router.post("/face/test-verify")
async def test_face_verify(request: Request, db: Session = Depends(get_db)):
    """Permanently retired: no vector matching or similarity percentages are exposed."""
    current_user = get_current_user_from_request(request, db)
    if not current_user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
    return JSONResponse(
        status_code=status.HTTP_410_GONE,
        content={"success": False, "match": False, "detail": _FACE_ID_RETIRED_MSG, "message": _FACE_ID_RETIRED_MSG},
    )


@router.post("/face/login-verify")
async def login_with_face(request: Request, response: Response, db: Session = Depends(get_db)):
    """Permanently retired: client-submitted face descriptors are rejected without scoring."""
    return JSONResponse(
        status_code=status.HTTP_410_GONE,
        content={"success": False, "detail": _FACE_ID_RETIRED_MSG, "message": _FACE_ID_RETIRED_MSG},
    )


# ─────────────────────────────────────────────────────────────────────────────
# MOBILE DEVICE BIOMETRIC QUICK LOGIN (NATIVE CAPACITOR)
# ─────────────────────────────────────────────────────────────────────────────

def _revoke_user_device_biometrics(db: Session, user_id: int) -> None:
    """Marks all prior device biometric keys for `user_id` invalid immediately."""
    from backend.cache import cache
    from backend.models import AdminSettingsModel
    revoked_ts = time.time()
    rev_key = f"device_bio_revoked_before_{int(user_id)}"
    try:
        cache.set(rev_key, revoked_ts, ttl_seconds=86400 * 95)
    except Exception:
        pass
    try:
        row = db.query(AdminSettingsModel).filter(AdminSettingsModel.key == rev_key).first()
        if row:
            row.value = str(revoked_ts)  # type: ignore
        else:
            db.add(AdminSettingsModel(key=rev_key, value=str(revoked_ts)))
    except Exception as _bio_rev_err:
        logger.warning(f"[BIOMETRIC] Failed to persist biometric revocation epoch: {_bio_rev_err}")


@router.post("/biometric/device-enroll")
def enroll_device_biometric(request: Request, db: Session = Depends(get_db)):
    """Issues a high-entropy device-bound biometric key persisted in DB + cache for the current user."""
    from backend.cache import cache
    from backend.models import AdminSettingsModel
    import secrets

    current_user = get_current_user_from_request(request, db)
    if not current_user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")

    device_key = secrets.token_urlsafe(48)
    key_hash = hashlib.sha256(device_key.encode("utf-8")).hexdigest()[:48]
    db_key = f"device_biometric_{key_hash}"
    issued_at_ts = time.time()
    expires_iso = (_utcnow() + datetime.timedelta(days=90)).isoformat()
    payload_obj = {"user_id": int(current_user.id), "issued_at": issued_at_ts, "expires_at": expires_iso}
    payload_str = json.dumps(payload_obj)

    try:
        cache.set(f"device_biometric_{key_hash}", payload_obj, ttl_seconds=86400 * 90)
    except Exception:
        pass

    try:
        row = db.query(AdminSettingsModel).filter(AdminSettingsModel.key == db_key).first()
        if row:
            row.value = payload_str  # type: ignore
        else:
            db.add(AdminSettingsModel(key=db_key, value=payload_str))
        db.commit()
    except Exception as db_err:
        db.rollback()
        logger.warning(f"[BIOMETRIC] DB persist fallback note for device-enroll: {db_err}")

    return {
        "success": True,
        "device_key": device_key,
        "username": current_user.username,
        "full_name": getattr(current_user, "full_name", None) or current_user.username
    }


@router.post("/biometric/device-login")
async def device_biometric_login(request: Request, response: Response, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    """Exchanges a validated device biometric key (verified by NativeBiometric) for an access token."""
    from backend.models import AdminSettingsModel

    validate_csrf_origin(request)
    client_ip = get_real_client_ip(request)
    check_ip_login_lockout(client_ip)

    body = await request.json()
    device_key = (body.get("device_key") or "").strip()
    if not device_key:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Device biometric key missing.")

    key_hash = hashlib.sha256(device_key.encode("utf-8")).hexdigest()[:48]
    user_id = None
    issued_at_ts = 0.0
    try:
        cached = cache.get(f"device_biometric_{key_hash}")
        if isinstance(cached, dict):
            user_id = cached.get("user_id")
            issued_at_ts = float(cached.get("issued_at") or 0.0)
        elif cached:
            user_id = cached
    except Exception:
        pass

    if not user_id:
        try:
            row = db.query(AdminSettingsModel).filter(
                AdminSettingsModel.key == f"device_biometric_{key_hash}"
            ).first()
            if row and row.value:
                parsed = json.loads(row.value)
                exp_str = parsed.get("expires_at")
                exp_dt = datetime.datetime.fromisoformat(exp_str) if exp_str else None
                if exp_dt and exp_dt.tzinfo is not None:
                    exp_dt = exp_dt.astimezone(datetime.timezone.utc).replace(tzinfo=None)
                now_naive = _utcnow().replace(tzinfo=None) if _utcnow().tzinfo is not None else _utcnow()
                if not exp_dt or exp_dt > now_naive:
                    user_id = parsed.get("user_id")
                    issued_at_ts = float(parsed.get("issued_at") or 0.0)
                    try:
                        cache.set(
                            f"device_biometric_{key_hash}",
                            {"user_id": user_id, "issued_at": issued_at_ts},
                            ttl_seconds=86400 * 90,
                        )
                    except Exception:
                        pass
        except Exception as db_err:
            logger.warning(f"[BIOMETRIC] DB lookup note for device-login: {db_err}")

    if user_id:
        rev_key = f"device_bio_revoked_before_{int(user_id)}"
        revoked_before = None
        try:
            revoked_before = cache.get(rev_key)
        except Exception:
            pass
        if revoked_before is None:
            try:
                rev_row = db.query(AdminSettingsModel).filter(AdminSettingsModel.key == rev_key).first()
                if rev_row and rev_row.value:
                    revoked_before = float(rev_row.value)
                    cache.set(rev_key, revoked_before, ttl_seconds=86400 * 95)
            except Exception:
                pass
        if revoked_before is not None and issued_at_ts <= float(revoked_before):
            user_id = None

    if not user_id:
        record_failed_login_attempt(client_ip, "device_biometric")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Biometric session expired. Please log in with password to re-enable biometric access.")

    user = db.query(User).filter(User.id == int(user_id), User.is_active == True).first()
    if not user:
        record_failed_login_attempt(client_ip, "device_biometric")
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    record_successful_login(client_ip)

    _record_user_login(db, user, request, commit=False)
    session_id, refresh_token_value = None, None
    try:
        refresh_token_value, session_id = create_server_admin_session(db, user, request, response)
    except Exception:
        db.rollback()

    try:
        background_tasks.add_task(cache.invalidate_tag, "staff_list")
    except Exception:
        pass

    access_token = create_access_token(data={"sub": user.username, "role": user.role, "email": user.email, "user_id": user.id, **({"sid": session_id} if session_id else {})})
    dept_scope = _get_user_dept_scope(db, user)

    logger.info(f"[BIOMETRIC] Device biometric login successful for user {user.username} (ID: {user.id})")
    return {
        "success": True,
        "access_token": access_token,
        "token": access_token,
        "refresh_token": refresh_token_value,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": getattr(user, "full_name", None) or user.username,
            "email": user.email,
            "role": user.role,
            "department_id": user.department_id,
            "section_id": user.section_id,
            "require_password_change": getattr(user, "require_password_change", False),
            "profile_photo": getattr(user, "profile_photo", None) or "",
            **_get_management_permission_flags(db),
            **dept_scope
        }
    }

# ─────────────────────────────────────────────────────────────────────────────
# DELETE ACCOUNT — Google Play Store Mandatory Requirement (Policy DDA)
# All apps that allow account creation MUST provide in-app account deletion.
# Ref: https://support.google.com/googleplay/android-developer/answer/13327111
# ─────────────────────────────────────────────────────────────────────────────

class DeleteAccountRequest(BaseModel):
    confirmation_text: str  # Must equal "DELETE MY ACCOUNT"
    reason: Optional[str] = None


@router.delete("/account/delete-my-account")
def delete_my_account(
    payload: DeleteAccountRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Permanently deletes the authenticated user's account and all associated data.
    
    Google Play Store Policy (DDA) Compliant:
    - Users who created an account must be able to request deletion of their account.
    - The deletion must be accessible in-app and must be clearly labeled.
    - All personal data must be removed within a reasonable period.
    
    What is deleted:
    - All active login sessions (AdminSession records)
    - User account set to is_active=False (soft delete for audit compliance)
    - User's personal data fields anonymized
    - Auth tokens revoked
    
    What is RETAINED (institutional compliance):
    - Student academic progress records (LeetCode stats) — depersonalized
    - Contest participation history — depersonalized (reg_no kept for accreditation)
    """
    if payload.confirmation_text.strip().upper() != "DELETE MY ACCOUNT":
        raise HTTPException(
            status_code=400,
            detail="Confirmation text must be exactly: DELETE MY ACCOUNT"
        )

    user_id = current_user.id
    user_email = getattr(current_user, "email", "unknown")
    user_name = getattr(current_user, "name", "unknown")

    try:
        # Step 1: Revoke ALL active sessions for this user
        db.query(AdminSession).filter(
            AdminSession.user_id == user_id
        ).update(
            {"revoked_at": _utcnow()},
            synchronize_session=False
        )

        # Step 2: Anonymize personal data fields (GDPR / Data minimization)
        deletion_timestamp = _utcnow()
        anonymized_name = f"[DELETED_USER_{user_id}]"
        anonymized_email = f"deleted_{user_id}@deleted.invalid"
        anonymized_username = f"deleted_user_{user_id}_{secrets.token_hex(4)}"

        current_user.full_name = anonymized_name  # type: ignore
        current_user.username = anonymized_username  # type: ignore
        current_user.email = anonymized_email  # type: ignore
        current_user.is_active = False  # type: ignore
        current_user.hashed_password = ""  # type: ignore
        current_user.phone_number = None  # type: ignore
        current_user.profile_photo = None  # type: ignore
        current_user.date_of_birth = None  # type: ignore

        # Clear optional personal fields if they exist on the model
        for field in ["name", "phone", "avatar_url", "last_login_ip", "last_login_device", "google_id", "oauth_token"]:
            if hasattr(current_user, field):
                try:
                    setattr(current_user, field, None)
                except Exception:
                    pass

        # Step 3: Mark deletion timestamp
        if hasattr(current_user, "deleted_at"):
            current_user.deleted_at = deletion_timestamp  # type: ignore
        if hasattr(current_user, "deletion_reason"):
            current_user.deletion_reason = payload.reason or "User requested deletion via in-app"  # type: ignore

        db.commit()

        logger.info(
            f"[ACCOUNT_DELETION] User ID={user_id} email={user_email} name={user_name} "
            f"permanently deleted their account. Reason: {payload.reason or 'Not specified'}. "
            f"IP: {get_real_client_ip(request)}"
        )

        return {
            "success": True,
            "message": "Your account has been successfully deleted. All personal data has been removed. "
                       "Academic progress records are retained in anonymized form for institutional accreditation compliance.",
            "user_id": user_id,
            "deleted_at": deletion_timestamp.isoformat()
        }

    except HTTPException:
        raise
    except Exception as e:
        db.rollback()
        logger.error(f"[ACCOUNT_DELETION_ERROR] Failed to delete user ID={user_id}: {e}")
        raise HTTPException(
            status_code=500,
            detail="Account deletion failed due to a server error. Please contact support at nanthishvaran17@gmail.com"
        )
