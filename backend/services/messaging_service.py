import uuid
import json
import datetime
import threading
from sqlalchemy.orm import Session
from sqlalchemy import or_, and_, desc, func, not_

from backend.models import (
    User, Student, Department, Conversation, Message, FacultyStudentAssignment, NotificationFile
)
from backend.services.notification_service import NotificationService
from backend.websocket_manager import manager
from backend.logger import logger

class MessagingService:
    @staticmethod
    def _format_utc_iso(dt) -> str | None:
        if not dt:
            return None
        iso = dt.isoformat()
        if not iso.endswith("Z") and "+" not in iso and "-" not in iso[10:]:
            return iso + "Z"
        return iso

    @staticmethod
    def _get_user_id(user_obj) -> str:
        """Helper to extract a consistent, collision-free ID for messaging. Prioritizes reg_no for students and STAFF_{id} for staff."""
        if hasattr(user_obj, "reg_no") and user_obj.reg_no:
            return str(user_obj.reg_no).strip().upper()
        if hasattr(user_obj, "role") and hasattr(user_obj, "id"):
            role_str = str(user_obj.role or "").lower()
            if "student" in role_str:
                if hasattr(user_obj, "username") and user_obj.username:
                    return str(user_obj.username).strip().upper()
            return f"STAFF_{user_obj.id}"
        if hasattr(user_obj, "username") and user_obj.username:
            return str(user_obj.username).strip()
        if hasattr(user_obj, "email") and user_obj.email:
            return str(user_obj.email).strip().lower()
        return str(getattr(user_obj, "id", "UNKNOWN"))

    @staticmethod
    def _get_all_user_identifiers(user_obj) -> set:
        """Extracts all possible identifiers for a user object (email, username, reg_no, id, STAFF_id)."""
        ids = set()
        if not user_obj:
            return ids
        if isinstance(user_obj, str):
            clean = user_obj.strip().lower()
            ids.add(clean)
            if clean.startswith("staff_"):
                ids.add(clean.replace("staff_", ""))
            return ids

        if hasattr(user_obj, "email") and user_obj.email:
            ids.add(str(user_obj.email).strip().lower())
        if hasattr(user_obj, "username") and user_obj.username:
            ids.add(str(user_obj.username).strip().lower())
        if hasattr(user_obj, "reg_no") and user_obj.reg_no:
            ids.add(str(user_obj.reg_no).strip().lower())
            ids.add(str(user_obj.reg_no).strip().upper())
        if hasattr(user_obj, "id") and user_obj.id:
            ids.add(str(user_obj.id).strip().lower())
            ids.add(f"staff_{user_obj.id}".lower())
        return ids

    @staticmethod
    def _is_participant(conv: Conversation, user_obj) -> bool:
        if not conv:
            return False
        user_ids = MessagingService._get_all_user_identifiers(user_obj)
        p1 = str(conv.participant_1_id or "").strip().lower()
        p2 = str(conv.participant_2_id or "").strip().lower()
        return (p1 in user_ids) or (p2 in user_ids)

    @staticmethod
    def _is_user_p1(conv: Conversation, user_obj) -> bool:
        if not conv:
            return False
        canon_id = str(MessagingService._get_user_id(user_obj)).strip().lower()
        p1 = str(conv.participant_1_id or "").strip().lower()
        if p1 == canon_id:
            return True
        p2 = str(conv.participant_2_id or "").strip().lower()
        if p2 == canon_id:
            return False
        user_ids = MessagingService._get_all_user_identifiers(user_obj)
        if p1 in user_ids and p2 not in user_ids:
            return True
        if p2 in user_ids and p1 not in user_ids:
            return False
        return p1 in user_ids

    @staticmethod
    @staticmethod
    def _resolve_all_participant_identifiers(db: Session, user_id_str: str) -> set:
        """Robust helper resolving all possible identifiers (email, username, reg_no, id, STAFF_id) for any participant."""
        if not user_id_str:
            return set()

        target_clean = str(user_id_str).strip()
        from backend.cache import cache
        db_id = id(db.get_bind()) if db is not None else 0
        c_key = f"msg_ident_v1:{db_id}:{target_clean.lower()}"
        cached = cache.get(c_key)
        if cached is not None:
            return set(cached)

        targets = {target_clean, target_clean.lower(), target_clean.upper()}

        if target_clean.lower().startswith("staff_"):
            targets.add(target_clean.lower().replace("staff_", ""))

        num_id = int(target_clean.lower().replace("staff_", "")) if (target_clean.isdigit() or ("staff_" in target_clean.lower() and target_clean.lower().replace("staff_", "").isdigit())) else -1
        u = db.query(User).filter(
            or_(User.email.ilike(user_id_str), User.username.ilike(user_id_str), User.id == num_id)
        ).first()
        if u:
            if u.email:
                targets.add(u.email.strip().lower())
            if u.username:
                targets.add(u.username.strip().lower())
            if u.id:
                targets.add(str(u.id).strip().lower())
                targets.add(f"staff_{u.id}".lower())
                targets.add(f"STAFF_{u.id}")

        s = db.query(Student).filter(
            or_(Student.email.ilike(user_id_str), Student.reg_no.ilike(user_id_str), Student.username.ilike(user_id_str))
        ).first()
        if s:
            if s.email:
                targets.add(s.email.strip().lower())
            if s.username:
                targets.add(s.username.strip().lower())
            if s.reg_no:
                targets.add(s.reg_no.strip().lower())
                targets.add(s.reg_no.strip().upper())
            if s.id:
                targets.add(str(s.id).strip().lower())

        frozen = frozenset(targets)
        cache.set(c_key, frozen, ttl_seconds=30, tags=["msg_identity"])
        return set(frozen)

    @staticmethod
    def _is_user_online(db: Session, user_id_str: str) -> bool:
        """Robust helper checking if a user ID, email, username, or STAFF_ID has an active WebSocket connection."""
        if not user_id_str:
            return False

        targets = MessagingService._resolve_all_participant_identifiers(db, user_id_str)

        for ctx in manager._ws_user.values():
            if not ctx:
                continue
            ws_u = str(ctx.get("user_id") or "").strip().lower()
            ws_email = str(ctx.get("email") or "").strip().lower()
            ws_sub = str(ctx.get("sub") or "").strip().lower()
            ws_reg_no = str(ctx.get("reg_no") or "").strip().lower()

            if ws_u in targets or ws_email in targets or ws_sub in targets or ws_reg_no in targets:
                return True

        return False

    @staticmethod
    def _get_user_display(db: Session, user_id: str) -> dict:
        """Returns minimal display info for a user ID with short TTL caching."""
        if not user_id:
            return {"id": "", "name": "Unknown User", "role": "Unknown", "department": "", "type": "UNKNOWN"}

        target_clean = user_id.strip()
        from backend.cache import cache
        db_id = id(db.get_bind()) if db is not None else 0
        c_key = f"msg_disp_v1:{db_id}:{target_clean.lower()}"
        cached = cache.get(c_key)
        if cached is not None:
            return dict(cached)

        res = None
        # 1. First, check Student directly (by reg_no, email, or username)
        s = db.query(Student).filter(
            or_(
                func.lower(Student.reg_no) == target_clean.lower(),
                func.lower(Student.email) == target_clean.lower(),
                func.lower(Student.username) == target_clean.lower()
            )
        ).first()
        if s:
            dept = s.department.code if s.department else ""
            year_info = f" • {s.year_level} Year" if s.year_level else ""
            res = {
                "id": MessagingService._get_user_id(s),
                "name": s.name,
                "role": "Student",
                "department": f"{dept}{year_info}".strip(),
                "type": "STUDENT",
                "regNo": s.reg_no,
                "email": s.email,
                "username": s.username
            }

        if res is None:
            # 2. Check Staff / User table
            uid_num = int(target_clean.replace("STAFF_", "")) if (target_clean.isdigit() or ("STAFF_" in target_clean and target_clean.replace("STAFF_", "").isdigit())) else -1
            u = db.query(User).filter(
                or_(
                    func.lower(User.email) == target_clean.lower(),
                    func.lower(User.username) == target_clean.lower(),
                    User.id == uid_num
                )
            ).first()
            if u:
                # Check if this user account is a student login
                if (u.role and "student" in u.role.lower()) or not u.full_name:
                    s_linked = db.query(Student).filter(
                        or_(
                            func.lower(Student.reg_no) == func.lower(u.username or ""),
                            func.lower(Student.email) == func.lower(u.email or "")
                        )
                    ).first()
                    if s_linked:
                        dept = s_linked.department.code if s_linked.department else ""
                        year_info = f" • {s_linked.year_level} Year" if s_linked.year_level else ""
                        res = {
                            "id": MessagingService._get_user_id(s_linked),
                            "name": s_linked.name,
                            "role": "Student",
                            "department": f"{dept}{year_info}".strip(),
                            "type": "STUDENT",
                            "regNo": s_linked.reg_no,
                            "email": s_linked.email,
                            "username": s_linked.username
                        }

                if res is None:
                    dept = u.department.name if u.department else "Administration"
                    res = {
                        "id": MessagingService._get_user_id(u),
                        "name": u.full_name or u.username,
                        "role": u.role or "Staff",
                        "department": dept,
                        "type": "STAFF",
                        "email": u.email,
                        "username": u.username
                    }

        if res is None:
            res = {"id": user_id, "name": "Unknown User", "role": "Unknown", "department": "", "type": "UNKNOWN"}

        cache.set(c_key, dict(res), ttl_seconds=30, tags=["msg_identity"])
        return res

    @staticmethod
    def _format_message_dict(
        db: Session,
        m: Message,
        current_user_id: str | set[str] | None = None,
        parent_msg_map: dict | None = None,
        file_map: dict | None = None,
        sender_disp_cache: dict | None = None,
    ) -> dict | None:
        """Formats a Message database model into a full JSON payload."""
        # Check delete for me list against all identifiers of the viewer
        deleted_by = []
        if m.deleted_by_users:
            try:
                deleted_by = json.loads(str(m.deleted_by_users))
            except Exception:
                deleted_by = []

        if current_user_id:
            if isinstance(current_user_id, set):
                viewer_ids = {str(x).strip().lower() for x in current_user_id if x}
            else:
                viewer_ids = {str(current_user_id).strip().lower()}
            if any(str(d).strip().lower() in viewer_ids for d in deleted_by):
                return None # Hidden for this user

        # Reactions map
        reactions_dict = {}
        if m.reactions:
            try:
                reactions_dict = json.loads(str(m.reactions))
            except Exception:
                reactions_dict = {}

        # Content override if deleted for everyone
        content_text = "This message was deleted" if m.is_deleted_everyone else m.content

        # Parent reply object if present
        reply_to_data = None
        if m.reply_to_message_id and not m.is_deleted_everyone:
            parent_msg = (
                parent_msg_map.get(m.reply_to_message_id)
                if parent_msg_map is not None
                else db.query(Message).filter_by(message_id=m.reply_to_message_id).first()
            )
            if parent_msg:
                reply_to_data = {
                    "messageId": parent_msg.message_id,
                    "senderId": parent_msg.sender_id,
                    "content": "This message was deleted" if parent_msg.is_deleted_everyone else parent_msg.content[:80],
                    "attachmentFileId": parent_msg.attachment_file_id
                }

        # File attachment metadata if present
        file_mime_type = None
        filename = None
        file_size = None
        if m.attachment_file_id and not m.is_deleted_everyone:
            f_rec = (
                file_map.get(m.attachment_file_id)
                if file_map is not None
                else db.query(NotificationFile).filter_by(file_id=m.attachment_file_id).first()
            )
            if f_rec:
                file_mime_type = f_rec.file_type
                filename = f_rec.filename
                file_size = f_rec.file_size

        # Sender display details (reuses caller cache to prevent N+1 queries)
        sender_key = str(m.sender_id or "").strip().lower()
        if sender_disp_cache is not None and sender_key in sender_disp_cache:
            sender_disp = sender_disp_cache[sender_key]
        else:
            sender_disp = MessagingService._get_user_display(db, m.sender_id)
            if sender_disp_cache is not None and sender_key:
                sender_disp_cache[sender_key] = sender_disp
        sender_name = sender_disp.get("name") or "Staff"
        sender_role = sender_disp.get("role") or ""
        sender_dept = sender_disp.get("department") or ""

        return {
            "messageId": m.message_id,
            "conversationId": m.conversation_id,
            "senderId": m.sender_id,
            "senderName": sender_name,
            "senderRole": sender_role,
            "senderDepartment": sender_dept,
            "receiverId": m.receiver_id,
            "content": content_text,
            "status": m.status, # SENT, DELIVERED, READ
            "deliveredAt": MessagingService._format_utc_iso(m.delivered_at),
            "readAt": MessagingService._format_utc_iso(m.read_at),
            "editedAt": MessagingService._format_utc_iso(m.edited_at),
            "isEdited": bool(m.is_edited),
            "isDeletedEveryone": bool(m.is_deleted_everyone),
            "deletedByUsers": json.loads(str(m.deleted_by_users)) if m.deleted_by_users else [],
            "replyToMessageId": m.reply_to_message_id,
            "replyToMessage": reply_to_data,
            "clientMessageId": m.client_message_id,
            "reactions": reactions_dict,
            "attachmentFileId": m.attachment_file_id if not m.is_deleted_everyone else None,
            "filename": filename,
            "fileMimeType": file_mime_type,
            "fileSize": file_size,
            "createdAt": MessagingService._format_utc_iso(m.created_at)
        }

    @staticmethod
    def get_available_recipients(db: Session, current_user) -> list:
        """RBAC-enforced method returning a list of valid message recipients."""
        from backend.services.authorization_service import get_hod_authorized_department_ids
        role = str(getattr(current_user, "role", "Student")).upper()
        dept_id = getattr(current_user, "department_id", None)
        current_id = MessagingService._get_user_id(current_user)
        
        not_student_filter = or_(User.role.is_(None), ~User.role.ilike("%student%"))
        if "ADMIN" in role:
            staff = db.query(User).filter(User.is_active == True, User.id != current_user.id, not_student_filter).all()
            students = db.query(Student).filter(Student.is_active == True).all()
        elif "HOD" in role:
            hod_dept_ids = get_hod_authorized_department_ids(db, current_user)
            if hod_dept_ids:
                staff = db.query(User).filter(
                    User.is_active == True, User.id != current_user.id,
                    not_student_filter,
                    or_(User.department_id.in_(hod_dept_ids), User.role.ilike("%admin%"), User.role.ilike("%hod%"))
                ).all()
                students = db.query(Student).filter(Student.is_active == True, Student.department_id.in_(hod_dept_ids)).all()
            else:
                staff_filter = [User.id != current_user.id, User.is_active == True, not_student_filter]
                if dept_id:
                    staff_filter.append(or_(User.department_id == dept_id, User.role.ilike("%admin%"), User.role.ilike("%hod%")))
                staff = db.query(User).filter(*staff_filter).all()
                student_filter = [Student.is_active == True]
                if dept_id:
                    student_filter.append(Student.department_id == dept_id)
                students = db.query(Student).filter(*student_filter).all()
        elif "FACULTY" in role or "STAFF" in role:
            staff_filter = [User.id != current_user.id, User.is_active == True, not_student_filter]
            if dept_id:
                staff_filter.append(or_(User.department_id == dept_id, User.department_id.is_(None), User.role.ilike("%admin%"), User.role.ilike("%hod%")))
            staff = db.query(User).filter(*staff_filter).all()
            
            assignments = db.query(FacultyStudentAssignment).filter_by(faculty_id=current_user.id, is_active=True).all()
            assigned_students = [a.student for a in assignments if a.student and a.student.is_active]
            
            # Provide only assigned students for messaging, as per requirement
            students = list(assigned_students)
        else:
            staff_query = db.query(User).filter(
                User.is_active == True,
                not_student_filter,
                or_(User.role.ilike("%admin%"), User.role.ilike("%hod%"), User.role.ilike("%faculty%"), User.role.ilike("%staff%"))
            )
            staff = staff_query.all()
            assignment = db.query(FacultyStudentAssignment).filter_by(student_id=current_user.id, is_active=True).first()
            if assignment and assignment.faculty and assignment.faculty.id != getattr(current_user, "id", None):
                if assignment.faculty not in staff:
                    staff.append(assignment.faculty)
            students = []

        # --- Production-user guard: exclude test / probe accounts ---
        _TEST_PATTERNS = ("_p930", "_p931", "test_", "probe_", "dummy_", "sample_", "_cap")
        def _is_test_user(u) -> bool:
            uname = (getattr(u, "username", "") or "").lower()
            email = (getattr(u, "email", "") or "").lower()
            return any(p in uname or p in email for p in _TEST_PATTERNS)

        dept_map = {d.id: d for d in db.query(Department).all()}
        seen = set([str(current_id).strip().lower()])
        result = []
        for u in staff:
            if _is_test_user(u):
                continue
            uid = MessagingService._get_user_id(u)
            uid_key = str(uid).strip().lower()
            if uid_key not in seen:
                seen.add(uid_key)
                if u.email: seen.add(str(u.email).strip().lower())
                if u.username: seen.add(str(u.username).strip().lower())
                d_obj = dept_map.get(getattr(u, "department_id", None))
                dept = d_obj.name if d_obj else "Administration"
                result.append({"id": uid, "name": u.full_name or u.username, "role": u.role or "Staff", "department": dept, "type": "STAFF"})
        
        for s in students:
            uid = MessagingService._get_user_id(s)
            uid_key = str(uid).strip().lower()
            reg_key = str(s.reg_no).strip().lower() if s.reg_no else ""
            email_key = str(s.email).strip().lower() if s.email else ""
            
            if uid_key not in seen and (not reg_key or reg_key not in seen) and (not email_key or email_key not in seen):
                seen.add(uid_key)
                if reg_key: seen.add(reg_key)
                if email_key: seen.add(email_key)
                d_obj = dept_map.get(getattr(s, "department_id", None))
                dept = d_obj.code if d_obj else ""
                year_info = f" • {s.year_level} Year" if s.year_level else ""
                result.append({"id": uid, "name": s.name, "role": "Student", "department": f"{dept}{year_info}".strip(), "type": "STUDENT"})
                
        return sorted(result, key=lambda x: x["name"])



    @staticmethod
    def get_or_create_conversation(db: Session, user1_id: str, user2_id: str) -> Conversation:
        p1, p2 = sorted([user1_id, user2_id])
        conv = db.query(Conversation).filter_by(participant_1_id=p1, participant_2_id=p2).first()
        if not conv:
            conv = Conversation(
                conversation_id=f"CONV_{uuid.uuid4().hex[:16]}",
                participant_1_id=p1,
                participant_2_id=p2,
                last_message_preview=None
            )
            db.add(conv)
            db.commit()
            db.refresh(conv)
        return conv

    @staticmethod
    def send_message(
        db: Session, 
        current_user, 
        receiver_id: str, 
        content: str, 
        attachment_file_id: str | None = None,
        reply_to_message_id: str | None = None,
        client_message_id: str | None = None,
        t0_client_send: int | None = None
    ) -> Message:
        import time
        t1_server_receive = int(time.time() * 1000)
        sender_id = MessagingService._get_user_id(current_user)
        
        # 0. Idempotency Check: If client_message_id already exists, return the existing message
        if client_message_id:
            existing_msg = db.query(Message).filter_by(client_message_id=client_message_id).first()
            if existing_msg:
                logger.info(f"[MESSAGING] Idempotent send duplicate prevented for client_message_id={client_message_id}")
                return existing_msg

        # 1. Ensure receiver is valid or conversation already exists
        conv_exists = db.query(Conversation).filter(
            or_(
                and_(Conversation.participant_1_id == sender_id, Conversation.participant_2_id == receiver_id),
                and_(Conversation.participant_1_id == receiver_id, Conversation.participant_2_id == sender_id)
            )
        ).first()

        if not conv_exists:
            allowed = MessagingService.get_available_recipients(db, current_user)
            if not any(str(r["id"]).lower() == receiver_id.lower() for r in allowed):
                user_or_student = MessagingService._get_user_display(db, receiver_id)
                if user_or_student.get("type") == "UNKNOWN":
                    raise ValueError("You are not authorized to message this user.")
            
        # 1.5. Ensure neither user has blocked the other
        from backend.models import BlockedUser
        is_blocked = db.query(BlockedUser).filter(
            or_(
                and_(BlockedUser.blocker_id == sender_id, BlockedUser.blocked_id == receiver_id),
                and_(BlockedUser.blocker_id == receiver_id, BlockedUser.blocked_id == sender_id)
            )
        ).first()
        if is_blocked:
            raise ValueError("Cannot send message: User is blocked.")

        # 2. Get or create conversation
        conv = MessagingService.get_or_create_conversation(db, sender_id, receiver_id)
        conv_id_str = str(conv.conversation_id)

        # Replying inside this conversation implies sender has read prior incoming messages in this thread
        MessagingService.mark_as_read(db, current_user, conv_id_str)

        # Determine initial status (READ if actively viewing thread, DELIVERED if online via WebSocket)
        now_send = datetime.datetime.now(datetime.timezone.utc)
        is_recipient_viewing = MessagingService._is_receiver_viewing_conversation(db, receiver_id, conv_id_str)
        is_recipient_connected = MessagingService._is_user_online(db, receiver_id)
        if is_recipient_viewing:
            initial_status = "READ"
            delivered_at_val = now_send
            read_at_val = now_send
        elif is_recipient_connected:
            initial_status = "DELIVERED"
            delivered_at_val = now_send
            read_at_val = None
        else:
            initial_status = "SENT"
            delivered_at_val = None
            read_at_val = None

        # 3. Create Message
        msg = Message(
            message_id=f"MSG_{uuid.uuid4().hex[:16]}",
            conversation_id=conv.conversation_id,
            sender_id=sender_id,
            receiver_id=receiver_id,
            content=content,
            status=initial_status,
            delivered_at=delivered_at_val,
            read_at=read_at_val,
            attachment_file_id=attachment_file_id,
            reply_to_message_id=reply_to_message_id,
            client_message_id=client_message_id,
            t0_client_send=t0_client_send,
            t1_server_receive=t1_server_receive
        )
        db.add(msg)
        
        # 4. Update Conversation state
        preview_text = content[:100] if content else "Sent an attachment"
        conv.last_message_preview = preview_text  # type: ignore[assignment]
        conv.last_message_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore[assignment]
        if not is_recipient_viewing:
            if conv.participant_1_id == receiver_id:
                conv.unread_count_1 = (conv.unread_count_1 or 0) + 1  # type: ignore[assignment]
            else:
                conv.unread_count_2 = (conv.unread_count_2 or 0) + 1  # type: ignore[assignment]
            
        db.commit()
        t2_auth_persist = int(time.time() * 1000)
        
        # We manually update these after commit to avoid another full DB flush if not strict
        msg.t2_auth_persist = t2_auth_persist  # type: ignore[assignment]
        
        db.refresh(msg)
        
        message_payload = MessagingService._format_message_dict(db, msg, sender_id)
        if message_payload is not None:
            # Pass telemetry data down to the payload
            message_payload["t0_client_send"] = msg.t0_client_send
            message_payload["t1_server_receive"] = msg.t1_server_receive
            message_payload["t2_auth_persist"] = msg.t2_auth_persist

        msg.t3_fanout = int(time.time() * 1000)  # type: ignore[assignment]
        if message_payload is not None:
            message_payload["t3_fanout"] = msg.t3_fanout
        db.commit()

        # Secure WebSocket Dispatch: Broadcast to all active sessions/identifiers of both participants
        target_ids = MessagingService._resolve_all_participant_identifiers(db, sender_id)
        target_ids.update(MessagingService._resolve_all_participant_identifiers(db, receiver_id))
        target_ids.update(MessagingService._get_all_user_identifiers(current_user))
        manager.send_to_users_sync(list(target_ids), {
            "type": "NEW_MESSAGE",
            "message": message_payload
        })
        
        # If recipient was actively viewing this conversation, immediately notify READ receipt
        if is_recipient_viewing:
            iso_now = MessagingService._format_utc_iso(now_send)
            manager.send_to_users_sync(list(target_ids), {
                "type": "MESSAGE_STATUS_UPDATE",
                "conversationId": conv_id_str,
                "status": "READ",
                "messageIds": [msg.message_id],
                "deliveredAt": iso_now,
                "readAt": iso_now,
            })
            return msg
        
        # 5. Emit Notification asynchronously in background thread (Deep linked to exact conversation)
        sender_disp = MessagingService._get_user_display(db, sender_id)
        sender_name = (
            sender_disp.get("name") or 
            getattr(current_user, "full_name", None) or 
            getattr(current_user, "name", None) or 
            getattr(current_user, "username", None) or 
            ("Admin" if (getattr(current_user, "role", "") or "").lower() in ("admin", "super admin") else "User")
        )
        receiver_info = MessagingService._get_user_display(db, receiver_id)
        receiver_display_name = receiver_info.get("name") or "Staff"
        msg_preview = content[:80] + ("..." if len(content) > 80 else "")
        idempotency_event_id = f"MSG_{msg.message_id}_{receiver_id}"

        def _bg_notify(s_name, r_name, p_view, evt_id, meta, r_target, r_route):
            try:
                NotificationService.emit_event(
                    event_type="DIRECT_MESSAGE",
                    title=f"Message from {s_name}",
                    body=f"Dear {r_name}, you received a new message from {s_name}: \"{p_view}\"",
                    actor_user_id=sender_id,
                    recipient_scope="INDIVIDUAL",
                    recipient_target=r_target,
                    route=r_route,
                    priority="high",
                    event_id=evt_id,
                    metadata=meta,
                    send_email_notification=False
                )
            except Exception as _notif_err:
                logger.warning(f"[MESSAGING] Background notification emit error: {_notif_err}")

        notif_thread = threading.Thread(
            target=_bg_notify,
            args=(
                sender_name,
                receiver_display_name,
                msg_preview,
                idempotency_event_id,
                {
                    "conversation_id": conv.conversation_id,
                    "message_id": msg.message_id,
                    "sender_id": sender_id,
                    "sender_name": sender_name,
                    "receiver_name": receiver_display_name
                },
                receiver_id,
                f"/messages?conversationId={conv.conversation_id}&messageId={msg.message_id}"
            ),
            daemon=True
        )
        notif_thread.start()
        
        return msg

    @staticmethod
    def edit_message(db: Session, current_user, message_id: str, new_content: str) -> dict:
        user_id = MessagingService._get_user_id(current_user)
        user_ids = MessagingService._get_all_user_identifiers(current_user)
        msg = db.query(Message).filter_by(message_id=message_id).first()
        if not msg:
            raise ValueError("Message not found")
        msg_sender_clean = str(msg.sender_id or "").strip().lower()
        if msg_sender_clean not in user_ids and msg.sender_id != user_id:
            raise ValueError("Unauthorized: You can only edit your own messages.")
        if msg.is_deleted_everyone:
            raise ValueError("Cannot edit a deleted message.")

        msg.content = new_content  # type: ignore[assignment]
        msg.is_edited = True  # type: ignore[assignment]
        msg.edited_at = datetime.datetime.now(datetime.timezone.utc)  # type: ignore[assignment]
        db.commit()

        updated_payload = MessagingService._format_message_dict(db, msg, user_id)
        conv = db.query(Conversation).filter_by(conversation_id=msg.conversation_id).first()
        p1 = str(conv.participant_1_id) if conv else str(msg.sender_id)
        p2 = str(conv.participant_2_id) if conv else str(msg.receiver_id)
        all_targets = MessagingService._resolve_all_participant_identifiers(db, p1) | MessagingService._resolve_all_participant_identifiers(db, p2)
        manager.send_to_users_sync(list(all_targets), {
            "type": "MESSAGE_EDITED",
            "message": updated_payload
        })
        return updated_payload or {}

    @staticmethod
    def delete_message(db: Session, current_user, message_id: str, mode: str) -> dict:
        """
        mode: 'FOR_ME' or 'FOR_EVERYONE'
        """
        user_id = MessagingService._get_user_id(current_user)
        user_ids = MessagingService._get_all_user_identifiers(current_user)
        msg = db.query(Message).filter_by(message_id=message_id).first()
        if not msg:
            raise ValueError("Message not found")

        conv = db.query(Conversation).filter_by(conversation_id=msg.conversation_id).first()
        p1 = str(conv.participant_1_id) if conv else str(msg.sender_id)
        p2 = str(conv.participant_2_id) if conv else str(msg.receiver_id)
        all_targets = MessagingService._resolve_all_participant_identifiers(db, p1) | MessagingService._resolve_all_participant_identifiers(db, p2)

        if mode == "FOR_EVERYONE":
            role = str(getattr(current_user, "role", "")).upper()
            msg_sender_clean = str(msg.sender_id or "").strip().lower()
            if msg_sender_clean not in user_ids and msg.sender_id != user_id and "ADMIN" not in role:
                raise ValueError("Unauthorized: You can only delete your own messages for everyone.")
            
            msg.is_deleted_everyone = True  # type: ignore[assignment]
            msg.content = "This message was deleted"  # type: ignore[assignment]
            db.commit()

            updated_payload = MessagingService._format_message_dict(db, msg, user_id)
            manager.send_to_users_sync(list(all_targets), {
                "type": "MESSAGE_DELETED",
                "messageId": message_id,
                "conversationId": msg.conversation_id,
                "mode": "FOR_EVERYONE",
                "message": updated_payload
            })
            return {"success": True, "mode": "FOR_EVERYONE", "message": updated_payload}
        else:
            # DELETE FOR ME
            deleted_by = []
            if msg.deleted_by_users:
                try:
                    deleted_by = json.loads(str(msg.deleted_by_users))
                except Exception:
                    deleted_by = []
            if user_id not in deleted_by:
                deleted_by.append(user_id)
                msg.deleted_by_users = json.dumps(deleted_by)  # type: ignore[assignment]
                db.commit()

            return {"success": True, "mode": "FOR_ME", "messageId": message_id}

    @staticmethod
    def delete_conversation(db: Session, current_user, conversation_id: str) -> dict:
        conv = db.query(Conversation).filter_by(conversation_id=conversation_id).first()
        if not conv or not MessagingService._is_participant(conv, current_user):
            raise ValueError("Conversation not found or unauthorized")
            
        p1 = str(conv.participant_1_id)
        p2 = str(conv.participant_2_id)
        
        # Cascade delete all messages in this conversation to prevent orphaned rows
        db.query(Message).filter_by(conversation_id=conversation_id).delete()
        db.delete(conv)
        db.commit()
        
        manager.send_to_users_sync([p1, p2], {
            "type": "CONVERSATION_DELETED",
            "conversationId": conversation_id
        })
        return {"success": True, "conversationId": conversation_id}

    @staticmethod
    def toggle_pin(db: Session, current_user, conversation_id: str) -> dict:
        conv = db.query(Conversation).filter_by(conversation_id=conversation_id).first()
        if not conv or not MessagingService._is_participant(conv, current_user):
            raise ValueError("Conversation not found or unauthorized")
        
        user_ids = MessagingService._get_all_user_identifiers(current_user)
        canonical_id = MessagingService._get_user_id(current_user)
        
        pinned_by = []
        if conv.pinned_by_users:
            try:
                pinned_by = json.loads(str(conv.pinned_by_users))
                if not isinstance(pinned_by, list):
                    pinned_by = []
            except Exception:
                pinned_by = []
                
        is_pinned = any(str(p).strip().lower() in user_ids for p in pinned_by)
        if is_pinned:
            pinned_by = [p for p in pinned_by if str(p).strip().lower() not in user_ids]
            now_pinned = False
        else:
            pinned_by.append(canonical_id)
            now_pinned = True
            
        conv.pinned_by_users = json.dumps(pinned_by)  # type: ignore[assignment]
        db.commit()
        return {"success": True, "is_pinned": now_pinned, "conversationId": conversation_id}

    @staticmethod
    def toggle_archive(db: Session, current_user, conversation_id: str) -> dict:
        conv = db.query(Conversation).filter_by(conversation_id=conversation_id).first()
        if not conv or not MessagingService._is_participant(conv, current_user):
            raise ValueError("Conversation not found or unauthorized")
        
        user_ids = MessagingService._get_all_user_identifiers(current_user)
        canonical_id = MessagingService._get_user_id(current_user)
        
        archived_by = []
        if conv.archived_by_users:
            try:
                archived_by = json.loads(str(conv.archived_by_users))
                if not isinstance(archived_by, list):
                    archived_by = []
            except Exception:
                archived_by = []
                
        is_archived = any(str(a).strip().lower() in user_ids for a in archived_by)
        if is_archived:
            archived_by = [a for a in archived_by if str(a).strip().lower() not in user_ids]
            now_archived = False
        else:
            archived_by.append(canonical_id)
            now_archived = True
            
        conv.archived_by_users = json.dumps(archived_by)  # type: ignore[assignment]
        db.commit()
        return {"success": True, "is_archived": now_archived, "conversationId": conversation_id}

    @staticmethod
    def clear_chat(db: Session, current_user, conversation_id: str) -> dict:
        conv = db.query(Conversation).filter_by(conversation_id=conversation_id).first()
        if not conv or not MessagingService._is_participant(conv, current_user):
            raise ValueError("Conversation not found or unauthorized")
        
        user_ids = MessagingService._get_all_user_identifiers(current_user)
        canonical_id = MessagingService._get_user_id(current_user)
        
        messages = db.query(Message).filter_by(conversation_id=conversation_id).all()
        for msg in messages:
            deleted_by = []
            if msg.deleted_by_users:
                try:
                    deleted_by = json.loads(str(msg.deleted_by_users))
                    if not isinstance(deleted_by, list):
                        deleted_by = []
                except Exception:
                    deleted_by = []
            
            if not any(str(d).strip().lower() in user_ids for d in deleted_by):
                deleted_by.append(canonical_id)
                msg.deleted_by_users = json.dumps(deleted_by)  # type: ignore[assignment]
        
        db.commit()
        return {"success": True, "conversationId": conversation_id}

    @staticmethod
    def toggle_block_user(db: Session, current_user, target_user_id: str) -> dict:
        user_id = MessagingService._get_user_id(current_user)
        from backend.models import BlockedUser
        
        block_record = db.query(BlockedUser).filter_by(blocker_id=user_id, blocked_id=target_user_id).first()
        is_blocked = False
        if block_record:
            db.delete(block_record)
        else:
            block_record = BlockedUser(blocker_id=user_id, blocked_id=target_user_id)
            db.add(block_record)
            is_blocked = True
            
        db.commit()
        return {"success": True, "is_blocked": is_blocked}

    @staticmethod
    def toggle_reaction(db: Session, current_user, message_id: str, emoji: str) -> dict:
        user_id = MessagingService._get_user_id(current_user)
        msg = db.query(Message).filter_by(message_id=message_id).first()
        if not msg:
            raise ValueError("Message not found")

        reactions_dict = {}
        if msg.reactions:
            try:
                reactions_dict = json.loads(str(msg.reactions))
            except Exception:
                reactions_dict = {}

        # Toggle: if already reacted with same emoji, remove it; else set/replace
        if reactions_dict.get(user_id) == emoji:
            del reactions_dict[user_id]
        else:
            reactions_dict[user_id] = emoji

        msg.reactions = json.dumps(reactions_dict)  # type: ignore[assignment]
        db.commit()

        updated_payload = MessagingService._format_message_dict(db, msg, user_id)
        conv = db.query(Conversation).filter_by(conversation_id=msg.conversation_id).first()
        p1 = str(conv.participant_1_id) if conv else str(msg.sender_id)
        p2 = str(conv.participant_2_id) if conv else str(msg.receiver_id)
        manager.send_to_users_sync([p1, p2], {
            "type": "MESSAGE_REACTION",
            "messageId": message_id,
            "conversationId": msg.conversation_id,
            "reactions": reactions_dict
        })
        return {"success": True, "reactions": reactions_dict}

    @staticmethod
    def get_conversations(db: Session, current_user) -> list:
        user_ids = {str(x).strip().lower() for x in MessagingService._get_all_user_identifiers(current_user)}
        if not user_ids:
            return []

        user_convs = db.query(Conversation).filter(
            or_(
                func.lower(Conversation.participant_1_id).in_(list(user_ids)),
                func.lower(Conversation.participant_2_id).in_(list(user_ids)),
            )
        ).order_by(desc(Conversation.last_message_at)).all()
        if not user_convs:
            return []

        # Build fast O(1) WebSocket online identifier set once
        ws_online_ids = set()
        for ctx in manager._ws_user.values():
            if not ctx:
                continue
            for k in ("user_id", "email", "sub", "reg_no"):
                v = ctx.get(k)
                if v:
                    ws_online_ids.add(str(v).strip().lower())

        # Preload unique participant display info once per request
        disp_cache: dict[str, tuple[dict, set[str]]] = {}

        def _fast_other_info(other_id: str) -> dict:
            key = str(other_id).strip().lower()
            if key not in disp_cache:
                info = MessagingService._get_user_display(db, other_id)
                aliases = {
                    str(x).strip().lower()
                    for x in {other_id, info.get("id"), info.get("regNo"), info.get("email"), info.get("username")}
                    if x
                }
                disp_cache[key] = (info, aliases)
            info, aliases = disp_cache[key]
            out = dict(info)
            out["isOnline"] = bool(aliases & ws_online_ids)
            return out

        result = []
        for c in user_convs:
            is_p1 = MessagingService._is_user_p1(c, current_user)
            other_id = str(c.participant_2_id) if is_p1 else str(c.participant_1_id)
            unread = c.unread_count_1 if is_p1 else c.unread_count_2
            other_info = _fast_other_info(other_id)
            
            pinned_by = []
            if c.pinned_by_users:
                try:
                    pinned_by = json.loads(str(c.pinned_by_users))
                    if not isinstance(pinned_by, list):
                        pinned_by = []
                except Exception:
                    pinned_by = []
            
            archived_by = []
            if c.archived_by_users:
                try:
                    archived_by = json.loads(str(c.archived_by_users))
                    if not isinstance(archived_by, list):
                        archived_by = []
                except Exception:
                    archived_by = []

            is_pinned = any(str(p).strip().lower() in user_ids for p in pinned_by)
            is_archived = any(str(a).strip().lower() in user_ids for a in archived_by)

            result.append({
                "conversationId": c.conversation_id,
                "otherUser": other_info,
                "lastMessagePreview": c.last_message_preview,
                "lastMessageAt": MessagingService._format_utc_iso(c.last_message_at),
                "unreadCount": unread or 0,
                "isPinned": is_pinned,
                "isArchived": is_archived
            })
        return result

    @staticmethod
    def _is_receiver_viewing_conversation(db: Session, user_id_str: str, conversation_id: str) -> bool:
        """Checks whether any WebSocket session matching receiver aliases is actively viewing this conversation."""
        for rid in MessagingService._resolve_all_participant_identifiers(db, user_id_str):
            if manager.is_user_in_conversation(rid, conversation_id):
                return True
        return False

    @staticmethod
    def get_messages(db: Session, current_user, conversation_id: str, limit: int = 50) -> list:
        user_id = MessagingService._get_user_id(current_user)
        user_ids = {
            str(x).strip().lower()
            for x in (
                MessagingService._get_all_user_identifiers(current_user)
                | MessagingService._resolve_all_participant_identifiers(db, user_id)
            )
        }
        conv = db.query(Conversation).filter_by(conversation_id=conversation_id).first()
        if not conv:
            raise ValueError("Conversation not found")
            
        if not MessagingService._is_participant(conv, current_user):
            raise ValueError("Unauthorized access to conversation")
            
        # Automatically mark pending received SENT messages as DELIVERED upon retrieval
        pending_sent = db.query(Message).filter_by(conversation_id=conversation_id, status="SENT").all()
        delivered_ids = []
        now_deliv = datetime.datetime.now(datetime.timezone.utc)
        if pending_sent:
            for m in pending_sent:
                if str(m.receiver_id).strip().lower() in user_ids:
                    m.status = "DELIVERED"  # type: ignore[assignment]
                    m.delivered_at = now_deliv  # type: ignore[assignment]
                    delivered_ids.append(m.message_id)
            if delivered_ids:
                db.commit()
                all_targets = (
                    MessagingService._resolve_all_participant_identifiers(db, str(conv.participant_1_id))
                    | MessagingService._resolve_all_participant_identifiers(db, str(conv.participant_2_id))
                )
                manager.send_to_users_sync(list(all_targets), {
                    "type": "MESSAGE_STATUS_UPDATE",
                    "conversationId": conversation_id,
                    "status": "DELIVERED",
                    "messageIds": delivered_ids,
                    "deliveredAt": MessagingService._format_utc_iso(now_deliv),
                })

        messages = db.query(Message).filter_by(conversation_id=conversation_id).order_by(desc(Message.created_at), desc(Message.id)).limit(limit).all()

        # Preload replies, attachments, and unique sender profiles in batched O(1) queries
        reply_ids = {m.reply_to_message_id for m in messages if m.reply_to_message_id and not m.is_deleted_everyone}
        file_ids = {m.attachment_file_id for m in messages if m.attachment_file_id and not m.is_deleted_everyone}
        parent_msg_map = (
            {pm.message_id: pm for pm in db.query(Message).filter(Message.message_id.in_(list(reply_ids))).all()}
            if reply_ids else {}
        )
        file_map = (
            {fr.file_id: fr for fr in db.query(NotificationFile).filter(NotificationFile.file_id.in_(list(file_ids))).all()}
            if file_ids else {}
        )
        sender_disp_cache: dict = {}

        result = []
        for m in reversed(messages): # Oldest to newest
            formatted = MessagingService._format_message_dict(
                db,
                m,
                user_ids,
                parent_msg_map=parent_msg_map,
                file_map=file_map,
                sender_disp_cache=sender_disp_cache,
            )
            if formatted:
                result.append(formatted)
        return result

    @staticmethod
    def mark_as_read(db: Session, current_user, conversation_id: str):
        conv = db.query(Conversation).filter_by(conversation_id=conversation_id).first()
        if not conv or not MessagingService._is_participant(conv, current_user):
            return
            
        canon_uid = MessagingService._get_user_id(current_user)
        user_ids = {
            str(x).strip().lower()
            for x in (
                MessagingService._get_all_user_identifiers(current_user)
                | MessagingService._resolve_all_participant_identifiers(db, canon_uid)
            )
        }
        is_p1 = MessagingService._is_user_p1(conv, current_user)
        if is_p1:
            conv.unread_count_1 = 0  # type: ignore[assignment]
        else:
            conv.unread_count_2 = 0  # type: ignore[assignment]
            
        # Mark messages as read
        messages = db.query(Message).filter(
            Message.conversation_id == conversation_id,
            Message.status.in_(["SENT", "DELIVERED"])
        ).all()
        
        now = datetime.datetime.now(datetime.timezone.utc)
        updated_ids = []
        for m in messages:
            if str(m.receiver_id).strip().lower() in user_ids:
                m.status = "READ"  # type: ignore[assignment]
                m.read_at = now  # type: ignore[assignment]
                if not m.delivered_at:
                    m.delivered_at = now  # type: ignore[assignment]
                updated_ids.append(m.message_id)
            
        db.commit()

        if updated_ids:
            all_targets = MessagingService._resolve_all_participant_identifiers(db, str(conv.participant_1_id)) | MessagingService._resolve_all_participant_identifiers(db, str(conv.participant_2_id))
            iso_now = MessagingService._format_utc_iso(now)
            manager.send_to_users_sync(list(all_targets), {
                "type": "MESSAGE_STATUS_UPDATE",
                "conversationId": conversation_id,
                "status": "READ",
                "messageIds": updated_ids,
                "deliveredAt": iso_now,
                "readAt": iso_now
            })

    @staticmethod
    def mark_conversation_unread(db: Session, current_user, conversation_id: str) -> dict:
        conv = db.query(Conversation).filter_by(conversation_id=conversation_id).first()
        if not conv or not MessagingService._is_participant(conv, current_user):
            raise ValueError("Conversation not found or unauthorized")
        
        is_p1 = MessagingService._is_user_p1(conv, current_user)
        if is_p1:
            conv.unread_count_1 = max(1, (conv.unread_count_1 or 0) + 1)  # type: ignore[assignment]
            unread = conv.unread_count_1
        else:
            conv.unread_count_2 = max(1, (conv.unread_count_2 or 0) + 1)  # type: ignore[assignment]
            unread = conv.unread_count_2
            
        db.commit()
        return {"success": True, "unreadCount": unread, "conversationId": conversation_id}

    @staticmethod
    def search_messages(db: Session, current_user, query: str) -> list:
        user_id = MessagingService._get_user_id(current_user)
        if not query or len(query.strip()) < 2:
            return []

        clean_q = f"%{query.strip()}%"
        # Find conversations belonging to current user
        convs_stmt = db.query(Conversation.conversation_id).filter(
            or_(Conversation.participant_1_id == user_id, Conversation.participant_2_id == user_id)
        ).scalar_subquery()

        msgs = db.query(Message).filter(
            Message.conversation_id.in_(convs_stmt),
            Message.content.ilike(clean_q),
            Message.is_deleted_everyone == False
        ).order_by(desc(Message.created_at)).limit(30).all()

        results = []
        for m in msgs:
            formatted = MessagingService._format_message_dict(db, m, user_id)
            if formatted:
                results.append(formatted)
        return results

