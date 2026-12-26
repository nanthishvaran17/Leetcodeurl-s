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

# Automated vulnerability scanner, exploit tool, & unwanted scraper/bot User-Agent signatures
_SCANNER_UA_RE = re.compile(
    r"(?:sqlmap|nikto|nuclei|masscan|zgrab|nmap|acunetix|nessus|openvas|"
    r"gobuster|dirbuster|feroxbuster|ffuf|wpscan|w3af|havij|skipfish|"
    r"httrack|netsparker|appscan|webinspect|jaeles|subfinder|amass|"
    r"censysinspect|shodan|libwww-perl|python-urllib|zmeu|morfeus|whatweb|"
    r"hydra|medusa|patator|commix|xsstrike|arachni|scrapy|"
    r"bytespider|gptbot|ccbot|claudebot|anthropic-ai|oai-searchbot|"
    r"google-extended|perplexitybot|ahrefsbot|semrushbot|mj12bot|"
    r"dotbot|petalbot|dataforseobot|blexbot|sogou|yandexbot)",
    re.IGNORECASE,
)

# Path traversal & null-byte smuggling
_TRAVERSAL_RE = re.compile(r"(?:\.\.[/\\]|[/\\]\.\.(?:[/\\]|$)|%2e%2e|%252e|%00|\x00)", re.IGNORECASE)

# High-confidence query-string SQLi / LFI / XSS / Log4Shell / SSTI attack signatures
_QUERY_ATTACK_RE = re.compile(
    r"(?:/etc/passwd|/proc/self/environ|boot\.ini|\$\{jndi:|"
    r"\bunion\b[\s+]+(?:\ball\b[\s+]+)?\bselect\b|"
    r"\binformation_schema\b|\bxp_cmdshell\b|\bwaitfor[\s+]+delay\b|"
    r"\bbenchmark\s*\(|\bsleep\s*\(\s*\d+\s*\)|"
    r"<\s*script\b|javascript\s*:|onerror\s*=|onload\s*=)",
    re.IGNORECASE,
)

_LOG4SHELL_HEADER_RE = re.compile(r"\$\{jndi:", re.IGNORECASE)

_ALLOWED_METHODS = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"})

# Temporary RAM WAF auto-jail & live block counters for aggressive external scanners/bots
_WAF_STRIKES: Dict[str, deque] = {}
_WAF_BANS: Dict[str, Tuple[float, str]] = {}
_WAF_STATS: Dict[str, int] = {"total_blocked": 0, "bots_blocked": 0, "auto_bans": 0}
_WAF_RECENT_EVENTS: deque = deque(maxlen=50)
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


def _record_waf_strike(client_ip: str, reason: str, path: str, user_agent: str = "") -> None:
    auto_banned_strikes = 0
    with _WAF_LOCK:
        _WAF_STATS["total_blocked"] += 1
        if reason == "SCANNER_BOT_UA":
            _WAF_STATS["bots_blocked"] += 1
        _WAF_RECENT_EVENTS.appendleft({
            "ts": int(time.time()),
            "ip": client_ip,
            "reason": reason,
            "path": (path or "/")[:120],
            "ua": (user_agent or "")[:120],
        })

        if _is_non_bannable_ip(client_ip):
            logger.warning(f"[EDGE_WAF_BLOCK] ip={client_ip} reason={reason} path={path[:120]}")
            return

        now = time.time()
        if len(_WAF_STRIKES) > _MAX_TRACKED_IPS:
            cutoff = now - _WAF_WINDOW_SECONDS
            stale = [ip for ip, dq in _WAF_STRIKES.items() if not dq or dq[-1] < cutoff]
            for ip in stale:
                _WAF_STRIKES.pop(ip, None)
            if len(_WAF_STRIKES) > _MAX_TRACKED_IPS:
                _WAF_STRIKES.clear()
        if len(_WAF_BANS) > _MAX_TRACKED_IPS:
            expired = [ip for ip, (exp, _) in _WAF_BANS.items() if exp <= now]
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
            _WAF_BANS[client_ip] = (now + _WAF_BAN_SECONDS, reason)
            _WAF_STATS["auto_bans"] += 1
            auto_banned_strikes = len(dq)

    if auto_banned_strikes:
        logger.warning(
            f"[EDGE_WAF_AUTO_BAN] ip={client_ip} strikes={auto_banned_strikes} ban_sec={int(_WAF_BAN_SECONDS)} reason={reason}"
        )
        try:
            from backend.security import send_waf_ban_admin_alert
            send_waf_ban_admin_alert(
                client_ip=client_ip,
                reason=reason,
                strikes=auto_banned_strikes,
                ban_minutes=max(1, int(_WAF_BAN_SECONDS // 60)),
                path=path,
                user_agent=user_agent,
            )
        except Exception:
            pass
        return

    logger.warning(f"[EDGE_WAF_BLOCK] ip={client_ip} reason={reason} path={path[:120]}")


def is_ip_waf_banned(client_ip: str) -> bool:
    if _is_non_bannable_ip(client_ip):
        return False
    now = time.time()
    with _WAF_LOCK:
        entry = _WAF_BANS.get(client_ip)
        if entry is None:
            return False
        exp, _ = entry
        if now >= exp:
            _WAF_BANS.pop(client_ip, None)
            return False
        return True


def ban_ip_manual(ip_addr: str, minutes: int = 60, reason: str = "MANUAL_ADMIN_BAN") -> bool:
    """Manually bans a public IP address at the Edge WAF for `minutes`."""
    clean_ip = (ip_addr or "").strip()
    if not clean_ip or _is_non_bannable_ip(clean_ip):
        return False
    with _WAF_LOCK:
        _WAF_BANS[clean_ip] = (time.time() + max(1, minutes) * 60, reason[:80])
    logger.warning(f"[EDGE_WAF_MANUAL_BAN] ip={clean_ip} minutes={minutes} reason={reason}")
    return True


def unban_ip_manual(ip_addr: str) -> bool:
    """Removes an IP address from the Edge WAF ban & strike tables."""
    clean_ip = (ip_addr or "").strip()
    with _WAF_LOCK:
        existed = (clean_ip in _WAF_BANS) or (clean_ip in _WAF_STRIKES)
        _WAF_BANS.pop(clean_ip, None)
        _WAF_STRIKES.pop(clean_ip, None)
    return existed


def get_waf_status() -> Dict[str, object]:
    """Returns live firewall stats, active banned IPs, and recent blocked bot/probe events."""
    now = time.time()
    with _WAF_LOCK:
        active_bans = []
        for ip, (exp, rsn) in list(_WAF_BANS.items()):
            if exp <= now:
                _WAF_BANS.pop(ip, None)
                continue
            active_bans.append({
                "ip": ip,
                "reason": rsn,
                "remaining_seconds": int(exp - now),
            })
        return {
            "waf_active": True,
            "stats": dict(_WAF_STATS),
            "active_waf_bans": active_bans,
            "recent_blocked_events": list(_WAF_RECENT_EVENTS)[:25],
        }


def reset_waf_state() -> None:
    """Clears in-memory WAF strike/ban tables (used by automated test suites)."""
    with _WAF_LOCK:
        _WAF_STRIKES.clear()
        _WAF_BANS.clear()
        _WAF_RECENT_EVENTS.clear()
        _WAF_STATS["total_blocked"] = 0
        _WAF_STATS["bots_blocked"] = 0
        _WAF_STATS["auto_bans"] = 0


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
        with _WAF_LOCK:
            _WAF_STATS["total_blocked"] += 1
        return (403, "EDGE_WAF_IP_TEMP_BANNED")

    if method and method.upper() not in _ALLOWED_METHODS:
        _record_waf_strike(client_ip, "INVALID_HTTP_METHOD", raw_path)
        return (405, f"Method '{method}' not allowed by Edge WAF.")

    user_agent = headers.get("user-agent", "")
    if user_agent:
        if _LOG4SHELL_HEADER_RE.search(user_agent) or _LOG4SHELL_HEADER_RE.search(headers.get("referer", "")):
            _record_waf_strike(client_ip, "LOG4SHELL_HEADER_PROBE", raw_path, user_agent)
            return (403, "Malicious JNDI header payload blocked by Edge WAF.")
        if _SCANNER_UA_RE.search(user_agent):
            _record_waf_strike(client_ip, "SCANNER_BOT_UA", raw_path, user_agent)
            return (403, "Automated security scanner / unwanted bot User-Agent blocked.")

    decoded_path = _decode_twice(raw_path or "/").replace("\\", "/")
    path_lower = decoded_path.lower()

    # Path traversal / null-byte probe anywhere in raw or decoded path
    if _TRAVERSAL_RE.search(raw_path or "") or _TRAVERSAL_RE.search(decoded_path):
        _record_waf_strike(client_ip, "PATH_TRAVERSAL", raw_path, user_agent)
        return (403, "Path traversal sequence blocked.")

    # Hidden dotfiles/dot-directories (e.g. /.env, /.git/config, /.aws/credentials) except /.well-known/
    if "/." in path_lower and not any(path_lower.startswith(p) for p in _ALLOWED_DOT_PREFIXES):
        _record_waf_strike(client_ip, "HIDDEN_DOTFILE_PROBE", raw_path, user_agent)
        return (403, "Access to hidden dotfiles and configuration paths is forbidden.")

    # Exact internal paths & exploit CMS directories
    if any(path_lower == p.rstrip("/") or path_lower.startswith(p) for p in _BLOCKED_PATH_PREFIXES):
        _record_waf_strike(client_ip, "RESTRICTED_PATH_PROBE", raw_path, user_agent)
        return (403, "Access to restricted path is forbidden by Edge WAF.")

    # Sensitive file extensions or internal secret/config filenames
    basename = path_lower.rsplit("/", 1)[-1]
    if basename in _BLOCKED_FILENAMES or any(path_lower.endswith(ext) for ext in _BLOCKED_EXTENSIONS):
        _record_waf_strike(client_ip, "SENSITIVE_FILE_PROBE", raw_path, user_agent)
        return (403, "Direct access to server configuration, source, or database files is forbidden.")

    # Inspect query string for SQLi / LFI / XSS / Log4Shell attack probes
    if query_string:
        decoded_qs = _decode_twice(query_string)
        if _TRAVERSAL_RE.search(query_string) or _TRAVERSAL_RE.search(decoded_qs):
            _record_waf_strike(client_ip, "QUERY_TRAVERSAL", f"{raw_path}?{query_string[:80]}", user_agent)
            return (403, "Malicious traversal sequence in query parameters blocked.")
        if _QUERY_ATTACK_RE.search(decoded_qs):
            _record_waf_strike(client_ip, "QUERY_INJECTION_PROBE", f"{raw_path}?{query_string[:80]}", user_agent)
            return (403, "Suspicious injection payload blocked by Edge WAF.")

    return None
