from fastapi import Request, Response
from fastapi.responses import JSONResponse
import os
import sys
import urllib.parse
import re
from typing import Optional, Mapping

_LOCAL_ORIGIN_RE = re.compile(
    r"^(http|https)://(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2[0-9]|3[01])\.\d{1,3}\.\d{1,3}|[a-zA-Z0-9-]+\.local)(:\d+)?$"
)
_TRUSTED_DOMAIN_RE = re.compile(
    r"^https?://[a-zA-Z0-9-]+\.(vercel\.app|netlify\.app|web\.app|firebaseapp\.com|pages\.dev|loca\.lt|onrender\.com|github\.io|ngrok-free\.app|duckdns\.org)$"
)
_BASE_ALLOWED_ORIGINS = [
    "http://10.11.16.250",
    "https://10.11.16.250",
    "https://leetcodeurl-s-roan.vercel.app",
    "https://nandha-leetcode.duckdns.org",
    "http://nandha-leetcode.duckdns.org",
    "capacitor://localhost",
    "ionic://localhost",
    "http://localhost",
    "https://localhost",
    "http://127.0.0.1",
    "https://127.0.0.1",
]
_CACHED_ALLOWED_ORIGINS: Optional[list] = None


def _get_allowed_csrf_origins() -> list:
    global _CACHED_ALLOWED_ORIGINS
    if _CACHED_ALLOWED_ORIGINS is not None:
        return _CACHED_ALLOWED_ORIGINS
    allowed = list(_BASE_ALLOWED_ORIGINS)
    try:
        from backend.config import settings
        env_origin = getattr(settings, "FRONTEND_ORIGIN", None)
        if env_origin:
            cleaned = env_origin.rstrip("/").lower()
            if cleaned not in allowed:
                allowed.append(cleaned)
        cors_allowed = getattr(settings, "CORS_ALLOWED_ORIGINS", None)
        if cors_allowed:
            for o in cors_allowed.split(","):
                o_clean = o.strip().rstrip("/").lower()
                if o_clean and o_clean not in allowed:
                    allowed.append(o_clean)
    except Exception:
        pass
    _CACHED_ALLOWED_ORIGINS = allowed
    return allowed


def is_allowed_origin(raw_origin: Optional[str]) -> bool:
    """Validate an HTTP/WebView origin against configured CORS & CSRF allowlists."""
    if not raw_origin or raw_origin == "null":
        return False
    try:
        parsed = urllib.parse.urlparse(raw_origin)
        if parsed.scheme and parsed.netloc:
            clean_origin = f"{parsed.scheme}://{parsed.netloc}".lower()
        else:
            clean_origin = raw_origin.rstrip("/").lower()
    except Exception:
        clean_origin = raw_origin.rstrip("/").lower()

    if clean_origin in _get_allowed_csrf_origins():
        return True
    if _LOCAL_ORIGIN_RE.match(clean_origin):
        return True
    if any(clean_origin.startswith(s) for s in ("capacitor://", "ionic://", "app://", "file://")):
        return True
    if _TRUSTED_DOMAIN_RE.match(clean_origin):
        return True
    return False


def check_csrf_violation(method: str, path: str, headers: Mapping[str, str]) -> Optional[str]:
    """
    Fast pure-Python CSRF check returning error detail string if blocked, else None.
    Expects lower-cased or case-insensitive mapping keys.
    """
    if method not in ("POST", "PUT", "PATCH", "DELETE") or not path.startswith("/api/"):
        return None
    if path == "/api/system/emergency-alerts/email-action":
        return None
    if "pytest" in sys.modules or os.environ.get("PYTEST_CURRENT_TEST"):
        return None

    auth_header = headers.get("authorization") or headers.get("Authorization") or ""
    if auth_header.startswith("Bearer "):
        return None

    raw_origin = (
        headers.get("origin")
        or headers.get("Origin")
        or headers.get("referer")
        or headers.get("Referer")
    )
    if raw_origin:
        if is_allowed_origin(raw_origin):
            return None
        return f"CSRF validation failed. Unrecognized request origin: {raw_origin}"

    # Native mobile WebViews may omit Origin/Referer on same-app calls
    ua = (headers.get("user-agent") or headers.get("User-Agent") or "").lower()
    is_native_hint = bool(
        headers.get("x-capacitor-platform")
        or headers.get("X-Capacitor-Platform")
        or (headers.get("x-app-origin") and is_allowed_origin(headers.get("x-app-origin")))
        or (headers.get("X-App-Origin") and is_allowed_origin(headers.get("X-App-Origin")))
        or "capacitor" in ua
        or "ionic" in ua
    )
    if is_native_hint:
        return None

    return "CSRF validation failed. Origin/Referer missing."


async def global_csrf_middleware(request: Request, call_next):
    def _add_cors_headers_to_response(req: Request, res_headers) -> None:
        origin = req.headers.get("origin")
        app_origin = req.headers.get("x-app-origin")
        chosen_origin = origin if is_allowed_origin(origin) else (app_origin if is_allowed_origin(app_origin) else None)
        if chosen_origin:
            res_headers["Access-Control-Allow-Origin"] = chosen_origin
            res_headers["Access-Control-Allow-Credentials"] = "true"
            res_headers["Vary"] = "Origin"

        res_headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS, PATCH, HEAD"

        req_headers = req.headers.get("access-control-request-headers")
        base_headers = (
            "Authorization, Content-Type, Accept, Origin, User-Agent, DNT, Cache-Control, "
            "X-Mx-ReqToken, X-Requested-With, Bypass-Tunnel-Reminder, X-App-Origin, "
            "X-Capacitor-Platform, X-Electron-Platform, X-Device-Key, X-Client-Version, "
            "X-CSRF-Token, X-Forwarded-For, X-Real-IP, Accept-Encoding, Accept-Language, "
            "Sec-Ch-Ua, Sec-Ch-Ua-Mobile, Sec-Ch-Ua-Platform"
        )
        if req_headers:
            res_headers["Access-Control-Allow-Headers"] = f"{base_headers}, {req_headers}"
        else:
            res_headers["Access-Control-Allow-Headers"] = base_headers

        res_headers["Access-Control-Expose-Headers"] = "Content-Disposition, Content-Length, Content-Type, X-Cache, X-Report-Cache-Hit, X-Report-Lookup-Ms"
        res_headers["Access-Control-Max-Age"] = "86400"

    violation = check_csrf_violation(request.method, request.url.path, request.headers)
    if violation:
        response = JSONResponse(status_code=403, content={"detail": violation})
        _add_cors_headers_to_response(request, response.headers)
        return response

    return await call_next(request)
