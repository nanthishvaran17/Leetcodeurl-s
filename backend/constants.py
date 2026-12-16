"""
Centralized Production Department Constants and Helpers.
Includes all valid institutional departments across pages and filters.
"""

from typing import Optional, List, Any
from sqlalchemy import func, not_, or_

EXCLUDED_DEPT_KEYWORDS = ["TEST", "DEMO", "DEV", "TEMP", "CSE-EDIT-TEST", "CSE_TEST", "UNSEEN", "DUMMY"]

def is_production_department(code: str, name: str = "") -> bool:
    if not code and not name:
        return False
    code_upper = (code or "").upper().strip()
    name_upper = (name or "").upper().strip()

    for kw in EXCLUDED_DEPT_KEYWORDS:
        if kw in code_upper or kw in name_upper:
            return False

    # Generic unspecialized 'CSE' is a test fixture department; live college departments are CSE(CS), CSE(IOT), IT
    if code_upper == "CSE" or name_upper == "COMPUTER SCIENCE AND ENGINEERING":
        return False

    return True


_TEST_REG_PREFIXES = (
    "7322TEST",
    "7322P930",
    "TEST999",
    "TEST_URL_",
    "REG_T",
    "CONCUR_",
    "NOTIF_STU_",
    "732224TEST",
)

_TEST_STUDENT_NAMES = frozenset({
    "TEST STUDENT 1",
    "TEST STUDENT ALPHA",
    "TEST STUDENT EEE",
    "OTP TEST STUDENT",
    "OFFICIAL SOLVER",
    "POST 930 SOLVER",
    "QUIET SOLVER",
    "TEST PRESERVED",
    "TEST RANKS",
    "SURVIVE TEST",
    "UNCHANGED TEST",
    "SNAPSHOT TEST",
    "CONCURRENT TEST STUDENT",
    "NOTIFICATION TEST STUDENT",
})


def is_test_student_record(reg_no: Optional[str], name: Optional[str] = None) -> bool:
    """Returns True for synthetic/test-fixture student rows that should be hidden from production metrics."""
    reg_u = (reg_no or "").strip().upper()
    if any(reg_u.startswith(p) for p in _TEST_REG_PREFIXES):
        return True
    if "TEST" in reg_u and not reg_u.startswith("73222"):
        return True
    name_u = (name or "").strip().upper()
    if name_u in _TEST_STUDENT_NAMES:
        return True
    return False


def get_test_student_exclusion_clauses(student_model: Any) -> List[Any]:
    """SQLAlchemy filter clauses excluding synthetic test-fixture student rows."""
    clauses = [not_(student_model.reg_no.ilike(f"{p}%")) for p in _TEST_REG_PREFIXES]
    clauses.append(~func.upper(func.coalesce(student_model.name, "")).in_(_TEST_STUDENT_NAMES))
    return clauses


def resolve_authentic_contest_rating(
    rating: Any,
    attended_contests: Optional[int] = None,
    contest_sync_status: Optional[str] = None,
    status: Optional[str] = None,
) -> Optional[float]:
    """
    Returns an official LeetCode contest rating ONLY when the value comes from LeetCode.
    Unrated students (attended_contests == 0), pending/invalid profiles, and unverified
    1500.0 fallback defaults resolve to None so no fake rating ever appears.
    """
    if rating is None:
        return None
    s_raw = str(rating).strip()
    if s_raw in ("", "—", "-", "None", "nan", "NaN", "null", "N/A"):
        return None
    try:
        r_val = float(s_raw)
    except (TypeError, ValueError):
        return None
    if r_val <= 0:
        return None

    att_int: Optional[int] = None
    if attended_contests is not None:
        try:
            att_int = int(attended_contests)
        except (TypeError, ValueError):
            att_int = None
    if att_int is not None and att_int <= 0:
        return None

    status_u = (status or "").strip().upper()
    if status_u in ("PENDING", "PENDING_USERNAME", "INVALID_USERNAME", "INVALID_PROFILE"):
        return None

    is_verified = (contest_sync_status or "").strip().lower() == "ok" or (att_int is not None and att_int > 0)
    if round(r_val) == 1500 and not is_verified:
        return None

    return r_val


def get_academic_year_variants(year_input: Optional[str]) -> List[str]:
    """
    Returns list of uppercase DB string variants matching the given academic year input.
    Handles '1st Year', '2nd Year', '3rd Year', '4th Year', Roman numerals ('I', 'II', 'III', 'IV'),
    digits ('1', '2', '3', '4'), etc.
    """
    if not year_input:
        return []
    raw = str(year_input).strip().upper()
    if raw in ("ALL", "ALL YEARS", "ALL_YEARS", "ALL ACADEMIC YEARS", ""):
        return []

    target_year = None
    if any(k in raw for k in ["IV", "4", "FINAL", "FOURTH", "2023", "2027"]):
        target_year = 4
    elif any(k in raw for k in ["III", "3", "THIRD", "2024", "2028"]):
        target_year = 3
    elif any(k in raw for k in ["II", "2", "SECOND", "2025", "2029"]):
        target_year = 2
    elif any(k in raw for k in ["I", "1", "FIRST", "2026", "2030"]):
        target_year = 1

    variants_map = {
        1: ["1", "I", "1ST", "1 YEAR", "I YEAR", "1ST YEAR", "FIRST YEAR", "FIRST", "1 YR", "I YR", "YEAR 1", "YEAR I"],
        2: ["2", "II", "2ND", "2 YEAR", "II YEAR", "2ND YEAR", "SECOND YEAR", "SECOND", "2 YR", "II YR", "YEAR 2", "YEAR II"],
        3: ["3", "III", "3RD", "3 YEAR", "III YEAR", "3RD YEAR", "THIRD YEAR", "THIRD", "3 YR", "III YR", "YEAR 3", "YEAR III"],
        4: ["4", "IV", "4TH", "4 YEAR", "IV YEAR", "4TH YEAR", "FOURTH YEAR", "FOURTH", "FINAL YEAR", "4 YR", "IV YR", "YEAR 4", "YEAR IV"],
    }

    if target_year and target_year in variants_map:
        return variants_map[target_year]

    clean = raw.replace("YEAR", "").strip()
    return [raw, clean]


def get_academic_year_filter_clause(student_model: Any, year_input: Optional[str]):
    """
    Constructs a robust SQLAlchemy filter clause matching Student.year_level or batch reg_no.
    """
    if not year_input:
        return None
    raw = str(year_input).strip().upper()
    if raw in ("ALL", "ALL YEARS", "ALL_YEARS", "ALL ACADEMIC YEARS", ""):
        return None

    target_year = None
    if any(k in raw for k in ["IV", "4", "FINAL", "FOURTH", "2023", "2027"]):
        target_year = 4
    elif any(k in raw for k in ["III", "3", "THIRD", "2024", "2028"]):
        target_year = 3
    elif any(k in raw for k in ["II", "2", "SECOND", "2025", "2029"]):
        target_year = 2
    elif any(k in raw for k in ["I", "1", "FIRST", "2026", "2030"]):
        target_year = 1

    variants_map = {
        1: ["1", "I", "1ST", "1 YEAR", "I YEAR", "1ST YEAR", "FIRST YEAR", "FIRST", "1 YR", "I YR", "YEAR 1", "YEAR I"],
        2: ["2", "II", "2ND", "2 YEAR", "II YEAR", "2ND YEAR", "SECOND YEAR", "SECOND", "2 YR", "II YR", "YEAR 2", "YEAR II"],
        3: ["3", "III", "3RD", "3 YEAR", "III YEAR", "3RD YEAR", "THIRD YEAR", "THIRD", "3 YR", "III YR", "YEAR 3", "YEAR III"],
        4: ["4", "IV", "4TH", "4 YEAR", "IV YEAR", "4TH YEAR", "FOURTH YEAR", "FOURTH", "FINAL YEAR", "4 YR", "IV YR", "YEAR 4", "YEAR IV"],
    }

    batch_prefix_map = {
        1: ["732226", "26"],
        2: ["732225", "25"],
        3: ["732224", "24"],
        4: ["732223", "23"],
    }

    if target_year and target_year in variants_map:
        variants = variants_map[target_year]
        prefixes = batch_prefix_map[target_year]
        reg_clauses = [
            student_model.reg_no.ilike(f"%{prefixes[0]}%"),
            student_model.reg_no.ilike(f"{prefixes[1]}%")
        ]
        return or_(
            func.upper(student_model.year_level).in_(variants),
            *reg_clauses
        )
    else:
        clean = raw.replace("YEAR", "").strip()
        return func.upper(student_model.year_level).ilike(f"%{clean}%")


def format_roman_year_label(raw_year: Optional[str], reg_no: Optional[str] = None) -> str:
    """
    Normalizes any bare digit ('3') or abbreviation ('III', '3rd Year') into
    consistent Roman numeral format ('I Year', 'II Year', 'III Year', 'IV Year').
    """
    reg_up = str(reg_no or "").strip().upper()
    if reg_up:
        if any(k in reg_up for k in ("732223", "23CC", "23CI", "23CS", "23IT")) or reg_up.startswith("23"):
            return "IV Year"
        if any(k in reg_up for k in ("732224", "24CC", "24CI", "24CIR", "24CS", "24IT")) or reg_up.startswith("24"):
            return "III Year"
        if any(k in reg_up for k in ("732225", "73225", "25CC", "25CI", "25CS", "25IT")) or reg_up.startswith("25"):
            return "II Year"
        if any(k in reg_up for k in ("732226", "26CC", "26CI", "26CS", "26IT")) or reg_up.startswith("26"):
            return "I Year"

    raw = str(raw_year or "").strip().upper()
    if not raw:
        return "III Year"
    if any(k in raw for k in ("IV", "4", "FINAL", "FOURTH")):
        return "IV Year"
    if any(k in raw for k in ("III", "3", "THIRD")):
        return "III Year"
    if any(k in raw for k in ("II", "2", "SECOND")):
        return "II Year"
    if any(k in raw for k in ("I", "1", "FIRST")):
        return "I Year"
    return str(raw_year).strip()



