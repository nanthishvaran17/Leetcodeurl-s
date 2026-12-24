"""
Centralized Role-Based Page & Feature Access Registry.
Allows Administrators to control which pages and modules open for each institutional role
and stores overrides safely in AdminSettingsModel.
"""

from __future__ import annotations

import copy
import json
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

from backend.logger import logger

ROLE_ACCESS_SETTINGS_KEY = "ROLE_PAGE_ACCESS_MATRIX"
ROLE_ACCESS_SEEDED_KEY = "ROLE_PAGE_ACCESS_SEEDED_PAGES"
_NEW_FEATURE_SEED_PAGES: Tuple[str, ...] = ("code-similarity",)
_CACHE_TTL_SECONDS = 60.0
_CACHE_LOCK = threading.Lock()
_CACHED_OVERRIDES: Optional[Dict[str, List[str]]] = None
_OVERRIDES_EXPIRES_AT: float = 0.0

CORE_ALWAYS_ALLOWED_PAGES: Tuple[str, ...] = ("dashboard", "account-settings")

PAGE_CATALOG: List[Dict[str, Any]] = [
    # Core Workspace
    {
        "id": "dashboard",
        "label": "Dashboard / Command Center",
        "description": "Primary role home screen and performance overview.",
        "category": "Core Workspace",
        "is_core": True,
    },
    {
        "id": "account-settings",
        "label": "Account Settings & Digital ID",
        "description": "Personal profile, password security, preferences, and Digital ID badge.",
        "category": "Core Workspace",
        "is_core": True,
    },
    # Portals & Intelligence
    {
        "id": "hod-command-center",
        "label": "Department Leadership (HOD Hub)",
        "description": "Department-wide analytics, mentor workload allocation, and HOD insights.",
        "category": "Portals & Intelligence",
        "is_core": False,
    },
    {
        "id": "staff-dashboard",
        "label": "My Mentee Cohort",
        "description": "Assigned mentee tracking, intervention queue, and cohort follow-up.",
        "category": "Portals & Intelligence",
        "is_core": False,
    },
    {
        "id": "faculty-action-center",
        "label": "Faculty Portal",
        "description": "Action center for mentoring tasks and faculty directives.",
        "category": "Portals & Intelligence",
        "is_core": False,
    },
    {
        "id": "hr-candidate-finder",
        "label": "Placement Portal (HR Finder)",
        "description": "Placement eligibility screening, coding filters, and candidate shortlisting.",
        "category": "Portals & Intelligence",
        "is_core": False,
    },
    {
        "id": "growth",
        "label": "Growth Intelligence",
        "description": "Longitudinal solve velocity, rating trends, and department momentum.",
        "category": "Portals & Intelligence",
        "is_core": False,
    },
    {
        "id": "messages",
        "label": "Messages & Inbox",
        "description": "Institutional messaging, mentor-student threads, and announcements.",
        "category": "Portals & Intelligence",
        "is_core": False,
    },
    # Academic & Contests
    {
        "id": "departments",
        "label": "Departments & Sections",
        "description": "Department-wise and year/section breakdown of student performance.",
        "category": "Academic & Contests",
        "is_core": False,
    },
    {
        "id": "weekly-contest",
        "label": "Weekly Contest Tracker",
        "description": "Live Sunday contest tracking, attendance verification, and contest reminders.",
        "category": "Academic & Contests",
        "is_core": False,
    },
    {
        "id": "integrity-monitor",
        "label": "Contest Integrity Monitor",
        "description": "Anomaly detection, audit trails, and contest verification telemetry.",
        "category": "Academic & Contests",
        "is_core": False,
    },
    {
        "id": "code-similarity",
        "label": "Code Similarity Audit",
        "description": "Detect repeated or copied weekly contest source code across cohorts, question flagged students, and export audit dossiers.",
        "category": "Academic & Contests",
        "is_core": False,
    },
    {
        "id": "students",
        "label": "Student Leaderboard & Roster",
        "description": "Master student leaderboard, profile inspection, and bulk roster directory.",
        "category": "Academic & Contests",
        "is_core": False,
    },
    {
        "id": "compare",
        "label": "Student Comparison",
        "description": "Side-by-side comparison of problem solving, ratings, and consistency.",
        "category": "Academic & Contests",
        "is_core": False,
    },
    {
        "id": "quality",
        "label": "Data Quality Board",
        "description": "Monitor missing LeetCode links, 404 handles, and sync accuracy score.",
        "category": "Academic & Contests",
        "is_core": False,
    },
    {
        "id": "data-issues",
        "label": "Student Data Issues & Recovery",
        "description": "Repair broken LeetCode handles, bulk-verify URLs, and resolve issues.",
        "category": "Academic & Contests",
        "is_core": False,
    },
    # Reports & Administration
    {
        "id": "reports",
        "label": "Reports & Export",
        "description": "Generate and download Excel, PDF, Word, and CSV reports or dispatch report mails.",
        "category": "Reports & Administration",
        "is_core": False,
    },
    {
        "id": "public",
        "label": "Public Shareable View",
        "description": "Public leaderboard showcase view.",
        "category": "Reports & Administration",
        "is_core": False,
    },
    {
        "id": "system-health",
        "label": "Institutional Operations",
        "description": "System health telemetry, host monitoring, and diagnostic checks.",
        "category": "Reports & Administration",
        "is_core": False,
    },
    {
        "id": "audit",
        "label": "Audit Log",
        "description": "Security and activity audit trail across institutional actions.",
        "category": "Reports & Administration",
        "is_core": False,
    },
    {
        "id": "ai-control",
        "label": "AI Control Center",
        "description": "Institutional AI configuration, assistant controls, and diagnostics.",
        "category": "Reports & Administration",
        "is_core": False,
    },
    {
        "id": "settings",
        "label": "Admin Settings",
        "description": "Staff management, mail templates, role access control, SMTP, and backups.",
        "category": "Reports & Administration",
        "is_core": False,
    },
    {
        "id": "dev-studio",
        "label": "Developer Studio",
        "description": "Low-level platform engineering and developer diagnostic console.",
        "category": "Reports & Administration",
        "is_core": False,
    },
]

_ALL_PAGE_IDS: List[str] = [p["id"] for p in PAGE_CATALOG]
_VALID_PAGE_ID_SET = set(_ALL_PAGE_IDS)

_ALL_ACADEMIC_PAGES: List[str] = [
    "dashboard",
    "account-settings",
    "staff-dashboard",
    "faculty-action-center",
    "hr-candidate-finder",
    "growth",
    "messages",
    "departments",
    "weekly-contest",
    "code-similarity",
    "students",
    "compare",
    "quality",
    "data-issues",
    "reports",
    "public",
]

_HOD_DEFAULT_PAGES: List[str] = [
    "dashboard",
    "account-settings",
    "hod-command-center",
    "staff-dashboard",
    "faculty-action-center",
    "hr-candidate-finder",
    "growth",
    "messages",
    "departments",
    "weekly-contest",
    "integrity-monitor",
    "code-similarity",
    "students",
    "compare",
    "quality",
    "data-issues",
    "reports",
    "public",
]

_EXEC_DEFAULT_PAGES: List[str] = [
    "dashboard",
    "account-settings",
    "hod-command-center",
    "faculty-action-center",
    "hr-candidate-finder",
    "growth",
    "messages",
    "departments",
    "weekly-contest",
    "integrity-monitor",
    "code-similarity",
    "students",
    "compare",
    "quality",
    "data-issues",
    "system-health",
    "reports",
    "public",
]

ROLE_CATALOG: List[Dict[str, Any]] = [
    {
        "key": "placement_coordinator",
        "label": "Placement Coordinator",
        "short_code": "PLC",
        "description": "Institution-wide placement tracking, candidate screening, and cohort coordination.",
        "aliases": ["placement coordinator", "placement_coordinator", "placement officer", "placement_officer", "placement", "plc"],
        "defaults": list(_HOD_DEFAULT_PAGES),
        "protected_pages": [],
    },
    {
        "key": "student_coordinator",
        "label": "Student Coordinator",
        "short_code": "STC",
        "description": "Student cohort coordination, contest follow-ups, and mentoring support.",
        "aliases": ["student coordinator", "student_coordinator", "coordinator", "academic coordinator", "stc"],
        "defaults": list(_ALL_ACADEMIC_PAGES),
        "protected_pages": [],
    },
    {
        "key": "hod",
        "label": "Department HOD",
        "short_code": "HOD",
        "description": "Department-level academic leadership, mentor allocation, and analytics.",
        "aliases": ["hod", "department hod", "department_hod", "head of department", "head_of_department"],
        "defaults": list(_HOD_DEFAULT_PAGES),
        "protected_pages": [],
    },
    {
        "key": "faculty",
        "label": "Faculty Mentor",
        "short_code": "FAC",
        "description": "Faculty mentoring roster, contest verification, and student analytics.",
        "aliases": ["faculty", "faculty mentor", "faculty_mentor", "professor", "assistant professor", "associate professor", "instructor", "mentor"],
        "defaults": list(_ALL_ACADEMIC_PAGES),
        "protected_pages": [],
    },
    {
        "key": "staff",
        "label": "Staff Mentor",
        "short_code": "STF",
        "description": "Staff mentoring, student support, and academic progress tracking.",
        "aliases": ["staff", "staff mentor", "staff_mentor", "class mentor", "class_mentor", "advisor", "class advisor"],
        "defaults": list(_ALL_ACADEMIC_PAGES),
        "protected_pages": [],
    },
    {
        "key": "principal",
        "label": "Principal",
        "short_code": "PRN",
        "description": "Head of Institution executive command and campus-wide reporting.",
        "aliases": ["principal"],
        "defaults": list(_EXEC_DEFAULT_PAGES),
        "protected_pages": [],
    },
    {
        "key": "management",
        "label": "Management / Director",
        "short_code": "MGT",
        "description": "Trust & institutional management oversight across campuses.",
        "aliases": ["management", "director", "executive", "trust", "trustee", "dean"],
        "defaults": list(_EXEC_DEFAULT_PAGES),
        "protected_pages": [],
    },
    {
        "key": "student",
        "label": "Student",
        "short_code": "STU",
        "description": "Enrolled student portal, personal progress, messages, and public rankings.",
        "aliases": ["student"],
        "defaults": ["dashboard", "account-settings", "messages", "public"],
        "protected_pages": [],
    },
    {
        "key": "administrator",
        "label": "Administrator",
        "short_code": "ADM",
        "description": "Institutional administrator with operations, user management, and system configuration.",
        "aliases": ["administrator", "admin"],
        "defaults": list(_ALL_PAGE_IDS),
        "protected_pages": ["settings"],
    },
    {
        "key": "super_admin",
        "label": "Super Admin",
        "short_code": "S-ADM",
        "description": "Root system administrator with unrestricted access to all pages and controls.",
        "aliases": ["super admin", "super_admin", "superadmin"],
        "defaults": list(_ALL_PAGE_IDS),
        "protected_pages": ["settings"],
    },
]

_ROLE_BY_KEY: Dict[str, Dict[str, Any]] = {r["key"]: r for r in ROLE_CATALOG}
_ALIAS_TO_ROLE_KEY: Dict[str, str] = {}
for _role_def in ROLE_CATALOG:
    _ALIAS_TO_ROLE_KEY[_role_def["key"]] = _role_def["key"]
    for _alias in _role_def["aliases"]:
        _ALIAS_TO_ROLE_KEY[_alias.strip().lower()] = _role_def["key"]


def normalize_role_key(raw_role: Optional[str]) -> str:
    clean = str(raw_role or "").strip().lower()
    if clean in _ALIAS_TO_ROLE_KEY:
        return _ALIAS_TO_ROLE_KEY[clean]
    if "super" in clean:
        return "super_admin"
    if "admin" in clean:
        return "administrator"
    if "placement" in clean or clean == "plc":
        return "placement_coordinator"
    if "student" in clean and ("coord" in clean or clean == "stc"):
        return "student_coordinator"
    if "hod" in clean or "head of department" in clean:
        return "hod"
    if "principal" in clean:
        return "principal"
    if "management" in clean or "director" in clean or "dean" in clean or "trust" in clean:
        return "management"
    if "faculty" in clean or "professor" in clean or "instructor" in clean:
        return "faculty"
    if "staff" in clean or "mentor" in clean or "advisor" in clean:
        return "staff"
    if "student" in clean:
        return "student"
    return "faculty"


def invalidate_role_access_cache() -> None:
    global _CACHED_OVERRIDES, _OVERRIDES_EXPIRES_AT
    with _CACHE_LOCK:
        _CACHED_OVERRIDES = None
        _OVERRIDES_EXPIRES_AT = 0.0


def _sanitize_page_list(role_key: str, raw_pages: Any) -> List[str]:
    role_def = _ROLE_BY_KEY.get(role_key)
    protected = set(CORE_ALWAYS_ALLOWED_PAGES) | set(role_def.get("protected_pages", []) if role_def else [])
    incoming = [str(p).strip() for p in (raw_pages or []) if str(p).strip() in _VALID_PAGE_ID_SET]
    seen = set()
    ordered: List[str] = []
    for pid in _ALL_PAGE_IDS:
        if pid in protected or pid in incoming:
            if pid not in seen:
                seen.add(pid)
                ordered.append(pid)
    return ordered


def get_role_access_overrides(db: Optional[Any] = None) -> Dict[str, List[str]]:
    global _CACHED_OVERRIDES, _OVERRIDES_EXPIRES_AT
    now_m = time.monotonic()
    if db is None:
        with _CACHE_LOCK:
            if _CACHED_OVERRIDES is not None and now_m < _OVERRIDES_EXPIRES_AT:
                return copy.deepcopy(_CACHED_OVERRIDES)

    close_db = False
    session = db
    parsed_clean: Dict[str, List[str]] = {}
    try:
        if session is None:
            from backend.database import SessionLocal
            session = SessionLocal()
            close_db = True
        from backend.models import AdminSettingsModel
        row = session.query(AdminSettingsModel).filter(AdminSettingsModel.key == ROLE_ACCESS_SETTINGS_KEY).first()
        if row and row.value:
            loaded = json.loads(str(row.value))
            if isinstance(loaded, dict):
                for rk, pages in loaded.items():
                    if rk in _ROLE_BY_KEY and isinstance(pages, list):
                        parsed_clean[rk] = _sanitize_page_list(rk, pages)

                # One-time upgrade grant for newly introduced platform modules when an older matrix exists
                seeded_row = session.query(AdminSettingsModel).filter(AdminSettingsModel.key == ROLE_ACCESS_SEEDED_KEY).first()
                already_seeded = set()
                if seeded_row and seeded_row.value:
                    try:
                        raw_seeded = json.loads(str(seeded_row.value))
                        if isinstance(raw_seeded, list):
                            already_seeded = {str(x) for x in raw_seeded}
                    except Exception:
                        pass

                missing_seeds = [pid for pid in _NEW_FEATURE_SEED_PAGES if pid not in already_seeded]
                if missing_seeds and parsed_clean:
                    dirty_matrix = False
                    for pid in missing_seeds:
                        for rk, pages in parsed_clean.items():
                            role_defaults = (_ROLE_BY_KEY.get(rk) or {}).get("defaults") or []
                            if pid in role_defaults and pid not in pages:
                                parsed_clean[rk] = _sanitize_page_list(rk, [*pages, pid])
                                dirty_matrix = True
                        already_seeded.add(pid)
                    try:
                        if dirty_matrix:
                            setattr(row, "value", json.dumps(parsed_clean, ensure_ascii=False))
                        seeded_payload = json.dumps(sorted(already_seeded), ensure_ascii=False)
                        if not seeded_row:
                            session.add(AdminSettingsModel(key=ROLE_ACCESS_SEEDED_KEY, value=seeded_payload))
                        else:
                            setattr(seeded_row, "value", seeded_payload)
                        session.commit()
                    except Exception:
                        try:
                            session.rollback()
                        except Exception:
                            pass
    except Exception as exc:
        logger.debug(f"[ROLE_ACCESS] Could not load matrix from DB: {exc}")
    finally:
        if close_db and session is not None:
            try:
                session.close()
            except Exception:
                pass

    with _CACHE_LOCK:
        _CACHED_OVERRIDES = copy.deepcopy(parsed_clean)
        _OVERRIDES_EXPIRES_AT = time.monotonic() + _CACHE_TTL_SECONDS
    return parsed_clean


def get_role_access_matrix(db: Optional[Any] = None) -> Dict[str, List[str]]:
    overrides = get_role_access_overrides(db=db)
    matrix: Dict[str, List[str]] = {}
    for role_def in ROLE_CATALOG:
        rk = role_def["key"]
        matrix[rk] = overrides[rk] if rk in overrides else _sanitize_page_list(rk, role_def["defaults"])

    # Honor legacy management permission flags when management is not explicitly overridden in matrix
    if "management" not in overrides:
        try:
            close_db = False
            session = db
            if session is None:
                from backend.database import SessionLocal
                session = SessionLocal()
                close_db = True
            try:
                from backend.models import AdminSettingsModel
                rows = session.query(AdminSettingsModel).filter(
                    AdminSettingsModel.key.in_(["ALLOW_MANAGEMENT_AUDIT_ACCESS", "ALLOW_MANAGEMENT_ADMIN_SETTINGS"])
                ).all()
                vals = {r.key: str(r.value or "").strip().lower() in ("true", "1", "yes") for r in rows}
                mgmt_pages = list(matrix["management"])
                if vals.get("ALLOW_MANAGEMENT_AUDIT_ACCESS") and "audit" not in mgmt_pages:
                    mgmt_pages.append("audit")
                if vals.get("ALLOW_MANAGEMENT_ADMIN_SETTINGS") and "settings" not in mgmt_pages:
                    mgmt_pages.append("settings")
                matrix["management"] = _sanitize_page_list("management", mgmt_pages)
            finally:
                if close_db and session is not None:
                    session.close()
        except Exception:
            pass

    return matrix


def get_role_access_payload(db: Optional[Any] = None) -> Dict[str, Any]:
    overrides = get_role_access_overrides(db=db)
    matrix = get_role_access_matrix(db=db)
    defaults = {r["key"]: _sanitize_page_list(r["key"], r["defaults"]) for r in ROLE_CATALOG}
    roles_out = [
        {
            "key": r["key"],
            "label": r["label"],
            "short_code": r["short_code"],
            "description": r["description"],
            "protected_pages": sorted(set(CORE_ALWAYS_ALLOWED_PAGES) | set(r.get("protected_pages", []))),
            "is_customized": r["key"] in overrides and set(overrides[r["key"]]) != set(defaults[r["key"]]),
        }
        for r in ROLE_CATALOG
    ]
    return {
        "roles": roles_out,
        "pages": copy.deepcopy(PAGE_CATALOG),
        "matrix": matrix,
        "defaults": defaults,
    }


def _sync_management_flags_to_db(mgmt_pages: List[str], db: Any) -> None:
    from backend.models import AdminSettingsModel
    flag_updates = {
        "ALLOW_MANAGEMENT_ADMIN_SETTINGS": "true" if "settings" in mgmt_pages else "false",
        "ALLOW_MANAGEMENT_AUDIT_ACCESS": "true" if "audit" in mgmt_pages else "false",
    }
    for key, val in flag_updates.items():
        row = db.query(AdminSettingsModel).filter(AdminSettingsModel.key == key).first()
        if not row:
            db.add(AdminSettingsModel(key=key, value=val))
        else:
            setattr(row, "value", val)


def save_role_access_matrix(payload: Dict[str, Any], db: Any) -> Dict[str, Any]:
    from backend.models import AdminSettingsModel
    from backend.cache import cache

    overrides = get_role_access_overrides(db=db)

    if isinstance(payload.get("role_key"), str) and isinstance(payload.get("allowed_pages"), list):
        rk = payload["role_key"].strip()
        if rk not in _ROLE_BY_KEY:
            raise ValueError(f"Unknown role key '{rk}'.")
        overrides[rk] = _sanitize_page_list(rk, payload["allowed_pages"])
        if rk == "management":
            _sync_management_flags_to_db(overrides[rk], db)
    elif isinstance(payload.get("matrix"), dict):
        for rk, pages in payload["matrix"].items():
            if rk in _ROLE_BY_KEY and isinstance(pages, list):
                overrides[rk] = _sanitize_page_list(rk, pages)
                if rk == "management":
                    _sync_management_flags_to_db(overrides[rk], db)
    else:
        raise ValueError("Provide either {role_key, allowed_pages} or {matrix}.")

    serialized = json.dumps(overrides, ensure_ascii=False)
    row = db.query(AdminSettingsModel).filter(AdminSettingsModel.key == ROLE_ACCESS_SETTINGS_KEY).first()
    if not row:
        db.add(AdminSettingsModel(key=ROLE_ACCESS_SETTINGS_KEY, value=serialized))
    else:
        setattr(row, "value", serialized)
    # Explicit matrix save supersedes one-time upgrade seeding for current feature pages
    seeded_row = db.query(AdminSettingsModel).filter(AdminSettingsModel.key == ROLE_ACCESS_SEEDED_KEY).first()
    seeded_payload = json.dumps(sorted(_NEW_FEATURE_SEED_PAGES), ensure_ascii=False)
    if not seeded_row:
        db.add(AdminSettingsModel(key=ROLE_ACCESS_SEEDED_KEY, value=seeded_payload))
    else:
        setattr(seeded_row, "value", seeded_payload)
    db.commit()

    invalidate_role_access_cache()
    try:
        cache.invalidate_tags(["settings"])
    except Exception:
        pass
    return get_role_access_payload(db=db)


def reset_role_access_to_default(role_key: str, db: Any) -> Dict[str, Any]:
    from backend.models import AdminSettingsModel
    from backend.cache import cache

    if role_key not in _ROLE_BY_KEY:
        raise ValueError(f"Unknown role key '{role_key}'.")

    overrides = get_role_access_overrides(db=db)
    if role_key in overrides:
        del overrides[role_key]
        serialized = json.dumps(overrides, ensure_ascii=False)
        row = db.query(AdminSettingsModel).filter(AdminSettingsModel.key == ROLE_ACCESS_SETTINGS_KEY).first()
        if not row:
            db.add(AdminSettingsModel(key=ROLE_ACCESS_SETTINGS_KEY, value=serialized))
        else:
            setattr(row, "value", serialized)
        if role_key == "management":
            _sync_management_flags_to_db(_ROLE_BY_KEY["management"]["defaults"], db)
        db.commit()

    invalidate_role_access_cache()
    try:
        cache.invalidate_tags(["settings"])
    except Exception:
        pass
    return get_role_access_payload(db=db)


def get_allowed_pages_for_role(raw_role: Optional[str], db: Optional[Any] = None) -> List[str]:
    rk = normalize_role_key(raw_role)
    matrix = get_role_access_matrix(db=db)
    return list(matrix.get(rk, _ROLE_BY_KEY[rk]["defaults"]))
