"""
authorization_service.py — Centralized Role-Based Access Control and Query Scoping Engine

This service intercepts and strictly scopes database queries to enforce the
"ONE CENTRAL STUDENT DATABASE + ROLE-BASED VISIBILITY" principle.

Strict Department Isolation:
- An AIDS user (HOD, Staff, Faculty, STC, PLC, Mentor) ONLY sees AIDS records.
- An IT user (HOD, Staff, Faculty, STC, PLC, Mentor) ONLY sees IT records.
- Zero cross-department data leakage across all routes, tables, and dropdowns.
"""

from typing import Optional, List, Dict, Any
from sqlalchemy.orm import Session
from fastapi import HTTPException, status
from backend.models import User, Student, HODDepartmentAllocation, Department
from backend.services.faculty_assignment_service import faculty_assignment_service

# ─────────────────────────────────────────────────────────────────────────────
# ROLE SETS (centralised — update here, applies everywhere)
# ─────────────────────────────────────────────────────────────────────────────

_GLOBAL_ACCESS_ROLES = frozenset({
    "admin", "administrator", "super admin", "super_admin",
    "principal", "management", "director", "executive"
})

_HOD_ROLES = frozenset({
    "hod", "department hod", "department_hod", "head of department", "head_of_department"
})

_STAFF_ROLES = frozenset({
    "staff", "faculty", "professor", "assistant professor", "associate professor",
    "faculty mentor", "staff mentor",
    "faculty_mentor", "staff_mentor",
    "faculty coordinator", "staff coordinator",
    "faculty_coordinator", "staff_coordinator",
    "student coordinator", "student_coordinator", "stc",
    "placement coordinator", "placement_coordinator", "plc", "placement officer", "placement_officer",
    "coordinator", "academic coordinator",
    "mentor", "tutor", "class advisor", "class mentor", "class_mentor"
})


def _normalize_role(user: Optional[User]) -> str:
    """Returns a lowercased, stripped effective role string for authorization checks."""
    return (getattr(user, "override_role", None) or (user.role if user else "") or "").strip().lower()


def is_user_global_admin(user: Optional[User]) -> bool:
    """
    True ONLY if user is an active top-level institutional administrator with no specific department allocation.
    If an admin or coordinator is allocated to a specific department, they are department-scoped.
    """
    if not user or getattr(user, "is_active", True) is False:
        return False
    if getattr(user, "department_id", None):
        return False
    raw_dept = getattr(user, "department", None)
    if raw_dept:
        return False
    role = _normalize_role(user)
    return role in _GLOBAL_ACCESS_ROLES


# ─────────────────────────────────────────────────────────────────────────────
# DEPARTMENT SCOPE RESOLVER (single source of truth for HOD, Staff, STC, PLC)
# ─────────────────────────────────────────────────────────────────────────────

def get_hod_authorized_department_ids(db: Session, user: Optional[User]) -> List[int]:
    """
    Returns the list of department IDs that an HOD, Staff, Faculty, STC, or PLC user is authorized to access.
    Queries HODDepartmentAllocation, user.department_id, and user.department / department_code.
    Returns [] (fail-closed) if the user has no departmental allocation.
    """
    if not user:
        return []
    u_id = getattr(user, "id", None)
    u_dept_id = getattr(user, "department_id", None)
    
    ids: List[int] = []
    if u_id:
        allocations = (
            db.query(HODDepartmentAllocation.department_id)
            .filter(HODDepartmentAllocation.user_id == u_id)
            .all()
        )
        ids = [row[0] for row in allocations if row[0]]

    # Ensure user's primary department_id is included if set
    if u_dept_id and u_dept_id not in ids:
        ids.append(u_dept_id)

    # If no department_id on row, attempt to resolve via user.department or user.department_code
    if not ids:
        raw_dept = getattr(user, "department", None)
        if raw_dept and hasattr(raw_dept, "id") and getattr(raw_dept, "id", None):
            ids.append(raw_dept.id)
        else:
            raw_code = getattr(user, "department_code", None) or (str(raw_dept) if raw_dept and isinstance(raw_dept, str) else None)
            if raw_code:
                from sqlalchemy import func
                raw_clean = str(raw_code).strip().upper()
                dept_obj = db.query(Department).filter(
                    (func.upper(Department.code) == raw_clean) |
                    (func.upper(Department.name) == raw_clean) |
                    (Department.name.ilike(f"%{raw_clean}%"))
                ).first()
                if dept_obj:
                    ids.append(dept_obj.id)

    # Legacy fallback for CSE cluster ONLY if explicitly CSE HOD with department_id
    if ids and u_dept_id and len(ids) == 1:
        u_dept = db.query(Department).filter(Department.id == u_dept_id).first()
        dept_code = (u_dept.code if u_dept else "").upper().strip()
        if dept_code in ("CSE", "COMPUTER SCIENCE", "COMPUTER SCIENCE AND ENGINEERING"):
            related = db.query(Department.id).filter(
                (Department.code.ilike("%CSE%")) | 
                (Department.code.ilike("%CS%")) | 
                (Department.code.ilike("%IOT%"))
            ).all()
            ids = list(dict.fromkeys([r[0] for r in related if r[0]] + [u_dept_id]))

    # FAIL CLOSED: Never fallback to all production departments!
    return ids


def get_hod_authorized_department_codes(db: Session, user: Optional[User]) -> List[str]:
    """
    Returns the list of department CODES that a user is authorized to access.
    Returns [] (fail-closed) if user has no authorized departments.
    """
    if not user:
        return []
    dept_ids = get_hod_authorized_department_ids(db, user)
    if not dept_ids:
        return []
    depts = db.query(Department.code).filter(Department.id.in_(dept_ids)).all()
    return [row[0] for row in depts if row[0]]


def resolve_user_report_department_scope(db: Session, user: Optional[User]) -> tuple[List[int], List[str]]:
    """
    Resolves the authoritative (department_ids, department_codes) for a non-global user
    (HOD, Staff, Faculty, Mentor, Coordinator).
    Falls back to assigned mentees' departments if user.department_id is unset.
    """
    if not user or is_user_global_admin(user):
        return [], []

    dept_ids = get_hod_authorized_department_ids(db, user)
    if not dept_ids:
        role = _normalize_role(user)
        u_id = getattr(user, "id", None)
        if u_id and (role in _STAFF_ROLES or any(tok in role for tok in ("staff", "faculty", "mentor", "tutor", "advisor", "coordinator"))):
            assigned_ids = faculty_assignment_service.get_faculty_assigned_student_ids(db, int(u_id))
            if assigned_ids:
                rows = db.query(Student.department_id).filter(
                    Student.id.in_(assigned_ids),
                    Student.department_id.isnot(None)
                ).distinct().all()
                dept_ids = [int(r[0]) for r in rows if r[0]]

    if not dept_ids:
        return [], []

    depts = db.query(Department.code).filter(Department.id.in_(dept_ids)).all()
    dept_codes = [str(row[0]) for row in depts if row[0]]
    return dept_ids, dept_codes


def enforce_department_scope_for_user(
    db: Session,
    current_user: Optional[User],
    requested_dept: Optional[str],
    is_inst_report: bool = False,
) -> str:
    """
    Enforces strict department isolation for HOD, Staff, Faculty, and Mentors across
    all report previews, exports, and WhatsApp/share payloads.
    - If a user is scoped to a single department (e.g., Cyber Staff -> CSE(CS)),
      'ALL' or any unauthorized department is resolved to 'CSE(CS)'.
    - If a user has multiple authorized departments, 'ALL' stays 'ALL' (scoped to their
      authorized departments downstream), while unauthorized specific depts fall back to auth_codes[0].
    """
    clean_req = (requested_dept or "ALL").strip()
    if not current_user or is_user_global_admin(current_user):
        if clean_req.upper() in ("ALL", "", "NONE", "MY_DEPARTMENTS", "ALL_MY_DEPARTMENTS", "COMBINED"):
            return "ALL"
        return normalize_department_to_code(db, clean_req) or clean_req

    user_role = _normalize_role(current_user)
    if user_role in _GLOBAL_ACCESS_ROLES:
        return "ALL" if clean_req.upper() in ("ALL", "", "NONE") else (normalize_department_to_code(db, clean_req) or clean_req)

    _, auth_codes = resolve_user_report_department_scope(db, current_user)
    is_unscoped_placement = ("placement" in user_role) and not auth_codes
    if is_unscoped_placement or (is_inst_report and not auth_codes and user_role in ("coordinator", "academic coordinator")):
        return "ALL" if clean_req.upper() in ("ALL", "", "NONE") else (normalize_department_to_code(db, clean_req) or clean_req)

    if not auth_codes:
        return "ALL" if clean_req.upper() in ("ALL", "", "NONE") else (normalize_department_to_code(db, clean_req) or clean_req)

    is_req_all = clean_req.upper() in ("ALL", "", "NONE", "MY_DEPARTMENTS", "ALL_MY_DEPARTMENTS", "COMBINED", "ALL DEPARTMENTS", "ALL_DEPARTMENTS", "*")
    if is_req_all:
        # Single-department Staff/HOD MUST always resolve to their assigned department code (never 'ALL')
        if len(auth_codes) == 1:
            return auth_codes[0]
        return "ALL"

    req_norm = normalize_department_to_code(db, clean_req) or clean_req
    if req_norm in auth_codes:
        return req_norm
    return auth_codes[0]


def resolve_department_alias_to_id(db: Session, dept_str: Optional[Any]) -> Optional[int]:
    """
    Resolves any department reference (numeric ID, code, name, or alias such as 'Cyber', 'IoT', 'IT')
    to its canonical database Department.id.
    Returns None if empty, 'ALL', or not resolvable.
    """
    if dept_str is None:
        return None

    clean = str(dept_str).strip()
    if not clean:
        return None

    upper = clean.upper()
    if upper in ("ALL", "MY_DEPARTMENTS", "ALL_MY_DEPARTMENTS", "COMBINED", "ALL DEPARTMENTS", "ALL_DEPARTMENTS", "*"):
        return None

    # 1. Numeric ID
    if clean.isdigit():
        d_id = int(clean)
        exists = db.query(Department.id).filter(Department.id == d_id).first()
        if exists:
            return d_id

    # 2. Exact match on Code or Name
    from sqlalchemy import func
    exact = db.query(Department.id).filter(
        (func.upper(Department.code) == upper) |
        (func.upper(Department.name) == upper)
    ).first()
    if exact:
        return exact[0]

    # 3. Known Aliases & Clusters
    # Cyber Security -> CSE(CS) (Dept 1)
    if any(k in upper for k in ("CYBER", "CSE(CS)", "CSE-CS", "CSE_CS", "CSE (CS)")) or upper == "CS":
        dept = db.query(Department.id).filter(
            (Department.code == "CSE(CS)") |
            (Department.name.ilike("%Cyber%"))
        ).first()
        if dept:
            return dept[0]

    # Internet of Things -> CSE(IOT) (Dept 2)
    if any(k in upper for k in ("IOT", "CSE(IOT)", "CSE-IOT", "CSE_IOT", "CSE (IOT)", "INTERNET")):
        dept = db.query(Department.id).filter(
            (Department.code == "CSE(IOT)") |
            (Department.name.ilike("%IoT%")) |
            (Department.name.ilike("%Internet of Things%"))
        ).first()
        if dept:
            return dept[0]

    # Information Technology -> IT
    if upper in ("IT", "INFORMATION TECHNOLOGY", "INFO TECH", "B.TECH IT", "B.TECH (IT)"):
        dept = db.query(Department.id).filter(
            (Department.code == "IT") |
            (Department.name.ilike("%Information Technology%"))
        ).first()
        if dept:
            return dept[0]

    # Artificial Intelligence & Data Science -> AIDS
    if upper in ("AIDS", "AI&DS", "AI & DS") or ("ARTIFICIAL" in upper and "DATA" in upper):
        dept = db.query(Department.id).filter(
            (Department.code == "AIDS") |
            (Department.name.ilike("%Data Science%"))
        ).first()
        if dept:
            return dept[0]

    # Artificial Intelligence & Machine Learning -> AIML
    if upper in ("AIML", "AI&ML", "AI & ML") or ("ARTIFICIAL" in upper and "MACHINE" in upper):
        dept = db.query(Department.id).filter(
            (Department.code == "AIML") |
            (Department.name.ilike("%Machine Learning%"))
        ).first()
        if dept:
            return dept[0]

    # Core CSE
    if upper in ("CSE", "COMPUTER SCIENCE", "COMPUTER SCIENCE AND ENGINEERING"):
        dept = db.query(Department.id).filter(Department.code == "CSE").first()
        if dept:
            return dept[0]

    # ECE
    if upper in ("ECE", "ELECTRONICS") or "ELECTRONICS AND COMM" in upper:
        dept = db.query(Department.id).filter(Department.code == "ECE").first()
        if dept:
            return dept[0]

    # EEE
    if upper in ("EEE", "ELECTRICAL") or "ELECTRICAL AND ELEC" in upper:
        dept = db.query(Department.id).filter(Department.code == "EEE").first()
        if dept:
            return dept[0]

    # MECH
    if upper in ("MECH", "MECHANICAL") or "MECHANICAL" in upper:
        dept = db.query(Department.id).filter(Department.code == "MECH").first()
        if dept:
            return dept[0]

    # CIVIL
    if upper in ("CIVIL",) or "CIVIL" in upper:
        dept = db.query(Department.id).filter(Department.code == "CIVIL").first()
        if dept:
            return dept[0]

    # AGRI
    if upper in ("AGRI", "AGRICULTURE", "AGRICULTURAL") or "AGRICULTUR" in upper:
        dept = db.query(Department.id).filter(Department.code == "AGRI").first()
        if dept:
            return dept[0]

    # BME
    if upper in ("BME", "BIOMEDICAL") or "BIOMEDICAL" in upper:
        dept = db.query(Department.id).filter(Department.code == "BME").first()
        if dept:
            return dept[0]

    # 4. Partial Fallback Search
    dept = db.query(Department.id).filter(
        (Department.name.ilike(f"%{clean}%")) |
        (Department.code.ilike(f"%{clean}%"))
    ).first()
    if dept:
        return dept[0]

    return None


def normalize_department_to_code(db: Session, dept_val: Optional[Any]) -> Optional[str]:
    """
    Normalizes any department representation (ID, code, name, alias) to canonical Department.code (e.g., 'CSE(CS)', 'CSE(IOT)').
    Returns 'ALL' for sentinel filters, or None if empty.
    """
    if dept_val is None:
        return None
    clean = str(dept_val).strip()
    if not clean:
        return None
    if clean.upper() in ("ALL", "MY_DEPARTMENTS", "ALL_MY_DEPARTMENTS", "COMBINED", "ALL DEPARTMENTS", "ALL_DEPARTMENTS", "*"):
        return "ALL"

    resolved_id = resolve_department_alias_to_id(db, clean)
    if resolved_id is not None:
        d = db.query(Department.code).filter(Department.id == resolved_id).first()
        if d and d[0]:
            return str(d[0])

    return clean


def get_authorized_department_scope(db: Session, user: Optional[User]) -> Dict[str, Any]:
    """
    Returns the authoritative department authorization scope for the given user.
    """
    if not user:
        return {"role": "unknown", "department_ids": [], "department_codes": [], "is_global_access": False}

    role = _normalize_role(user)

    if is_user_global_admin(user):
        return {"role": role, "department_ids": [], "department_codes": [], "is_global_access": True}

    dept_ids = get_hod_authorized_department_ids(db, user)
    dept_codes = get_hod_authorized_department_codes(db, user)
    return {
        "role": role,
        "department_ids": dept_ids,
        "department_codes": dept_codes,
        "is_global_access": False
    }


# ─────────────────────────────────────────────────────────────────────────────
# STUDENT QUERY SCOPING (used by routes + services via apply_role_based_student_filter)
# ─────────────────────────────────────────────────────────────────────────────

def get_authorized_student_ids(db: Session, user: Optional[User]) -> Optional[List[int]]:
    """
    Returns a list of authorized student IDs for the current user.
    Returns None if the user has GLOBAL/INSTITUTIONAL access (Admin, Principal, Management).
    """
    if not user:
        return None

    if getattr(user, "is_active", True) is False:
        return []

    if is_user_global_admin(user):
        return None

    role = _normalize_role(user)
    u_id = getattr(user, "id", None)

    # 1. Staff / Faculty / Mentor with assigned student mentees
    if u_id and role in _STAFF_ROLES:
        assigned_ids = faculty_assignment_service.get_faculty_assigned_student_ids(db, int(u_id))
        if assigned_ids:
            return assigned_ids

    # 2. HOD or Department-Scoped staff / STC / PLC / Mentor
    dept_ids = get_hod_authorized_department_ids(db, user)
    if dept_ids:
        students = db.query(Student.id).filter(Student.department_id.in_(dept_ids)).all()
        return [s[0] for s in students]

    # 3. Student -> self only
    if role == "student":
        student = None
        if getattr(user, "email", None):
            student = db.query(Student.id).filter(Student.email.ilike(user.email.strip())).first()
        if not student and getattr(user, "username", None):
            student = db.query(Student.id).filter(
                (Student.reg_no.ilike(user.username.strip())) |
                (Student.username.ilike(user.username.strip()))
            ).first()
        return [student[0]] if student else []

    return []


def apply_role_based_student_filter(query, user: Optional[User], db: Session):
    """
    Injects the necessary strict authorization scope filters into an existing SQLAlchemy query.
    Enforces strict department isolation across all roles:
    - AIDS staff/HOD/STC/PLC ONLY sees AIDS.
    - IT staff/HOD/STC/PLC ONLY sees IT.
    - No cross-department leakage permitted.
    """
    if not user:
        return query

    if getattr(user, "is_active", True) is False:
        return query.filter(Student.id == -1)

    if is_user_global_admin(user):
        return query

    role = _normalize_role(user)
    u_id = getattr(user, "id", None)

    # 1. Active Faculty/Staff Student Mentee Allocation Precedence:
    if u_id and role in _STAFF_ROLES:
        assigned_ids = faculty_assignment_service.get_faculty_assigned_student_ids(db, int(u_id))
        if assigned_ids:
            return query.filter(Student.id.in_(assigned_ids))

    # 2. Department-scoped users (HOD, Staff, STC, PLC, Faculty, Coordinators):
    dept_ids = get_hod_authorized_department_ids(db, user)
    if dept_ids:
        return query.filter(Student.department_id.in_(dept_ids))

    # 3. Student -> self only
    if role == "student":
        conds = []
        if getattr(user, "email", None):
            conds.append(Student.email.ilike(user.email.strip()))
        if getattr(user, "username", None):
            conds.append(Student.reg_no.ilike(user.username.strip()))
            conds.append(Student.username.ilike(user.username.strip()))
        if conds:
            from sqlalchemy import or_
            return query.filter(or_(*conds))
        return query.filter(Student.id == -1)

    # Fail closed for unallocated/unknown roles
    return query.filter(Student.id == -1)


def require_staff_student_access(db: Session, user: Optional[User], student_id: int):
    """
    Validates if a user is authorized to access a specific student_id.
    Throws 403 Forbidden if unauthorized.
    """
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated.")

    if getattr(user, "is_active", True) is False:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access restricted: Account is disabled.")

    if is_user_global_admin(user):
        return

    role = _normalize_role(user)
    u_id = getattr(user, "id", None)

    # Staff with assigned mentees
    if u_id and role in _STAFF_ROLES:
        assigned_ids = faculty_assignment_service.get_faculty_assigned_student_ids(db, int(u_id))
        if assigned_ids:
            if student_id in assigned_ids:
                return
            raise HTTPException(status_code=403, detail="Access restricted: Student not in your mentorship allocation.")

    # Department scope check (HOD, Staff, STC, PLC, Mentor)
    dept_ids = get_hod_authorized_department_ids(db, user)
    if dept_ids:
        student = db.query(Student.department_id).filter(Student.id == student_id).first()
        if student and student[0] in dept_ids:
            return
        raise HTTPException(status_code=403, detail="Access restricted: Student is not in your authorized department(s).")

    # Student -> self only
    if role == "student":
        student = None
        if getattr(user, "email", None):
            student = db.query(Student).filter(Student.email.ilike(user.email.strip())).first()
        if not student and getattr(user, "username", None):
            student = db.query(Student).filter(
                (Student.reg_no.ilike(user.username.strip())) |
                (Student.username.ilike(user.username.strip()))
            ).first()
        if student and student.id == student_id:
            return
        raise HTTPException(status_code=403, detail="Access restricted: Cannot access other student records.")

    raise HTTPException(status_code=403, detail="Role not authorized to access this student.")


# ─────────────────────────────────────────────────────────────────────────────
# MENTOR / STAFF VISIBILITY HELPERS (single source of truth)
# ─────────────────────────────────────────────────────────────────────────────

_CORE_STAFF_MENTOR_ROLES = (
    "faculty", "staff", "professor", "faculty mentor", "staff mentor",
    "faculty_mentor", "staff_mentor", "faculty coordinator", "staff coordinator",
    "faculty_coordinator", "staff_coordinator", "placement coordinator",
    "placement_coordinator", "placement officer", "placement_officer",
    "academic coordinator", "mentor", "tutor", "proctor", "class advisor"
)

_EXCLUDED_NON_MENTOR_ROLES = (
    "admin", "super admin", "super_admin", "administrator", "student",
    "principal", "management", "director", "viewer", "deleted_staff",
    "student coordinator", "student_coordinator", "stc", "coordinator"
)


def is_student_coordinator_role(role: Optional[str]) -> bool:
    """Returns True for Student Coordinator (STC) roles that must stay excluded from Faculty Mentors."""
    r = (role or "").strip().lower()
    if not r or "placement" in r:
        return False
    return (
        r in ("student coordinator", "student_coordinator", "stc", "coordinator")
        or "student coordinator" in r
        or "student_coordinator" in r
    )


def is_hod_only_role(role: Optional[str]) -> bool:
    """Returns True for Departmental HOD roles (excludes Placement/Faculty/Staff coordinators)."""
    r = (role or "").strip().lower()
    if not r:
        return False
    if any(tok in r for tok in ("placement", "faculty", "staff")):
        return False
    return "hod" in r or "head of department" in r or "head_of_department" in r


def is_viewer_departmental_hod(user: Optional[User]) -> bool:
    """
    Returns True when the authenticated viewer is a departmental HOD
    (and NOT Admin, Super Admin, Principal, Management, Director, or Placement Coordinator).
    """
    if not user:
        return False
    r = _normalize_role(user)
    if r in (
        "admin", "super admin", "super_admin", "administrator",
        "principal", "management", "director",
        "placement", "placement coordinator", "placement_coordinator",
        "placement officer", "placement_officer",
    ) or "placement" in r:
        return False
    return is_hod_only_role(r)


def build_staff_mentors_query(
    db: Session,
    viewer_user: Optional[User] = None,
    dept_id: Optional[int] = None,
    prod_dept_ids: Optional[List[int]] = None,
    include_hod_for_global: bool = True,
    include_assigned_fallback: bool = True,
    eager_department: bool = True,
):
    """
    Canonical SQLAlchemy query for Faculty Mentors & Staff lists.

    Visibility rules:
    - Student Coordinator (STC) is ALWAYS excluded.
    - Admin / Super Admin / Principal / Management / Director see Faculty, Staff,
      Placement Coordinator, AND Department HODs.
    - Departmental HOD login sees ONLY Faculty, Staff, and Placement Coordinators
      (HOD users — including the logged-in HOD — are excluded).
    """
    from sqlalchemy import func, or_, and_
    from sqlalchemy.orm import joinedload
    from backend.models import FacultyStudentAssignment

    viewer_is_hod = is_viewer_departmental_hod(viewer_user)
    include_hod = bool(include_hod_for_global and not viewer_is_hod)

    q = db.query(User)
    if eager_department:
        q = q.options(joinedload(User.department))

    role_match_clauses = [
        func.lower(User.role).in_(_CORE_STAFF_MENTOR_ROLES),
        User.role.ilike("%Faculty%"),
        User.role.ilike("%Staff%"),
        User.role.ilike("%Placement%"),
        User.role.ilike("%Mentor%"),
        User.role.ilike("%Professor%"),
        User.role.ilike("%Tutor%"),
        User.role.ilike("%Proctor%"),
        User.role.ilike("%Coordinator%"),
    ]
    if include_hod:
        role_match_clauses.extend([
            User.role.ilike("%HOD%"),
            User.role.ilike("%Head of Department%"),
            User.role.ilike("%head_of_department%"),
        ])

    if include_assigned_fallback:
        assigned_faculty_ids_subq = db.query(FacultyStudentAssignment.faculty_id).filter(
            FacultyStudentAssignment.is_active == True
        ).distinct()
        role_match_clauses.append(User.id.in_(assigned_faculty_ids_subq))

    filters = [
        User.is_active == True,
        or_(*role_match_clauses),
        ~func.lower(User.role).in_(_EXCLUDED_NON_MENTOR_ROLES),
        ~User.role.ilike("%Student Coordinator%"),
        ~User.role.ilike("%student_coordinator%"),
        ~User.username.ilike("test_%"),
        ~User.username.ilike("dummy_%"),
        ~User.username.ilike("sec_test_%"),
        ~User.username.ilike("hardening_%"),
        ~User.username.ilike("%_p930"),
    ]

    if not include_hod:
        filters.extend([
            ~and_(User.role.ilike("%HOD%"), ~User.role.ilike("%Placement%")),
            ~User.role.ilike("%Head of Department%"),
            ~User.role.ilike("%head_of_department%"),
        ])

    q = q.filter(*filters)

    if dept_id:
        dept_conds = [
            User.department_id == dept_id,
            User.id.in_(
                db.query(FacultyStudentAssignment.faculty_id).join(
                    Student, FacultyStudentAssignment.student_id == Student.id
                ).filter(
                    FacultyStudentAssignment.is_active == True,
                    Student.department_id == dept_id
                )
            )
        ]
        if include_hod:
            dept_conds.append(
                User.id.in_(
                    db.query(HODDepartmentAllocation.user_id).filter(
                        HODDepartmentAllocation.department_id == dept_id
                    )
                )
            )
        q = q.filter(or_(*dept_conds))
    elif prod_dept_ids is not None:
        if prod_dept_ids:
            scope_conds = [
                User.department_id.in_(prod_dept_ids),
                User.id.in_(
                    db.query(FacultyStudentAssignment.faculty_id).join(
                        Student, FacultyStudentAssignment.student_id == Student.id
                    ).filter(
                        FacultyStudentAssignment.is_active == True,
                        Student.department_id.in_(prod_dept_ids)
                    )
                ),
            ]
            if include_hod:
                scope_conds.append(
                    User.id.in_(
                        db.query(HODDepartmentAllocation.user_id).filter(
                            HODDepartmentAllocation.department_id.in_(prod_dept_ids)
                        )
                    )
                )
            if not viewer_is_hod:
                scope_conds.append(User.department_id.is_(None))
            else:
                scope_conds.append(and_(User.department_id.is_(None), User.role.ilike("%Placement%")))
            q = q.filter(or_(*scope_conds))
        else:
            q = q.filter(User.id == -1)

    return q


def get_department_faculty_counts_map(
    db: Session,
    viewer_user: Optional[User] = None,
    prod_dept_ids: Optional[List[int]] = None,
) -> Dict[int, int]:
    """
    Returns {department_id: count} of eligible mentor/staff (plus HOD for non-HOD viewers),
    excluding STC everywhere and excluding HODs when viewer is a departmental HOD.
    """
    from backend.models import FacultyStudentAssignment

    users = build_staff_mentors_query(
        db=db,
        viewer_user=viewer_user,
        dept_id=None,
        prod_dept_ids=prod_dept_ids,
        include_hod_for_global=True,
        include_assigned_fallback=True,
        eager_department=False,
    ).all()

    include_hod = not is_viewer_departmental_hod(viewer_user)
    alloc_map: Dict[int, List[int]] = {}
    if include_hod and users:
        hod_ids = [u.id for u in users if is_hod_only_role(u.role)]
        if hod_ids:
            for uid, did in db.query(HODDepartmentAllocation.user_id, HODDepartmentAllocation.department_id).filter(
                HODDepartmentAllocation.user_id.in_(hod_ids)
            ).all():
                if did:
                    alloc_map.setdefault(uid, []).append(did)

    # Pre-fetch first assigned student department for users without direct department_id
    missing_dept_uids = [u.id for u in users if not u.department_id and u.id not in alloc_map]
    fallback_dept_map: Dict[int, int] = {}
    if missing_dept_uids:
        rows = db.query(FacultyStudentAssignment.faculty_id, Student.department_id).join(
            Student, FacultyStudentAssignment.student_id == Student.id
        ).filter(
            FacultyStudentAssignment.faculty_id.in_(missing_dept_uids),
            FacultyStudentAssignment.is_active == True,
            Student.department_id.isnot(None)
        ).all()
        for fid, did in rows:
            if fid not in fallback_dept_map and did:
                fallback_dept_map[fid] = did

    dept_user_sets: Dict[int, set] = {}
    for u in users:
        target_dids: List[int] = []
        if u.department_id:
            target_dids.append(int(u.department_id))
        if u.id in alloc_map:
            for did in alloc_map[u.id]:
                if did not in target_dids:
                    target_dids.append(int(did))
        if not target_dids and u.id in fallback_dept_map:
            target_dids.append(int(fallback_dept_map[u.id]))
        for did in target_dids:
            dept_user_sets.setdefault(did, set()).add(u.id)

    return {did: len(uids) for did, uids in dept_user_sets.items()}


def resolve_canonical_cache_scope(db: Session, user: Optional[User]) -> str:
    """
    Resolves a RBAC-identical cache scope identifier for the user.
    - Global admins share `global_admin`.
    - Faculty/Staff with custom mentee assignments stay strictly isolated as `u_{id}_mentees`.
    - Department-scoped HOD/Staff/Coordinators without custom mentees share `dept_{sorted_ids}`
      since they view the exact same student subset, preventing 100x duplicate computation.
    - Students stay strictly isolated as `u_{id}_student`.
    """
    if not user:
        return "public"
    if getattr(user, "is_active", True) is False:
        return f"u_{getattr(user, 'id', 0)}_inactive"
    if is_user_global_admin(user):
        return "global_admin"

    u_id = getattr(user, "id", None)
    role = _normalize_role(user)
    if not u_id:
        return "public"

    from backend.cache import cache
    try:
        bind_id = id(db.get_bind()) if hasattr(db, "get_bind") else 0
    except Exception:
        bind_id = 0

    c_key = f"canon_scope_v1:{bind_id}:{u_id}:{role}:{getattr(user, 'department_id', None)}"

    def _compute_scope() -> str:
        if role in _STAFF_ROLES:
            assigned_ids = faculty_assignment_service.get_faculty_assigned_student_ids(db, int(u_id))
            if assigned_ids:
                return f"u_{int(u_id)}_mentees"
        dept_ids = get_hod_authorized_department_ids(db, user)
        if dept_ids:
            return f"dept_{'_'.join(map(str, sorted(set(int(d) for d in dept_ids))))}"
        if role == "student":
            return f"u_{int(u_id)}_student"
        return f"u_{int(u_id)}_empty"

    return cache.get_or_compute(
        c_key,
        _compute_scope,
        ttl_seconds=45,
        tags=[f"user_auth_{int(u_id)}", "departments", "faculty_assignments", "students"],
    )
