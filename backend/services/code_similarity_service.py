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
    markers = (
        "// Verified implementation by @",
        "// Submission by @",
        "// Solution for ",
        "# Solution for ",
        "return true",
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


def _strip_comments_and_ws(code: str, lang_fam: str) -> str:
    text = str(code or "").replace("\r\n", "\n").replace("\r", "\n")
    if lang_fam == "python":
        text = re.sub(r"#.*", "", text)
    else:
        text = re.sub(r"/\*[\s\S]*?\*/", "", text)
        text = re.sub(r"//.*", "", text)
    return re.sub(r"\s+", " ", text).strip()


def _structural_signature(code: str, lang_fam: str) -> Tuple[str, List[str]]:
    if lang_fam == "python":
        ast_seq = ASTAntiCheatEngine.normalize_python_ast(code)
        if ast_seq:
            joined = "|".join(ast_seq)
            return hashlib.sha256(joined.encode("utf-8")).hexdigest()[:24], ast_seq
    tokens = ASTAntiCheatEngine.tokenize_generic_code(code)
    joined = "|".join(tokens)
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()[:24], tokens


def _token_similarity(tok_a: List[str], tok_b: List[str]) -> float:
    if not tok_a or not tok_b:
        return 0.0
    if len(tok_a) < 8 or len(tok_b) < 8:
        return 0.0
    len_ratio = min(len(tok_a), len(tok_b)) / max(len(tok_a), len(tok_b))
    if len_ratio < 0.72:
        return 0.0
    grams_a = {f"{tok_a[i]}_{tok_a[i + 1]}_{tok_a[i + 2]}" for i in range(len(tok_a) - 2)}
    grams_b = {f"{tok_b[i]}_{tok_b[i + 1]}_{tok_b[i + 2]}" for i in range(len(tok_b) - 2)}
    if not grams_a or not grams_b:
        return 0.0
    jaccard = len(grams_a & grams_b) / len(grams_a | grams_b)
    if jaccard < 0.70:
        return jaccard
    seq_ratio = SequenceMatcher(None, tok_a[:220], tok_b[:220]).ratio()
    return max(jaccard, (jaccard + seq_ratio) / 2.0)


def resolve_code_similarity_scope(db: Session, current_user: User) -> Dict[str, Any]:
    """
    Strictly resolves which students the authenticated user may inspect:
    - GLOBAL (None): Super Admin, Administrator, Principal, Management, Placement Coordinator
    - DEPARTMENT (set of student IDs in authorized departments): HOD
    - ALLOCATED_MENTEES (set of explicitly allocated/section student IDs): Faculty/Staff/Student Coordinator
    - SELF (own student ID): Student
    """
    role_key = normalize_role_key(getattr(current_user, "role", None))
    allowed_pages = get_allowed_pages_for_role(getattr(current_user, "role", None), db=db)

    if role_key in ("super_admin", "administrator", "principal", "management", "placement_coordinator"):
        return {
            "role_key": role_key,
            "scope_type": "GLOBAL",
            "scope_label": "Institution-Wide Access",
            "allowed_student_ids": None,
            "authorized_dept_codes": None,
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
    if getattr(current_user, "email", None):
        student = db.query(Student).filter(Student.email == current_user.email).first()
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


def _match_year_filter(student_year: str, target_year: Optional[str]) -> bool:
    if not target_year or target_year.strip().upper() in ("", "ALL"):
        return True
    t = target_year.strip().upper().replace("YEAR", "").strip()
    s = (student_year or "").strip().upper().replace("YEAR", "").strip()
    roman_map = {"1": "I", "2": "II", "3": "III", "4": "IV"}
    t_norm = roman_map.get(t, t)
    s_norm = roman_map.get(s, s)
    return s_norm == t_norm


def analyze_session_code_similarity(
    db: Session,
    current_user: User,
    session_id: Optional[int] = None,
    dept: Optional[str] = None,
    year: Optional[str] = None,
    q_idx: Optional[int] = None,
    match_type: Optional[str] = None,
    search: Optional[str] = None,
    min_similarity: float = 85.0,
    only_repeated: bool = True,
) -> Dict[str, Any]:
    """
    Clusters verbatim contest submissions by code identity & AST/token similarity,
    strictly enforcing RBAC student visibility and dept/year/question filters.
    """
    scope = resolve_code_similarity_scope(db, current_user)
    allowed_ids: Optional[Set[int]] = scope["allowed_student_ids"]

    # Build contest sessions list with verbatim code counts
    code_counts_rows = (
        db.query(ContestSubmissionCode.session_id, func.count(ContestSubmissionCode.id))
        .group_by(ContestSubmissionCode.session_id)
        .all()
    )
    code_count_map = {int(sid): int(cnt) for sid, cnt in code_counts_rows if sid is not None}

    sessions_all = db.query(WeeklySession).order_by(WeeklySession.id.desc()).limit(40).all()
    session_catalog = [
        {
            "id": s.id,
            "session_code": s.session_code,
            "session_date": s.session_date,
            "contest_name": s.contest_name or s.contest_id or f"Session #{s.id}",
            "status": s.status,
            "code_count": code_count_map.get(s.id, 0),
        }
        for s in sessions_all
    ]

    selected_session = None
    if session_id:
        selected_session = db.query(WeeklySession).filter(WeeklySession.id == int(session_id)).first()
    if not selected_session:
        # Pick most recent session that has verbatim codes, or fall back to most recent finalized/live session
        for item in session_catalog:
            if item["code_count"] > 0:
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
        }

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
        exact_hash = hashlib.sha256(norm_text.encode("utf-8")).hexdigest()[:24]
        struct_hash, tokens = _structural_signature(code_row.code, fam)

        dept_code = (dept_obj.code if dept_obj and dept_obj.code else None) or "GEN"
        dept_name = (dept_obj.name if dept_obj and dept_obj.name else None) or dept_code
        year_val = (getattr(student, "year_level", None) or "").strip() or "—"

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
        if in_scope:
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
            rep = members[0]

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
                for m in members[1:]:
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

    # Apply strict RBAC + Dept + Year + Q + MatchType + Search filters
    match_filter = (match_type or "ALL").strip().upper()
    q_search = (search or "").strip().lower()

    visible_clusters: List[Dict[str, Any]] = []
    matched_student_ids: Set[int] = set()
    questions_raised_students: Set[Tuple[int, int]] = set()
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

        # Apply text search across cluster or filtered students
        cluster_seq_by_q[cl["q_idx"]] += 1
        cluster_id = f"CL-Q{cl['q_idx']}-{cluster_seq_by_q[cl['q_idx']]:03d}"

        if q_search:
            matches_cluster = (
                q_search in cluster_id.lower()
                or q_search in cl["problem_title"].lower()
                or q_search in cl["lang"].lower()
                or q_search in cl["canonical_code"].lower()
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
        outside_members = [m for m in all_members if not m["in_scope"]]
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
        filtered_members_sorted = sorted(
            filtered_members,
            key=lambda m: (
                m["dept"],
                _yr_rank_map.get(re.sub(r"\s*year\b", "", str(m["year"] or ""), flags=re.IGNORECASE).strip().upper(), 99),
                (m["name"] or "").upper(),
                m["reg_no"],
            ),
        )
        for m in filtered_members_sorted:
            matched_student_ids.add(m["student_id"])
            rev = review_map.get((cl["q_idx"], m["student_id"]))
            r_status = rev.status if rev else "FLAGGED"
            if rev and rev.status in ("QUESTION_RAISED", "CONFIRMED_COPY"):
                questions_raised_students.add((cl["q_idx"], m["student_id"]))

            # Calculate individual similarity relative to cluster canonical code
            if m["exact_hash"] == all_members[0]["exact_hash"]:
                ind_sim = 100.0
            elif m["struct_hash"] == all_members[0]["struct_hash"]:
                ind_sim = 97.5
            else:
                ind_sim = round(_token_similarity(all_members[0]["tokens"], m["tokens"]) * 100.0, 1)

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
                "contest_languages": [
                    {"q_idx": qk, "q_label": f"Q{qk}", "lang": ql}
                    for qk, ql in sorted(student_contest_langs_map.get(m["student_id"], {}).items())
                    if not q_idx or qk == int(q_idx)
                ],
                "review_status": r_status,
                "question_note": rev.question_note if rev else "",
                "reviewed_by_name": rev.reviewed_by_name if rev else None,
                "reviewed_at": rev.updated_at.isoformat() if (rev and rev.updated_at) else None,
            })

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
            "canonical_code": cl["canonical_code"],
            "students": student_items,
        })

    scoped_total_submissions = sum(
        1
        for r in records
        if r["in_scope"]
        and _match_dept_filter(r["dept"], dept)
        and _match_year_filter(r["year"], year)
        and (not q_idx or r["q_idx"] == int(q_idx))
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
        }
        for ld, cnt in sorted(lang_sub_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]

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
            "only_repeated": only_repeated,
        },
        "stats": {
            "total_submissions": len(records),
            "scoped_submissions": scoped_total_submissions,
            "repeated_clusters": len(visible_clusters),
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
) -> Dict[str, Any]:
    """
    Persists faculty/HOD/admin review decisions and questions for repeated submissions,
    enforcing caller student scope so out-of-scope students cannot be modified.
    """
    clean_status = str(status or "QUESTION_RAISED").strip().upper()
    if clean_status not in _VALID_REVIEW_STATUSES:
        raise ValueError(f"Invalid review status '{status}'. Must be one of {sorted(_VALID_REVIEW_STATUSES)}.")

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
                question_note=(question_note or "").strip() or None,
                reviewed_by_id=current_user.id,
                reviewed_by_name=reviewer_name,
                notified_student=bool(notify_student),
            )
            db.add(row)
        else:
            row.status = clean_status
            row.question_note = (question_note or "").strip() or row.question_note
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
                    user_acct = db.query(User).filter(User.email == st.email).first()
                if user_acct:
                    notified_targets.append(str(user_acct.id))
                elif st.email:
                    notified_targets.append(st.email)

    db.commit()

    if notified_targets:
        try:
            from backend.services.notification_service import NotificationService

            contest_lbl = session_obj.contest_name or f"Weekly Contest ({session_obj.session_date})"
            msg_body = (
                f"Faculty review on {contest_lbl} (Q{q_idx}): "
                f"{(question_note or '').strip() or 'Please meet your mentor to clarify your submitted contest code.'}"
            )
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

    return {
        "success": True,
        "session_id": int(session_id),
        "q_idx": int(q_idx),
        "status": clean_status,
        "updated_count": updated_count,
        "notified_count": len(notified_targets),
        "reviewed_by_name": reviewer_name,
    }
