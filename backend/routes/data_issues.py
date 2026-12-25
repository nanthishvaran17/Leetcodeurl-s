import re
import datetime
import io
from backend.time_utils import now_ist
from typing import List, Optional, Any
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session, joinedload

from backend.database import get_db
from backend.models import Student, LeetCodeProfileStats, Department, AuditLog
from backend.leetcode_client import fetch_leetcode_profile_sync, extract_leetcode_username
from backend.logger import logger
from backend.security import require_security_access
from backend.constants import is_production_department, is_test_student_record, get_test_student_exclusion_clauses

router = APIRouter(prefix="/data-issues", tags=["Student Data Issues & Recovery"])


def _resolve_student_dept_info(student: Student) -> tuple[str, str]:
    """Resolves canonical (department_code, department_name) without falling back to test 'CSE'."""
    if student.department:
        code = (student.department.code or "").strip()
        name = (student.department.name or code or "Department").strip()
        if code.upper() == "IT":
            name = "Information Technology"
        return (code or name, name)

    reg = (student.reg_no or "").strip().upper()
    if "CC" in reg or "CYBER" in reg:
        return ("CSE(CS)", "Computer Science and Engineering (Cyber Security)")
    if "CI" in reg or "IOT" in reg:
        return ("CSE(IOT)", "Computer Science and Engineering (IoT)")
    if "IT" in reg:
        return ("IT", "Information Technology")
    return ("UNASSIGNED", "Unassigned Department")


def _load_scoped_active_students(db: Session, current_user: Any) -> List[Student]:
    """Loads active genuine production students within the caller's RBAC scope."""
    from backend.services.authorization_service import apply_role_based_student_filter

    query = (
        db.query(Student)
        .outerjoin(Department, Student.department_id == Department.id)
        .options(joinedload(Student.stats), joinedload(Student.department))
        .filter(Student.is_active == True, *get_test_student_exclusion_clauses(Student))
    )
    if current_user and hasattr(current_user, "role"):
        query = apply_role_based_student_filter(query, current_user, db)

    raw_students = query.all()
    return [
        s for s in raw_students
        if not is_test_student_record(s.reg_no, s.name)
        and (s.department is None or is_production_department(str(s.department.code or ""), str(s.department.name or "")))
    ]

# Helper: Classify a student's data issue using mutually exclusive strict priority
def matches_department_filter(c_dept_code: str, c_dept_name: str, target_dept: str) -> bool:
    """
    Robust department filter preventing substring false-positives
    (e.g. prevents 'IT' from matching 'Cyber Security' or 'Communication',
    and strictly isolates 'CSE(CS)' from 'CSE(IOT)' or generic 'CSE').
    """
    code = (c_dept_code or "").strip().upper()
    name = (c_dept_name or "").strip().upper()
    target = (target_dept or "").strip().upper()

    if not target or target == "ALL":
        return True

    # 1. Exact match on department code (e.g. "IT" == "IT", "CSE(CS)" == "CSE(CS)")
    if code == target:
        return True

    # 2. Alphanumeric normalized code match (e.g. "CSECS" == "CSECS", "CSEIOT" == "CSEIOT")
    clean_code = re.sub(r'[^A-Z0-9]', '', code)
    clean_target = re.sub(r'[^A-Z0-9]', '', target)
    if clean_code and clean_target and clean_code == clean_target:
        return True

    # 3. IT / Information Technology specific check (never match "Security" or "Communication")
    if target in ["IT", "BTECH IT", "B.TECH IT", "INFO TECH", "INFORMATION TECHNOLOGY"]:
        return code == "IT" or "INFORMATION TECHNOLOGY" in name

    # 4. Cyber Security specific check (MUST NOT match IoT or generic CSE!)
    if clean_target in ["CSECS", "CYBER", "CYBERSECURITY", "CS"]:
        if "IOT" in clean_code or "INTERNET OF THINGS" in name:
            return False
        return clean_code == "CSECS" or "CYBER" in name or "(CS)" in code or "-CS" in code or "_CS" in code

    # 5. IoT specific check (MUST NOT match Cyber Security!)
    if clean_target in ["CSEIOT", "IOT", "INTERNETOFTHINGS"]:
        if "CYBER" in clean_code or "CYBER" in name:
            return False
        return clean_code == "CSEIOT" or "IOT" in clean_code or "INTERNET OF THINGS" in name or "(IOT)" in code

    # 6. Word-boundary regex match on name or code to avoid substring collisions
    pattern = r'\b' + re.escape(target) + r'\b'
    if re.search(pattern, name) or re.search(pattern, code):
        return True

    return False


def classify_student_issue(student: Student, duplicate_usernames: Optional[set] = None) -> dict:
    stats = student.stats
    username = (student.username or "").strip()
    leetcode_url = (student.leetcode_url or "").strip()
    
    # 1. Canonical LeetCode Profile URL generator
    canonical_url = None
    if username:
        canonical_url = f"https://leetcode.com/u/{username}/"
    elif leetcode_url and ("leetcode.com" in leetcode_url or "leetcode.cn" in leetcode_url):
        extracted = extract_leetcode_username(leetcode_url)
        if extracted:
            canonical_url = f"https://leetcode.com/u/{extracted}/"

    # Default issue classification
    issue_category = "HEALTHY"
    issue_label = "Healthy Record"
    severity = "HEALTHY"
    error_desc = "Profile verified, synced, and active in evaluation."
    recommended_action = "Routine monitoring."
    url_status = "VERIFIED"

    # Check 1: Missing Username
    if not username and not leetcode_url:
        issue_category = "MISSING_USERNAME"
        issue_label = "Missing Username"
        severity = "CRITICAL"
        error_desc = "LeetCode username is not configured for this student."
        recommended_action = "Add valid LeetCode username in profile."
        url_status = "NO_USERNAME"
        canonical_url = None

    # Check 1.5: Duplicate Username
    elif username and duplicate_usernames and username.lower() in duplicate_usernames:
        issue_category = "DUPLICATE_USERNAME"
        issue_label = "Duplicate Username"
        severity = "CRITICAL"
        error_desc = f"LeetCode username '{username}' is assigned to multiple students in the roster."
        recommended_action = "Update student profile with unique LeetCode username."
        url_status = "NEEDS_CHECK"

    # Check 2: Invalid / Unverifiable URL
    elif not canonical_url:
        issue_category = "INVALID_URL"
        issue_label = "Invalid Profile URL"
        severity = "CRITICAL"
        error_desc = "Stored profile URL is malformed or invalid."
        recommended_action = "Repair stored LeetCode URL."
        url_status = "INVALID"

    # Check 3: Profile Not Found on LeetCode
    elif stats and (stats.status == "PROFILE NOT FOUND" or stats.error_code == "PROFILE_NOT_FOUND"):
        issue_category = "INVALID_USERNAME"
        issue_label = "Profile Not Found"
        severity = "CRITICAL"
        error_desc = stats.error_message or f"LeetCode user '{username}' could not be resolved on LeetCode servers."
        recommended_action = "Verify and correct LeetCode username."
        url_status = "INVALID"

    # Check 4: Data Mismatch / Integrity Conflict
    elif stats and (stats.sync_status == "mismatch" or stats.validation_status == "mismatch"):
        issue_category = "DATA_MISMATCH"
        issue_label = "Data Mismatch"
        severity = "WARNING"
        error_desc = stats.error_message or "Stored solved count differs from verified public profile."
        recommended_action = "Trigger deep reconciliation sync."
        url_status = "NEEDS_CHECK"

    # Check 5: Sync Failed (only if current sync is actually failed and not verified/successful)
    elif stats and (
        stats.sync_status == "failed" or
        (stats.status and stats.status.startswith("INVALID")) or
        (stats.error_code and stats.sync_status not in ("success", "ok") and stats.status not in ("verified", "OK", "SUCCESS"))
    ):
        issue_category = "SYNC_FAILED"
        issue_label = "Sync Failed"
        severity = "CRITICAL"
        error_desc = stats.error_message or "LeetCode profile fetch failed during the last synchronization."
        recommended_action = "Retry sync or check LeetCode API status."
        url_status = "NEEDS_CHECK"

    # Check 6: Never Synced
    elif not stats or stats.sync_status in ("not_started", "pending", None) or (stats.last_successful_sync is None and (stats.total_solved is None)):
        issue_category = "NEVER_SYNCED"
        issue_label = "Never Synced"
        severity = "CRITICAL"
        error_desc = "No successful synchronization has ever been recorded for this student."
        recommended_action = "Execute initial sync for this student."
        url_status = "NEEDS_CHECK"

    # Check 7: Stale Data (> 7 days since last successful sync)
    elif stats.last_successful_sync:
        now_dt = datetime.datetime.now(datetime.timezone.utc)
        sync_dt = stats.last_successful_sync
        if isinstance(sync_dt, datetime.datetime):
            if sync_dt.tzinfo is None:
                sync_dt = sync_dt.replace(tzinfo=datetime.timezone.utc)
            age_days = (now_dt - sync_dt).days
            if age_days >= 7:
                issue_category = "STALE_DATA"
                issue_label = "Stale Data"
                severity = "WARNING"
                error_desc = f"Last successful verification was {age_days} days ago (exceeds 7-day threshold)."
                recommended_action = "Trigger on-demand stats refresh."
                url_status = "VERIFIED"

    # Check 8: Not Started (0 Solved, but profile is verified)
    if issue_category == "HEALTHY" and stats and stats.total_solved == 0:
        issue_category = "NOT_STARTED"
        issue_label = "Not Started (0 Solved)"
        severity = "INFO"
        error_desc = "Student has a valid, verified LeetCode profile but has solved 0 problems."
        recommended_action = "Faculty mentoring and introductory problem assignment."
        url_status = "VERIFIED"

    # Use actual department name and code from DB (or derive from reg_no; never default to test 'CSE')
    dept_code, dept_name = _resolve_student_dept_info(student)
    short_dept = dept_code
    canonical_dept = dept_name

    from backend.time_utils import format_ist
    last_sync_str = "Never"
    if stats and stats.last_successful_sync:
        last_sync_str = format_ist(stats.last_successful_sync, "%d %b %Y, %I:%M %p IST")
    elif stats and stats.last_attempt_at:
        last_sync_str = f"Attempted: {format_ist(stats.last_attempt_at, '%d %b %Y, %I:%M %p IST')}"

    return {
        "id": student.id,
        "name": student.name,
        "reg_no": student.reg_no,
        "college": getattr(student, "college", None) or "NEC",
        "department_code": dept_code,
        "department_name": canonical_dept,
        "department_short": short_dept,
        "year_level": normalize_canonical_year(student.year_level),
        "username": username or None,
        "leetcode_url": canonical_url,
        "url_status": url_status,
        "issue_category": issue_category,
        "issue_label": issue_label,
        "severity": severity,
        "error_description": error_desc,
        "recommended_action": recommended_action,
        "total_solved": stats.total_solved if (stats and stats.total_solved is not None) else 0,
        "contest_rating": stats.contest_rating if (stats and stats.contest_rating is not None) else None,
        "sync_status": stats.sync_status if stats else "not_started",
        "last_sync": last_sync_str,
        "last_sync_raw": stats.last_successful_sync.isoformat() if (stats and stats.last_successful_sync) else None,
        "is_active": student.is_active
    }


def normalize_canonical_year(yr: Optional[str]) -> str:
    if not yr:
        return "II Year"
    clean = str(yr).strip().upper()
    
    # Direct exact & keyword checks
    if clean in ["1", "I", "1ST", "1ST YEAR", "1ST YR", "1 YR", "I YEAR", "I YR", "2030"] or "FIRST" in clean or "FRESH" in clean:
        return "I Year"
    if clean in ["2", "II", "2ND", "2ND YEAR", "2ND YR", "2 YR", "II YEAR", "II YR", "2029"] or "SECOND" in clean or "SOPHOMORE" in clean:
        return "II Year"
    if clean in ["3", "III", "3RD", "3RD YEAR", "3RD YR", "3 YR", "III YEAR", "III YR", "2028"] or "THIRD" in clean or "JUNIOR" in clean:
        return "III Year"
    if clean in ["4", "IV", "4TH", "4TH YEAR", "4TH YR", "4 YR", "IV YEAR", "IV YR", "2027", "2026"] or "FOURTH" in clean or "SENIOR" in clean:
        return "IV Year"

    # Prefix checks for strings like "3 - CSE", "3rd", "III-CS", "3 YR"
    if clean.startswith("1") or clean.startswith("I ") or clean == "I":
        return "I Year"
    if clean.startswith("2") or clean.startswith("II ") or clean == "II":
        return "II Year"
    if clean.startswith("3") or clean.startswith("III ") or clean == "III":
        return "III Year"
    if clean.startswith("4") or clean.startswith("IV ") or clean == "IV":
        return "IV Year"

    return "II Year"


@router.get("/summary")
def get_data_issues_summary(
    college: Optional[str] = Query("all", description="College filter e.g. NEC, NCT, all"),
    department: Optional[str] = Query("all", description="All or specific department code"),
    year_level: Optional[str] = Query("all", description="All, I Year, II Year, III Year, IV Year"),
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Data Issues Summary", dept_scoped=True))
):
    """
    Computes real, ground-truth issue counts across active production students in the caller's scope.
    """
    from backend.services.authorization_service import enforce_department_scope_for_user
    from backend.cache import cache

    scoped_dept = enforce_department_scope_for_user(db, current_user, department) if current_user else (department or "all")
    eff_college = (college or "all").strip()
    eff_year = (year_level or "all").strip()

    user_scope = f"{getattr(current_user, 'id', 'anon')}:{getattr(current_user, 'role', '')}" if current_user else "public"
    cache_key = f"data_issues_summary_v2:{user_scope}:{eff_college.upper()}:{scoped_dept.upper()}:{eff_year.upper()}"

    def _compute():
        students = _load_scoped_active_students(db, current_user)

        from collections import Counter
        all_usernames = [s.username.strip().lower() for s in students if s.username and s.username.strip()]
        dup_usernames = {u for u, cnt in Counter(all_usernames).items() if cnt > 1}

        classified = [classify_student_issue(s, dup_usernames) for s in students]

        if eff_college and eff_college.lower() != "all":
            classified = [
                c for c in classified
                if (c.get("college") or "NEC").strip().upper() == eff_college.upper()
            ]
        if scoped_dept and scoped_dept.upper() != "ALL":
            classified = [
                c for c in classified
                if matches_department_filter(c.get("department_code", ""), c.get("department_name", ""), scoped_dept)
            ]
        if eff_year and eff_year.lower() != "all":
            target_canonical = normalize_canonical_year(eff_year)
            classified = [
                c for c in classified
                if c["year_level"] == target_canonical or
                   c["year_level"].replace("Year", "").strip().upper() == target_canonical.replace("Year", "").strip().upper()
            ]

        counts = {
            "total_students": len(classified),
            "not_started": sum(1 for c in classified if c["issue_category"] == "NOT_STARTED"),
            "sync_failed": sum(1 for c in classified if c["issue_category"] == "SYNC_FAILED"),
            "never_synced": sum(1 for c in classified if c["issue_category"] == "NEVER_SYNCED"),
            "missing_username": sum(1 for c in classified if c["issue_category"] == "MISSING_USERNAME"),
            "duplicate_username": sum(1 for c in classified if c["issue_category"] == "DUPLICATE_USERNAME"),
            "invalid_username": sum(1 for c in classified if c["issue_category"] == "INVALID_USERNAME"),
            "invalid_url": sum(1 for c in classified if c["issue_category"] == "INVALID_URL"),
            "stale_data": sum(1 for c in classified if c["issue_category"] == "STALE_DATA"),
            "data_mismatch": sum(1 for c in classified if c["issue_category"] == "DATA_MISMATCH"),
            "healthy": sum(1 for c in classified if c["issue_category"] == "HEALTHY"),
            "critical_issues": sum(1 for c in classified if c["severity"] == "CRITICAL"),
            "warning_issues": sum(1 for c in classified if c["severity"] == "WARNING"),
        }

        # Department breakdown matrix
        dept_matrix = {}
        for c in classified:
            d = c["department_short"]
            if d not in dept_matrix:
                dept_matrix[d] = {
                    "department": d,
                    "total": 0,
                    "sync_failed": 0,
                    "missing_username": 0,
                    "not_started": 0,
                    "never_synced": 0,
                    "stale_data": 0,
                    "healthy": 0
                }
            dept_matrix[d]["total"] += 1
            cat = c["issue_category"].lower()
            if cat in dept_matrix[d]:
                dept_matrix[d][cat] += 1

        # Year breakdown matrix with canonical year normalization
        CANONICAL_YEARS = ["I Year", "II Year", "III Year", "IV Year"]
        year_matrix = {
            y: {
                "year": y,
                "total": 0,
                "sync_failed": 0,
                "missing_username": 0,
                "not_started": 0,
                "never_synced": 0,
                "stale_data": 0,
                "healthy": 0
            } for y in CANONICAL_YEARS
        }

        for c in classified:
            y = normalize_canonical_year(c["year_level"])
            if y not in year_matrix:
                year_matrix[y] = {
                    "year": y,
                    "total": 0,
                    "sync_failed": 0,
                    "missing_username": 0,
                    "not_started": 0,
                    "never_synced": 0,
                    "stale_data": 0,
                    "healthy": 0
                }
            year_matrix[y]["total"] += 1
            cat = c["issue_category"].lower()
            if cat in year_matrix[y]:
                year_matrix[y][cat] += 1

        final_year_breakdown = [row for row in year_matrix.values() if row["total"] > 0]

        return {
            "counts": counts,
            "dept_breakdown": list(dept_matrix.values()),
            "year_breakdown": final_year_breakdown
        }

    return cache.get_or_compute(cache_key, _compute, ttl_seconds=45, tags=["students", "data_issues"])


@router.get("/students")
def get_data_issues_students(
    department: Optional[str] = Query("all", description="All or specific department code"),
    year_level: Optional[str] = Query("all", description="All, II Year, III Year, IV Year"),
    issue_type: Optional[str] = Query("all", description="Specific issue category or critical"),
    search: Optional[str] = Query(None, description="Search term across name, reg_no, username, issue"),
    student_ids: Optional[str] = Query(None, description="Comma-separated student IDs for selected bulk operations"),
    limit: int = Query(500, ge=1, le=10000),
    college: Optional[str] = Query("all", description="College filter e.g. NEC, NCT, all"),
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Data Issues Students", dept_scoped=True))
):
    """
    Returns filtered student issues list with full URL validation metadata.
    """
    from backend.services.authorization_service import enforce_department_scope_for_user

    students = _load_scoped_active_students(db, current_user)

    from collections import Counter
    all_usernames = [s.username.strip().lower() for s in students if s.username and s.username.strip()]
    dup_usernames = {u for u, cnt in Counter(all_usernames).items() if cnt > 1}

    classified = [classify_student_issue(s, dup_usernames) for s in students]
    scoped_dept = enforce_department_scope_for_user(db, current_user, department) if current_user else (department or "all")
    all_classified = list(classified)
    college_scoped = list(classified)
    dept_scoped = list(classified)

    # 0. Filter by explicit student_ids if provided
    if student_ids and student_ids.strip():
        raw_ids = [int(x.strip()) for x in student_ids.split(",") if x.strip().isdigit()]
        if raw_ids:
            id_set = set(raw_ids)
            classified = [c for c in classified if c["id"] in id_set]

    # Filter by College
    if college and college.lower() != "all":
        c_upper = college.strip().upper()
        classified = [
            c for c in classified
            if (c.get("college") or "NEC").strip().upper() == c_upper
        ]
        college_scoped = [
            c for c in college_scoped
            if (c.get("college") or "NEC").strip().upper() == c_upper
        ]
    dept_scoped = list(college_scoped)

    # 1. Filter by Department (Strict canonical & boundary matching + RBAC dept lock)
    if scoped_dept and scoped_dept.upper() != "ALL":
        classified = [
            c for c in classified
            if matches_department_filter(c.get("department_code", ""), c.get("department_name", ""), scoped_dept)
        ]
        dept_scoped = [
            c for c in college_scoped
            if matches_department_filter(c.get("department_code", ""), c.get("department_name", ""), scoped_dept)
        ]

    # 2. Filter by Academic Year (Canonical normalization matching)
    if year_level and year_level.lower() != "all":
        target_canonical = normalize_canonical_year(year_level)
        classified = [
            c for c in classified
            if c["year_level"] == target_canonical or
               c["year_level"].replace("Year", "").strip().upper() == target_canonical.replace("Year", "").strip().upper()
        ]

    # 3. Filter by Issue Category
    if issue_type and issue_type.upper() != "ALL":
        i_upper = issue_type.upper()
        if i_upper == "CRITICAL":
            classified = [c for c in classified if c["severity"] == "CRITICAL"]
        elif i_upper == "WARNING":
            classified = [c for c in classified if c["severity"] == "WARNING"]
        elif i_upper == "ISSUES":
            classified = [c for c in classified if c["issue_category"] != "HEALTHY"]
        else:
            classified = [c for c in classified if c["issue_category"] == i_upper]

    fallback_used = False
    fallback_scope = None

    # 4. Search Filter (Name, Reg No, Username, multi-token & punctuation-insensitive matching + tiered fallback)
    if search and search.strip():
        q = " ".join(search.strip().lower().split())
        q_clean = re.sub(r'[^a-z0-9]', '', q)
        q_tokens = [tok for tok in re.split(r'[\s._-]+', q) if tok]

        def _matches(c: dict) -> bool:
            name_low = (c.get("name") or "").lower()
            reg_low = (c.get("reg_no") or "").lower()
            user_low = (c.get("username") or "").lower()
            label_low = (c.get("issue_label") or "").lower()
            desc_low = (c.get("error_description") or "").lower()

            # Direct substring match
            if q in name_low or q in reg_low or (user_low and q in user_low):
                return True
            if q in label_low or q in desc_low:
                return True

            # Normalized alphanumeric match (handles spaces/dots like "DHANUSHYA G.K" vs "DHANUSHYA GK")
            if q_clean:
                name_clean = re.sub(r'[^a-z0-9]', '', name_low)
                reg_clean = re.sub(r'[^a-z0-9]', '', reg_low)
                reg_short = reg_clean.replace("7322", "")
                if q_clean in name_clean or q_clean in reg_clean or q_clean in reg_short:
                    return True
                if user_low:
                    u_clean = re.sub(r'[^a-z0-9]', '', user_low)
                    if q_clean in u_clean:
                        return True

            # Multi-token match (handles reordered words or mixed name + reg/username tokens)
            if len(q_tokens) > 1:
                hay = f"{name_low} {reg_low} {user_low} {label_low}"
                hay_clean = re.sub(r'[^a-z0-9]', '', hay)
                if all(tok in hay or re.sub(r'[^a-z0-9]', '', tok) in hay_clean for tok in q_tokens):
                    return True

            return False

        # Tier 1: Exact active filters
        matches = [c for c in classified if _matches(c)]

        # Tier 2: Relax year & category inside active college + dept
        if not matches and (len(q_clean) >= 2 or len(q) >= 2):
            matches = [c for c in dept_scoped if _matches(c)]
            if matches:
                fallback_used = True
                fallback_scope = "dept"

        # Tier 3: Relax dept too inside active college
        if not matches and (len(q_clean) >= 2 or len(q) >= 2):
            matches = [c for c in college_scoped if _matches(c)]
            if matches:
                fallback_used = True
                fallback_scope = "college"

        # Tier 4: Global RBAC-scoped roster (even if College/Dept/Year/Category filter excluded them)
        if not matches and (len(q_clean) >= 2 or len(q) >= 2):
            matches = [c for c in all_classified if _matches(c)]
            if matches:
                fallback_used = True
                fallback_scope = "global"

        classified = matches

    return {
        "total_matched": len(classified),
        "fallback_used": fallback_used,
        "fallback_scope": fallback_scope,
        "students": classified[:limit]
    }


class VerifyUrlRequest(BaseModel):
    username: str

@router.post("/verify-url")
def verify_leetcode_url(req: VerifyUrlRequest):
    """
    Live on-demand validation of a LeetCode username.
    """
    parsed_user, _, _ = extract_leetcode_username(req.username)
    clean_user = (parsed_user or req.username or "").strip()
    if not clean_user:
        raise HTTPException(status_code=400, detail="LeetCode username cannot be empty.")

    try:
        profile = fetch_leetcode_profile_sync(clean_user, force_refresh=True)
        if not profile or (profile.get("total_solved") is None and not profile.get("exists")):
            err_msg = profile.get("error_message") or profile.get("error") if profile else None
            return {
                "valid": False,
                "username": clean_user,
                "canonical_url": f"https://leetcode.com/u/{clean_user}/",
                "message": err_msg or f"LeetCode user '{clean_user}' does not exist on LeetCode.",
                "total_solved": 0
            }

        return {
            "valid": True,
            "username": profile.get("username") or clean_user,
            "canonical_url": f"https://leetcode.com/u/{clean_user}/",
            "message": "LeetCode profile exists and is active.",
            "total_solved": profile.get("total_solved", 0),
            "easy_solved": profile.get("easy_solved", 0),
            "medium_solved": profile.get("medium_solved", 0),
            "hard_solved": profile.get("hard_solved", 0),
            "contest_rating": profile.get("contest_rating")
        }
    except Exception as e:
        logger.error(f"Verify URL failed: {e}")
        return {
            "valid": False,
            "username": clean_user,
            "canonical_url": f"https://leetcode.com/u/{clean_user}/",
            "message": f"Verification error: {str(e)}",
            "total_solved": 0
        }


class RepairProfileRequest(BaseModel):
    new_username: str
    admin_name: Optional[str] = "Administrator"

@router.put("/repair-profile/{student_id}")
def repair_student_profile(
    student_id: int,
    req: RepairProfileRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Data Issues Repair", dept_scoped=True))
):
    """
    Repairs a student's LeetCode profile after live verification and logs an audit record.
    """
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student record not found.")

    parsed_user, _, _ = extract_leetcode_username(req.new_username)
    clean_user = (parsed_user or req.new_username or "").strip()
    if not clean_user:
        raise HTTPException(status_code=400, detail="Valid LeetCode username required.")

    # 1. Live verify profile
    profile = fetch_leetcode_profile_sync(clean_user, force_refresh=True)
    if not profile or (profile.get("total_solved") is None and not profile.get("exists")):
        err_detail = profile.get("error_message") or profile.get("error") if profile else f"Cannot verify '{clean_user}' on LeetCode."
        raise HTTPException(status_code=400, detail=f"Verification failed: {err_detail}")

    old_user = str(student.username)
    str(student.leetcode_url)

    # 2. Update Student record
    student.username = clean_user  # type: ignore[assignment]
    student.leetcode_url = f"https://leetcode.com/u/{clean_user}/"  # type: ignore[assignment]

    # 3. Update or create LeetCodeProfileStats
    if not student.stats:
        student.stats = LeetCodeProfileStats(student_id=student.id)  # type: ignore[assignment]

    stats: Any = student.stats
    stats.total_solved = profile.get("total_solved", 0)
    stats.easy_solved = profile.get("easy_solved", 0)
    stats.medium_solved = profile.get("medium_solved", 0)
    stats.hard_solved = profile.get("hard_solved", 0)
    stats.contest_rating = profile.get("contest_rating")
    stats.status = "OK"
    stats.sync_status = "success"
    stats.validation_status = "verified"
    stats.error_message = None
    stats.error_code = None
    stats.last_successful_sync = datetime.datetime.now(datetime.timezone.utc)
    stats.last_verified_at = datetime.datetime.now(datetime.timezone.utc)

    # 4. Write to Audit Log
    repair_desc = (
        f"Repaired LeetCode profile for {student.reg_no} ({student.name}) | "
        f"LeetCode ID: '{old_user}' -> '{clean_user}' (Solved: {stats.total_solved})"
    )
    actor_uname = (getattr(current_user, "username", None) if current_user else None) or req.admin_name or "Administrator"
    audit = AuditLog(
        action="REPAIR_LEETCODE_PROFILE",
        user_id=getattr(current_user, "id", None) if current_user else None,
        user_name=actor_uname,
        details=repair_desc,
        timestamp=datetime.datetime.now(datetime.timezone.utc)
    )
    db.add(audit)
    db.commit()
    db.refresh(student)

    try:
        from backend.services.audit_service import log_admin_action
        log_admin_action(
            db,
            action="REPAIR_LEETCODE_PROFILE",
            action_type="STUDENT_MANAGEMENT",
            description=repair_desc,
            current_user=current_user if hasattr(current_user, "id") else None,
            target_type="Student",
            target_id=str(student.reg_no),
            metadata_json={"changes": {"username": {"old": old_user, "new": clean_user}}},
        )
    except Exception:
        pass

    from backend.services.realtime_sync_service import (
        publish_realtime_event,
        serialize_student_ws_payload,
    )
    ws_payload = serialize_student_ws_payload(student)
    publish_realtime_event(
        db,
        "STUDENT_UPDATED",
        {
            "student_id": student.id,
            "entityId": student.id,
            "department_id": student.department_id,
            "changes": ws_payload,
            "data": ws_payload,
            "version": getattr(student, "version", 1),
        },
    )

    # Notify assigned faculty mentor about the issue resolution
    try:
        from backend.models import FacultyStudentAssignment
        from backend.services.notification_service import NotificationService
        assignment = db.query(FacultyStudentAssignment).filter(
            FacultyStudentAssignment.student_id == student_id,
            FacultyStudentAssignment.is_active == True
        ).first()
        if assignment and assignment.faculty_id:
            NotificationService.emit_event(
                event_type="PROFILE_UPDATED",
                title="Profile Issue Resolved",
                body=f"LeetCode profile for {student.name} ({student.reg_no}) was repaired and verified ({stats.total_solved} solved).",
                actor_user_id="SYSTEM",
                recipient_scope="INDIVIDUAL",
                recipient_target=f"STAFF_{assignment.faculty_id}",
                route=f"/students?search={student.reg_no}",
                priority="high",
                metadata={"student_id": student.id, "reg_no": student.reg_no}
            )
    except Exception as notif_err:
        logger.warning(f"[REPAIR_PROFILE_NOTIF] Failed: {notif_err}")

    return {
        "success": True,
        "message": f"Successfully updated and verified profile for {student.name} ({student.reg_no}).",
        "student": classify_student_issue(student)
    }


class BulkSyncRequest(BaseModel):
    student_ids: List[int]

@router.post("/bulk-sync")
def bulk_sync_issues(
    req: BulkSyncRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Data Issues Bulk Sync", dept_scoped=True))
):
    """
    Triggers on-demand sync for a selected batch of student IDs.
    """
    students = db.query(Student).filter(Student.id.in_(req.student_ids)).all()
    results = []

    for s in students:
        if not s.username:
            results.append({"id": s.id, "name": s.name, "status": "SKIPPED_NO_USERNAME"})
            continue

        try:
            profile = fetch_leetcode_profile_sync(str(s.username), force_refresh=True)
            if profile and (profile.get("total_solved") is not None or profile.get("exists")):
                if not s.stats:
                    s.stats = LeetCodeProfileStats(student_id=s.id)  # type: ignore[assignment]
                st_stats: Any = s.stats
                st_stats.total_solved = profile.get("total_solved", 0)
                st_stats.easy_solved = profile.get("easy_solved", 0)
                st_stats.medium_solved = profile.get("medium_solved", 0)
                st_stats.hard_solved = profile.get("hard_solved", 0)
                st_stats.contest_rating = profile.get("contest_rating")
                st_stats.status = "OK"
                st_stats.sync_status = "success"
                st_stats.validation_status = "verified"
                st_stats.last_successful_sync = datetime.datetime.now(datetime.timezone.utc)
                results.append({"id": s.id, "name": s.name, "status": "SUCCESS", "solved": st_stats.total_solved})
            else:
                if s.stats:
                    st_stats: Any = s.stats
                    st_stats.sync_status = "failed"
                    st_stats.status = "PROFILE NOT FOUND"
                results.append({"id": s.id, "name": s.name, "status": "PROFILE_NOT_FOUND"})
        except Exception as e:
            logger.error(f"Bulk sync failed for student {s.id}: {e}")
            results.append({"id": s.id, "name": s.name, "status": "FAILED", "error": str(e)})

    db.commit()
    from backend.services.realtime_sync_service import publish_realtime_event
    publish_realtime_event(
        db,
        "SYNC_COMPLETED",
        {"student_ids": [s.id for s in students]},
    )
    return {"total": len(students), "results": results}


def _sanitize_val(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, (int, float)):
        import math
        if math.isnan(val) or math.isinf(val):
            return ""
        return str(val)
    # Remove illegal excel XML characters
    s = str(val)
    import re
    # ILLEGAL_CHARACTERS_RE = re.compile(r'[\000-\010]|[\013-\014]|[\016-\037]')
    s = re.sub(r'[\x00-\x08\x0B-\x0C\x0E-\x1F\x7F-\x9F]', '', s)
    return s

def generate_data_issues_excel_bytes(
    db: Session,
    department: str = "all",
    year_level: str = "all",
    issue_type: str = "all",
    search: Optional[str] = None,
    student_ids: Optional[str] = None,
    college: Optional[str] = "all",
    current_user: Any = None,
) -> bytes:
    import openpyxl
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side

    res = get_data_issues_students(
        department=department,
        year_level=year_level,
        issue_type=issue_type,
        search=search,
        student_ids=student_ids,
        limit=10000,
        college=college,
        db=db,
        current_user=current_user,
    )
    students_data = res["students"]

    wb = openpyxl.Workbook()
    ws: Any = wb.active
    assert ws is not None
    ws.title = "Data Issues Audit"

    # Title Block (Row 1) - Nandha Institutional Blue
    ws.merge_cells("A1:O1")
    title_cell = ws["A1"]
    c_upper = (college or "all").strip().upper()
    if c_upper == "NCT":
        title_cell.value = "NANDHA COLLEGE OF TECHNOLOGY"
    else:
        title_cell.value = "NANDHA ENGINEERING COLLEGE (AUTONOMOUS)"
    title_cell.font = Font(name="Times New Roman", size=16, bold=True, color="FFFFFF")
    title_cell.fill = PatternFill(start_color="1E3A8A", end_color="1E3A8A", fill_type="solid")
    title_cell.alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 36

    # Subtitle Block (Row 2) - Dark Navy
    ws.merge_cells("A2:O2")
    sub_cell = ws["A2"]
    date_str = now_ist().strftime("%d %b %Y, %I:%M %p IST")
    if student_ids and student_ids.strip():
        sub_cell.value = f"Selected Student Data Quality Audit Report • Generated: {date_str} • ({len(students_data)} Selected Records)"
    else:
        dept_disp = department if department and department.lower() != "all" else "All Departments"
        yr_disp = year_level if year_level and year_level.lower() != "all" else "All Academic Years"
        issue_disp = issue_type if issue_type and issue_type.lower() != "all" else "All Categories"
        coll_disp = c_upper if c_upper in ("NEC", "NCT") else "All Colleges"
        sub_cell.value = f"Student Data Quality & LeetCode Telemetry Audit Report • Generated: {date_str} • {coll_disp} • Dept: {dept_disp} • Year: {yr_disp} • Issue: {issue_disp} ({len(students_data)} Records)"
    sub_cell.font = Font(name="Times New Roman", size=10, bold=True, color="FFFFFF")
    sub_cell.fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
    sub_cell.alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[2].height = 24

    # Headers (Row 4)
    headers = [
        "S.No", "Student Name", "Register Number", "Department", "Academic Year",
        "LeetCode Username", "LeetCode Profile URL", "URL Verification Status",
        "Issue Category", "Issue Severity", "Exact Issue Description",
        "Solved Count", "Contest Rating", "Last Successful Sync", "Recommended Action"
    ]
    ws.append([]) # Row 3 blank separator

    ws.append(headers) # Row 4
    header_row = ws[4]
    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    header_font = Font(name="Times New Roman", size=11, bold=True, color="FFFFFF")
    thin_border = Border(
        left=Side(style="thin", color="CBD5E1"),
        right=Side(style="thin", color="CBD5E1"),
        top=Side(style="thin", color="CBD5E1"),
        bottom=Side(style="thin", color="CBD5E1")
    )

    for cell in header_row:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = thin_border
    ws.row_dimensions[4].height = 32

    # Column Alignments: Student Name (2), LeetCode Username (6), and LeetCode Profile URL (7) are LEFT-ALIGNED; other columns remain centered
    center_alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    left_alignment = Alignment(horizontal="left", vertical="center", wrap_text=False)

    # Populate Data Rows
    for idx, st in enumerate(students_data, start=1):
        profile_url = _sanitize_val(st.get("leetcode_url"))
        if not profile_url or "INVALID" in profile_url or profile_url == "None":
            profile_url = "—"

        solved_val = st.get("total_solved")
        if solved_val is None:
            solved_val = 0

        contest_val = st.get("contest_rating")
        contest_display = round(float(contest_val), 1) if (contest_val and float(contest_val) > 0) else "—"

        row_data = [
            idx,
            _sanitize_val(st.get("name")),
            _sanitize_val(st.get("reg_no")),
            _sanitize_val(st.get("department_name")),
            _sanitize_val(st.get("year_level")),
            _sanitize_val(st.get("username")) or "—",
            profile_url,
            _sanitize_val(st.get("url_status")),
            _sanitize_val(st.get("issue_label")),
            _sanitize_val(st.get("severity")),
            _sanitize_val(st.get("error_description")),
            solved_val,
            contest_display,
            _sanitize_val(st.get("last_sync")),
            _sanitize_val(st.get("recommended_action"))
        ]
        ws.append(row_data)
        current_row = ws[ws.max_row]

        # Row styling & High Contrast Zebra striping
        is_even = idx % 2 == 0
        severity = st.get("severity")
        
        bg_color = "F8FAFC" if is_even else "FFFFFF"
        text_color = "0F172A" # Dark Slate high visibility
        
        if severity == "CRITICAL":
            bg_color = "FFF1F2" if is_even else "FFE4E6"
        elif severity == "WARNING":
            bg_color = "FFFBEB" if is_even else "FEF3C7"

        row_fill = PatternFill(start_color=bg_color, end_color=bg_color, fill_type="solid")
        
        for col_idx, cell in enumerate(current_row, start=1):
            cell.fill = row_fill
            cell.border = thin_border
            cell.alignment = left_alignment if col_idx in (2, 6, 7) else center_alignment

            # Specific cell font styling (Times New Roman with high-contrast text)
            if col_idx == 10: # Severity
                if severity == "CRITICAL":
                    cell.font = Font(name="Times New Roman", size=10, bold=True, color="991B1B")
                elif severity == "WARNING":
                    cell.font = Font(name="Times New Roman", size=10, bold=True, color="92400E")
                else:
                    cell.font = Font(name="Times New Roman", size=10, bold=True, color="065F46")
            elif col_idx == 7 and profile_url != "—": # Hyperlink Profile URL
                cell.font = Font(name="Times New Roman", size=10, color="1D4ED8", underline="single", bold=True)
                cell.hyperlink = profile_url
            elif col_idx == 2: # Name
                cell.font = Font(name="Times New Roman", size=10, bold=True, color="0F172A")
            elif col_idx == 3: # Reg No
                cell.font = Font(name="Times New Roman", size=10, bold=True, color="1E3A8A")
            else:
                cell.font = Font(name="Times New Roman", size=10, bold=True, color=text_color)

        ws.row_dimensions[ws.max_row].height = 26

    # Column Width Auto-Fitting
    col_widths = {
        "A": 8,   # S.No
        "B": 28,  # Student Name
        "C": 18,  # Reg No
        "D": 38,  # Department Name
        "E": 14,  # Year
        "F": 24,  # Username
        "G": 42,  # Profile URL
        "H": 22,  # URL Status
        "I": 24,  # Issue Category
        "J": 16,  # Severity
        "K": 45,  # Description
        "L": 14,  # Solved
        "M": 16,  # Rating
        "N": 26,  # Last Sync
        "O": 42   # Action
    }
    for col_letter, width in col_widths.items():
        ws.column_dimensions[col_letter].width = width

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def generate_data_issues_csv_bytes(
    db: Session,
    department: str = "all",
    year_level: str = "all",
    issue_type: str = "all",
    search: Optional[str] = None,
    student_ids: Optional[str] = None,
    college: Optional[str] = "all",
    current_user: Any = None,
) -> bytes:
    import csv
    res = get_data_issues_students(
        department=department,
        year_level=year_level,
        issue_type=issue_type,
        search=search,
        student_ids=student_ids,
        limit=10000,
        college=college,
        db=db,
        current_user=current_user,
    )
    students_data = res["students"]

    buf = io.StringIO()
    writer = csv.writer(buf, quoting=csv.QUOTE_MINIMAL)

    writer.writerow([
        "S.No", "Student Name", "Register Number", "Department", "Academic Year",
        "LeetCode Username", "LeetCode Profile URL", "URL Verification Status",
        "Issue Category", "Issue Severity", "Exact Issue Description",
        "Solved Count", "Contest Rating", "Last Successful Sync", "Recommended Action"
    ])

    for idx, st in enumerate(students_data, start=1):
        writer.writerow([
            idx,
            _sanitize_val(st.get("name")),
            _sanitize_val(st.get("reg_no")),
            _sanitize_val(st.get("department_name")),
            _sanitize_val(st.get("year_level")),
            _sanitize_val(st.get("username")),
            _sanitize_val(st.get("leetcode_url")),
            _sanitize_val(st.get("url_status")),
            _sanitize_val(st.get("issue_label")),
            _sanitize_val(st.get("severity")),
            _sanitize_val(st.get("error_description")),
            _sanitize_val(st.get("total_solved")),
            _sanitize_val(st.get("contest_rating")),
            _sanitize_val(st.get("last_sync")),
            _sanitize_val(st.get("recommended_action"))
        ])

    return buf.getvalue().encode("utf-8-sig")


def build_data_issues_filename(
    department: Optional[str] = "all",
    year_level: Optional[str] = "all",
    issue_type: Optional[str] = "all",
    college: Optional[str] = "all",
    student_ids: Optional[str] = None,
    ext: str = "xlsx"
) -> str:
    parts = []

    # 1. College Prefix
    c_upper = (college or "all").strip().upper()
    if c_upper in ("NEC", "NCT"):
        parts.append(c_upper)
    else:
        parts.append("NANDHA")

    parts.append("Data_Issues")

    # 2. Selected students mode
    if student_ids and student_ids.strip():
        ids = [x.strip() for x in student_ids.split(",") if x.strip()]
        if ids:
            parts.append(f"Selected_{len(ids)}_Students")

    # 3. Department
    d_clean = (department or "all").strip()
    if d_clean.lower() != "all":
        dept_tag = re.sub(r'[/\\?%*:|"<> ]', '_', d_clean.upper())
        parts.append(dept_tag)

    # 4. Academic Year
    y_clean = (year_level or "all").strip()
    if y_clean.lower() != "all":
        canonical_yr = normalize_canonical_year(y_clean)
        yr_map = {
            "I Year": "1st_Year",
            "II Year": "2nd_Year",
            "III Year": "3rd_Year",
            "IV Year": "4th_Year",
        }
        yr_tag = yr_map.get(canonical_yr, canonical_yr.replace(" ", "_"))
        parts.append(yr_tag)

    # 5. Issue Category
    i_clean = (issue_type or "all").strip()
    if i_clean.upper() != "ALL":
        issue_tag = re.sub(r'[/\\?%*:|"<> ]', '_', i_clean.title())
        parts.append(issue_tag)

    # 6. Date
    date_str = now_ist().strftime("%Y-%m-%d")
    parts.append(date_str)

    clean_ext = ext.lstrip(".").lower()
    return f"{'_'.join(parts)}.{clean_ext}"


@router.get("/export-excel")
def export_issues_excel(
    college: Optional[str] = Query("all"),
    department: Optional[str] = Query("all"),
    year_level: Optional[str] = Query("all"),
    issue_type: Optional[str] = Query("all"),
    search: Optional[str] = Query(None),
    student_ids: Optional[str] = Query(None),
    filename: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Data Issues Export Excel", dept_scoped=True)),
):
    """
    Direct ultra-fast (<1s) Excel streaming export supporting dynamic filter-specific filename and student selection.
    """
    excel_bytes = generate_data_issues_excel_bytes(
        db=db, department=department or "all", year_level=year_level or "all", 
        issue_type=issue_type or "all", search=search, student_ids=student_ids, college=college,
        current_user=current_user,
    )
    resolved_filename = (filename.strip() if filename and filename.strip() else None) or build_data_issues_filename(
        department=department, year_level=year_level, issue_type=issue_type, college=college, student_ids=student_ids, ext="xlsx"
    )
    safe_filename = re.sub(r'[/\\?%*:|"<> ]', '_', resolved_filename)
    if not safe_filename.endswith(".xlsx"):
        safe_filename += ".xlsx"
    return StreamingResponse(
        io.BytesIO(excel_bytes),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{safe_filename}"'}
    )


@router.get("/export-csv")
def export_issues_csv(
    college: Optional[str] = Query("all"),
    department: Optional[str] = Query("all"),
    year_level: Optional[str] = Query("all"),
    issue_type: Optional[str] = Query("all"),
    search: Optional[str] = Query(None),
    student_ids: Optional[str] = Query(None),
    filename: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Data Issues Export CSV", dept_scoped=True)),
):
    """
    Direct ultra-fast (<1s) CSV streaming export supporting dynamic filter-specific filename and student selection.
    """
    csv_bytes = generate_data_issues_csv_bytes(
        db=db, department=department or "all", year_level=year_level or "all", 
        issue_type=issue_type or "all", search=search, student_ids=student_ids, college=college,
        current_user=current_user,
    )
    resolved_filename = (filename.strip() if filename and filename.strip() else None) or build_data_issues_filename(
        department=department, year_level=year_level, issue_type=issue_type, college=college, student_ids=student_ids, ext="csv"
    )
    safe_filename = re.sub(r'[/\\?%*:|"<> ]', '_', resolved_filename)
    if not safe_filename.endswith(".csv"):
        safe_filename += ".csv"
    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{safe_filename}"'}
    )
