import threading
from typing import Dict, Any, List, Optional
import os
import json
import uuid
import datetime
from sqlalchemy.orm import Session
from sqlalchemy import or_, and_, func
from sqlalchemy.exc import IntegrityError

_in_flight_events = set()
_in_flight_lock = threading.Lock()

from backend.database import SessionLocal
from backend.models import (
    Student, User, Department, Section, FacultyStudentAssignment,
    NotificationRecord, FCMDevice
)
from backend.logger import logger

try:
    import firebase_admin
    from firebase_admin import credentials, messaging, firestore
    FIREBASE_ADMIN_AVAILABLE = True
except ImportError:
    firebase_admin = None
    credentials = None
    messaging = None
    firestore = None
    FIREBASE_ADMIN_AVAILABLE = False

def _init_firebase_admin():
    if not (FIREBASE_ADMIN_AVAILABLE and firebase_admin):
        return
    try:
        from backend.services.firebase_init import get_firebase_app
        get_firebase_app()
    except Exception as e:
        logger.error(f"[FIREBASE] Error initializing Firebase Admin: {e}")

_init_firebase_admin()


def _is_stale_fcm_exception(exc: Exception) -> bool:
    """Detect only genuinely unregistered/invalid-token FCM errors (never payload/link schema errors)."""
    err_type = type(exc).__name__.upper()
    err_str = str(exc).upper()
    if "UNREGISTERED" in err_type or "NOTFOUND" in err_type or "SENDERIDMISMATCH" in err_type:
        return True
    if any(kw in err_str for kw in (
        "UNREGISTERED",
        "REGISTRATION_TOKEN_NOT_REGISTERED",
        "NOT A VALID FCM REGISTRATION TOKEN",
        "SENDER_ID_MISMATCH",
        "REQUESTED ENTITY WAS NOT FOUND",
    )):
        return True
    return False


def _resolve_fcm_https_link(route: Optional[str]) -> Optional[str]:
    """Return a valid HTTPS URL for WebpushFCMOptions.link, or None if only HTTP is available."""
    raw_base = (
        os.environ.get("BASE_SITE_URL")
        or os.environ.get("FRONTEND_ORIGIN")
        or "https://nandha-leetcode.duckdns.org"
    ).strip().rstrip("/")
    if raw_base.startswith("http://nandha-leetcode.duckdns.org"):
        raw_base = "https://" + raw_base[len("http://"):]
    eff = (route or "/").strip()
    if eff.startswith("https://"):
        return eff
    if eff.startswith("http://"):
        if eff.startswith("http://nandha-leetcode.duckdns.org"):
            return "https://" + eff[len("http://"):]
        return None
    if not eff.startswith("/"):
        eff = f"/{eff}"
    candidate = f"{raw_base}{eff}"
    return candidate if candidate.startswith("https://") else None


EVENT_CATEGORY_MAP = {
    "PROFILE_CREATED": "announcements", "PROFILE_UPDATED": "announcements", "PROFILE_APPROVED": "announcements",
    "PROFILE_REJECTED": "announcements", "ROLE_CHANGED": "announcements", "DEPARTMENT_CHANGED": "announcements",
    "PASSWORD_CHANGED": "security", "PASSWORD_RESET": "security", "EMAIL_CHANGED": "announcements",
    "STAFF_PASSWORD_CHANGED": "security", "STAFF_PROFILE_UPDATED": "security", "STAFF_2FA_UPDATED": "security",
    "PHONE_CHANGED": "announcements", "ACCOUNT_ACTIVATED": "announcements", "ACCOUNT_DEACTIVATED": "announcements",
    
    "ASSIGNMENT_CREATED": "assignments", "ASSIGNMENT_UPDATED": "assignments",
    "ASSIGNMENT_REASSIGNED": "assignments", "ASSIGNMENT_CANCELLED": "assignments",
    "ASSIGNMENT_COMPLETED": "assignments", "ASSIGNMENT_DUE_SOON": "assignments", "ASSIGNMENT_OVERDUE": "assignments",
    "TASK_ASSIGNED": "assignments", "ASSIGNMENT_SUMMARY": "assignments",
    
    "ATTENDANCE_ASSIGNED": "attendance", "ATTENDANCE_PENDING": "attendance", "ATTENDANCE_SUBMITTED": "attendance",
    "ATTENDANCE_UPDATED": "attendance", "ATTENDANCE_CORRECTION_REQUIRED": "attendance",
    "ATTENDANCE_DEADLINE": "attendance", "LOW_ATTENDANCE_ALERT": "attendance", "ATTENDANCE_SUMMARY": "attendance",
    
    "TIMETABLE_CREATED": "announcements", "TIMETABLE_UPDATED": "announcements", "TIMETABLE_CLASS_CHANGED": "announcements",
    "TIMETABLE_ROOM_CHANGED": "announcements", "TIMETABLE_FACULTY_CHANGED": "announcements",
    "TIMETABLE_CANCELLED": "announcements", "TIMETABLE_REMINDER": "announcements",
    
    "EXAM_SCHEDULED": "exams", "EXAM_UPDATED": "exams", "EXAM_CANCELLED": "exams", "EXAM_REMINDER": "exams",
    "CAT1_SCHEDULED": "exams", "CAT2_SCHEDULED": "exams", "MODEL_EXAM_SCHEDULED": "exams", "INTERNAL_ASSESSMENT_UPDATED": "exams",
    "MARKS_PUBLISHED": "exams", "MARKS_UPDATED": "exams", "RESULT_PUBLISHED": "exams",
    "CAT1_RESULT_PUBLISHED": "exams", "CAT2_RESULT_PUBLISHED": "exams",
    "SEMESTER_RESULT_PUBLISHED": "exams", "MARKS_CORRECTION_REQUIRED": "exams", "EXAM_SUMMARY": "exams",
    
    "LEAVE_APPLIED": "announcements", "LEAVE_APPROVED": "announcements", "LEAVE_REJECTED": "announcements",
    "LEAVE_CANCELLED": "announcements", "LEAVE_MODIFIED": "announcements", "LEAVE_REMINDER": "announcements",
    "OD_APPLIED": "announcements", "OD_APPROVED": "announcements", "OD_REJECTED": "announcements",
    "SL_APPLIED": "announcements", "SL_APPROVED": "announcements", "SL_REJECTED": "announcements",
    
    "MEETING_CREATED": "announcements", "MEETING_UPDATED": "announcements", "MEETING_CANCELLED": "announcements",
    "MEETING_REMINDER": "announcements", "MEETING_STARTED": "announcements", "MEETING_RESCHEDULED": "announcements",
    
    "EVENT_CREATED": "announcements", "EVENT_UPDATED": "announcements", "EVENT_CANCELLED": "announcements",
    "EVENT_REMINDER": "announcements", "EVENT_STARTED": "announcements", "EVENT_RESCHEDULED": "announcements",
    
    "DOCUMENT_UPLOADED": "reports", "STUDY_MATERIAL_UPLOADED": "reports",
    "FILE_UPLOADED": "reports", "FILE_UPDATED": "reports", "REPORT_GENERATED": "reports",
    "REPORT_PUBLISHED": "reports", "REPORT_UPDATED": "reports", "REPORT_AVAILABLE": "reports",
    "DAILY_FACULTY_SUMMARY": "reports", "DAILY_HOD_SUMMARY": "reports", "DAILY_PRINCIPAL_SUMMARY": "reports", "DAILY_ADMIN_SUMMARY": "reports",
    
    "ACHIEVEMENT_CREATED": "contests", "ACHIEVEMENT_APPROVED": "contests",
    "ACHIEVEMENT_PUBLISHED": "contests", "CERTIFICATE_AVAILABLE": "contests",
    "CONTEST_CREATED": "contests", "CONTEST_UPDATED": "contests", "CONTEST_STARTED": "contests",
    "CONTEST_REMINDER": "contests", "CONTEST_ENDING": "contests", "CONTEST_RESULT": "contests",
    "RANK_UPDATED": "contests", "ACHIEVEMENT_UNLOCKED": "contests",
    "STUDENT_MILESTONE": "contests", "STUDENT_MILESTONE_REACHED": "contests",
    "CONTEST_RATING_IMPROVED": "contests", "CONTEST_ATTENDANCE_UPDATE": "attendance",
    "SUNDAY_CONTEST_SUMMARY": "contests", "CONTEST_FINALIZED": "contests",
    "STUDENT_DAILY_SURGE_MILESTONE": "contests", "STUDENT_FETCH_SURGE_DELTA": "contests",
    "STUDENT_GROWTH_ALERT": "contests", "LARGE_GROWTH_REVIEW": "contests",
    "STUDENT_INACTIVITY_REVIEW": "attendance",
    "FRIDAY_OLD_VS_NEW_SUMMARY": "contests",
    "CONTEST_RESULTS_SYNCED": "contests", "SUNDAY_CONTEST_ATTENDANCE_REPORT": "attendance",
    "SUNDAY_CONTEST_FACULTY_SUMMARY": "attendance", "SUNDAY_CONTEST_HOD_SUMMARY": "attendance",
    "SUNDAY_CONTEST_PRINCIPAL_SUMMARY": "attendance", "SUNDAY_CONTEST_ADMIN_SUMMARY": "attendance",
    
    "PLACEMENT_DRIVE_CREATED": "announcements", "PLACEMENT_DRIVE_UPDATED": "announcements",
    "INTERVIEW_SCHEDULED": "announcements", "SELECTION_RESULT": "announcements",
    "NEW_STUDENT_ADDED": "announcements",
    
    "ANNOUNCEMENT_CREATED": "announcements", "ANNOUNCEMENT_UPDATED": "announcements",
    "URGENT_ANNOUNCEMENT": "announcements", "DEPARTMENT_ANNOUNCEMENT": "announcements",
    "APP_UPDATE_AVAILABLE": "announcements", "APP_UPDATE_REQUIRED": "announcements",
    "MAINTENANCE_SCHEDULED": "announcements", "SYSTEM_ANNOUNCEMENT": "announcements", "SECURITY_ALERT": "announcements",
    "SYSTEM_AUTOMATION_ALERT": "system", "SYNC_COMPLETED_SUMMARY": "system", "SYNC_FAILED_SUMMARY": "system",
    "RECOVERY_COMPLETED": "system", "DATA_VERIFICATION_ISSUE": "system", "ACCOUNT_MAPPING_ISSUE": "system",
    "DIRECT_MESSAGE": "messages"
}

EVENT_DESTINATION_MAP = {
    "PROFILE_UPDATED": {"route": "/settings", "priority": "normal", "entity_type": "USER"},
    "STAFF_PASSWORD_CHANGED": {"route": "/settings", "priority": "high", "entity_type": "USER"},
    "STAFF_PROFILE_UPDATED": {"route": "/settings", "priority": "high", "entity_type": "USER"},
    "STAFF_2FA_UPDATED": {"route": "/settings", "priority": "high", "entity_type": "USER"},
    "REPORT_GENERATED": {"route": "/reports", "priority": "normal", "entity_type": "REPORT"},
    "FILE_UPLOADED": {"route": "/messages", "priority": "normal", "entity_type": "FILE"},
    "DIRECT_MESSAGE": {"route": "/messages", "priority": "high", "entity_type": "MESSAGE"},
    "CONTEST_REMINDER": {"route": "/weekly-contest", "priority": "high", "entity_type": "CONTEST"},
    "MARKS_PUBLISHED": {"route": "/reports", "priority": "high", "entity_type": "MARK"},
    "ASSIGNMENT_CREATED": {"route": "/faculty-action-center", "priority": "normal", "entity_type": "ASSIGNMENT"},
    "ATTENDANCE_UPDATED": {"route": "/students", "priority": "normal", "entity_type": "ATTENDANCE"},
    "STUDENT_DAILY_SURGE_MILESTONE": {"route": "/students", "priority": "high", "entity_type": "STUDENT"},
    "STUDENT_FETCH_SURGE_DELTA": {"route": "/students", "priority": "high", "entity_type": "STUDENT"},
    "CONTEST_UPDATED": {"route": "/weekly-contest", "priority": "high", "entity_type": "CONTEST"},
    "CONTEST_ENDING": {"route": "/weekly-contest", "priority": "critical", "entity_type": "CONTEST"},
    "CONTEST_FINALIZED": {"route": "/weekly-contest", "priority": "high", "entity_type": "CONTEST"},
    "CONTEST_RESULTS_SYNCED": {"route": "/weekly-contest", "priority": "high", "entity_type": "CONTEST"},
    "SUNDAY_CONTEST_ATTENDANCE_REPORT": {"route": "/weekly-contest", "priority": "high", "entity_type": "CONTEST"},
    "SUNDAY_CONTEST_FACULTY_SUMMARY": {"route": "/weekly-contest", "priority": "high", "entity_type": "CONTEST"},
    "SUNDAY_CONTEST_HOD_SUMMARY": {"route": "/department-dashboard", "priority": "high", "entity_type": "CONTEST"},
    "SUNDAY_CONTEST_PRINCIPAL_SUMMARY": {"route": "/dashboard", "priority": "high", "entity_type": "CONTEST"},
    "SUNDAY_CONTEST_ADMIN_SUMMARY": {"route": "/weekly-contest", "priority": "high", "entity_type": "CONTEST"},
    "FRIDAY_OLD_VS_NEW_SUMMARY": {"route": "/reports", "priority": "high", "entity_type": "REPORT"},
    "STUDENT_GROWTH_ALERT": {"route": "/students", "priority": "normal", "entity_type": "STUDENT"},
    "STUDENT_INACTIVITY_REVIEW": {"route": "/faculty-actions", "priority": "high", "entity_type": "STUDENT"},
}


class NotificationService:
    @staticmethod
    def resolve_category(event_type: str) -> str:
        """Maps event types to user-friendly notification categories."""
        if not event_type:
            return "announcements"
        
        evt = event_type.upper().strip()
        if evt in EVENT_CATEGORY_MAP:
            return EVENT_CATEGORY_MAP[evt]
        
        evt_lower = evt.lower()
        if "assignment" in evt_lower:
            return "assignments"
        elif "attendance" in evt_lower:
            return "attendance"
        elif any(k in evt_lower for k in ["exam", "mark", "result", "cat1", "cat2", "score"]):
            return "exams"
        elif any(k in evt_lower for k in ["report", "file", "doc", "pdf", "sheet", "export"]):
            return "reports"
        elif any(k in evt_lower for k in ["contest", "rank", "milestone", "achieve", "badge", "leetcode"]):
            return "contests"
        
        return "announcements"

    @staticmethod
    def resolve_recipients(
        db: Session,
        recipient_scope: str,
        recipient_target: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """
        Resolves target recipients (User/Student IDs, emails, roles) based on scope.
        Returns list of dicts: [{'user_id': str, 'email': str, 'user_type': 'STUDENT'|'STAFF'}]
        """
        recipients: List[Dict[str, Any]] = []
        scope = (recipient_scope or "ALL").upper().strip()

        if scope in ("INDIVIDUAL", "USER"):
            if recipient_target:
                clean_target = str(recipient_target).strip()  # type: ignore
                upper_target = clean_target.upper()
                is_staff_prefixed = upper_target.startswith("STAFF_") and clean_target[6:].isdigit()
                is_student_prefixed = upper_target.startswith("STUDENT_") and clean_target[8:].isdigit()

                u = None
                if not is_student_prefixed:
                    user_filters = [User.email.ilike(clean_target), User.username.ilike(clean_target)]
                    if clean_target.isdigit():
                        user_filters.append(User.id == int(clean_target))
                    elif is_staff_prefixed:
                        user_filters.append(User.id == int(clean_target[6:]))
                    u = db.query(User).filter(or_(*user_filters)).first()
                    if u:
                        recipients.append({
                            "user_id": u.email or f"STAFF_{u.id}",
                            "email": u.email,
                            "user_type": "STAFF",
                            "name": u.full_name or u.username,
                        })

                s = None
                if not is_staff_prefixed:
                    student_filters = [
                        Student.email.ilike(clean_target),
                        Student.reg_no.ilike(clean_target),
                        Student.username.ilike(clean_target),
                    ]
                    if is_student_prefixed:
                        student_filters.append(Student.id == int(clean_target[8:]))
                    elif clean_target.isdigit() and not u:
                        student_filters.append(Student.id == int(clean_target))
                    s = db.query(Student).filter(or_(*student_filters)).first()
                    if s:
                        recipients.append({
                            "user_id": s.email or s.reg_no or f"STUDENT_{s.id}",
                            "email": s.email,
                            "user_type": "STUDENT",
                            "name": s.name or s.username,
                        })

                if not recipients:
                    recipients.append({"user_id": clean_target, "email": clean_target, "user_type": "USER"})

        elif scope in ("ROLE", "STAFF"):
            target_role = (recipient_target or "").strip()
            target_upper = target_role.upper()
            if target_upper == "STUDENT":
                for s in db.query(Student).filter(Student.is_active == True).all():
                    recipients.append({
                        "user_id": s.email or s.reg_no or f"STUDENT_{s.id}",
                        "email": s.email,
                        "user_type": "STUDENT",
                        "name": s.name or s.username,
                    })
            else:
                query = db.query(User).filter(User.is_active == True)
                if target_role and target_upper not in ("ALL", "ALL_STAFF", "STAFF_AND_LEADERSHIP"):
                    if target_upper in ("STAFF", "FACULTY", "MENTOR", "INSTRUCTOR"):
                        # Strictly teaching/mentoring staff — exclude HOD, Admin, and Principal
                        query = query.filter(
                            and_(
                                or_(
                                    User.role.ilike("%staff%"),
                                    User.role.ilike("%faculty%"),
                                    User.role.ilike("%mentor%"),
                                    User.role.ilike("%instructor%"),
                                ),
                                ~User.role.ilike("%hod%"),
                                ~User.role.ilike("%admin%"),
                                ~User.role.ilike("%principal%"),
                            )
                        )
                    elif target_upper in ("HOD", "HEAD_OF_DEPARTMENT", "DEPT_HEAD"):
                        # Strictly HOD — exclude Admin, Principal, and regular Staff
                        query = query.filter(
                            and_(
                                or_(User.role.ilike("%hod%"), User.role.ilike("%head%")),
                                ~User.role.ilike("%admin%"),
                                ~User.role.ilike("%principal%"),
                            )
                        )
                    elif target_upper == "PRINCIPAL":
                        query = query.filter(User.role.ilike("%principal%"))
                    elif target_upper in ("ADMIN", "SUPER_ADMIN", "SUPER ADMIN", "ADMINISTRATOR"):
                        query = query.filter(User.role.ilike("%admin%"))
                    else:
                        query = query.filter(User.role.ilike(f"%{target_role}%"))
                for u in query.all():
                    recipients.append({
                        "user_id": u.email or f"STAFF_{u.id}",
                        "email": u.email,
                        "user_type": "STAFF",
                        "name": u.full_name or u.username,
                    })

        elif scope == "DEPARTMENT":
            dept_code = (recipient_target or "").strip()
            # Students in department
            s_query = db.query(Student).join(Department).filter(Student.is_active == True)
            if dept_code and dept_code.upper() != "ALL":
                s_query = s_query.filter(or_(Department.code == dept_code, Department.name == dept_code))
            for s in s_query.all():
                recipients.append({"user_id": s.email or s.reg_no, "email": s.email, "user_type": "STUDENT", "name": s.name or s.username})
                
            # Staff in department
            u_query = db.query(User).join(Department).filter(User.is_active == True)
            if dept_code and dept_code.upper() != "ALL":
                u_query = u_query.filter(or_(Department.code == dept_code, Department.name == dept_code))
            for u in u_query.all():
                recipients.append({"user_id": u.email or f"STAFF_{u.id}", "email": u.email, "user_type": "STAFF", "name": u.full_name or u.username})

        elif scope in ("SEMESTER", "YEAR"):
            year_lvl = (recipient_target or "").strip()
            s_query = db.query(Student).filter(Student.is_active == True)
            if year_lvl and year_lvl.upper() != "ALL":
                s_query = s_query.filter(Student.year_level == year_lvl)
            for s in s_query.all():
                recipients.append({"user_id": s.email or s.reg_no, "email": s.email, "user_type": "STUDENT", "name": s.name or s.username})

        elif scope in ("SECTION", "CLASS"):
            sec_name = (recipient_target or "").strip()
            s_query = db.query(Student).join(Section).filter(Student.is_active == True)
            if sec_name and sec_name.upper() != "ALL":
                s_query = s_query.filter(Section.name == sec_name)
            for s in s_query.all():
                recipients.append({"user_id": s.email or s.reg_no, "email": s.email, "user_type": "STUDENT", "name": s.name or s.username})

        elif scope == "MENTOR_GROUP":
            # Target assigned students of a specific faculty
            faculty_id = recipient_target
            assignments = db.query(FacultyStudentAssignment).join(Student).filter(FacultyStudentAssignment.faculty_id == faculty_id).all()
            for a in assignments:
                if a.student and a.student.is_active:
                    recipients.append({"user_id": a.student.email or a.student.reg_no, "email": a.student.email, "user_type": "STUDENT", "name": a.student.name or a.student.username})

        elif scope in ("ALL", "GLOBAL"):
            # All active users and students
            for s in db.query(Student).filter(Student.is_active == True).all():
                recipients.append({"user_id": s.email or s.reg_no, "email": s.email, "user_type": "STUDENT", "name": s.name or s.username})
            for u in db.query(User).filter(User.is_active == True).all():
                recipients.append({"user_id": u.email or f"STAFF_{u.id}", "email": u.email, "user_type": "STAFF", "name": u.full_name or u.username})

        # Deduplicate by user_id
        seen = set()
        deduped = []
        for r in recipients:
            uid = r["user_id"]
            if uid and uid not in seen:
                seen.add(uid)
                deduped.append(r)

        return deduped

    @staticmethod
    def emit_event(
        event_type: str,
        title: str,
        body: str,
        actor_user_id: Optional[str] = None,
        recipient_scope: str = "ALL",
        recipient_target: Optional[str] = None,
        entity_type: Optional[str] = None,
        entity_id: Optional[str] = None,
        file_id: Optional[str] = None,
        route: Optional[str] = None,
        priority: str = "normal",
        event_id: Optional[str] = None,
        expires_at: Optional[datetime.datetime] = None,
        metadata: Optional[Dict[str, Any]] = None,
        send_email_notification: bool = False
    ) -> Dict[str, Any]:
        """
        MASTER CENTRAL NOTIFICATION ENGINE ENTRY POINT
        Idempotent, multi-device, multi-channel event notification dispatcher.
        """
        db = SessionLocal()
        try:
            from backend.services.email_service import strip_all_emojis
            title = strip_all_emojis(title)
            body = strip_all_emojis(body)
            logger.info(f"[NOTIF-DEBUG] EVENT_CREATED type={event_type} scope={recipient_scope} target={recipient_target} actor={actor_user_id}")

            # 1. Idempotency Check (Duplicate Prevention)
            eff_event_id = event_id or f"{event_type}_{entity_id or 'GEN'}_{int(datetime.datetime.now(datetime.timezone.utc).timestamp())}"
            
            # In-flight concurrent event deduplication
            if event_id:
                with _in_flight_lock:
                    if event_id in _in_flight_events:
                        logger.info(f"[NOTIF-DEBUG] DUPLICATE_EVENT_PREVENTED (in-flight) event_id={event_id}")
                        return {"success": True, "duplicate_prevented": True, "event_id": event_id}
                    _in_flight_events.add(event_id)

                existing = db.query(NotificationRecord).filter_by(event_id=event_id).first()
                if existing:
                    logger.info(f"[NOTIF-DEBUG] DUPLICATE_EVENT_PREVENTED (db-persisted) event_id={event_id}")
                    return {"success": True, "duplicate_prevented": True, "event_id": event_id}

            category = NotificationService.resolve_category(event_type)
            recipients = NotificationService.resolve_recipients(db, recipient_scope, recipient_target)
            
            logger.info(f"[NOTIF-DEBUG] RECIPIENTS_RESOLVED count={len(recipients)} targets={[r['user_id'] for r in recipients]}")

            if not recipients:
                logger.info(f"[NOTIF-DEBUG] NO_RECIPIENTS_FOUND scope={recipient_scope}, target={recipient_target}")
                return {"success": True, "created_count": 0, "event_id": eff_event_id}

            # Enrich payload based on Central Destination Resolution Map
            dest_map = EVENT_DESTINATION_MAP.get(event_type.upper(), {})
            eff_route = route or dest_map.get("route", "/dashboard")
            eff_priority = priority if priority != "normal" else dest_map.get("priority", "normal")
            eff_entity_type = entity_type or dest_map.get("entity_type")

            meta_str = json.dumps(metadata) if metadata else None
            notif_records = []
            firestore_batch_items = []
            
            now_utc = datetime.datetime.now(datetime.timezone.utc)

            for r in recipients:
                uid = r["user_id"]
                n_id = f"NOTIF_{uuid.uuid4().hex[:16]}"
                
                recipient_name = r.get("name")
                if not recipient_name and uid:
                    if r.get("user_type") == "STAFF":
                        clean_u = str(uid).replace("STAFF_", "").strip()
                        user_opts = [User.email == uid, User.username == uid]
                        if clean_u.isdigit():
                            user_opts.append(User.id == int(clean_u))
                        u_obj = db.query(User).filter(or_(*user_opts)).first()
                        if u_obj:
                            recipient_name = u_obj.full_name or u_obj.username
                    elif r.get("user_type") == "STUDENT":
                        std_opts = [Student.email == uid, Student.reg_no == uid, Student.username == uid]
                        if str(uid).isdigit():
                            std_opts.append(Student.id == int(uid))
                        s_obj = db.query(Student).filter(or_(*std_opts)).first()
                        if s_obj:
                            recipient_name = s_obj.name or s_obj.username

                eff_name = recipient_name or ("Staff Member" if r.get("user_type") == "STAFF" else "Student")

                # Dynamically replace generic greetings with recipient-specific name
                personalized_body = body
                generic_greetings = [
                    "Dear Sir/Ma'am,\n\n", "Dear Sir/Ma'am,\n", "Dear Sir/Ma'am,",
                    "Dear Sir/Madam,\n\n", "Dear Sir/Madam,\n", "Dear Sir/Madam,",
                    "Dear Sir/Madam ", "Dear Faculty & Staff,\n\n", "Dear Faculty & Staff,",
                    "Dear Faculty,\n\n", "Dear Staff,\n\n", "Dear Mentor,\n\n", "Dear Mentor,"
                ]
                for gg in generic_greetings:
                    if gg in personalized_body:
                        if "\n\n" in gg:
                            repl = f"Dear {eff_name},\n\n"
                        elif "\n" in gg:
                            repl = f"Dear {eff_name},\n"
                        elif gg.endswith(" "):
                            repl = f"Dear {eff_name}, "
                        else:
                            repl = f"Dear {eff_name},"
                        personalized_body = personalized_body.replace(gg, repl, 1)
                        break

                # SQLite Record
                record = NotificationRecord(
                    notification_id=n_id,
                    event_id=eff_event_id,
                    event_type=event_type,
                    category=category,
                    recipient_user_id=uid,
                    actor_user_id=actor_user_id,
                    title=title,
                    body=personalized_body,
                    entity_type=eff_entity_type,
                    entity_id=entity_id,
                    file_id=file_id,
                    route=eff_route,
                    priority=eff_priority,
                    is_read=False,
                    expires_at=expires_at,
                    delivery_status="SENT",
                    metadata_json=meta_str,
                    created_at=now_utc
                )
                db.add(record)
                notif_records.append(record)
                
                firestore_batch_items.append({
                    "id": n_id,
                    "eventId": eff_event_id,
                    "title": title,
                    "message": personalized_body,
                    "type": category,
                    "priority": eff_priority,
                    "recipientUserId": uid,
                    "recipientType": r["user_type"],
                    "createdAt": firestore.SERVER_TIMESTAMP if (FIREBASE_ADMIN_AVAILABLE and firestore and firebase_admin and firebase_admin._apps) else now_utc.isoformat(),  # type: ignore
                    "isRead": False,
                    "actionRoute": eff_route,
                    "createdBy": actor_user_id or "System",
                    "entityType": eff_entity_type,
                    "entityId": entity_id,
                    "fileId": file_id
                })

            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                logger.info(f"[NOTIF-DEBUG] DUPLICATE_EVENT_COMMITTED_CONCURRENTLY event_id={eff_event_id}")
                return {"success": True, "duplicate_prevented": True, "event_id": eff_event_id}
            except Exception as _c_err:
                db.rollback()
                logger.error(f"[NOTIFICATION] Commit error: {_c_err}")
                raise
            logger.info(f"[NOTIFICATION] created notification_id={eff_event_id}")
            logger.info(f"[NOTIFICATION] persisted notification_id={eff_event_id}")
            logger.info(f"[NOTIF-DEBUG] DB_SAVED created_count={len(notif_records)} event_id={eff_event_id}")

            # Immediately invalidate notification unread-count & list caches so new alerts appear in <1ms
            try:
                from backend.cache import cache as _app_cache
                _app_cache.invalidate_tag("notif_unread")
            except Exception:
                pass
            try:
                import sys as _sys
                _main_mod = _sys.modules.get("backend.main")
                if _main_mod and hasattr(_main_mod, "_API_MEMORY_CACHE"):
                    _mem = _main_mod._API_MEMORY_CACHE
                    for _k in [k for k in list(_mem.keys()) if k.startswith("/api/notifications")]:
                        _mem.pop(_k, None)
            except Exception:
                pass

            # 1.5 Real-Time WebSocket Delivery
            try:
                from backend.websocket_manager import manager
                is_global_ws = (recipient_scope or "").upper() in ("ALL", "GLOBAL")
                if is_global_ws and firestore_batch_items:
                    rep_item = firestore_batch_items[0]
                    ws_broadcast_payload = {
                        "type": "NEW_NOTIFICATION",
                        "notification": {
                            "id": rep_item["id"],
                            "notification_id": rep_item["id"],
                            "event_id": eff_event_id,
                            "recipient_id": "ALL",
                            "recipient_user_id": "ALL",
                            "category": category,
                            "event_type": event_type,
                            "title": title,
                            "message": body,
                            "body": body,
                            "sender_id": actor_user_id,
                            "sender_name": actor_user_id or "System",
                            "created_at": now_utc.isoformat(),
                            "action_url": eff_route,
                            "action_route": eff_route,
                            "priority": eff_priority,
                            "entity_type": eff_entity_type,
                            "entity_id": entity_id,
                            "file_id": file_id,
                            "is_read": False
                        }
                    }
                    manager.broadcast_sync(ws_broadcast_payload)
                else:
                    for item in firestore_batch_items:
                        ws_payload = {
                            "type": "NEW_NOTIFICATION",
                            "notification": {
                                "id": item["id"],
                                "notification_id": item["id"],
                                "event_id": eff_event_id,
                                "recipient_id": item["recipientUserId"],
                                "recipient_user_id": item["recipientUserId"],
                                "recipient_type": item.get("recipientType"),
                                "category": category,
                                "event_type": event_type,
                                "title": title,
                                "message": item["message"],
                                "body": item["message"],
                                "sender_id": actor_user_id,
                                "sender_name": actor_user_id or "System",
                                "created_at": now_utc.isoformat(),
                                "action_url": eff_route,
                                "action_route": eff_route,
                                "priority": eff_priority,
                                "entity_type": eff_entity_type,
                                "entity_id": entity_id,
                                "file_id": file_id,
                                "is_read": False
                            }
                        }
                        logger.info(f"[NOTIF_WS] target_user={item['recipientUserId']} active_connection=true send_success notification_id={eff_event_id}")
                        logger.info(f"[NOTIF-DEBUG] WEBSOCKET_DISPATCH_TRIGGERED recipient={item['recipientUserId']} notif_id={item['id']}")
                        manager.send_to_user_sync(item["recipientUserId"], ws_payload)
            except Exception as _ws_err:
                logger.warning(f"[NOTIF-DEBUG] WEBSOCKET_DISPATCH_ERROR: {_ws_err}")

            # 2. Firestore Real-time Sync (chunked <= 450 writes per batch; Firestore limit is 500)
            if FIREBASE_ADMIN_AVAILABLE and firestore and firebase_admin and firebase_admin._apps:
                try:
                    db_fs = firestore.client()
                    for fs_start in range(0, len(firestore_batch_items), 450):
                        batch = db_fs.batch()
                        for item in firestore_batch_items[fs_start : fs_start + 450]:
                            doc_ref = db_fs.collection('notifications').document(item["id"])
                            batch.set(doc_ref, item)
                        batch.commit(retry=None, timeout=4.0)
                except Exception as fs_err:
                    logger.warning(f"[NOTIF_ENGINE] Firestore sync notice: {fs_err}")

            # 3. FCM Multi-Device Push Dispatch & Token Cleanup
            fcm_dispatched = 0
            if FIREBASE_ADMIN_AVAILABLE and messaging and firebase_admin and firebase_admin._apps:
                is_high_priority = eff_priority in ("high", "critical")
                fcm_link = _resolve_fcm_https_link(eff_route)
                
                is_global = (recipient_scope or "").upper() in ("ALL", "GLOBAL")
                target_uids = set()
                if recipient_target:
                    clean_tg = str(recipient_target).strip()
                    target_uids.add(clean_tg)
                    target_uids.add(clean_tg.lower())
                    target_uids.add(clean_tg.upper())
                    if clean_tg.isdigit():
                        target_uids.add(f"STAFF_{clean_tg}")
                        target_uids.add(f"staff_{clean_tg}")
                    elif clean_tg.upper().startswith("STAFF_"):
                        target_uids.add(clean_tg[6:])
                        target_uids.add(clean_tg.lower())

                if not is_global:
                    for r in recipients:
                        uid = r.get("user_id")
                        rtype = r.get("user_type")
                        if uid:
                            target_uids.add(str(uid))
                            target_uids.add(str(uid).lower())
                            target_uids.add(str(uid).upper())
                        em = r.get("email")
                        if em:
                            target_uids.add(str(em))
                            target_uids.add(str(em).lower())

                        lookup_val = em or uid
                        if lookup_val:
                            clean_val = str(lookup_val).strip()
                            if rtype != "STUDENT":
                                u_filters = [User.email.ilike(clean_val), User.username == clean_val]
                                if clean_val.upper().startswith("STAFF_") and clean_val[6:].isdigit():
                                    u_filters.append(User.id == int(clean_val[6:]))
                                elif clean_val.isdigit() and rtype == "STAFF":
                                    u_filters.append(User.id == int(clean_val))
                                u_match = db.query(User).filter(or_(*u_filters)).first()
                                if u_match:
                                    if u_match.email:
                                        target_uids.add(str(u_match.email).lower())
                                        target_uids.add(str(u_match.email))
                                    if u_match.username:
                                        target_uids.add(str(u_match.username))
                                    target_uids.add(f"STAFF_{u_match.id}")
                                    target_uids.add(f"staff_{u_match.id}")

                            if rtype != "STAFF":
                                s_filters = [Student.email.ilike(clean_val), Student.reg_no == clean_val]
                                if hasattr(Student, "username"):
                                    s_filters.append(Student.username == clean_val)
                                if clean_val.upper().startswith("STUDENT_") and clean_val[8:].isdigit():
                                    s_filters.append(Student.id == int(clean_val[8:]))
                                elif clean_val.isdigit() and rtype == "STUDENT":
                                    s_filters.append(Student.id == int(clean_val))
                                s_match = db.query(Student).filter(or_(*s_filters)).first()
                                if s_match:
                                    if s_match.email:
                                        target_uids.add(str(s_match.email).lower())
                                        target_uids.add(str(s_match.email))
                                    if s_match.reg_no:
                                        target_uids.add(str(s_match.reg_no))
                                        target_uids.add(str(s_match.reg_no).upper())
                                    target_uids.add(f"STUDENT_{s_match.id}")
                                    target_uids.add(f"student_{s_match.id}")

                from backend.models import NotificationPreference

                CHANNEL_MAP = {
                    "account": "account_security",
                    "security": "account_security",
                    "contests": "contest_updates",
                    "attendance": "contest_updates",
                    "reports": "weekly_reports",
                    "weekly_reports": "weekly_reports",
                    "performance": "performance_updates",
                    "marks": "performance_updates",
                    "announcements": "academic_announcements",
                    "academic_announcements": "academic_announcements",
                    "system": "system_status",
                    "app_updates": "system_status",
                    "messages": "messages_channel",
                    "direct_message": "messages_channel"
                }
                eff_channel_id = CHANNEL_MAP.get(str(category).lower(), "messages_channel" if "message" in str(category).lower() else "academic_announcements")  # type: ignore

                from backend.models import FCMDeviceToken
                if is_global:
                    devices_raw = db.query(FCMDevice).filter(FCMDevice.is_active == True).all()
                    tokens_raw = db.query(FCMDeviceToken).filter(FCMDeviceToken.is_active == True).all()
                else:
                    devices_raw = db.query(FCMDevice).filter(
                        and_(FCMDevice.user_id.in_(list(target_uids)), FCMDevice.is_active == True)
                    ).all()
                    tokens_raw = db.query(FCMDeviceToken).filter(
                        and_(FCMDeviceToken.user_id.in_(list(target_uids)), FCMDeviceToken.is_active == True)
                    ).all()

                seen_tokens = set()
                active_tokens_raw = []
                for d_obj in (devices_raw + tokens_raw):
                    if d_obj.device_token and d_obj.device_token not in seen_tokens:
                        seen_tokens.add(d_obj.device_token)
                        active_tokens_raw.append(d_obj)

                # Batch-load user notification preferences once instead of N per-token queries
                token_user_ids = list({t_obj.user_id for t_obj in active_tokens_raw if t_obj.user_id})
                prefs_map: Dict[str, Any] = {}
                if token_user_ids:
                    lower_ids = list({uid.lower() for uid in token_user_ids})
                    for p in db.query(NotificationPreference).filter(
                        or_(
                            NotificationPreference.user_id.in_(token_user_ids),
                            func.lower(NotificationPreference.user_id).in_(lower_ids),
                        )
                    ).all():
                        prefs_map[str(p.user_id).lower()] = p

                # Filter out tokens where user opted out of non-critical notification categories
                bypass_mute = eff_priority == "critical" or bool(metadata and metadata.get("bypass_category_mute"))
                active_tokens = []
                for t_obj in active_tokens_raw:
                    user_pref = prefs_map.get(str(t_obj.user_id).lower())
                    if user_pref and not bypass_mute:
                        if not user_pref.push_enabled:
                            continue
                        if user_pref.categories_json:
                            try:
                                cat_map = json.loads(user_pref.categories_json)  # type: ignore
                                if str(category).lower() not in ("account", "security", "messages", "direct_message"):  # type: ignore
                                    if cat_map.get(str(category).lower()) is False:  # type: ignore
                                        continue
                            except Exception:
                                pass
                    active_tokens.append(t_obj)

                if active_tokens:
                    logger.info(f"[FCM] send_started notification_id={eff_event_id} target_tokens={len(active_tokens)}")

                stale_tokens = []
                fcm_messages = []
                fcm_token_objs = []
                # Build plain-data FCM payloads while DB is still open, then release DB before network I/O
                fcm_targets = []
                for t_obj in active_tokens:
                    tok_str = str(t_obj.device_token)
                    fcm_msg = messaging.Message(
                        notification=messaging.Notification(title=title, body=body),
                        token=tok_str,
                        data={
                            "notificationId": eff_event_id,
                            "eventId": eff_event_id,
                            "event_id": eff_event_id,
                            "type": str(event_type),  # type: ignore
                            "category": str(category),  # type: ignore
                            "title": str(title),
                            "body": str(body),
                            "actionRoute": eff_route,
                            "route": eff_route,
                            "channelId": str(eff_channel_id),
                            "channel_id": str(eff_channel_id),
                            "entityType": str(entity_type or ""),  # type: ignore
                            "entityId": str(entity_id or ""),  # type: ignore
                            "fileId": str(file_id or ""),  # type: ignore
                            "priority": "high",  # type: ignore
                            **({str(k): str(v) for k, v in (metadata or {}).items() if v is not None})  # type: ignore
                        },
                        android=messaging.AndroidConfig(
                            priority="high",
                            ttl=datetime.timedelta(hours=24),
                            notification=messaging.AndroidNotification(
                                title=title,
                                body=body,
                                icon="ic_stat_notification",
                                color="#3b82f6",
                                sound="default",
                                default_sound=True,
                                default_vibrate_timings=True,
                                channel_id=eff_channel_id,
                                visibility="public",
                                priority="max",
                                notification_count=1,
                                tag=f"conv_{metadata.get('conversation_id')}" if (metadata and metadata.get("conversation_id")) else eff_event_id
                            )
                        ),
                        apns=messaging.APNSConfig(
                            headers={
                                "apns-priority": "10",
                                "apns-push-type": "alert"
                            },
                            payload=messaging.APNSPayload(
                                aps=messaging.Aps(
                                    alert=messaging.ApsAlert(title=title, body=body),
                                    sound="default",
                                    badge=1,
                                    content_available=True
                                )
                            )
                        ),
                        webpush=messaging.WebpushConfig(
                            headers={
                                "Urgency": "high",
                                "TTL": "86400"
                            },
                            notification=messaging.WebpushNotification(
                                title=title,
                                body=body,
                                icon="/android-chrome-192x192.png",
                                badge="/favicon-32x32.png",
                                tag=eff_event_id,
                                require_interaction=True
                            ),
                            **({"fcm_options": messaging.WebpushFCMOptions(link=fcm_link)} if fcm_link else {})
                        )
                    )
                    fcm_messages.append(fcm_msg)
                    fcm_targets.append(tok_str)

                # Release SQLAlchemy session BEFORE calling external Firebase/FCM network I/O
                try:
                    db.close()
                except Exception:
                    pass

                # Batch dispatch in chunks of 500 via messaging.send_each so Sunday 8 AM / global broadcasts
                # complete in <1s without blocking or timing out.
                BATCH_SIZE = 500
                for start_idx in range(0, len(fcm_messages), BATCH_SIZE):
                    msg_chunk = fcm_messages[start_idx : start_idx + BATCH_SIZE]
                    tok_chunk = fcm_targets[start_idx : start_idx + BATCH_SIZE]
                    if hasattr(messaging, "send_each"):
                        try:
                            batch_resp = messaging.send_each(msg_chunk)
                            fcm_dispatched += batch_resp.success_count
                            for idx, resp in enumerate(batch_resp.responses):
                                if not resp.success and resp.exception is not None:
                                    logger.warning(f"[FCM] send_failed notification_id={eff_event_id} error={type(resp.exception).__name__}: {resp.exception}")
                                    if _is_stale_fcm_exception(resp.exception):
                                        stale_tokens.append(tok_chunk[idx])
                            continue
                        except Exception as batch_err:
                            logger.warning(f"[FCM] send_each fallback to single sends: {batch_err}")

                    for idx, single_msg in enumerate(msg_chunk):
                        try:
                            messaging.send(single_msg)
                            fcm_dispatched += 1
                            logger.info(f"[FCM] send_success notification_id={eff_event_id}")
                        except Exception as fcm_err:
                            logger.warning(f"[FCM] send_failed notification_id={eff_event_id} error={type(fcm_err).__name__}: {fcm_err}")
                            if _is_stale_fcm_exception(fcm_err):
                                stale_tokens.append(tok_chunk[idx])

                # Clean up stale/invalid tokens in a dedicated short-lived session
                if stale_tokens:
                    with SessionLocal() as cleanup_db:
                        cleanup_db.query(FCMDevice).filter(FCMDevice.device_token.in_(stale_tokens)).update(
                            {"is_active": False}, synchronize_session=False
                        )
                        cleanup_db.query(FCMDeviceToken).filter(FCMDeviceToken.device_token.in_(stale_tokens)).update(
                            {"is_active": False}, synchronize_session=False
                        )
                        cleanup_db.commit()
                    logger.info(f"[NOTIF_ENGINE] Deactivated {len(stale_tokens)} stale FCM tokens.")

            # Also ensure DB connection is released before SMTP email dispatch below
            try:
                db.close()
            except Exception:
                pass


            # 4. Formal Institutional Email Dispatch (Emoji-free & Professional)
            # CRITICAL FIX: Only dispatch emails when explicitly requested by caller (send_email_notification=True).
            # Routine high/critical automated events (milestones, surges, autopilot, contest alerts) MUST NOT spam staff inboxes!
            should_send_email = bool(send_email_notification)
            if should_send_email:
                try:
                    from backend.services.email_service import send_email
                    from backend.services.email_templates import generate_professional_template
                    email_targets = list(set([r["email"] for r in recipients if r.get("email") and "@" in str(r["email"])]))
                    for e_mail in email_targets:
                        try:
                            r_name = next((r.get("name") for r in recipients if r.get("email") == e_mail), "Faculty / Staff")
                            cleaned_body = str(body).strip()
                            if cleaned_body.startswith("Dear "):
                                greeting_line = ""
                            else:
                                greeting_line = f'<p style="margin-top:0; font-weight:600; color:#0f172a;">Dear {r_name},</p>'

                            email_content = f"""
                            {greeting_line}
                            <p style="font-size:14px; line-height:1.6; color:#334155;">{cleaned_body}</p>
                            <div style="margin-top:20px; padding:12px; background-color:#f8fafc; border-left:4px solid #0284c7; border-radius:4px;">
                                <p style="margin:0; color:#64748b; font-size:12px; line-height:1.4;">
                                    <strong>Official Institutional Notice:</strong> Nandha Engineering College LeetCode Tracker system. Please check your faculty dashboard for real-time updates.
                                </p>
                            </div>
                            """
                            action_btn = None
                            if eff_route:
                                base_site_url = os.environ.get("BASE_SITE_URL", os.environ.get("FRONTEND_ORIGIN", "https://nandha-leetcode.duckdns.org")).rstrip("/")
                                full_url = f"{base_site_url}{eff_route}" if not eff_route.startswith("http") else eff_route
                                action_btn = f'<a href="{full_url}" class="btn" target="_blank" style="display:inline-block; background-color:#2563eb; color:#ffffff !important; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold;">View in System</a>'
                            
                            html_email = generate_professional_template(
                                title=f"Nandha Engineering College: {title}",
                                content=email_content,
                                action_button=action_btn
                            )
                            send_email(
                                recipient=e_mail,
                                subject=f"Nandha Engineering College: {title}",
                                html_body=html_email,
                                text_body=body
                            )
                        except Exception as e_err:
                            logger.warning(f"[NOTIF_ENGINE] Email notice to {e_mail}: {e_err}")
                except Exception as email_err:
                    logger.warning(f"[NOTIF_ENGINE] Email dispatch notice: {email_err}")

            return {
                "success": True,
                "event_id": eff_event_id,
                "event_type": event_type,
                "created_count": len(recipients),
                "fcm_dispatched": fcm_dispatched
            }

        except Exception as e:
            logger.error(f"[NOTIF_ENGINE] Error emitting event {event_type}: {e}", exc_info=True)
            db.rollback()
            return {"success": False, "error": str(e)}
        finally:
            db.close()

    @staticmethod
    def register_device_token(
        db: Session,
        user_id: str,
        device_token: str,
        platform: str = "android",
        app_version: Optional[str] = None,
        device_model: Optional[str] = None
    ) -> Dict[str, Any]:
        """Registers client FCM device token for targeted & multi-device push delivery."""
        try:
            now = datetime.datetime.now(datetime.timezone.utc)
            tok = db.query(FCMDevice).filter_by(device_token=device_token).first()
            if not tok:
                tok = FCMDevice(
                    user_id=user_id,
                    device_token=device_token,
                    platform=platform,
                    app_version=app_version,
                    device_model=device_model,
                    is_active=True,
                    last_seen=now
                )
                db.add(tok)
                db.commit()
            else:
                # Only write if something meaningful changed, or last_seen is stale by >60s.
                # This prevents constant write-lock contention on SQLite from frontend heartbeats.
                last_seen = tok.last_seen  # type: ignore
                if last_seen and hasattr(last_seen, "tzinfo") and last_seen.tzinfo is None:
                    last_seen = last_seen.replace(tzinfo=datetime.timezone.utc)
                stale = (last_seen is None) or ((now - last_seen).total_seconds() > 60)

                changed = (
                    tok.user_id != user_id  # type: ignore
                    or tok.platform != platform  # type: ignore
                    or not tok.is_active  # type: ignore
                    or (app_version and tok.app_version != app_version)  # type: ignore
                    or (device_model and tok.device_model != device_model)  # type: ignore
                )

                if changed or stale:
                    tok.user_id = user_id  # type: ignore
                    tok.platform = platform  # type: ignore
                    if app_version: tok.app_version = app_version  # type: ignore
                    if device_model: tok.device_model = device_model  # type: ignore
                    tok.is_active = True  # type: ignore
                    tok.last_seen = now  # type: ignore
                    db.commit()

            return {"success": True, "token_id": tok.id, "user_id": user_id}
        except Exception as e:
            db.rollback()
            logger.error(f"[FCM_REGISTER_ERROR] {e}")
            return {"success": False, "error": str(e)}

    @staticmethod
    def unregister_device_token(
        db: Session,
        user_id: str,
        device_token: str,
        user_id_variants: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        """Deactivates device token on user logout across all user ID variants."""
        try:
            uid_pool = list({str(u) for u in ([user_id] + (user_id_variants or [])) if u})
            tokens = db.query(FCMDevice).filter(
                FCMDevice.device_token == device_token,
                FCMDevice.user_id.in_(uid_pool)
            ).all()
            for tok in tokens:
                tok.is_active = False  # type: ignore
            if tokens:
                db.commit()
            return {"success": True, "deactivated": len(tokens)}
        except Exception as e:
            db.rollback()
            return {"success": False, "error": str(e)}

    @staticmethod
    def send_targeted_notification(
        title: str, 
        message: str, 
        notification_type: str = 'announcement',
        priority: str = 'normal',
        department_name: Optional[str] = None,
        year_level: Optional[str] = None,
        section_name: Optional[str] = None,
        created_by: str = 'Admin',
        action_route: Optional[str] = None,
        staff_app_push_only: bool = True
    ):
        """Backward-compatible targeted notification caller using central engine."""
        scope = "ALL"
        target = None
        if department_name:
            scope = "DEPARTMENT"
            target = department_name
        elif year_level:
            scope = "SEMESTER"
            target = year_level
        elif section_name:
            scope = "SECTION"
            target = section_name

        return NotificationService.emit_event(
            event_type=notification_type.upper(),
            title=title,
            body=message,
            actor_user_id=created_by,
            recipient_scope=scope,
            recipient_target=target,
            route=action_route,
            priority=priority
        )

    @staticmethod
    def send_app_update_broadcast(
        title: str, 
        message: str, 
        feature_version: str = "2.0.0",
        action_route: str = "/dashboard",
        created_by: str = "Admin / Developer"
    ):
        """Broadcasts app update notification to all app users."""
        return NotificationService.emit_event(
            event_type="APP_UPDATE_AVAILABLE",
            title=title,
            body=message,
            actor_user_id=created_by,
            recipient_scope="ALL",
            route=action_route,
            priority="high",
            metadata={"version": feature_version}
        )

    @staticmethod
    def subscribe_device_token_to_topic(token: str, topic: str = "all_app_users") -> Dict[str, Any]:
        """Legacy helper maintained for backward compatibility without calling deprecated IID APIs."""
        return {"success": True, "topic": topic}

    @staticmethod
    def create_direct_notification(
        title: str,
        message: str,
        recipient_user_ids: List[str],
        notification_type: str = 'announcement',
        priority: str = 'high',
        action_route: Optional[str] = None,
        created_by: str = 'System',
        send_email_notification: bool = False
    ) -> Dict[str, Any]:
        """Direct notification caller for specific recipient list with strict deduplication per target user."""
        created_count = 0
        db = SessionLocal()
        resolved_targets = []
        seen_keys = set()
        try:
            for uid in recipient_user_ids:
                if not uid:
                    continue
                clean_uid = uid.strip()
                if not clean_uid:
                    continue
                if clean_uid.upper() in ("ADMIN", "STAFF", "FACULTY", "HOD", "PRINCIPAL", "STUDENT"):
                    recs = NotificationService.resolve_recipients(db, "ROLE", clean_uid.upper())
                else:
                    recs = NotificationService.resolve_recipients(db, "INDIVIDUAL", clean_uid)
                if recs:
                    for r in recs:
                        key = (r.get("email") or r.get("user_id") or "").lower()
                        if key and key not in seen_keys:
                            seen_keys.add(key)
                            resolved_targets.append(r.get("user_id") or clean_uid)
                else:
                    if clean_uid.lower() not in seen_keys:
                        seen_keys.add(clean_uid.lower())
                        resolved_targets.append(clean_uid)
        except Exception as e:
            logger.warning(f"[NOTIF_ENGINE] Recipient deduplication note: {e}")
            resolved_targets = list(set(recipient_user_ids))
        finally:
            db.close()

        for target in resolved_targets:
            res = NotificationService.emit_event(
                event_type=notification_type.upper(),
                title=title,
                body=message,
                actor_user_id=created_by,
                recipient_scope="INDIVIDUAL",
                recipient_target=target,
                route=action_route,
                priority=priority,
                send_email_notification=send_email_notification
            )
            if res.get("success"):
                created_count += 1
        return {"success": True, "created_count": created_count}

    @staticmethod
    def notify_admin_staff_account_change(
        staff_user_id: int,
        staff_name: str,
        staff_username: str,
        staff_email: Optional[str],
        staff_role: Optional[str],
        staff_institutional_id: Optional[str] = None,
        department_name: Optional[str] = None,
        source_action: str = "Profile Settings",
        changes: Optional[List[Dict[str, str]]] = None,
        password_changed: bool = False,
        password_detail: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Dispatches an Admin-only high-priority FCM push, WebSocket alert, and DB notification
        whenever a non-admin staff user changes their password, DOB, name, phone, photo, or 2FA settings.
        """
        role_clean = (staff_role or "").strip()
        role_lower = role_clean.lower()
        if "admin" in role_lower or role_lower == "student":
            return {"success": True, "skipped": True, "reason": "non_staff_actor"}

        change_list = list(changes or [])
        if not change_list and not password_changed:
            return {"success": True, "skipped": True, "reason": "no_tracked_changes"}

        display_name = (staff_name or staff_username or f"Staff #{staff_user_id}").strip()
        staff_id_label = (staff_institutional_id or "").strip() or f"NEC-STAFF-{staff_user_id:03d}"
        role_parts = [p for p in [role_clean or "Staff", (department_name or "").strip(), staff_id_label] if p]
        staff_tag = " • ".join(role_parts)

        from backend.time_utils import now_ist
        ist_str = now_ist().strftime("%d %b %Y, %I:%M %p IST")

        field_labels = [c["field"] for c in change_list if c.get("field")]
        if password_changed and field_labels:
            event_type = "STAFF_PASSWORD_CHANGED"
            title = f"Staff Security & Profile Update: {display_name}"
        elif password_changed:
            event_type = "STAFF_PASSWORD_CHANGED"
            title = f"Staff Password Changed: {display_name}"
        elif field_labels == ["2FA Security"]:
            event_type = "STAFF_2FA_UPDATED"
            title = f"Staff 2FA Security Updated: {display_name}"
        else:
            event_type = "STAFF_PROFILE_UPDATED"
            summary_fields = ", ".join(field_labels[:3])
            if len(field_labels) > 3:
                summary_fields += f" (+{len(field_labels) - 3})"
            title = f"Staff {summary_fields} Updated: {display_name}"

        lines = [
            f"{display_name} ({staff_tag}) updated account via {source_action} on {ist_str}:"
        ]
        if password_changed:
            safe_pwd_note = (password_detail or f"Updated via {source_action} (secured & masked)").strip()
            lines.append(f"- Password: {safe_pwd_note}")
        for c in change_list:
            fld = c.get("field", "Field")
            old_v = str(c.get("old") or "Not Set").strip()
            new_v = str(c.get("new") or "Not Set").strip()
            lines.append(f"- {fld}: {old_v} -> {new_v}")

        body = "\n".join(lines)
        actor_ident = (staff_email or staff_username or f"STAFF_{staff_user_id}").strip()
        changed_summary = ", ".join((["Password"] if password_changed else []) + field_labels)

        return NotificationService.emit_event(
            event_type=event_type,
            title=title,
            body=body,
            actor_user_id=actor_ident,
            recipient_scope="ROLE",
            recipient_target="ADMIN",
            entity_type="USER",
            entity_id=str(staff_user_id),
            route="/settings",
            priority="high",
            event_id=f"{event_type}_USER_{staff_user_id}_{uuid.uuid4().hex[:8]}",
            metadata={
                "bypass_category_mute": True,
                "admin_only": True,
                "staff_id": str(staff_user_id),
                "staff_name": display_name,
                "staff_email": staff_email or "",
                "staff_role": role_clean,
                "source_action": source_action,
                "changed_fields": changed_summary,
                "password_changed": bool(password_changed),
            },
            send_email_notification=False,
        )
