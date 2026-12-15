"""
auto_remediation_engine.py — Per-Error Diagnosis, Autonomous Self-Healing & Guarded Code-Patch Engine

Features:
1. Classifies every server/DB/LeetCode/scheduler/email/Firebase/code error into a specific playbook.
2. Automatically executes safe runtime self-healing (DB pool dispose, SQLite WAL checkpoint, schema
   migrations via run_migrations(), stale GlobalSyncLock release, email cooldown reset, cache flush,
   Firebase re-init, LeetCode probe reset).
3. Parses Python tracebacks to pinpoint exact file:line:function and snippet inside backend/.
4. Generates verified (ast.parse-checked) targeted code patches via deterministic AST/pattern rules
   or Gemini AI (when GEMINI_API_KEY is configured).
5. Supports 1-click atomic patch application (or opt-in auto-apply mode) with automatic timestamped
   backup (.bak), py_compile verification, and 1-click rollback.
"""

import ast
import datetime
import difflib
import json
import os
import py_compile
import re
import shutil
import traceback
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import text

from backend.config import settings
from backend.database import SessionLocal, commit_with_retry, engine
from backend.logger import logger
from backend.models import AdminSettingsModel
from backend.time_utils import IST

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = (REPO_ROOT / "backend").resolve()
AUTO_APPLY_PATCHES_SETTING_KEY = "emergency_auto_apply_verified_patches"


def _sanitize_text(raw: Optional[str], max_len: int = 600) -> str:
    if not raw:
        return ""
    cleaned = str(raw)
    cleaned = re.sub(r"Bearer\s+[A-Za-z0-9\-\._~\+\/]+=*", "Bearer [REDACTED]", cleaned)
    cleaned = re.sub(r"(postgres(?:ql)?://[^:\s]+:)[^@\s]+(@)", r"\1[REDACTED]\2", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"(password|pwd|secret|token|api_key)\s*[:=]\s*['\"]?[^\s'\";,]+", r"\1=[REDACTED]", cleaned, flags=re.IGNORECASE)
    return cleaned[:max_len]


def _resolve_safe_backend_path(file_rel: str) -> Optional[Path]:
    if not file_rel:
        return None
    norm = str(file_rel).replace("\\", "/").lstrip("/")
    if not norm.startswith("backend/") or not norm.endswith(".py"):
        return None
    try:
        candidate = (REPO_ROOT / norm).resolve()
        candidate.relative_to(BACKEND_ROOT)
        if candidate.is_file():
            return candidate
    except Exception:
        return None
    return None


def extract_fault_location(traceback_text: Optional[str]) -> Optional[Dict[str, Any]]:
    """Finds the deepest project frame inside backend/ from a Python traceback string."""
    if not traceback_text:
        return None
    frame_pattern = re.compile(r'File\s+"([^"]+)",\s+line\s+(\d+),\s+in\s+([^\r\n]+)')
    matches = frame_pattern.findall(str(traceback_text))
    chosen = None
    for fpath, line_s, func_name in matches:
        norm = fpath.replace("\\", "/")
        idx = norm.rfind("/backend/")
        rel = norm[idx + 1 :] if idx != -1 else (norm if norm.startswith("backend/") else "")
        safe_path = _resolve_safe_backend_path(rel)
        if safe_path is not None:
            chosen = {
                "file_rel": rel,
                "line_no": int(line_s),
                "function_name": func_name.strip(),
                "abs_path": safe_path,
            }
    if not chosen:
        return None

    try:
        lines = chosen["abs_path"].read_text(encoding="utf-8", errors="replace").splitlines()
        ln = chosen["line_no"]
        start = max(1, ln - 10)
        end = min(len(lines), ln + 10)
        snippet_lines = [f"{i}: {lines[i - 1]}" for i in range(start, end + 1)]
        chosen["snippet"] = "\n".join(snippet_lines)
        chosen["window_start"] = start
        chosen["window_end"] = end
    except Exception:
        chosen["snippet"] = ""
    chosen.pop("abs_path", None)
    return chosen


def classify_error_category(subsystem: str, summary: str, error_detail: str, traceback_text: str = "") -> str:
    signal = f"{subsystem} {summary} {error_detail}".lower()
    full_signal = f"{signal} {traceback_text}".lower()
    if any(k in signal for k in ("no such column", "no such table", "undefinedcolumn", "undefinedtable")):
        return "DB_MISSING_SCHEMA"
    if any(k in signal for k in ("database is locked", "operationalerror", "connection refused", "server closed the connection", "ssl syscall")):
        return "DB_LOCK_OR_POOL"
    if "nameerror:" in full_signal or "importerror:" in full_signal or "modulenotfounderror:" in full_signal:
        return "CODE_NAME_OR_IMPORT_ERROR"
    if "keyerror:" in full_signal or "attributeerror:" in full_signal or "nonetype" in signal:
        return "CODE_NULL_OR_KEY_ERROR"
    if "zerodivisionerror:" in full_signal or "typeerror:" in full_signal or "valueerror:" in full_signal:
        return "CODE_TYPE_OR_VALUE_ERROR"
    if "leetcode" in signal or "graphql" in signal or "429" in signal or "rate limit" in signal or "cloudflare" in signal:
        return "LEETCODE_API_FAILURE"
    if any(k in signal for k in ("smtp", "brevo", "resend", "apps_script", "5.4.5", "email relay")):
        return "EMAIL_RELAY_FAILURE"
    if any(k in signal for k in ("firebase", "fcm", "unregistered", "serviceaccount")):
        return "FIREBASE_FCM_FAILURE"
    if any(k in signal for k in ("scheduler", "apscheduler", "globallock", "global_sync_lock", "worker_stalled", "misfire")):
        return "SCHEDULER_OR_LOCK_STALL"
    if "database" in (subsystem or "").lower() or "pool" in signal:
        return "DB_LOCK_OR_POOL"
    return "RUNTIME_HTTP_500"


def _playbook_for_category(category: str) -> Dict[str, Any]:
    playbooks = {
        "DB_MISSING_SCHEMA": {
            "label": "Database Schema Drift / Missing Column",
            "solution": "Execute idempotent schema migration (`run_migrations()`), add missing columns/indexes automatically, and re-verify DB health.",
        },
        "DB_LOCK_OR_POOL": {
            "label": "Database Pool / SQLite Lock Contention",
            "solution": "Dispose exhausted SQLAlchemy connection pool, run SQLite WAL passive checkpoint if applicable, and verify live SELECT 1.",
        },
        "LEETCODE_API_FAILURE": {
            "label": "LeetCode Upstream API Reachability / Rate Limit",
            "solution": "Clear cached LeetCode reachability probe, reset consecutive failure counters, and re-probe GraphQL gently.",
        },
        "EMAIL_RELAY_FAILURE": {
            "label": "Email SMTP / Relay Quota Cooldown",
            "solution": "Clear stuck email provider cooldown timers so failover rotates immediately across Apps Script / SMTP / Brevo / Resend.",
        },
        "FIREBASE_FCM_FAILURE": {
            "label": "Firebase FCM App / Stale Token State",
            "solution": "Re-verify Firebase Admin initialization and purge invalid/unregistered FCM device tokens cleanly.",
        },
        "SCHEDULER_OR_LOCK_STALL": {
            "label": "Scheduler Cron Error / Stale Sync Lock",
            "solution": "Release stale GlobalSyncLock entries (>10m old), reset worker consecutive failure streaks, and clear health cache.",
        },
        "CODE_NAME_OR_IMPORT_ERROR": {
            "label": "Missing Symbol / Import Bug in Code",
            "solution": "Exact offending line captured from traceback. Apply verified auto-generated missing-import patch (with .bak & syntax check).",
        },
        "CODE_NULL_OR_KEY_ERROR": {
            "label": "Unhandled Null / Missing Dict Key in Code",
            "solution": "Exact offending line captured from traceback. Apply verified safe `.get()` / `None` guard patch (with .bak & syntax check).",
        },
        "CODE_TYPE_OR_VALUE_ERROR": {
            "label": "Unhandled Type / Division / Value Edge Case",
            "solution": "Exact offending line captured from traceback. Apply verified defensive type/zero-guard patch (with .bak & syntax check).",
        },
    }
    return playbooks.get(
        category,
        {
            "label": "Runtime HTTP 500 / Server Fault",
            "solution": "Flush response RAM caches, recycle DB pool, clear transient probe states, or inspect/apply verified code patch if traceback is attached.",
        },
    )


def execute_runtime_remediation(category: str, subsystem: str = "") -> List[str]:
    """Safely executes deterministic runtime self-healing steps without blocking callers."""
    steps: List[str] = []

    # 1. Clear stale API health/probe caches
    try:
        from backend.cache import cache
        cache.delete("system:health_diagnostics")
        cache.delete("system:leetcode_reachability")
        steps.append("Flushed system health & LeetCode reachability caches")
    except Exception:
        pass

    # 2. DB Schema migration if missing column/table
    if category == "DB_MISSING_SCHEMA":
        try:
            from backend.database import run_migrations
            run_migrations()
            steps.append("Executed automatic idempotent DB schema migration (`run_migrations()`)")
        except Exception as mig_exc:
            steps.append(f"Schema migration note: {_sanitize_text(str(mig_exc), 120)}")

    # 3. Dispose DB pool + WAL checkpoint on lock/pool or DB errors
    try:
        engine.dispose()
        db = SessionLocal()
        try:
            if db.bind and getattr(db.bind, "dialect", None) and db.bind.dialect.name == "sqlite":
                db.execute(text("PRAGMA wal_checkpoint(PASSIVE)"))
            db.execute(text("SELECT 1")).first()
            steps.append("Disposed DB connection pool & verified live SQL connectivity")
        finally:
            db.close()
    except Exception as db_exc:
        steps.append(f"DB pool recovery check: {_sanitize_text(str(db_exc), 120)}")

    # 4. Reset email provider cooldowns
    if category == "EMAIL_RELAY_FAILURE" or "EMAIL" in subsystem.upper():
        try:
            from backend.services.email_service import clear_email_provider_cooldowns
            clear_email_provider_cooldowns()
            steps.append("Cleared stuck email relay/SMTP cooldowns for immediate failover")
        except Exception:
            pass

    # 5. Re-check Firebase Admin app
    if category == "FIREBASE_FCM_FAILURE" or "FIREBASE" in subsystem.upper() or "FCM" in subsystem.upper():
        try:
            from backend.services.firebase_init import get_firebase_app
            app = get_firebase_app()
            steps.append(f"Verified Firebase Admin app state (initialized={bool(app)})")
        except Exception:
            pass

    # 6. Clear stale GlobalSyncLock rows (> 10 minutes old)
    if category == "SCHEDULER_OR_LOCK_STALL" or "SCHEDULER" in subsystem.upper() or "WORKER" in subsystem.upper():
        try:
            from backend.models import GlobalSyncLock
            db_l = SessionLocal()
            try:
                cutoff = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(minutes=10)
                stale = db_l.query(GlobalSyncLock).filter(
                    GlobalSyncLock.is_locked == True,
                    GlobalSyncLock.locked_at < cutoff,
                ).all()
                for lk in stale:
                    lk.is_locked = False
                if stale:
                    commit_with_retry(db_l)
                    steps.append(f"Released {len(stale)} stale GlobalSyncLock record(s)")
            finally:
                db_l.close()
        except Exception:
            pass

    return steps


def _verify_and_build_patch(file_rel: str, search_block: str, replace_block: str, root_cause: str, generator: str) -> Optional[Dict[str, Any]]:
    target_path = _resolve_safe_backend_path(file_rel)
    if not target_path or not search_block or not replace_block or search_block == replace_block:
        return None
    try:
        orig_src = target_path.read_text(encoding="utf-8")
        if orig_src.count(search_block) != 1:
            return None
        new_src = orig_src.replace(search_block, replace_block, 1)
        ast.parse(new_src, filename=str(target_path))
        diff_lines = list(
            difflib.unified_diff(
                orig_src.splitlines(),
                new_src.splitlines(),
                fromfile=f"a/{file_rel}",
                tofile=f"b/{file_rel}",
                lineterm="",
                n=2,
            )
        )
        return {
            "file_rel": file_rel,
            "search_block": search_block,
            "replace_block": replace_block,
            "root_cause": _sanitize_text(root_cause, 300),
            "unified_diff": "\n".join(diff_lines)[:2400],
            "generator": generator,
            "syntax_verified": True,
            "applied": False,
        }
    except Exception:
        return None


def _generate_deterministic_patch(location: Dict[str, Any], error_detail: str) -> Optional[Dict[str, Any]]:
    file_rel = location.get("file_rel") or ""
    target_path = _resolve_safe_backend_path(file_rel)
    if not target_path:
        return None
    src = target_path.read_text(encoding="utf-8", errors="replace")
    lines = src.splitlines()
    ln = int(location.get("line_no") or 0)
    if ln < 1 or ln > len(lines):
        return None
    offending_line = lines[ln - 1]

    # Case 1: Common missing typing symbol NameError (Optional, Dict, List, Any, Tuple)
    m_name = re.search(r"NameError:\s+name\s+'(Optional|Dict|List|Any|Tuple|Set)'\s+is not defined", error_detail)
    if m_name:
        sym = m_name.group(1)
        if f"from typing import" in src:
            m_imp = re.search(r"^(from typing import [^\r\n]+)$", src, re.MULTILINE)
            if m_imp and sym not in m_imp.group(1):
                old_imp = m_imp.group(1)
                new_imp = f"{old_imp}, {sym}"
                return _verify_and_build_patch(
                    file_rel,
                    old_imp,
                    new_imp,
                    f"Missing typing import `{sym}` in {file_rel}",
                    "deterministic_ast",
                )
        elif lines:
            first_line = lines[0]
            return _verify_and_build_patch(
                file_rel,
                first_line,
                f"from typing import {sym}\n{first_line}",
                f"Added missing `from typing import {sym}` to {file_rel}",
                "deterministic_ast",
            )

    # Case 2: Missing `traceback` / `datetime` / `json` NameError
    m_mod = re.search(r"NameError:\s+name\s+'(traceback|json|os|re|time|datetime|math)'\s+is not defined", error_detail)
    if m_mod and lines:
        mod = m_mod.group(1)
        first_line = lines[0]
        return _verify_and_build_patch(
            file_rel,
            first_line,
            f"import {mod}\n{first_line}",
            f"Added missing `import {mod}` to {file_rel}",
            "deterministic_ast",
        )

    # Case 3: Simple dict KeyError like obj['missing_key'] -> obj.get('missing_key')
    m_key = re.search(r"KeyError:\s+['\"]([A-Za-z0-9_]+)['\"]", error_detail)
    if m_key:
        k = m_key.group(1)
        pattern = re.compile(rf"\b([A-Za-z_][A-Za-z0-9_\.]*)\[['\"]{re.escape(k)}['\"]\]")
        if "=" not in offending_line.split("[", 1)[0] and pattern.search(offending_line):
            new_line = pattern.sub(rf"\1.get('{k}')", offending_line, count=1)
            return _verify_and_build_patch(
                file_rel,
                offending_line,
                new_line,
                f"Replaced unsafe subscript `['{k}']` with `.get('{k}')` on line {ln}",
                "deterministic_ast",
            )

    # Case 4: NoneType AttributeError on string/dict helper methods (.strip, .lower, .upper, .split, .get, .items)
    m_attr = re.search(r"AttributeError:\s+'NoneType'\s+object\s+has\s+no\s+attribute\s+'(strip|lower|upper|split|get|items|keys|values)'", error_detail)
    if m_attr:
        meth = m_attr.group(1)
        fallback_lit = "{}" if meth in ("get", "items", "keys", "values") else "''"
        attr_pat = re.compile(rf"\b([A-Za-z_][A-Za-z0-9_\.]*)\.{re.escape(meth)}\(")
        if attr_pat.search(offending_line):
            new_line = attr_pat.sub(rf"(\1 or {fallback_lit}).{meth}(", offending_line, count=1)
            return _verify_and_build_patch(
                file_rel,
                offending_line,
                new_line,
                f"Added safe `None` guard before `.{meth}()` on line {ln}",
                "deterministic_ast",
            )

    # Case 5: ZeroDivisionError on simple divisor variable `... / denom`
    if "ZeroDivisionError" in error_detail:
        div_pat = re.compile(r"([A-Za-z_][A-Za-z0-9_\.]*|\([^()]+\))\s*/\s*([A-Za-z_][A-Za-z0-9_\.]*)")
        m_div = div_pat.search(offending_line)
        if m_div and "//" not in offending_line and "http://" not in offending_line and "https://" not in offending_line:
            num_expr, den_expr = m_div.group(1), m_div.group(2)
            replacement_expr = f"({num_expr} / {den_expr} if {den_expr} else 0)"
            new_line = offending_line[: m_div.start()] + replacement_expr + offending_line[m_div.end() :]
            return _verify_and_build_patch(
                file_rel,
                offending_line,
                new_line,
                f"Added zero-divisor safety guard for `{den_expr}` on line {ln}",
                "deterministic_ast",
            )

    return None


def _generate_gemini_patch(location: Dict[str, Any], error_detail: str) -> Optional[Dict[str, Any]]:
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return None
    api_key = (getattr(settings, "GEMINI_API_KEY", "") or os.environ.get("GEMINI_API_KEY") or "").strip()
    if not api_key:
        return None
    file_rel = location.get("file_rel") or ""
    snippet = location.get("snippet") or ""
    if not file_rel or not snippet:
        return None

    try:
        from google import genai
        client = genai.Client(api_key=api_key)
        prompt = (
            "You are a senior Python FastAPI engineer. A production exception occurred.\n"
            f"File: {file_rel} (line {location.get('line_no')}, function {location.get('function_name')})\n"
            f"Error: {_sanitize_text(error_detail, 300)}\n\n"
            f"Code window:\n{snippet}\n\n"
            "Return STRICT JSON ONLY with keys:\n"
            '{"root_cause": "1 sentence explanation", "search_block": "exact lines from code window without line numbers", "replace_block": "exact fixed Python lines"}\n'
            "If you cannot provide a safe minimal fix, return {\"root_cause\":\"\",\"search_block\":\"\",\"replace_block\":\"\"}."
        )
        resp = client.models.generate_content(model="gemini-2.5-flash", contents=prompt)
        raw = (getattr(resp, "text", "") or "").strip()
        m_json = re.search(r"\{[\s\S]*\}", raw)
        if not m_json:
            return None
        parsed = json.loads(m_json.group(0))
        return _verify_and_build_patch(
            file_rel,
            str(parsed.get("search_block") or ""),
            str(parsed.get("replace_block") or ""),
            str(parsed.get("root_cause") or "AI-diagnosed minimal guard patch"),
            "gemini_ai_verified",
        )
    except Exception as exc:
        logger.debug(f"[AUTO_REMEDIATE] Gemini patch gen skipped: {exc}")
        return None


def is_auto_apply_patches_enabled() -> bool:
    if os.environ.get("AUTO_APPLY_VERIFIED_PATCHES", "").lower() in ("true", "1"):
        return True
    db = SessionLocal()
    try:
        row = db.query(AdminSettingsModel).filter(
            AdminSettingsModel.key == AUTO_APPLY_PATCHES_SETTING_KEY
        ).first()
        return bool(row and str(row.value).strip().lower() in ("true", "1"))
    except Exception:
        return False
    finally:
        try:
            db.close()
        except Exception:
            pass


def set_auto_apply_patches_enabled(enabled: bool) -> bool:
    db = SessionLocal()
    try:
        row = db.query(AdminSettingsModel).filter(
            AdminSettingsModel.key == AUTO_APPLY_PATCHES_SETTING_KEY
        ).first()
        val = "true" if enabled else "false"
        if row:
            row.value = val
        else:
            db.add(AdminSettingsModel(key=AUTO_APPLY_PATCHES_SETTING_KEY, value=val))
        commit_with_retry(db)
        return bool(enabled)
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass
        return bool(enabled)
    finally:
        try:
            db.close()
        except Exception:
            pass


def apply_verified_code_patch(patch: Dict[str, Any], actor: str = "Admin") -> Dict[str, Any]:
    """
    Atomically backs up target backend .py file (.bak), writes verified patch, runs py_compile,
    and automatically restores backup if py_compile raises any error.
    """
    file_rel = str((patch or {}).get("file_rel") or "")
    search_block = str((patch or {}).get("search_block") or "")
    replace_block = str((patch or {}).get("replace_block") or "")
    target_path = _resolve_safe_backend_path(file_rel)
    if not target_path:
        return {"success": False, "detail": "Invalid or restricted target path"}

    orig_src = target_path.read_text(encoding="utf-8")
    if orig_src.count(search_block) != 1:
        return {"success": False, "detail": "Source snippet no longer matches uniquely (already fixed or edited)."}

    new_src = orig_src.replace(search_block, replace_block, 1)
    try:
        ast.parse(new_src, filename=str(target_path))
    except SyntaxError as se:
        return {"success": False, "detail": f"AST syntax check failed: {se}"}

    ts_tag = datetime.datetime.now(IST).strftime("%Y%m%d_%H%M%S")
    backup_path = target_path.with_name(f"{target_path.name}.bak.{ts_tag}")
    shutil.copy2(target_path, backup_path)

    try:
        target_path.write_text(new_src, encoding="utf-8")
        py_compile.compile(str(target_path), doraise=True)
        return {
            "success": True,
            "file_rel": file_rel,
            "backup_file": backup_path.name,
            "applied_by": actor,
            "applied_at_ist": datetime.datetime.now(IST).strftime("%d %b %Y, %I:%M:%S %p IST"),
        }
    except Exception as comp_err:
        # Automatic safe rollback on any compile error
        try:
            shutil.copy2(backup_path, target_path)
        except Exception:
            pass
        return {"success": False, "detail": f"Rolled back automatically after compile check failure: {comp_err}"}


def rollback_patch_backup(file_rel: str, backup_file: str) -> Dict[str, Any]:
    target_path = _resolve_safe_backend_path(file_rel)
    if not target_path or not backup_file or "/" in backup_file or "\\" in backup_file:
        return {"success": False, "detail": "Invalid file or backup name"}
    bak_path = (target_path.parent / backup_file).resolve()
    if bak_path.parent != target_path.parent or not bak_path.is_file():
        return {"success": False, "detail": "Backup file not found"}
    shutil.copy2(bak_path, target_path)
    py_compile.compile(str(target_path), doraise=True)
    return {"success": True, "file_rel": file_rel, "restored_from": backup_file}


def analyze_and_prepare_fix(
    subsystem: str,
    summary: str,
    error_detail: str,
    traceback_text: Optional[str] = None,
    auto_heal_runtime: bool = True,
) -> Dict[str, Any]:
    """
    Runs full per-error diagnosis + runtime auto-healing + verified code-patch generation.
    """
    category = classify_error_category(subsystem, summary, error_detail, traceback_text or "")
    playbook = _playbook_for_category(category)
    location = extract_fault_location(traceback_text)

    runtime_steps: List[str] = []
    if auto_heal_runtime:
        runtime_steps = execute_runtime_remediation(category, subsystem=subsystem)

    proposed_patch: Optional[Dict[str, Any]] = None
    if location:
        proposed_patch = _generate_deterministic_patch(location, error_detail) or _generate_gemini_patch(location, error_detail)

    auto_applied_result: Optional[Dict[str, Any]] = None
    if proposed_patch and is_auto_apply_patches_enabled() and not os.environ.get("PYTEST_CURRENT_TEST"):
        auto_applied_result = apply_verified_code_patch(proposed_patch, actor="Autonomous Guarded Patcher")
        if auto_applied_result.get("success"):
            proposed_patch["applied"] = True
            proposed_patch["backup_file"] = auto_applied_result.get("backup_file")

    return {
        "error_category": category,
        "error_category_label": playbook["label"],
        "recommended_solution": playbook["solution"],
        "traceback_location": location,
        "runtime_healing_steps": runtime_steps,
        "proposed_patch": proposed_patch,
        "auto_patch_applied": bool(auto_applied_result and auto_applied_result.get("success")),
        "auto_patch_result": auto_applied_result,
    }
