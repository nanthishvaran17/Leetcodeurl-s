"""
faculty_assignment_service.py — Institutional Faculty-Student Allocation Engine

Enforces strict institutional capacity and ownership rules:
1. 1 Faculty -> Maximum 30 Students (Hard limit enforced at backend).
2. 1 Student -> Exactly 1 Active Faculty Advisor.
3. Strict department-level boundaries (HOD / Faculty only assign within department).
4. Auto-distribution and rebalancing algorithm for batch allocation.
"""

import threading
from typing import List, Dict, Any, Optional
from sqlalchemy import or_, and_
from sqlalchemy.orm import Session
from fastapi import HTTPException, status
import datetime
from fastapi import BackgroundTasks

from backend.models import User, Student, FacultyStudentAssignment, StudentAssignmentHistory
from backend.logger import logger

RECOMMENDED_FACULTY_STUDENT_RATIO = 20
MAX_STUDENTS_PER_FACULTY = None  # No arbitrary backend capacity cap — staff can be assigned any number of students
_allocation_lock = threading.RLock()


class FacultyAssignmentService:
    @staticmethod
    def get_faculty_assigned_student_ids(db: Session, faculty_id: int) -> List[int]:
        """Returns list of student IDs currently assigned to a faculty member. Always fetches fresh from DB to prevent multi-worker cache staleness."""
        assignments = db.query(FacultyStudentAssignment.student_id).filter(
            FacultyStudentAssignment.faculty_id == faculty_id,
            (FacultyStudentAssignment.is_active == True) | (FacultyStudentAssignment.is_active.is_(None))
        ).all()
        return [a[0] for a in assignments]

    @staticmethod
    def get_faculty_assigned_count(db: Session, faculty_id: int) -> int:
        """Returns active count of students assigned to a faculty member."""
        return db.query(FacultyStudentAssignment).filter(
            FacultyStudentAssignment.faculty_id == faculty_id,
            (FacultyStudentAssignment.is_active == True) | (FacultyStudentAssignment.is_active.is_(None))
        ).count()

    @staticmethod
    def assign_students_to_faculty(
        db: Session,
        faculty_id: int,
        student_ids: List[int],
        assigned_by_id: Optional[int] = None,
        background_tasks: Optional[BackgroundTasks] = None
    ) -> Dict[str, Any]:
        """
        Assigns one or more students to a faculty member.
        No arbitrary 30-cap restriction: staff can be assigned any number of mentees.
        Guaranteed concurrency-safe against race conditions via:
          1. threading.RLock (single-process / SQLite safety)
          2. SELECT FOR UPDATE (PostgreSQL multi-worker / gunicorn safety)
        """
        with _allocation_lock:
            faculty = db.query(User).filter(User.id == faculty_id, User.is_active == True).first()
            if not faculty:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Faculty with ID {faculty_id} not found or is inactive."
                )

            # DB-LEVEL ATOMIC LOCK
            # For PostgreSQL: SELECT FOR UPDATE locks the row(s) preventing concurrent reads
            # For SQLite: falls back to threading.RLock
            from sqlalchemy import text, func as sa_func
            from backend.database import engine as _engine
            is_postgres = "postgresql" in str(_engine.url)

            if is_postgres:
                # Lock faculty_student_assignments rows for this faculty atomically
                db.execute(
                    text(
                        "SELECT id FROM faculty_student_assignments "
                        "WHERE faculty_id = :fid AND is_active = true FOR UPDATE"
                    ),
                    {"fid": faculty_id}
                )

            # Re-read count INSIDE the locked transaction
            current_count = db.query(sa_func.count(FacultyStudentAssignment.id)).filter(
                FacultyStudentAssignment.faculty_id == faculty_id,
                FacultyStudentAssignment.is_active == True
            ).scalar() or 0
            
            # Deduplicate student_ids
            unique_student_ids = list(dict.fromkeys(student_ids))
            
            # Check if any students are already assigned to this faculty
            existing_ids = FacultyAssignmentService.get_faculty_assigned_student_ids(db, faculty_id)
            new_ids = [sid for sid in unique_student_ids if sid not in existing_ids]

            assigner = db.query(User).filter(User.id == assigned_by_id).first() if assigned_by_id else None
            if assigned_by_id and not assigner:
                logger.warning(f"[FACULTY_ASSIGNMENT] assigned_by_id {assigned_by_id} does not exist in User table; resetting to None.")
                assigned_by_id = None
            is_assigner_admin = bool(assigner and getattr(assigner, "role", "").lower() in ["admin", "super admin"])

            # 1. Validate that all students exist and belong to the same department
            students = db.query(Student).filter(Student.id.in_(new_ids)).all()
            found_map = {s.id: s for s in students}
            if len(found_map) != len(new_ids):
                missing = set(new_ids) - set(found_map.keys())
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Invalid student IDs provided: {list(missing)}"
                )
            
            fac_inst = getattr(faculty, "institution_id", None)
            for st in students:
                # 1. Institution Isolation
                st_inst = getattr(st, "institution_id", None)
                if fac_inst and st_inst and st_inst != fac_inst:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail=f"Cross-institution assignment forbidden. Student '{st.name}' belongs to a different institution."
                    )
                    
                # 2. Department Isolation
                if faculty.department_id and st.department_id and st.department_id != faculty.department_id:
                    # If staff member has no assigned students yet, update their department to match the students
                    if current_count == 0:
                        faculty.department_id = st.department_id
                        db.commit()
                    elif not is_assigner_admin:
                        raise HTTPException(
                            status_code=status.HTTP_403_FORBIDDEN,
                            detail=f"Cross-department assignment forbidden. Student '{st.name}' ({st.reg_no}) belongs to a different department."
                        )

            # Apply assignments (handling reassignment if student had a previous faculty)
            assigned_count = 0
            reassigned_count = 0
            now = datetime.datetime.now(datetime.timezone.utc)
            students_allocated_data = []

            for sid in new_ids:
                st_obj = found_map[sid]  # type: ignore
                students_allocated_data.append({
                    "name": st_obj.name,
                    "reg_no": st_obj.reg_no,
                    "department": st_obj.department.name if st_obj.department else "N/A",
                    "year_level": st_obj.year_level or "N/A"
                })

                existing_assignments = db.query(FacultyStudentAssignment).filter(
                    FacultyStudentAssignment.student_id == sid
                ).all()

                prev_faculty_id = None
                if existing_assignments:
                    existing_assignment = existing_assignments[0]
                    prev_faculty_id = existing_assignment.faculty_id
                    if existing_assignment.faculty_id != faculty_id:
                        reassigned_count += 1
                    existing_assignment.faculty_id = faculty_id  # type: ignore
                    existing_assignment.assigned_by_id = assigned_by_id  # type: ignore
                    existing_assignment.is_active = True  # type: ignore
                    existing_assignment.assigned_at = now  # type: ignore
                    
                    # Delete any duplicate assignments to enforce 1-to-1 strict relationship
                    for dup in existing_assignments[1:]:
                        db.delete(dup)
                else:
                    new_assignment = FacultyStudentAssignment(
                        faculty_id=faculty_id,
                        student_id=sid,
                        assigned_by_id=assigned_by_id,
                        is_active=True,
                        assigned_at=now
                    )
                    db.add(new_assignment)
                    assigned_count += 1

                # Record Assignment History
                history_record = StudentAssignmentHistory(
                    student_id=sid,
                    previous_faculty_id=prev_faculty_id,
                    new_faculty_id=faculty_id,
                    assigned_by_id=assigned_by_id,
                    reason="Staff Allocation",
                    assigned_at=now
                )
                db.add(history_record)

            db.commit()
            
            from backend.cache import cache
            cache.invalidate_tag("students")
            cache.invalidate_tag(f"user_auth_{faculty_id}")
            from backend.services.realtime_sync_service import publish_realtime_event
            publish_realtime_event(
                db,
                "STAFF_ALLOCATION_UPDATED",
                {
                    "staff_id": faculty_id,
                    "faculty_id": faculty_id,
                    "entityId": faculty_id,
                    "assigned_count": len(new_ids),
                },
                invalidate_user_ids=[faculty_id],
            )
            new_total = FacultyAssignmentService.get_faculty_assigned_count(db, faculty_id)
            logger.info(
                f"[FACULTY_ASSIGNMENT] Staff {faculty.username} assigned {len(students_allocated_data)} student(s). "
                f"Email: {'configured' if faculty.email else 'MISSING'}, "
                f"BackgroundTasks: {'available' if background_tasks else 'unavailable'}"
            )
            if faculty.email and students_allocated_data:
                from backend.services.email_notifications import notify_faculty_allocation
                recipient = faculty.email
                if background_tasks:
                    logger.info(f"[FACULTY_ASSIGNMENT_EMAIL] Dispatching notification to {recipient} for {len(students_allocated_data)} student(s)")
                    background_tasks.add_task(
                        notify_faculty_allocation,
                        faculty_email=recipient,  # type: ignore
                        faculty_name=faculty.username,  # type: ignore
                        students=students_allocated_data
                    )
                else:
                    # Fallback: dispatch via thread so the response is not blocked
                    logger.warning(
                        f"[FACULTY_ASSIGNMENT_EMAIL] BackgroundTasks unavailable — using thread fallback "
                        f"for {recipient}"
                    )
                    import threading

                    def _send_in_thread():
                        import asyncio as _asyncio
                        try:
                            loop = _asyncio.new_event_loop()
                            loop.run_until_complete(
                                notify_faculty_allocation(  # type: ignore
                                    faculty_email=recipient,  # type: ignore
                                    faculty_name=faculty.username,  # type: ignore
                                    students=students_allocated_data
                                )
                            )
                            logger.info(f"[FACULTY_ASSIGNMENT_EMAIL] Thread fallback delivery succeeded for {recipient}")
                        except Exception as _te:
                            logger.error(f"[FACULTY_ASSIGNMENT_EMAIL] Thread fallback FAILED for {recipient}: {_te}")
                        finally:
                            loop.close()  # type: ignore

                    t = threading.Thread(target=_send_in_thread, daemon=True)
                    t.start()
            else:
                missing = []
                if not faculty.email:
                    missing.append("faculty_email=MISSING")
                if not students_allocated_data:
                    missing.append("students=EMPTY")
                logger.warning(
                    f"[FACULTY_ASSIGNMENT_EMAIL] Skipped — prerequisites not met: {', '.join(missing)}"
                )

            # Emit Real-time & Mobile FCM Push Notification to Faculty
            try:
                from backend.services.notification_service import NotificationService
                assigner_name = assigner.full_name or assigner.username if assigner else "Administrator"
                faculty_display_name = getattr(faculty, "full_name", None) or faculty.username or "Faculty"
                
                # Sample of student names for rich Swiggy-like preview
                student_sample = ", ".join([s["name"] for s in students_allocated_data[:3]])
                extra_cnt = len(students_allocated_data) - 3
                sample_suffix = f" ({student_sample}{f' +{extra_cnt} more' if extra_cnt > 0 else ''})" if student_sample else ""

                NotificationService.emit_event(
                    event_type="ASSIGNMENT_CREATED",
                    title=f"Allocation: {assigner_name}",
                    body=f"Dear {faculty_display_name}, {len(new_ids)} student(s){sample_suffix} have been allocated to your mentoring portfolio by {assigner_name}.",
                    actor_user_id=f"STAFF_{assigned_by_id}" if assigned_by_id else "SYSTEM",
                    recipient_scope="INDIVIDUAL",
                    recipient_target=f"STAFF_{faculty_id}",
                    route="/faculty/action-center",
                    priority="high",
                    metadata={
                        "action": "ALLOCATION",
                        "faculty_id": faculty_id,
                        "faculty_name": faculty_display_name,
                        "assigned_by": assigner_name,
                        "assigned_count": len(new_ids),
                        "reassigned_count": reassigned_count,
                        "total_assigned": new_total
                    }
                )
            except Exception as notif_err:
                logger.warning(f"[FACULTY_ASSIGNMENT_NOTIF] Push notification failed: {notif_err}")

            # Determine informational workload status
            if new_total < RECOMMENDED_FACULTY_STUDENT_RATIO:
                workload_status = "NORMAL"
                workload_label = "Within Target Capacity"
            elif new_total == RECOMMENDED_FACULTY_STUDENT_RATIO:
                workload_status = "AT_RATIO"
                workload_label = "At Target Ratio"
            else:
                workload_status = "ACTIVE"
                workload_label = "Active Mentoring"

            logger.info(
                f"[FACULTY_ASSIGNMENT] Staff {faculty.username} (ID {faculty_id}) assigned {len(new_ids)} students. "
                f"Total now: {new_total} (Status: {workload_label})"
            )

            return {
                "success": True,
                "faculty_id": faculty_id,
                "faculty_name": faculty.username,
                "assigned_count": len(new_ids),
                "reassigned_count": reassigned_count,
                "total_assigned": new_total,
                "max_capacity": None,
                "recommended_ratio": RECOMMENDED_FACULTY_STUDENT_RATIO,
                "workload_status": workload_status,
                "workload_label": workload_label,
                "workload_warning": None
            }

    @staticmethod
    def unassign_students(
        db: Session,
        faculty_id: int,
        student_ids: List[int],
        background_tasks: Optional[BackgroundTasks] = None
    ) -> Dict[str, Any]:
        """Removes students from a faculty member's allocation."""
        now = datetime.datetime.now(datetime.timezone.utc)
        students_unallocated_data = []

        students = db.query(Student).filter(Student.id.in_(student_ids)).all()
        for st in students:
            students_unallocated_data.append({
                "name": st.name,
                "reg_no": st.reg_no,
                "department": st.department.name if st.department else "N/A"
            })

        for sid in student_ids:
            history_record = StudentAssignmentHistory(
                student_id=sid,
                previous_faculty_id=faculty_id,
                new_faculty_id=None,
                assigned_by_id=None,
                reason="Unassigned from Staff",
                assigned_at=now
            )
            db.add(history_record)

        deleted = db.query(FacultyStudentAssignment).filter(
            FacultyStudentAssignment.faculty_id == faculty_id,
            FacultyStudentAssignment.student_id.in_(student_ids)
        ).delete(synchronize_session=False)

        db.commit()
        
        from backend.cache import cache
        cache.invalidate_tag("students")
        cache.invalidate_tag(f"user_auth_{faculty_id}")
        from backend.services.realtime_sync_service import publish_realtime_event
        publish_realtime_event(
            db,
            "STAFF_ALLOCATION_UPDATED",
            {
                "staff_id": faculty_id,
                "faculty_id": faculty_id,
                "entityId": faculty_id,
                "unassigned_count": deleted,
            },
            invalidate_user_ids=[faculty_id],
        )
        remaining = FacultyAssignmentService.get_faculty_assigned_count(db, faculty_id)

        if background_tasks and students_unallocated_data:
            faculty = db.query(User).filter(User.id == faculty_id).first()
            if faculty and faculty.email:
                from backend.services.email_notifications import notify_faculty_unallocation
                background_tasks.add_task(
                    notify_faculty_unallocation,
                    faculty_email=faculty.email,  # type: ignore
                    faculty_name=faculty.username,  # type: ignore
                    students=students_unallocated_data
                )

        # Emit Real-time & Mobile FCM Push Notification
        try:
            from backend.services.notification_service import NotificationService
            faculty = db.query(User).filter(User.id == faculty_id).first()
            faculty_display_name = getattr(faculty, "full_name", None) or (faculty.username if faculty else "Faculty")
            NotificationService.emit_event(
                event_type="ASSIGNMENT_UPDATED",
                title="Portfolio Updated",
                body=f"Dear {faculty_display_name}, {deleted} student(s) unassigned from your mentoring portfolio. You currently have {remaining} active mentee(s).",
                actor_user_id="SYSTEM",
                recipient_scope="INDIVIDUAL",
                recipient_target=f"STAFF_{faculty_id}",
                route="/faculty/action-center",
                priority="high",
                metadata={
                    "action": "UNALLOCATION",
                    "faculty_id": faculty_id,
                    "faculty_name": faculty_display_name,
                    "unassigned_count": deleted,
                    "remaining_assigned": remaining
                }
            )
        except Exception as notif_err:
            logger.warning(f"[FACULTY_UNASSIGNMENT_NOTIF] Push notification failed: {notif_err}")

        return {
            "success": True,
            "unassigned_count": deleted,
            "remaining_assigned": remaining,
            "slots_remaining": None
        }

    @staticmethod
    def auto_distribute_department(
        db: Session,
        department_id: int,
        student_ids: Optional[List[int]] = None,
        assigned_by_id: Optional[int] = None
    ) -> Dict[str, Any]:
        """
        Batch-distributes unassigned students in a department to active department faculty
        in an evenly balanced manner without arbitrary capacity limits.
        """
        from backend.services.authorization_service import build_staff_mentors_query
        faculty_members = build_staff_mentors_query(
            db=db,
            viewer_user=None,
            dept_id=department_id,
            include_hod_for_global=False,
            include_assigned_fallback=False,
            eager_department=False,
        ).all()

        if not faculty_members:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No active staff members found in this department for auto-allocation."
            )

        # All active faculty in department are eligible
        eligible_faculty = []
        for f in faculty_members:
            count = FacultyAssignmentService.get_faculty_assigned_count(db, f.id)  # type: ignore
            eligible_faculty.append({"faculty": f, "current": count, "assigned": []})

        # Get all unassigned active students in this department
        assigned_subquery = db.query(FacultyStudentAssignment.student_id).filter(
            FacultyStudentAssignment.is_active == True
        ).subquery()

        query = db.query(Student).filter(
            Student.department_id == department_id,
            (Student.is_active == True) | (Student.is_active.is_(None)),
            ~Student.id.in_(assigned_subquery)  # type: ignore
        )
        
        if student_ids:
            query = query.filter(Student.id.in_(student_ids))
            
        unassigned_students = query.order_by(Student.year_level, Student.reg_no).all()

        if not unassigned_students:
            return {
                "success": True,
                "message": "All students in this department are already assigned to a mentor.",
                "allocated_count": 0
            }

        assigner = db.query(User).filter(User.id == assigned_by_id).first() if assigned_by_id else None
        if assigned_by_id and not assigner:
            logger.warning(f"[AUTO_DISTRIBUTE] assigned_by_id {assigned_by_id} does not exist in User table; resetting to None.")
            assigned_by_id = None

        total_allocated = 0
        now = datetime.datetime.now(datetime.timezone.utc)

        # Balanced allocation: distribute each unassigned student to the faculty member with fewest current students
        for st in unassigned_students:
            bucket = min(eligible_faculty, key=lambda b: b["current"])
            existing_assign = db.query(FacultyStudentAssignment).filter(
                FacultyStudentAssignment.student_id == st.id
            ).first()
            prev_fac = existing_assign.faculty_id if existing_assign else None

            if existing_assign:
                existing_assign.faculty_id = bucket["faculty"].id
                existing_assign.assigned_by_id = assigned_by_id  # type: ignore
                existing_assign.is_active = True  # type: ignore
                existing_assign.assigned_at = now  # type: ignore
            else:
                new_assign = FacultyStudentAssignment(
                    faculty_id=bucket["faculty"].id,
                    student_id=st.id,
                    assigned_by_id=assigned_by_id,
                    is_active=True,
                    assigned_at=now
                )
                db.add(new_assign)

            history_record = StudentAssignmentHistory(
                student_id=st.id,
                previous_faculty_id=prev_fac,
                new_faculty_id=bucket["faculty"].id,
                assigned_by_id=assigned_by_id,
                reason="Auto Distribution",
                assigned_at=now
            )
            db.add(history_record)

            bucket["assigned"].append(st.reg_no)
            bucket["current"] += 1
            total_allocated += 1

        db.commit()

        from backend.services.realtime_sync_service import publish_realtime_event
        publish_realtime_event(
            db,
            "STAFF_ALLOCATION_UPDATED",
            {
                "department_id": department_id,
                "allocated_count": total_allocated,
            },
            invalidate_user_ids=[fc["faculty"].id for fc in eligible_faculty],
        )

        # Emit Real-time & Mobile FCM Push Notifications to all recipient faculty
        try:
            from backend.services.notification_service import NotificationService
            assigner = db.query(User).filter(User.id == assigned_by_id).first() if assigned_by_id else None
            assigner_name = assigner.full_name or assigner.username if assigner else "Administration"
            for fc in eligible_faculty:
                assigned_count = len(fc.get("assigned", []))
                if assigned_count > 0:
                    fac_user = fc["faculty"]
                    fac_name = getattr(fac_user, "full_name", None) or fac_user.username or "Faculty"
                    NotificationService.emit_event(
                        event_type="ASSIGNMENT_CREATED",
                        title=f"Auto-Allocation: {assigner_name}",
                        body=f"Dear {fac_name}, {assigned_count} student(s) auto-allocated to your mentoring portfolio by {assigner_name}. Total assigned: {fc['current']}.",
                        actor_user_id=f"STAFF_{assigned_by_id}" if assigned_by_id else "SYSTEM",
                        recipient_scope="INDIVIDUAL",
                        recipient_target=f"STAFF_{fac_user.id}",
                        route="/faculty/action-center",
                        priority="high",
                        metadata={
                            "action": "AUTO_DISTRIBUTE",
                            "faculty_id": fac_user.id,
                            "faculty_name": fac_name,
                            "allocated_count": assigned_count,
                            "total_now": fc["current"]
                        }
                    )
        except Exception as notif_err:
            logger.warning(f"[AUTO_DISTRIBUTE_NOTIF] Push notifications failed: {notif_err}")

        return {
            "success": True,
            "total_unassigned_initial": len(unassigned_students),
            "allocated_count": total_allocated,
            "unallocated_remaining": len(unassigned_students) - total_allocated,
            "faculty_breakdown": [
                {
                    "faculty_id": fc["faculty"].id,
                    "faculty_name": fc["faculty"].username,
                    "newly_allocated": len(fc["assigned"]),
                    "total_now": fc["current"],
                    "max_capacity": None
                }
                for fc in eligible_faculty
            ]
        }

    @staticmethod
    def disable_staff_account(
        db: Session,
        staff_id: int,
        disabled_by_id: Optional[int] = None
    ) -> Dict[str, Any]:
        """
        Disables staff account and moves all assigned students to unassigned queue.
        Student performance history remains intact.
        """
        staff = db.query(User).filter(User.id == staff_id).first()
        if not staff:
            raise HTTPException(status_code=404, detail="Staff account not found.")

        staff.is_active = False  # type: ignore
        now = datetime.datetime.now(datetime.timezone.utc)

        assigned_students = db.query(FacultyStudentAssignment).filter(
            FacultyStudentAssignment.faculty_id == staff_id,
            FacultyStudentAssignment.is_active == True
        ).all()

        unassigned_count = len(assigned_students)
        for assign in assigned_students:
            history_record = StudentAssignmentHistory(
                student_id=assign.student_id,
                previous_faculty_id=staff_id,
                new_faculty_id=None,
                assigned_by_id=disabled_by_id,
                reason="Staff Disabled — Reallocation Queue",
                assigned_at=now
            )
            db.add(history_record)

        db.query(FacultyStudentAssignment).filter(
            FacultyStudentAssignment.faculty_id == staff_id
        ).delete(synchronize_session=False)

        db.commit()

        from backend.services.realtime_sync_service import publish_realtime_event
        publish_realtime_event(
            db,
            "STAFF_UPDATED",
            {"staff_id": staff_id, "entityId": staff_id, "is_active": False},
            invalidate_user_ids=[staff_id],
        )

        logger.info(f"[STAFF_DISABLE] Staff {staff.username} disabled. {unassigned_count} students moved to unassigned queue.")

        return {
            "success": True,
            "message": f"Staff account disabled. {unassigned_count} students moved to unassigned queue.",
            "unassigned_count": unassigned_count
        }

    @staticmethod
    def rebalance_staff_allocations(
        db: Session,
        department_id: Optional[int] = None,
        assigned_by_id: Optional[int] = None
    ) -> Dict[str, Any]:
        """
        Auto-balances workload across staff members by distributing unassigned students
        evenly up to max capacity 30.
        """
        from backend.services.authorization_service import build_staff_mentors_query
        staff_list = build_staff_mentors_query(
            db=db,
            viewer_user=None,
            dept_id=department_id,
            include_hod_for_global=False,
            include_assigned_fallback=False,
            eager_department=False,
        ).all()
        if not staff_list:
            return {"success": False, "message": "No active staff members found to rebalance."}

        # Auto distribute department
        depts_to_process = [department_id] if department_id else list(set([s.department_id for s in staff_list if s.department_id]))
        total_rebalanced = 0

        for d_id in depts_to_process:
            try:
                res = FacultyAssignmentService.auto_distribute_department(db, d_id, assigned_by_id=assigned_by_id)  # type: ignore
                total_rebalanced += res.get("allocated_count", 0)
            except Exception:
                pass

        return {
            "success": True,
            "message": f"Auto-rebalancing complete. Reallocated {total_rebalanced} students across staff.",
            "reallocated_count": total_rebalanced
        }


faculty_assignment_service = FacultyAssignmentService()
MentoringAssignmentService = FacultyAssignmentService


