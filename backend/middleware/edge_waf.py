"""
Zero-allocation Edge Application Firewall (WAF) for Nandha LeetCode Intelligence.
Blocks automated vulnerability scanners, malicious bots, path traversal, SQLi/LFI probes,
and sensitive file/config harvesting (.env, .git, .db, .py, wp-admin, etc.) before routing.
"""
from __future__ import annotations

import re
import threading
import time
from collections import deque
from typing import Dict, Optional, Tuple
from urllib.parse import unquote

from backend.logger import logger

# Allowed system well-known paths (Let's Encrypt ACME, Android Asset Links, ARD manifests)
_ALLOWED_DOT_PREFIXES = ("/.well-known/",)

# Sensitive file extensions that must NEVER be served or probed via HTTP
_BLOCKED_EXTENSIONS = (
    ".env",
    ".sql",
    ".sqlite",
    ".sqlite3",
    ".db",
    ".db-wal",
    ".db-shm",
    ".bak",
    ".old",
    ".orig",
    ".swp",
    ".swo",
    ".log",
    ".py",
    ".pyc",
    ".pyo",
    ".sh",
    ".bat",
    ".ps1",
    ".pem",
    ".key",
    ".crt",
    ".jks",
    ".keystore",
    ".pfx",
    ".p12",
    ".php",
    ".phtml",
    ".asp",
    ".aspx",
    ".jsp",
    ".cgi",
    ".pl",
    ".yaml",
    ".yml",
    ".toml",
    ".ini",
    ".conf",
)

# Specific internal filenames bots hunt for
_BLOCKED_FILENAMES = frozenset({
    "serviceaccountkey.json",
    "firebase-key.json",
    "requirements.txt",
    "pyproject.toml",
    "docker-compose.yml",
    "docker-compose.prod.yml",
    "dockerfile",
    "alembic.ini",
    "scheduler.lock",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "vite.config.ts",
    "id_rsa",
    "id_ed25519",
    "authorized_keys",
    "shadow",
    "passwd",
    "composer.json",
    "web.config",
    ".ds_store",
    "server.key",
    "server.pem",
})

# High-confidence automated exploit/CMS scanner paths
_BLOCKED_PATH_PREFIXES = (
    "/wp-admin",
    "/wp-login",
    "/wp-content",
    "/wp-includes",
    "/wordpress",
    "/xmlrpc.php",
    "/phpmyadmin",
    "/pma",
    "/myadmin",
    "/adminer",
    "/cgi-bin",
    "/vendor/phpunit",
    "/eval-stdin.php",
    "/actuator",
    "/solr",
    "/hudson",
    "/jenkins",
    "/server-status",
    "/server-info",
    "/_profiler",
    "/telescope",
    "/shell",
    "/cmd",
    "/boaform",
    "/hnap1",
    "/sdk",
    "/backend/",
    "/data/",
    "/logs/",
    "/scripts/",
    "/nginx/",
    "/deploy/",
)

# Automated vulnerability scanner / exploit bot User-Agent signatures
_SCANNER_UA_RE = re.compile(
    r"(?:sqlmap|nikto|nuclei|masscan|zgrab|nmap|acunetix|nessus|openvas|"
    r"gobuster|dirbuster|feroxbuster|ffuf|wpscan|w3af|havij|skipfish|"
    r"httrack|netsparker|appscan|webinspect|nessus|jaeles|subfinder|amass|"
    r"censysinspect|shodan|libwww-perl|python-urllib|zmeu|morfeus|whatweb)",
    re.IGNORECASE,
)

# Path traversal & null-byte smuggling
_TRAVERSAL_RE = re.compile(r"(?:\.\.[/\\]|[/\\]\.\.(?:[/\\]|$)|%2e%2e|%252e|%00|\x00)", re.IGNORECASE)

# High-confidence query-string SQLi / LFI / XSS attack signatures
_QUERY_ATTACK_RE = re.compile(
    r"(?:/etc/passwd|/proc/self/environ|boot\.ini|"
    r"\bunion\b[\s+]+(?:\ball\b[\s+]+)?\bselect\b|"
    r"\binformation_schema\b|\bxp_cmdshell\b|\bwaitfor[\s+]+delay\b|"
    r"\bbenchmark\s*\(|\bsleep\s*\(\s*\d+\s*\)|"
    r"<\s*script\b|javascript\s*:|onerror\s*=|onload\s*=)",
    re.IGNORECASE,
)

_ALLOWED_METHODS = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"})

# Temporary RAM WAF auto-jail for aggressive external scanners
_WAF_STRIKES: Dict[str, deque] = {}
_WAF_BANS: Dict[str, float] = {}
_WAF_LOCK = threading.Lock()
_WAF_WINDOW_SECONDS = 120.0
_WAF_STRIKE_LIMIT = 5
_WAF_BAN_SECONDS = 900.0  # 15 minutes
_MAX_TRACKED_IPS = 8192


def _decode_twice(val: str) -> str:
    try:
        once = unquote(val)
        return unquote(once)
    except Exception:
        return val


def _is_non_bannable_ip(ip_addr: str) -> bool:
    if not ip_addr:
        return True
    if ip_addr in ("127.0.0.1", "::1", "localhost", "testclient", "testserver", "unknown"):
        return True
    if ip_addr.startswith(("10.", "192.168.")):
        return True
    if ip_addr.startswith("172."):
        parts = ip_addr.split(".")
        if len(parts) >= 2 and parts[1].isdigit() and 16 <= int(parts[1]) <= 31:
            return True
    return False


def _record_waf_strike(client_ip: str, reason: str, path: str) -> None:
    if _is_non_bannable_ip(client_ip):
        logger.warning(f"[EDGE_WAF_BLOCK] ip={client_ip} reason={reason} path={path[:120]}")
        return

    now = time.time()
    with _WAF_LOCK:
        if len(_WAF_STRIKES) > _MAX_TRACKED_IPS:
            cutoff = now - _WAF_WINDOW_SECONDS
            stale = [ip for ip, dq in _WAF_STRIKES.items() if not dq or dq[-1] < cutoff]
            for ip in stale:
                _WAF_STRIKES.pop(ip, None)
            if len(_WAF_STRIKES) > _MAX_TRACKED_IPS:
                _WAF_STRIKES.clear()
        if len(_WAF_BANS) > _MAX_TRACKED_IPS:
            expired = [ip for ip, exp in _WAF_BANS.items() if exp <= now]
            for ip in expired:
                _WAF_BANS.pop(ip, None)

        dq = _WAF_STRIKES.get(client_ip)
        if dq is None:
            dq = deque()
            _WAF_STRIKES[client_ip] = dq
        cutoff = now - _WAF_WINDOW_SECONDS
        while dq and dq[0] < cutoff:
            dq.popleft()
        dq.append(now)

        if len(dq) >= _WAF_STRIKE_LIMIT:
            _WAF_BANS[client_ip] = now + _WAF_BAN_SECONDS
            logger.warning(
                f"[EDGE_WAF_AUTO_BAN] ip={client_ip} strikes={len(dq)} ban_sec={int(_WAF_BAN_SECONDS)} reason={reason}"
            )
            return

    logger.warning(f"[EDGE_WAF_BLOCK] ip={client_ip} strikes={len(dq)}/{_WAF_STRIKE_LIMIT} reason={reason} path={path[:120]}")


def is_ip_waf_banned(client_ip: str) -> bool:
    if _is_non_bannable_ip(client_ip):
        return False
    now = time.time()
    with _WAF_LOCK:
        exp = _WAF_BANS.get(client_ip)
        if exp is None:
            return False
        if now >= exp:
            _WAF_BANS.pop(client_ip, None)
            return False
        return True


def reset_waf_state() -> None:
    """Clears in-memory WAF strike/ban tables (used by automated test suites)."""
    with _WAF_LOCK:
        _WAF_STRIKES.clear()
        _WAF_BANS.clear()


def evaluate_edge_waf(
    method: str,
    raw_path: str,
    query_string: str,
    headers: Dict[str, str],
    client_ip: str,
) -> Optional[Tuple[int, str]]:
    """
    Evaluates an incoming HTTP request against firewall rules.
    Returns `(status_code, reason)` if blocked, or `None` if allowed.
    """
    if is_ip_waf_banned(client_ip):
        return (403, "EDGE_WAF_IP_TEMP_BANNED")

    if method and method.upper() not in _ALLOWED_METHODS:
        _record_waf_strike(client_ip, "INVALID_HTTP_METHOD", raw_path)
        return (405, f"Method '{method}' not allowed by Edge WAF.")

    user_agent = headers.get("user-agent", "")
    if user_agent and _SCANNER_UA_RE.search(user_agent):
        _record_waf_strike(client_ip, "SCANNER_BOT_UA", raw_path)
        return (403, "Automated security scanner / bot User-Agent blocked.")

    decoded_path = _decode_twice(raw_path or "/").replace("\\", "/")
    path_lower = decoded_path.lower()

    # Path traversal / null-byte probe anywhere in raw or decoded path
    if _TRAVERSAL_RE.search(raw_path or "") or _TRAVERSAL_RE.search(decoded_path):
        _record_waf_strike(client_ip, "PATH_TRAVERSAL", raw_path)
        return (403, "Path traversal sequence blocked.")

    # Hidden dotfiles/dot-directories (e.g. /.env, /.git/config, /.aws/credentials) except /.well-known/
    if "/." in path_lower and not any(path_lower.startswith(p) for p in _ALLOWED_DOT_PREFIXES):
        _record_waf_strike(client_ip, "HIDDEN_DOTFILE_PROBE", raw_path)
        return (403, "Access to hidden dotfiles and configuration paths is forbidden.")

    # Exact internal paths & exploit CMS directories
    if any(path_lower == p.rstrip("/") or path_lower.startswith(p) for p in _BLOCKED_PATH_PREFIXES):
        # Allow legitimate SPA frontend route `/backend/...` only if never used; `/backend` is server code dir
        _record_waf_strike(client_ip, "RESTRICTED_PATH_PROBE", raw_path)
        return (403, "Access to restricted path is forbidden by Edge WAF.")

    # Sensitive file extensions or internal secret/config filenames
    basename = path_lower.rsplit("/", 1)[-1]
    if basename in _BLOCKED_FILENAMES or any(path_lower.endswith(ext) for ext in _BLOCKED_EXTENSIONS):
        _record_waf_strike(client_ip, "SENSITIVE_FILE_PROBE", raw_path)
        return (403, "Direct access to server configuration, source, or database files is forbidden.")

    # Inspect query string for SQLi / LFI / XSS attack probes
    if query_string:
        decoded_qs = _decode_twice(query_string)
        if _TRAVERSAL_RE.search(query_string) or _TRAVERSAL_RE.search(decoded_qs):
            _record_waf_strike(client_ip, "QUERY_TRAVERSAL", f"{raw_path}?{query_string[:80]}")
            return (403, "Malicious traversal sequence in query parameters blocked.")
        if _QUERY_ATTACK_RE.search(decoded_qs):
            _record_waf_strike(client_ip, "QUERY_INJECTION_PROBE", f"{raw_path}?{query_string[:80]}")
            return (403, "Suspicious injection payload blocked by Edge WAF.")

    return None
