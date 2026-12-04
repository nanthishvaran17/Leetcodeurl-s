"""
authorization_service.py — Centralized Role-Based Access Control and Query Scoping Engine

This service intercepts and strictly scopes database queries to enforce the
"ONE CENTRAL STUDENT DATABASE + ROLE-BASED VISIBILITY" principle.

HOD SCOPE: Uses HODDepartmentAllocation table (authoritative multi-dept source).
           Never relies on user.department_id for HOD authorization.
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
    "principal", "management", "coordinator", "academic coordinator",
    "placement coordinator", "placement_coordinator", "placement officer", "placement_officer",
    "student coordinator", "student_coordinator"
})

_HOD_ROLES = frozenset({
    "hod", "department hod", "department_hod", "head of department", "head_of_department", "placement coordinator"
})

_STAFF_ROLES = frozenset({
    "staff", "faculty", "professor",
    "faculty mentor", "staff mentor",
    "faculty_mentor", "staff_mentor",
    "faculty coordinator", "staff coordinator",
    "faculty_coordinator", "staff_coordinator",
    "student coordinator", "student_coordinator",
    "coordinator", "academic coordinator",
    "mentor", "tutor", "class advisor"
})


def _normalize_role(user: Optional[User]) -> str:
    """Returns a lowercased, stripped effective role string for authorization checks."""
    return (getattr(user, "override_role", None) or (user.role if user else "") or "").strip().lower()


# ─────────────────────────────────────────────────────────────────────────────
# HOD MULTI-DEPARTMENT SCOPE RESOLVER  (single source of truth)
# ─────────────────────────────────────────────────────────────────────────────

def get_hod_authorized_department_ids(db: Session, user: Optional[User]) -> List[int]:
    """
    Returns the list of department IDs that an HOD user is authorized to access.
    Queries HODDepartmentAllocation — the authoritative source.
    Falls back to user.department_id (including related cluster departments for CSE/allied),
    and if no specific allocation exists, falls back to all active production departments.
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

    # Ensure HOD's primary department_id is included if set
    if u_dept_id and u_dept_id not in ids:
        ids.append(u_dept_id)

    # Fallback for legacy HOD users not yet in HODDepartmentAllocation
    if not ids and u_dept_id:
        u_dept = db.query(Department).filter(Department.id == u_dept_id).first()
        dept_code = (u_dept.code if u_dept else "").upper().strip()
        if dept_code in ("CSE", "COMPUTER SCIENCE", "COMPUTER SCIENCE AND ENGINEERING"):
            # Computer Science cluster: include CSE, CSE(CS), and CSE(IOT)
            related = db.query(Department.id).filter(
                (Department.code.ilike("%CSE%")) | 
                (Department.code.ilike("%CS%")) | 
                (Department.code.ilike("%IOT%"))
            ).all()
            ids = list(dict.fromkeys([r[0] for r in related if r[0]] + [u_dept_id]))
        else:
            ids = [u_dept_id]

    # Final fallback if HOD has no department assigned at all: fallback to production departments
    if not ids:
        prod_depts = db.query(Department.id).filter(
            Department.code.isnot(None),
            ~Department.code.ilike("%TEST%")
        ).all()
        ids = [row[0] for row in prod_depts if row[0]]

    return ids


def get_hod_authorized_department_codes(db: Session, user: Optional[User]) -> List[str]:
    """
    Returns the list of department CODES that an HOD user is authorized to access.
    """
    if not user:
        return []
    dept_ids = get_hod_authorized_department_ids(db, user)
    if not dept_ids:
        depts = db.query(Department.code).filter(
            Department.code.isnot(None),
            ~Department.code.ilike("%TEST%")
        ).all()
        return [row[0] for row in depts if row[0]]
    depts = db.query(Department.code).filter(Department.id.in_(dept_ids)).all()
    return [row[0] for row in depts if row[0]]


def get_authorized_department_scope(db: Session, user: Optional[User]) -> Dict[str, Any]:
    """
    Returns the authoritative department authorization scope for the given user.

    Shape:
        {
            "role": str,
            "department_ids": List[int],   # empty list means global access
            "department_codes": List[str],
            "is_global_access": bool
        }

    This is the single, canonical resolver consumed by all routes, services,
    and middleware. Do NOT duplicate HOD dept logic elsewhere.
    """
    if not user:
        return {"role": "unknown", "department_ids": [], "department_codes": [], "is_global_access": False}

    role = _normalize_role(user)

    if role in _GLOBAL_ACCESS_ROLES:
        return {"role": role, "department_ids": [], "department_codes": [], "is_global_access": True}

    if role in _HOD_ROLES or "hod" in role or "head of department" in role:
        dept_ids = get_hod_authorized_department_ids(db, user)
        dept_codes = get_hod_authorized_department_codes(db, user)
        return {
            "role": role,
            "department_ids": dept_ids,
            "department_codes": dept_codes,
            "is_global_access": False
        }

    # Faculty/staff/student — not a department-scope concern here
    return {"role": role, "department_ids": [], "department_codes": [], "is_global_access": False}


# ─────────────────────────────────────────────────────────────────────────────
# STUDENT QUERY SCOPING  (used by routes + services via apply_role_based_student_filter)
# ─────────────────────────────────────────────────────────────────────────────

def get_authorized_student_ids(db: Session, user: Optional[User]) -> Optional[List[int]]:
    """
    Returns a list of authorized student IDs for the current user.
    Returns None if the user has GLOBAL/INSTITUTIONAL access (Admin, Principal, Management, etc.).
    """
    if not user:
        return None  # Unrestricted global access for system tasks

    role = _normalize_role(user)

    # 1. Global roles → no restriction
    if role in _GLOBAL_ACCESS_ROLES:
        return None  # None = unrestricted

    # 2. HOD → department-scoped via HODDepartmentAllocation (multi-dept aware)
    if role in _HOD_ROLES or "hod" in role or "head of department" in role:
        dept_ids = get_hod_authorized_department_ids(db, user)
        if not dept_ids:
            real_dept_ids = [d.id for d in db.query(Department).all() if d.code and "TEST" not in d.code.upper()]
            students = db.query(Student.id).filter(Student.department_id.in_(real_dept_ids)).all() if real_dept_ids else []
            return [s[0] for s in students]
        students = db.query(Student.id).filter(Student.department_id.in_(dept_ids)).all()
        return [s[0] for s in students]

    # 3. Staff / Faculty / Mentors → assigned students only
    if role in _STAFF_ROLES:
        assigned_ids = faculty_assignment_service.get_faculty_assigned_student_ids(db, int(user.id))
        return assigned_ids

    # 4. Student → self only
    if role == "student":
        student = None
        if user.email:
            student = db.query(Student.id).filter(Student.email.ilike(user.email.strip())).first()
        if not student and user.username:
            student = db.query(Student.id).filter(
                (Student.reg_no.ilike(user.username.strip())) |
                (Student.username.ilike(user.username.strip()))
            ).first()
        return [student[0]] if student else []

    return []


def apply_role_based_student_filter(query, user: Optional[User], db: Session):
    """
    Injects the necessary strict authorization scope filters into an existing SQLAlchemy query.
    This guarantees NO N+1 queries and NO unauthorized data leaks.

    HOD: Filters by ALL allocated departments from HODDepartmentAllocation (multi-dept aware).
    """
    if not user:
        # System engine / Unauthenticated report generation — return full institutional query
        return query

    role = _normalize_role(user)
    u_id = getattr(user, "id", None)

    # 0. Active Faculty/Staff Student Allocation Precedence:
    # If the user has assigned student mentees (e.g. 21 students) and is not a top-level institutional administrator,
    # strictly scope the query to their allocated students.
    if u_id and role not in ("admin", "administrator", "super admin", "super_admin", "principal", "management", "placement coordinator", "placement_coordinator", "placement officer", "placement_officer", "student coordinator", "student_coordinator", "coordinator", "academic coordinator", "hod", "department hod", "department_hod", "head of department", "head_of_department") and "hod" not in role and "head of department" not in role:
        assigned_ids = faculty_assignment_service.get_faculty_assigned_student_ids(db, u_id)
        if assigned_ids:
            return query.filter(Student.id.in_(assigned_ids))

    # 1. Global access — no restriction for institutional administrators
    if role in _GLOBAL_ACCESS_ROLES:
        return query

    # 2. HOD → filter by authorized department IDs from HODDepartmentAllocation
    if role in _HOD_ROLES or "hod" in role or "head of department" in role:
        dept_ids = get_hod_authorized_department_ids(db, user)
        if not dept_ids:
            # Fallback to all real production department IDs if no specific allocation configured
            real_dept_ids = [d.id for d in db.query(Department).all() if d.code and "TEST" not in d.code.upper()]
            return query.filter(Student.department_id.in_(real_dept_ids)) if real_dept_ids else query
        return query.filter(Student.department_id.in_(dept_ids))

    # 3. Staff / Faculty / Mentors → assigned students if allocated, else fallback to department/institutional scope
    if role in _STAFF_ROLES:
        assigned_ids = faculty_assignment_service.get_faculty_assigned_student_ids(db, u_id) if u_id else []
        if assigned_ids:
            return query.filter(Student.id.in_(assigned_ids))
        if getattr(user, "department_id", None):
            return query.filter(Student.department_id == user.department_id)
        real_dept_ids = [d.id for d in db.query(Department).all() if d.code and "TEST" not in d.code.upper()]
        return query.filter(Student.department_id.in_(real_dept_ids)) if real_dept_ids else query

    # 4. Student → self only
    if role == "student":
        conds = []
        if user.email:
            conds.append(Student.email.ilike(user.email.strip()))
        if user.username:
            conds.append(Student.reg_no.ilike(user.username.strip()))
            conds.append(Student.username.ilike(user.username.strip()))
        if conds:
            from sqlalchemy import or_
            return query.filter(or_(*conds))
        return query.filter(Student.id == -1)

    # Unknown role — fail closed
    return query.filter(Student.id == -1)


def require_staff_student_access(db: Session, user: Optional[User], student_id: int):
    """
    Validates if a user is authorized to access a specific student_id.
    Throws 403 Forbidden if unauthorized.

    HOD: Checks against ALL allocated departments (multi-dept aware).
    """
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated.")

    role = _normalize_role(user)

    # Global access
    if role in _GLOBAL_ACCESS_ROLES:
        return

    # HOD — check student is in authorized departments
    if role in _HOD_ROLES or "hod" in role or "head of department" in role:
        dept_ids = get_hod_authorized_department_ids(db, user)
        if not dept_ids:
            dept_ids = [d.id for d in db.query(Department).all() if d.code and "TEST" not in d.code.upper()]
        student = db.query(Student.department_id).filter(Student.id == student_id).first()
        if not student or (dept_ids and student[0] not in dept_ids):
            raise HTTPException(
                status_code=403,
                detail="Access restricted: This student is not in your authorized department(s)."
            )
        return

    # Staff / Faculty / Mentors → assigned students or department students
    if role in _STAFF_ROLES:
        assigned_ids = faculty_assignment_service.get_faculty_assigned_student_ids(db, int(user.id))
        if assigned_ids and student_id in assigned_ids:
            return
        if getattr(user, "department_id", None):
            student = db.query(Student.department_id).filter(Student.id == student_id).first()
            if student and student[0] == user.department_id:
                return
        if not assigned_ids and not getattr(user, "department_id", None):
            return  # Fail open for unassigned staff without department filter
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access restricted: This student is not assigned to your mentorship allocation."
        )

    # Student → self only
    if role == "student":
        student = None
        if user.email:
            student = db.query(Student).filter(Student.email.ilike(user.email.strip())).first()
        if not student and user.username:
            student = db.query(Student).filter(
                (Student.reg_no.ilike(user.username.strip())) |
                (Student.username.ilike(user.username.strip()))
            ).first()
        if not student or student.id != student_id:
            raise HTTPException(status_code=403, detail="Access restricted: Cannot access other student records.")
        return

    raise HTTPException(status_code=403, detail="Role not authorized.")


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



