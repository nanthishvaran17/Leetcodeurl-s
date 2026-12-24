from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session
from typing import List, Optional

from sqlalchemy import func
from backend.database import get_db
from backend.models import Department, Section, User, Student
from backend.schemas import DepartmentOut, DepartmentCreate, SectionOut, SectionCreate
from backend.security import require_security_access, get_current_user_optional

from backend.constants import is_production_department, get_test_student_exclusion_clauses

router = APIRouter(prefix="/api/departments", tags=["Departments"])

_HOD_ROLES = frozenset({"hod", "department hod", "department_hod"})

@router.get("", response_model=List[DepartmentOut])
def get_departments(
    request: Request,
    all_depts: bool = False,
    active_only: bool = True,
    current_user: Optional[User] = Depends(get_current_user_optional),
    db: Session = Depends(get_db)
):
    """
    Returns the list of departments.
    - active_only=True & all_depts=False: Returns departments with active enrolled students.
    - Department-scoped users (HOD, Staff, STC, PLC): Strictly returns ONLY their allocated department(s).
    """
    from backend.cache import cache
    from backend.services.authorization_service import is_user_global_admin, resolve_user_report_department_scope

    if not current_user and hasattr(request, "state") and hasattr(request.state, "user"):
        current_user = getattr(request.state, "user", None)
    if not current_user and request:
        try:
            current_user = get_current_user_optional(request, db)
        except Exception:
            try:
                db.rollback()
            except Exception:
                pass
            current_user = None

    bind_id = id(db.get_bind()) if hasattr(db, "get_bind") else 0

    def _compute_all_prod_depts():
        all_d = db.query(Department).order_by(Department.id).all()
        student_counts = dict(
            db.query(Student.department_id, func.count(Student.id))
            .filter(Student.is_active == True, *get_test_student_exclusion_clauses(Student))
            .group_by(Student.department_id)
            .all()
        )
        db_changed = False
        for d in all_d:
            count = student_counts.get(d.id, 0)
            should_be_active = (count > 0)
            if getattr(d, "is_active", None) != should_be_active:
                d.is_active = should_be_active
                db_changed = True
            if d.code and str(d.code).upper() == "IT" and d.name != "Information Technology":
                d.name = "Information Technology"  # type: ignore[assignment]
                db_changed = True
        if db_changed:
            try:
                db.commit()
            except Exception:
                db.rollback()
        return [
            {
                "id": d.id,
                "name": "Information Technology" if (d.code and str(d.code).upper() == "IT") else d.name,
                "code": d.code,
                "created_at": d.created_at,
                "student_count": student_counts.get(d.id, 0),
                "is_active": student_counts.get(d.id, 0) > 0,
            }
            for d in all_d
            if is_production_department(str(d.code or ""), str(d.name or ""))
        ]

    base_depts = cache.get_or_compute(
        f"departments:prod_base_v1:{bind_id}",
        _compute_all_prod_depts,
        ttl_seconds=60,
        tags=["departments", "students"],
    )

    hod_authorized_ids: List[int] = []
    if current_user:
        role = (getattr(current_user, "override_role", None) or current_user.role or "").strip().lower()
        if role in _HOD_ROLES or "hod" in role or "head of department" in role:
            from backend.services.authorization_service import get_hod_authorized_department_ids
            hod_authorized_ids = get_hod_authorized_department_ids(db, current_user)

    filtered = [
        d for d in base_depts
        if all_depts or not active_only or d["student_count"] > 0 or d["id"] in hod_authorized_ids or (current_user and current_user.department_id == d["id"])
    ]

    if current_user and not is_user_global_admin(current_user):
        auth_ids, _ = resolve_user_report_department_scope(db, current_user)
        if auth_ids:
            filtered = [d for d in filtered if d["id"] in auth_ids]
        else:
            filtered = []

    return filtered


@router.post("", response_model=DepartmentOut)
def create_department(
    dept_in: DepartmentCreate,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Create Department", required_roles=["admin", "super admin"]))
):
    existing = db.query(Department).filter(
        (Department.name.ilike(dept_in.name)) | (Department.code.ilike(dept_in.code))
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail="Department with this name or code already exists.")

    dept = Department(name=dept_in.name, code=dept_in.code.upper())
    db.add(dept)
    db.commit()
    db.refresh(dept)
    return dept

@router.get("/{dept_id}/sections", response_model=List[SectionOut])
def get_department_sections(dept_id: int, year_level: Optional[str] = None, db: Session = Depends(get_db)):
    query = db.query(Section).filter(Section.department_id == dept_id)
    if year_level:
        query = query.filter(Section.year_level == year_level)
    return query.all()

@router.post("/{dept_id}/sections", response_model=SectionOut)
def create_section(
    dept_id: int,
    sec_in: SectionCreate,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Create Section", required_roles=["admin", "super admin"]))
):
    dept = db.query(Department).filter(Department.id == dept_id).first()
    if not dept:
        raise HTTPException(status_code=404, detail="Department not found")

    sec = Section(name=sec_in.name.upper(), department_id=dept_id, year_level=sec_in.year_level)
    db.add(sec)
    db.commit()
    db.refresh(sec)
    return sec
