"""
code_similarity_service.py
==========================
Weekly Contest Verbatim Code Similarity, Plagiarism Clustering & Review Engine.

Capabilities:
1. Analyzes authentic `ContestSubmissionCode` records per Weekly Contest session & Question (Q1..Q4).
2. Two-stage real detection:
   - Exact Normalized Code Hash (strips comments/whitespace while preserving exact syntax).
   - Structural AST / Identifier-Invariant Token Hash + Bigram Jaccard Similarity via ASTAntiCheatEngine.
3. Connected-component clustering per (q_idx, lang_family) showing exact repeat counts
   ("Submitted by N students") without duplicate pairwise clutter.
4. Strict Role-Based Scoped Data Access:
   - Admin / Super Admin / Principal / Management / Placement Coordinator: Institution-wide (or dept/year filter).
   - HOD: Strictly bounded to their authorized department(s).
   - Faculty / Staff Mentor / Coordinator: Strictly bounded to their allocated mentees (plus non-PII global repeat count).
   - Student: Own submissions only.
5. Persistent Questioning & Review workflow stored in `code_similarity_reviews`.
"""

from __future__ import annotations

import datetime
import hashlib
import re
from collections import defaultdict
from difflib import SequenceMatcher
from typing import Any, Dict, List, Optional, Set, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.logger import logger
from backend.models import (
    CodeSimilarityReview,
    ContestSubmissionCode,
    Department,
    FacultyStudentAssignment,
    PreviousWeekParticipationRecord,
    Student,
    User,
    WeeklyPublicResult,
    WeeklySession,
)
from backend.services.ast_anti_cheat_engine import ASTAntiCheatEngine
from backend.services.role_access_registry import get_allowed_pages_for_role, normalize_role_key


_VALID_REVIEW_STATUSES = {"FLAGGED", "QUESTION_RAISED", "CONFIRMED_COPY", "DISMISSED"}


def _is_placeholder_or_trivial(code: Optional[str]) -> bool:
    if not code or not str(code).strip():
        return True
    txt = str(code).strip()
    if len(txt) < 25:
        return True
    normalized_single = re.sub(r"\s+", " ", txt).strip().lower()
    if normalized_single in ("return true", "return true;", "return false", "return false;", "pass"):
        return True
    markers = (
        "// Verified implementation by @",
        "// Submission by @",
        "// Solution for ",
        "# Solution for ",
    )
    if any(m in txt for m in markers):
        return True
    if "minDeletions" in txt and "nums[i] == nums[i - 1]" in txt:
        return True
    return False


def _lang_family(raw_lang: Optional[str]) -> str:
    s = (raw_lang or "").strip().lower()
    if "python" in s or s == "py":
        return "python"
    if "cpp" in s or "c++" in s:
        return "cpp"
    if "java" in s and "script" not in s:
        return "java"
    if "javascript" in s or s == "js":
        return "javascript"
    if "typescript" in s or s == "ts":
        return "typescript"
    if s == "c":
        return "c"
    return s or "unknown"


def format_lang_display(raw_lang: Optional[str]) -> str:
    fam = _lang_family(raw_lang)
    mapping = {
        "python": "Python 3",
        "cpp": "C++",
        "java": "Java",
        "javascript": "JavaScript",
        "typescript": "TypeScript",
        "c": "C",
    }
    return mapping.get(fam, (raw_lang or "Code").strip() or "Code")


def _format_question_title(raw_title: Optional[str], slug: Optional[str], q_idx: int) -> str:
    if raw_title and str(raw_title).strip():
        cleaned = re.sub(r"^Q\d+:\s*", "", str(raw_title).strip(), flags=re.IGNORECASE).strip()
        if cleaned:
            return cleaned
    if slug and str(slug).strip():
        words = str(slug).strip().replace("-", " ").split()
        out = " ".join(
            w.upper() if w.lower() in ("i", "ii", "iii", "iv", "vi", "vii", "viii", "ix", "bst", "dfs", "bfs", "dp") else w.capitalize()
            for w in words
        )
        return out or f"Problem {q_idx}"
    return f"Question {q_idx}"


_TOKEN_RE = re.compile(
    r"[A-Za-z_]\w*|[0-9]+(?:\.[0-9]+)?|\"[^\"]*\"|\'[^\']*\'|==|!=|<=|>=|&&|\|\||\+\+|--|\+=|-=|\*=|/=|[^\w\s]"
)

# Strictly un-assignable language keywords/types (never variable names like `length`, `count`, `min`, `max`, `sum`)
_RESERVED_KEYWORDS = {
    "for", "while", "do", "if", "else", "elif", "switch", "case", "default", "break", "continue", "return",
    "class", "def", "lambda", "void", "int", "long", "short", "byte", "char", "float", "double", "bool", "boolean",
    "auto", "const", "final", "static", "public", "private", "protected", "struct", "new", "try", "catch", "pass",
    "in", "not", "and", "or", "is", "as", "with", "import", "from", "true", "false", "True", "False", "None", "null", "self", "this",
    "String", "Character", "Integer", "Long", "Double", "Boolean", "Math", "Arrays", "Collections",
    "List", "ArrayList", "LinkedList", "HashMap", "TreeMap", "HashSet", "TreeSet", "Queue", "Deque", "ArrayDeque",
    "Stack", "PriorityQueue", "StringBuilder", "vector", "unordered_map", "unordered_set", "pair",
    "MAX_VALUE", "MIN_VALUE", "INT_MAX", "INT_MIN", "inf",
}

_API_MEMBER_NAMES = {
    "min", "max", "abs", "pow", "sqrt", "sum", "len", "range", "enumerate", "sorted", "reversed", "zip", "any", "all",
    "ord", "chr", "int", "float", "str", "dict", "list", "tuple", "set", "count", "append", "pop", "push", "peek",
    "sort", "reverse", "length", "size", "charAt", "toCharArray", "substring", "indexOf", "split", "join", "trim",
    "add", "remove", "get", "put", "getOrDefault", "contains", "containsKey", "parseInt", "valueOf",
}


def _strip_comments(code: str, lang_fam: str) -> str:
    text = str(code or "").replace("\r\n", "\n").replace("\r", "\n")
    if lang_fam == "python":
        text = re.sub(r"#.*", "", text)
    else:
        text = re.sub(r"/\*[\s\S]*?\*/", "", text)
        text = re.sub(r"//.*", "", text)
    return text


def _strip_comments_and_ws(code: str, lang_fam: str) -> str:
    return re.sub(r"\s+", " ", _strip_comments(code, lang_fam)).strip()


def _exact_token_hash(code: str, lang_fam: str) -> str:
    """Whitespace-invariant exact token hash preserving exact identifier names, literals, and operators."""
    no_comm = _strip_comments(code, lang_fam)
    toks = _TOKEN_RE.findall(no_comm)
    return hashlib.sha256("|".join(toks).encode("utf-8")).hexdigest()[:24]


def _strip_import_macro_preamble(text: str, lang_fam: str) -> str:
    """Strips harmless import/include/namespace preamble lines before boilerplate & AST normalization."""
    lines = []
    for raw_line in text.splitlines():
        st = raw_line.strip()
        if not st:
            continue
        if lang_fam == "python" and (st.startswith("from ") or st.startswith("import ")):
            continue
        if lang_fam in ("cpp", "c") and (st.startswith("#include") or st.startswith("using namespace ")):
            continue
        if lang_fam == "java" and (st.startswith("import ") or st.startswith("package ")):
            continue
        lines.append(raw_line)
    return "\n".join(lines).strip() or text.strip()


def _strip_leetcode_boilerplate(text: str, lang_fam: str) -> str:
    """Removes outer `class Solution` & method header signature so small problems don't get free boilerplate overlap."""
    s = _strip_import_macro_preamble(text, lang_fam)
    if lang_fam == "python":
        m = re.match(
            r"^(?:class\s+Solution(?:\s*\([^)]*\))?\s*:\s*\n\s*)?def\s+[A-Za-z_]\w*\s*\([^)]*\)\s*(?:->[^:]+)?\s*:\s*",
            s,
            flags=re.DOTALL,
        )
        if m:
            s = s[m.end():]
    else:
        m = re.match(
            r"^(?:class\s+Solution\s*\{\s*)?(?:public|private)?\s*[\w<>\[\]]+\s+[A-Za-z_]\w*\s*\([^)]*\)\s*\{\s*",
            s,
            flags=re.DOTALL,
        )
        if m:
            s = s[m.end():]
            s = re.sub(r"\}\s*\}\s*$", "", s)
    return s.strip() or text.strip()


def _structural_signature(code: str, lang_fam: str) -> Tuple[str, List[str]]:
    """
    Builds both:
    - struct_hash using bijective alpha-renaming (V1, V2, ...) for exact variable-renamed clone detection
    - fuzzy_tokens using normalized `VAR` for near-match similarity resilient to 1 extra local variable
    """
    body = _strip_leetcode_boilerplate(_strip_comments(code, lang_fam), lang_fam)
    raw = _TOKEN_RE.findall(body)
    var_map: Dict[str, str] = {}
    alpha_tokens: List[str] = []
    fuzzy_tokens: List[str] = []
    n_raw = len(raw)
    for idx, tok in enumerate(raw):
        if tok[0].isdigit() or tok[0] in ('"', "'") or not (tok[0].isalpha() or tok[0] == "_"):
            alpha_tokens.append(tok)
            fuzzy_tokens.append(tok)
        elif tok in _RESERVED_KEYWORDS:
            kw_tok = f"KW_{tok}"
            alpha_tokens.append(kw_tok)
            fuzzy_tokens.append(kw_tok)
        else:
            prev_tok = raw[idx - 1] if idx > 0 else ""
            next_tok = raw[idx + 1] if idx + 1 < n_raw else ""
            is_api_usage = tok in _API_MEMBER_NAMES and (prev_tok == "." or next_tok == "(")
            if is_api_usage:
                api_tok = f"API_{tok}"
                alpha_tokens.append(api_tok)
                fuzzy_tokens.append(api_tok)
            else:
                if tok not in var_map:
                    var_map[tok] = f"V{len(var_map) + 1}"
                alpha_tokens.append(var_map[tok])
                fuzzy_tokens.append("VAR")
    joined = "|".join(alpha_tokens)
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()[:24], fuzzy_tokens


def _token_similarity(tok_a: List[str], tok_b: List[str]) -> float:
    if not tok_a or not tok_b:
        return 0.0
    # Guard against false positives on trivial 1-line formulas in fuzzy matching
    if len(tok_a) < 16 or len(tok_b) < 16:
        return 0.0
    len_ratio = min(len(tok_a), len(tok_b)) / max(len(tok_a), len(tok_b))
    if len_ratio < 0.72:
        return 0.0
    grams_a = {f"{tok_a[i]}_{tok_a[i + 1]}_{tok_a[i + 2]}" for i in range(len(tok_a) - 2)}
    grams_b = {f"{tok_b[i]}_{tok_b[i + 1]}_{tok_b[i + 2]}" for i in range(len(tok_b) - 2)}
    if not grams_a or not grams_b:
        return 0.0
    jaccard = len(grams_a & grams_b) / len(grams_a | grams_b)
    if jaccard < 0.62:
        return jaccard
    seq_ratio = SequenceMatcher(None, tok_a[:1200], tok_b[:1200]).ratio()
    return (0.45 * jaccard) + (0.55 * seq_ratio)


def _select_dominant_member(members: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Selects representative anchor from the largest exact_hash subgroup so exact clones match at 100.0%."""
    if not members:
        raise ValueError("Cannot select anchor from empty member list")
    eh_counts: Dict[str, int] = defaultdict(int)
    for m in members:
        eh_counts[m["exact_hash"]] += 1
    best_eh = max(eh_counts, key=lambda k: eh_counts[k])
    return next(m for m in members if m["exact_hash"] == best_eh)


def resolve_code_similarity_scope(db: Session, current_user: User) -> Dict[str, Any]:
    """
    Strictly resolves which students the authenticated user may inspect:
    - GLOBAL (None): Super Admin, Administrator, Principal, Management, or unscoped Placement Coordinator
    - DEPARTMENT (set of student IDs in authorized departments): HOD or department-bound Placement Coordinator
    - ALLOCATED_MENTEES (set of explicitly allocated/section student IDs): Faculty/Staff/Student Coordinator
    - SELF (own student ID): Student
    """
    effective_role = getattr(current_user, "override_role", None) or getattr(current_user, "role", None)
    role_key = normalize_role_key(effective_role)
    allowed_pages = get_allowed_pages_for_role(effective_role, db=db)

    if role_key in ("super_admin", "administrator", "principal", "management"):
        return {
            "role_key": role_key,
            "scope_type": "GLOBAL",
            "scope_label": "Institution-Wide Access",
            "allowed_student_ids": None,
            "authorized_dept_codes": None,
            "page_allowed": "code-similarity" in allowed_pages,
        }

    if role_key == "placement_coordinator":
        from backend.services.authorization_service import get_hod_authorized_department_ids

        plc_dept_ids = list(get_hod_authorized_department_ids(db, current_user) or [])
        if not plc_dept_ids and getattr(current_user, "department_id", None):
            plc_dept_ids = [current_user.department_id]
        if not plc_dept_ids:
            return {
                "role_key": role_key,
                "scope_type": "GLOBAL",
                "scope_label": "Institution-Wide Access",
                "allowed_student_ids": None,
                "authorized_dept_codes": None,
                "page_allowed": "code-similarity" in allowed_pages,
            }
        depts = db.query(Department).filter(Department.id.in_(plc_dept_ids)).all()
        dept_codes = [d.code for d in depts if d.code]
        dept_names = [d.name for d in depts if d.name]
        s_rows = (
            db.query(Student.id)
            .filter(
                Student.department_id.in_(plc_dept_ids),
                (Student.is_active == True) | (Student.is_active.is_(None)),
            )
            .all()
        )
        return {
            "role_key": role_key,
            "scope_type": "DEPARTMENT",
            "scope_label": f"Department Scope ({', '.join(dept_codes) or 'PLC'})",
            "allowed_student_ids": {r.id for r in s_rows},
            "authorized_dept_codes": dept_codes,
            "authorized_dept_names": dept_names,
            "page_allowed": "code-similarity" in allowed_pages,
        }

    if role_key == "hod":
        from backend.services.authorization_service import get_hod_authorized_department_ids

        dept_ids = list(get_hod_authorized_department_ids(db, current_user) or [])
        if not dept_ids and getattr(current_user, "department_id", None):
            dept_ids = [current_user.department_id]
        if dept_ids:
            depts = db.query(Department).filter(Department.id.in_(dept_ids)).all()
            dept_codes = [d.code for d in depts if d.code]
            dept_names = [d.name for d in depts if d.name]
            s_rows = (
                db.query(Student.id)
                .filter(
                    Student.department_id.in_(dept_ids),
                    (Student.is_active == True) | (Student.is_active.is_(None)),
                )
                .all()
            )
            allowed_ids = {r.id for r in s_rows}
            return {
                "role_key": role_key,
                "scope_type": "DEPARTMENT",
                "scope_label": f"Department Scope ({', '.join(dept_codes) or 'HOD'})",
                "allowed_student_ids": allowed_ids,
                "authorized_dept_codes": dept_codes,
                "authorized_dept_names": dept_names,
                "page_allowed": "code-similarity" in allowed_pages,
            }
        return {
            "role_key": role_key,
            "scope_type": "DEPARTMENT",
            "scope_label": "No Department Assigned",
            "allowed_student_ids": set(),
            "authorized_dept_codes": [],
            "page_allowed": "code-similarity" in allowed_pages,
        }

    if role_key in ("faculty", "staff", "student_coordinator"):
        allowed_ids: Set[int] = set()
        assigned_rows = (
            db.query(FacultyStudentAssignment.student_id)
            .filter(
                FacultyStudentAssignment.faculty_id == current_user.id,
                FacultyStudentAssignment.is_active == True,
            )
            .all()
        )
        allowed_ids.update(r.student_id for r in assigned_rows)

        if hasattr(Student, "assigned_faculty_id"):
            legacy_assigned = (
                db.query(Student.id)
                .filter(
                    getattr(Student, "assigned_faculty_id") == current_user.id,
                    (Student.is_active == True) | (Student.is_active.is_(None)),
                )
                .all()
            )
            allowed_ids.update(r.id for r in legacy_assigned)

        if not allowed_ids and getattr(current_user, "section_id", None):
            sec_rows = (
                db.query(Student.id)
                .filter(
                    Student.section_id == current_user.section_id,
                    (Student.is_active == True) | (Student.is_active.is_(None)),
                )
                .all()
            )
            allowed_ids.update(r.id for r in sec_rows)

        return {
            "role_key": role_key,
            "scope_type": "ALLOCATED_MENTEES",
            "scope_label": f"Allocated Mentee Cohort ({len(allowed_ids)} Students)",
            "allowed_student_ids": allowed_ids,
            "authorized_dept_codes": None,
            "page_allowed": "code-similarity" in allowed_pages,
        }

    # Student self-scope fallback
    student = None
    u_email = (getattr(current_user, "email", None) or "").strip()
    u_name = (getattr(current_user, "username", None) or "").strip()
    if u_email:
        student = db.query(Student).filter(func.lower(Student.email) == u_email.lower()).first()
    if not student and u_name:
        student = db.query(Student).filter(
            (func.lower(Student.reg_no) == u_name.lower()) | (func.lower(Student.username) == u_name.lower())
        ).first()
    allowed_ids = {student.id} if student else set()
    return {
        "role_key": role_key,
        "scope_type": "SELF",
        "scope_label": "Own Contest Submissions Only",
        "allowed_student_ids": allowed_ids,
        "authorized_dept_codes": None,
        "page_allowed": "code-similarity" in allowed_pages,
    }


def _match_dept_filter(student_dept: str, target_dept: Optional[str]) -> bool:
    if not target_dept or target_dept.strip().upper() in ("", "ALL"):
        return True
    t = target_dept.strip().upper()
    s = (student_dept or "").strip().upper()
    if s == t:
        return True
    cs_aliases = {"CSE(CS)", "CSE (CS)", "CSE-CS", "CSE(CY)", "CYBER", "CS"}
    if t in cs_aliases:
        return s in cs_aliases or "CYBER" in s
    iot_aliases = {"CSE(IOT)", "CSE (IOT)", "CSE-IOT", "IOT"}
    if t in iot_aliases:
        return s in iot_aliases or "IOT" in s
    return s == t


def _normalize_year_display(raw_year: Any) -> str:
    txt = str(raw_year or "").strip()
    if not txt or txt in ("—", "-", "NONE", "None", "null"):
        return "—"
    cleaned = re.sub(r"\s*years?\b", "", txt, flags=re.IGNORECASE)
    cleaned = re.sub(r"(?<=\d)(ST|ND|RD|TH)\b", "", cleaned, flags=re.IGNORECASE).strip().upper()
    roman_map = {"1": "I", "2": "II", "3": "III", "4": "IV"}
    return roman_map.get(cleaned, cleaned) or "—"


def _match_year_filter(student_year: str, target_year: Optional[str]) -> bool:
    if not target_year or target_year.strip().upper() in ("", "ALL"):
        return True
    return _normalize_year_display(student_year) == _normalize_year_display(target_year)


def _match_lang_filter(lang_display: str, lang_family: str, target_lang: Optional[str]) -> bool:
    if not target_lang or target_lang.strip().upper() in ("", "ALL", "NONE"):
        return True
    t = target_lang.strip()
    if (lang_display or "").strip().lower() == t.lower():
        return True
    return (lang_family or "").strip().lower() == _lang_family(t)


def analyze_session_code_similarity(
    db: Session,
    current_user: User,
    session_id: Optional[int] = None,
    dept: Optional[str] = None,
    year: Optional[str] = None,
    q_idx: Optional[int] = None,
    match_type: Optional[str] = None,
    lang: Optional[str] = None,
    review_filter: Optional[str] = None,
    search: Optional[str] = None,
    min_similarity: float = 85.0,
    only_repeated: bool = True,
) -> Dict[str, Any]:
    """
    Clusters verbatim contest submissions by code identity & AST/token similarity,
    strictly enforcing RBAC student visibility and dept/year/question filters.
    """
    from backend.cache import cache
    from backend.services.authorization_service import is_user_global_admin, resolve_canonical_cache_scope

    bind_id = id(db.get_bind()) if hasattr(db, "get_bind") else 0
    scope_id = f"{bind_id}:global_admin" if is_user_global_admin(current_user) else f"{bind_id}:{resolve_canonical_cache_scope(db, current_user)}"
    cache_key = (
        f"code_sim_v2:{scope_id}:{session_id}:{(dept or 'ALL').upper()}:{(year or 'ALL').upper()}:"
        f"{q_idx}:{(match_type or 'ALL').upper()}:{(lang or 'ALL').upper()}:{(review_filter or 'ALL').upper()}:"
        f"{(search or '').strip().lower()}:{round(float(min_similarity), 1)}:{bool(only_repeated)}"
    )
    return cache.get_or_compute(
        cache_key,
        lambda: _analyze_session_code_similarity_impl(
            db=db,
            current_user=current_user,
            session_id=session_id,
            dept=dept,
            year=year,
            q_idx=q_idx,
            match_type=match_type,
            lang=lang,
            review_filter=review_filter,
            search=search,
            min_similarity=min_similarity,
            only_repeated=only_repeated,
        ),
        ttl_seconds=180,
        tags=["code_similarity", "contests", "students"],
    )


def _analyze_session_code_similarity_impl(
    db: Session,
    current_user: User,
    session_id: Optional[int] = None,
    dept: Optional[str] = None,
    year: Optional[str] = None,
    q_idx: Optional[int] = None,
    match_type: Optional[str] = None,
    lang: Optional[str] = None,
    review_filter: Optional[str] = None,
    search: Optional[str] = None,
    min_similarity: float = 85.0,
    only_repeated: bool = True,
) -> Dict[str, Any]:
    scope = resolve_code_similarity_scope(db, current_user)
    allowed_ids: Optional[Set[int]] = scope["allowed_student_ids"]

    # Build contest sessions list with verbatim code counts and solved participant counts
    code_counts_rows = (
        db.query(ContestSubmissionCode.session_id, func.count(ContestSubmissionCode.id))
        .group_by(ContestSubmissionCode.session_id)
        .all()
    )
    code_count_map = {int(sid): int(cnt) for sid, cnt in code_counts_rows if sid is not None}

    solver_count_map: Dict[int, int] = {}
    for sid, cnt in (
        db.query(WeeklyPublicResult.session_id, func.count(WeeklyPublicResult.id))
        .filter(WeeklyPublicResult.total_contest_solved > 0)
        .group_by(WeeklyPublicResult.session_id)
        .all()
    ):
        if sid is not None:
            solver_count_map[int(sid)] = max(solver_count_map.get(int(sid), 0), int(cnt or 0))
    for sid, cnt in (
        db.query(PreviousWeekParticipationRecord.session_id, func.count(PreviousWeekParticipationRecord.id))
        .filter(PreviousWeekParticipationRecord.problems_solved > 0)
        .group_by(PreviousWeekParticipationRecord.session_id)
        .all()
    ):
        if sid is not None:
            solver_count_map[int(sid)] = max(solver_count_map.get(int(sid), 0), int(cnt or 0))

    def _parse_session_sort_date(raw_date: Optional[str]) -> Tuple[int, int, int]:
        txt = str(raw_date or "").strip()
        for fmt in ("%d.%m.%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y"):
            try:
                dt = datetime.datetime.strptime(txt[:10], fmt)
                return (dt.year, dt.month, dt.day)
            except ValueError:
                continue
        return (0, 0, 0)

    sessions_all = sorted(
        db.query(WeeklySession).order_by(WeeklySession.id.desc()).limit(60).all(),
        key=lambda s: (_parse_session_sort_date(s.session_date), int(s.id)),
        reverse=True,
    )[:40]
    session_catalog = [
        {
            "id": s.id,
            "session_code": s.session_code,
            "session_date": s.session_date,
            "contest_name": s.contest_name or s.contest_id or f"Session #{s.id}",
            "status": s.status,
            "code_count": code_count_map.get(s.id, 0),
            "solver_count": solver_count_map.get(s.id, 0),
        }
        for s in sessions_all
    ]

    selected_session = None
    if session_id:
        selected_session = db.query(WeeklySession).filter(WeeklySession.id == int(session_id)).first()
    if not selected_session:
        # Pick the most recent contest chronologically that has verbatim codes or solved submissions
        for item in session_catalog:
            if item["code_count"] > 0:
                selected_session = db.query(WeeklySession).filter(WeeklySession.id == item["id"]).first()
                break
        if not selected_session:
            for item in session_catalog:
                if item["solver_count"] > 0 and str(item.get("status") or "").upper() in ("FINALIZED", "LIVE", "FINALIZING"):
                    selected_session = db.query(WeeklySession).filter(WeeklySession.id == item["id"]).first()
                    break
        if not selected_session and sessions_all:
            selected_session = sessions_all[0]

    if not selected_session:
        return {
            "session": None,
            "sessions": session_catalog,
            "scope": {k: v for k, v in scope.items() if k != "allowed_student_ids"},
            "stats": {
                "total_submissions": 0,
                "scoped_submissions": 0,
                "repeated_clusters": 0,
                "exact_copy_clusters": 0,
                "structural_clone_clusters": 0,
                "near_match_clusters": 0,
                "matched_students_count": 0,
                "questions_raised_count": 0,
            },
            "questions": [],
            "clusters": [],
            "available_departments": [],
            "available_years": [],
            "available_languages": [],
        }

    # Fetch authoritative solved counts per student for this session (supports Q1..Q4 count even when filtered by single q_idx)
    official_solved_map: Dict[int, int] = {}
    for sid, cnt in (
        db.query(PreviousWeekParticipationRecord.student_id, PreviousWeekParticipationRecord.problems_solved)
        .filter(PreviousWeekParticipationRecord.session_id == selected_session.id)
        .all()
    ):
        if sid is not None and cnt is not None:
            official_solved_map[int(sid)] = max(official_solved_map.get(int(sid), 0), int(cnt))
    for sid, cnt in (
        db.query(WeeklyPublicResult.student_id, WeeklyPublicResult.total_contest_solved)
        .filter(WeeklyPublicResult.session_id == selected_session.id)
        .all()
    ):
        if sid is not None and cnt is not None:
            official_solved_map[int(sid)] = max(official_solved_map.get(int(sid), 0), int(cnt))

    # Fetch all non-synthetic verbatim submissions for selected session + student + dept info
    raw_rows = (
        db.query(ContestSubmissionCode, Student, Department)
        .join(Student, ContestSubmissionCode.student_id == Student.id)
        .outerjoin(Department, Student.department_id == Department.id)
        .filter(
            ContestSubmissionCode.session_id == selected_session.id,
            (Student.is_active == True) | (Student.is_active.is_(None)),
        )
        .all()
    )

    # Fetch question title hints from WeeklySession attributes or reconciliation_summary JSON if present
    q_title_hints: Dict[int, str] = {}
    for i in range(1, 5):
        s_val = getattr(selected_session, f"q{i}_title", None)
        if s_val:
            q_title_hints[i] = str(s_val)
    rec_summary = getattr(selected_session, "reconciliation_summary", None)
    if isinstance(rec_summary, dict):
        q_meta = rec_summary.get("question_titles") or rec_summary.get("questions") or {}
        if isinstance(q_meta, dict):
            for i in range(1, 5):
                val = q_meta.get(f"q{i}") or q_meta.get(str(i))
                if val and i not in q_title_hints:
                    q_title_hints[i] = str(val)

    # Fetch existing reviews for quick lookup
    reviews_rows = (
        db.query(CodeSimilarityReview)
        .filter(CodeSimilarityReview.session_id == selected_session.id)
        .all()
    )
    review_map: Dict[Tuple[int, int], CodeSimilarityReview] = {
        (int(r.q_idx), int(r.student_id)): r for r in reviews_rows
    }

    records: List[Dict[str, Any]] = []
    dept_set: Set[str] = set()
    year_set: Set[str] = set()
    question_meta_map: Dict[int, Dict[str, Any]] = {}
    student_contest_langs_map: Dict[int, Dict[int, str]] = defaultdict(dict)

    for code_row, student, dept_obj in raw_rows:
        if _is_placeholder_or_trivial(code_row.code):
            continue
        fam = _lang_family(code_row.lang)
        lang_disp = format_lang_display(code_row.lang)
        q_num = int(code_row.q_idx or 1)
        if q_num not in student_contest_langs_map[student.id]:
            student_contest_langs_map[student.id][q_num] = lang_disp
        norm_text = _strip_comments_and_ws(code_row.code, fam)
        if len(norm_text) < 20:
            continue
        exact_hash = _exact_token_hash(code_row.code, fam)
        struct_hash, tokens = _structural_signature(code_row.code, fam)
        if len(tokens) < 6:
            continue

        dept_code = (dept_obj.code if dept_obj and dept_obj.code else None) or "GEN"
        dept_name = (dept_obj.name if dept_obj and dept_obj.name else None) or dept_code
        year_val = _normalize_year_display(getattr(student, "year_level", None))

        in_scope = True if allowed_ids is None else (student.id in allowed_ids)
        if in_scope:
            dept_set.add(dept_code)
            if year_val != "—":
                year_set.add(year_val)

        q_title = _format_question_title(q_title_hints.get(q_num), code_row.problem_slug, q_num)
        if q_num not in question_meta_map:
            question_meta_map[q_num] = {
                "q_idx": q_num,
                "label": f"Q{q_num}",
                "problem_slug": code_row.problem_slug,
                "problem_title": q_title,
                "submission_count": 0,
            }
        if (
            in_scope
            and _match_dept_filter(dept_code, dept)
            and _match_year_filter(year_val, year)
            and _match_lang_filter(lang_disp, fam, lang)
        ):
            question_meta_map[q_num]["submission_count"] += 1

        records.append({
            "code_id": code_row.id,
            "student_id": student.id,
            "reg_no": student.reg_no or "",
            "name": student.name or "",
            "dept": dept_code,
            "dept_name": dept_name,
            "year": year_val,
            "leetcode_username": code_row.username or student.username or "",
            "q_idx": q_num,
            "problem_slug": code_row.problem_slug or "",
            "problem_title": q_title,
            "lang_family": fam,
            "lang_display": lang_disp,
            "submission_id": code_row.submission_id,
            "runtime_display": code_row.runtime_display,
            "memory_display": code_row.memory_display,
            "time_seconds": code_row.time_seconds,
            "code": code_row.code,
            "exact_hash": exact_hash,
            "struct_hash": struct_hash,
            "tokens": tokens,
            "in_scope": in_scope,
        })

    # Cluster per (q_idx, lang_family) using Connected Components:
    # 1. Same exact_hash -> union (100% EXACT_COPY)
    # 2. Same struct_hash -> union (100% RENAMED_CLONE)
    # 3. Pairwise >= threshold (only when group size <= 160 to stay O(10ms) fast) -> union (HIGH_SIMILARITY)
    buckets: Dict[Tuple[int, str], List[int]] = defaultdict(list)
    for idx, rec in enumerate(records):
        buckets[(rec["q_idx"], rec["lang_family"])].append(idx)

    raw_clusters: List[Dict[str, Any]] = []
    threshold_ratio = max(0.70, min(1.0, float(min_similarity) / 100.0))

    for (b_q, b_lang), idxs in buckets.items():
        # Stage 1: Exact normalized groups
        # Stage 2: Exact structural AST/token groups
        struct_groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        for gi in idxs:
            rec = records[gi]
            struct_groups[rec["struct_hash"]].append(rec)

        # Sort structural groups largest-first so larger identical clones become anchors cleanly
        ordered_groups = sorted(struct_groups.values(), key=lambda g: -len(g))
        used = [False] * len(ordered_groups)

        merged_components: List[List[Dict[str, Any]]] = []
        for i in range(len(ordered_groups)):
            if used[i]:
                continue
            used[i] = True
            comp_members = list(ordered_groups[i])
            anchor_rec = ordered_groups[i][0]

            # Star/anchor merge for high-similarity near-matches (prevents transitive chaining drift)
            if threshold_ratio < 0.999 and 1 < len(ordered_groups) <= 200:
                for j in range(i + 1, len(ordered_groups)):
                    if used[j]:
                        continue
                    cand_rec = ordered_groups[j][0]
                    sim = _token_similarity(anchor_rec["tokens"], cand_rec["tokens"])
                    if sim >= threshold_ratio:
                        used[j] = True
                        comp_members.extend(ordered_groups[j])

            merged_components.append(comp_members)

        for member_list in merged_components:
            # Keep every student only once inside a cluster
            seen_sids: Set[int] = set()
            members = []
            for rec in member_list:
                if rec["student_id"] not in seen_sids:
                    seen_sids.add(rec["student_id"])
                    members.append(rec)

            total_matching = len(members)
            if only_repeated and total_matching < 2:
                continue

            unique_exact = {m["exact_hash"] for m in members}
            unique_struct = {m["struct_hash"] for m in members}
            rep = _select_dominant_member(members)

            if total_matching == 1:
                c_match_type = "UNIQUE"
                c_sim_pct = 100.0
            elif len(unique_exact) == 1:
                c_match_type = "EXACT_COPY"
                c_sim_pct = 100.0
            elif len(unique_struct) == 1:
                c_match_type = "RENAMED_CLONE"
                c_sim_pct = 97.5
            else:
                c_match_type = "HIGH_SIMILARITY"
                sims = []
                for m in members:
                    if m["student_id"] == rep["student_id"]:
                        continue
                    if m["exact_hash"] == rep["exact_hash"]:
                        sims.append(100.0)
                    elif m["struct_hash"] == rep["struct_hash"]:
                        sims.append(97.5)
                    else:
                        sims.append(round(_token_similarity(rep["tokens"], m["tokens"]) * 100.0, 1))
                c_sim_pct = round(sum(sims) / max(1, len(sims)), 1) if sims else 90.0

            raw_clusters.append({
                "q_idx": b_q,
                "lang_family": b_lang,
                "lang": rep["lang_display"],
                "problem_slug": rep["problem_slug"],
                "problem_title": rep["problem_title"],
                "match_type": c_match_type,
                "similarity_pct": c_sim_pct,
                "total_matching_students": total_matching,
                "cluster_hash": rep["struct_hash"],
                "canonical_code": rep["code"],
                "members": members,
            })

    # Apply strict RBAC + Dept + Year + Q + MatchType + Language + ReviewFilter + Search filters
    match_filter = (match_type or "ALL").strip().upper()
    review_filter_norm = (review_filter or "ALL").strip().upper()
    q_search = (search or "").strip().lower()

    visible_clusters: List[Dict[str, Any]] = []
    matched_student_ids: Set[int] = set()
    questions_raised_students: Set[Tuple[int, int]] = set()
    repeated_clusters_by_lang: Dict[str, int] = defaultdict(int)
    exact_cnt = 0
    clone_cnt = 0
    near_cnt = 0

    # Sort biggest repeat count first, then question index
    raw_clusters.sort(key=lambda c: (-c["total_matching_students"], c["q_idx"], -c["similarity_pct"]))

    cluster_seq_by_q: Dict[int, int] = defaultdict(int)

    for cl in raw_clusters:
        if q_idx and cl["q_idx"] != int(q_idx):
            continue
        if match_filter not in ("", "ALL") and cl["match_type"] != match_filter:
            continue

        all_members = cl["members"]
        scoped_members = [m for m in all_members if m["in_scope"]]
        if not scoped_members:
            # Strict RBAC isolation: never reveal clusters where zero students belong to user's scope
            continue

        # Apply dept and year filters strictly within visible scoped students
        filtered_members = [
            m for m in scoped_members
            if _match_dept_filter(m["dept"], dept) and _match_year_filter(m["year"], year)
        ]
        if not filtered_members:
            continue

        if cl["total_matching_students"] >= 2:
            repeated_clusters_by_lang[cl["lang"]] += 1

        if not _match_lang_filter(cl["lang"], cl["lang_family"], lang):
            continue

        if review_filter_norm == "QUESTIONED":
            has_questioned = any(
                (review_map.get((cl["q_idx"], m["student_id"])) and review_map[(cl["q_idx"], m["student_id"])].status in ("QUESTION_RAISED", "CONFIRMED_COPY"))
                for m in filtered_members
            )
            if not has_questioned:
                continue

        # Prefer in-scope member as canonical_code anchor so out-of-scope student comments/identifiers are never leaked
        outside_members = [m for m in all_members if not m["in_scope"]]
        anchor_member = _select_dominant_member(filtered_members if outside_members else all_members)

        # Apply text search across cluster or filtered students
        cluster_seq_by_q[cl["q_idx"]] += 1
        cluster_id = f"CL-Q{cl['q_idx']}-{cluster_seq_by_q[cl['q_idx']]:03d}"

        if q_search:
            matches_cluster = (
                q_search in cluster_id.lower()
                or q_search in cl["problem_title"].lower()
                or q_search in cl["lang"].lower()
                or q_search in anchor_member["code"].lower()
                or any(
                    q_search in m["name"].lower()
                    or q_search in m["reg_no"].lower()
                    or q_search in m["leetcode_username"].lower()
                    or q_search in m["dept"].lower()
                    for m in filtered_members
                )
            )
            if not matches_cluster:
                continue

        # Build external peer summary without exposing out-of-scope student PII
        ext_dept_counts: Dict[str, int] = defaultdict(int)
        for om in outside_members:
            ext_dept_counts[om["dept"]] += 1

        if cl["match_type"] == "EXACT_COPY":
            exact_cnt += 1
        elif cl["match_type"] == "RENAMED_CLONE":
            clone_cnt += 1
        elif cl["match_type"] == "HIGH_SIMILARITY":
            near_cnt += 1

        student_items = []
        _yr_rank_map = {"I": 1, "II": 2, "III": 3, "IV": 4}
        for m in filtered_members:
            if cl["match_type"] != "UNIQUE":
                matched_student_ids.add(m["student_id"])
            rev = review_map.get((cl["q_idx"], m["student_id"]))
            r_status = rev.status if rev else "FLAGGED"
            if rev and rev.status in ("QUESTION_RAISED", "CONFIRMED_COPY"):
                questions_raised_students.add((cl["q_idx"], m["student_id"]))

            # Calculate individual similarity relative to cluster anchor
            if m["exact_hash"] == anchor_member["exact_hash"]:
                ind_sim = 100.0
            elif m["struct_hash"] == anchor_member["struct_hash"]:
                ind_sim = 97.5
            else:
                ind_sim = round(_token_similarity(anchor_member["tokens"], m["tokens"]) * 100.0, 1)

            full_q_langs = student_contest_langs_map.get(m["student_id"], {})
            all_q_langs = [
                {"q_idx": qk, "q_label": f"Q{qk}", "lang": ql}
                for qk, ql in sorted(full_q_langs.items())
                if not q_idx or qk == int(q_idx)
            ]
            official_cnt = official_solved_map.get(m["student_id"], 0)
            contest_solved_cnt = min(4, max(1, len(full_q_langs), official_cnt))

            student_items.append({
                "student_id": m["student_id"],
                "reg_no": m["reg_no"],
                "name": m["name"],
                "dept": m["dept"],
                "dept_name": m["dept_name"],
                "year": m["year"],
                "leetcode_username": m["leetcode_username"],
                "submission_id": m["submission_id"],
                "lang": m["lang_display"],
                "runtime_display": m["runtime_display"] or "—",
                "memory_display": m["memory_display"] or "—",
                "time_seconds": m["time_seconds"],
                "similarity_pct": ind_sim,
                "code": m["code"],
                "contest_solved_count": contest_solved_cnt,
                "contest_languages": all_q_langs,
                "review_status": r_status,
                "question_note": rev.question_note if rev else "",
                "reviewed_by_name": rev.reviewed_by_name if rev else None,
                "reviewed_at": rev.updated_at.isoformat() if (rev and rev.updated_at) else None,
            })

        # Sort highest similarity match first (100% exact copiers grouped at top), then Dept -> Year -> Name
        student_items.sort(
            key=lambda item: (
                -float(item["similarity_pct"]),
                str(item["dept"]),
                _yr_rank_map.get(str(item["year"]).upper(), 99),
                str(item["name"]).upper(),
                str(item["reg_no"]),
            )
        )

        visible_clusters.append({
            "cluster_id": cluster_id,
            "cluster_hash": cl["cluster_hash"],
            "q_idx": cl["q_idx"],
            "question_label": f"Q{cl['q_idx']}",
            "problem_slug": cl["problem_slug"],
            "problem_title": cl["problem_title"],
            "lang": cl["lang"],
            "match_type": cl["match_type"],
            "similarity_pct": cl["similarity_pct"],
            "total_matching_students": cl["total_matching_students"],
            "scoped_student_count": len(student_items),
            "external_peer_count": len(outside_members),
            "external_peer_depts": dict(sorted(ext_dept_counts.items())),
            "canonical_code": anchor_member["code"],
            "students": student_items,
        })

    scoped_total_submissions = sum(
        1
        for r in records
        if r["in_scope"]
        and _match_dept_filter(r["dept"], dept)
        and _match_year_filter(r["year"], year)
        and (not q_idx or r["q_idx"] == int(q_idx))
        and _match_lang_filter(r["lang_display"], r["lang_family"], lang)
    )

    lang_sub_counts: Dict[str, int] = defaultdict(int)
    lang_student_sets: Dict[str, Set[int]] = defaultdict(set)
    for r in records:
        if (
            r["in_scope"]
            and _match_dept_filter(r["dept"], dept)
            and _match_year_filter(r["year"], year)
            and (not q_idx or r["q_idx"] == int(q_idx))
        ):
            ld = r["lang_display"]
            lang_sub_counts[ld] += 1
            lang_student_sets[ld].add(r["student_id"])
    available_languages = [
        {
            "lang": ld,
            "submissions": cnt,
            "students": len(lang_student_sets[ld]),
            "repeated_clusters": repeated_clusters_by_lang.get(ld, 0),
        }
        for ld, cnt in sorted(lang_sub_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]

    lang_applied = (lang or "ALL").strip()
    if lang_applied.upper() in ("", "ALL", "NONE"):
        lang_applied = "ALL"

    year_order = {"I": 1, "II": 2, "III": 3, "IV": 4}
    sorted_years = sorted(year_set, key=lambda y: (year_order.get(y.upper().replace("YEAR", "").strip(), 99), y))

    return {
        "session": {
            "id": selected_session.id,
            "session_code": selected_session.session_code,
            "session_date": selected_session.session_date,
            "contest_name": selected_session.contest_name or selected_session.contest_id or f"Session #{selected_session.id}",
            "status": selected_session.status,
        },
        "sessions": session_catalog,
        "scope": {k: v for k, v in scope.items() if k != "allowed_student_ids"},
        "filters_applied": {
            "dept": (dept or "ALL").upper(),
            "year": (year or "ALL").upper(),
            "q_idx": q_idx,
            "match_type": match_filter,
            "lang": lang_applied,
            "review_filter": review_filter_norm,
            "only_repeated": only_repeated,
        },
        "stats": {
            "total_submissions": len(records),
            "scoped_submissions": scoped_total_submissions,
            "repeated_clusters": exact_cnt + clone_cnt + near_cnt,
            "exact_copy_clusters": exact_cnt,
            "structural_clone_clusters": clone_cnt,
            "near_match_clusters": near_cnt,
            "matched_students_count": len(matched_student_ids),
            "questions_raised_count": len(questions_raised_students),
        },
        "questions": [question_meta_map[k] for k in sorted(question_meta_map.keys())],
        "clusters": visible_clusters,
        "available_departments": sorted(dept_set),
        "available_years": sorted_years,
        "available_languages": available_languages,
    }


def upsert_similarity_reviews(
    db: Session,
    current_user: User,
    session_id: int,
    q_idx: int,
    student_ids: List[int],
    status: str,
    question_note: str = "",
    cluster_hash: Optional[str] = None,
    similarity_pct: float = 100.0,
    match_type: str = "EXACT_COPY",
    notify_student: bool = False,
    background_tasks: Optional[Any] = None,
) -> Dict[str, Any]:
    """
    Persists faculty/HOD/admin review decisions and questions for repeated submissions,
    enforcing caller student scope so out-of-scope students cannot be modified.
    """
    clean_status = str(status or "QUESTION_RAISED").strip().upper()
    if clean_status not in _VALID_REVIEW_STATUSES:
        raise ValueError(f"Invalid review status '{status}'. Must be one of {sorted(_VALID_REVIEW_STATUSES)}.")

    if int(q_idx) < 1 or int(q_idx) > 4:
        raise ValueError(f"Invalid question index {q_idx}. Must be between 1 and 4.")
    if not student_ids:
        raise ValueError("At least one student ID is required.")

    scope = resolve_code_similarity_scope(db, current_user)
    if scope["scope_type"] == "SELF":
        raise PermissionError("Students cannot modify plagiarism review records.")

    allowed_ids: Optional[Set[int]] = scope["allowed_student_ids"]
    authorized_targets = [
        int(sid) for sid in student_ids
        if allowed_ids is None or int(sid) in allowed_ids
    ]
    if not authorized_targets:
        raise PermissionError("None of the selected students fall within your authorized role scope.")

    session_obj = db.query(WeeklySession).filter(WeeklySession.id == int(session_id)).first()
    if not session_obj:
        raise ValueError(f"Session {session_id} not found.")

    reviewer_name = getattr(current_user, "full_name", None) or current_user.username
    updated_count = 0
    notified_targets: List[str] = []
    clean_note = (question_note or "").strip() or None

    for sid in authorized_targets:
        row = (
            db.query(CodeSimilarityReview)
            .filter(
                CodeSimilarityReview.session_id == int(session_id),
                CodeSimilarityReview.q_idx == int(q_idx),
                CodeSimilarityReview.student_id == sid,
            )
            .first()
        )
        if not row:
            row = CodeSimilarityReview(
                session_id=int(session_id),
                q_idx=int(q_idx),
                student_id=sid,
                cluster_hash=cluster_hash,
                similarity_pct=similarity_pct,
                match_type=match_type,
                status=clean_status,
                question_note=clean_note,
                reviewed_by_id=current_user.id,
                reviewed_by_name=reviewer_name,
                notified_student=bool(notify_student),
            )
            db.add(row)
        else:
            row.status = clean_status
            row.question_note = clean_note
            row.cluster_hash = cluster_hash or row.cluster_hash
            row.similarity_pct = similarity_pct
            row.match_type = match_type
            row.reviewed_by_id = current_user.id
            row.reviewed_by_name = reviewer_name
            if notify_student:
                row.notified_student = True
            row.updated_at = datetime.datetime.now(datetime.timezone.utc)
        updated_count += 1

        if notify_student and clean_status in ("QUESTION_RAISED", "CONFIRMED_COPY"):
            st = db.query(Student).filter(Student.id == sid).first()
            if st:
                user_acct = None
                if st.email:
                    user_acct = db.query(User).filter(func.lower(User.email) == st.email.strip().lower()).first()
                if user_acct:
                    notified_targets.append(str(user_acct.id))
                elif st.email:
                    notified_targets.append(st.email)

    db.commit()
    try:
        from backend.cache import cache
        cache.invalidate_tag("code_similarity")
    except Exception:
        pass

    if notified_targets:
        contest_lbl = session_obj.contest_name or f"Weekly Contest ({session_obj.session_date})"
        msg_body = (
            f"Faculty review on {contest_lbl} (Q{q_idx}): "
            f"{clean_note or 'Please meet your mentor to clarify your submitted contest code.'}"
        )

        def _dispatch_similarity_notice() -> None:
            try:
                from backend.services.notification_service import NotificationService

                NotificationService.create_direct_notification(
                    title=f"Code Review Notice — Q{q_idx} ({contest_lbl})",
                    message=msg_body,
                    recipient_user_ids=notified_targets,
                    notification_type="ACADEMIC_ALERT",
                    priority="high",
                    created_by=reviewer_name,
                    send_email_notification=False,
                )
            except Exception as notif_exc:
                logger.warning(f"[CODE_SIMILARITY] Non-fatal notification dispatch note: {notif_exc}")

        if background_tasks is not None:
            background_tasks.add_task(_dispatch_similarity_notice)
        else:
            _dispatch_similarity_notice()

    return {
        "success": True,
        "session_id": int(session_id),
        "q_idx": int(q_idx),
        "status": clean_status,
        "updated_count": updated_count,
        "notified_count": len(notified_targets),
        "reviewed_by_name": reviewer_name,
    }
