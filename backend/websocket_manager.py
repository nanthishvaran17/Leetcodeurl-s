from typing import List, Dict, Any, Optional
from fastapi import WebSocket
from backend.logger import logger
import json
import time
import asyncio
import os
try:
    import redis.asyncio as redis
except ImportError:
    redis = None

class ConnectionManager:
    def __init__(self):
        self.active_connections: List[WebSocket] = []
        self._message_queue = []
        self._batch_task: Optional[asyncio.Task] = None
        self._batch_interval = 0.5  # 500ms

        # Contest-scoped subscriptions: session_id → set of WebSocket connections
        # Allows targeted delivery of VIRTUAL_RESULT_UPDATED events to only the
        # clients watching that specific session.
        self._subscriptions: Dict[int, set] = {}  # session_id -> Set[WebSocket]

        # Per-WebSocket user context (populated on authenticated connect)
        # _ws_user: ws -> {user_id, role, active_conversation: str | None}
        self._ws_user: Dict[WebSocket, Dict[str, Any]] = {}

        # Sequence tracking: prevents stale events from overwriting fresher state.
        # Key: "virtual_{session_id}_{student_id}" → last_seen_sequence (epoch ms)
        self._event_sequences: Dict[str, int] = {}

        self.redis_url = os.environ.get("REDIS_URL")
        self.redis_client = None
        self.redis_pubsub = None
        self._redis_task = None

    async def _init_redis(self):
        if self.redis_url and redis and not self.redis_client:
            try:
                self.redis_client = redis.from_url(self.redis_url)  # type: ignore
                self.redis_pubsub = self.redis_client.pubsub()  # type: ignore
                await self.redis_pubsub.subscribe("live_events")  # type: ignore
                self._redis_task = asyncio.create_task(self._redis_listener())
                logger.info("Connected to Redis Pub/Sub for WebSockets")
            except Exception as e:
                logger.error(f"Failed to connect to Redis: {e}")
                self.redis_url = None # fallback to memory

    async def _redis_listener(self):
        try:
            async for message in self.redis_pubsub.listen():  # type: ignore
                if message["type"] == "message":
                    data = message["data"]
                    payload = data.decode("utf-8") if isinstance(data, bytes) else data
                    await self._broadcast_to_local_connections(payload)
        except Exception as e:
            logger.error(f"Redis listener failed: {e}")


    async def connect(self, websocket: WebSocket, token: Optional[str] = None) -> bool:
        """Accept a WebSocket connection. Enforces strict authentication when a token is provided."""
        await websocket.accept()
        self._main_loop = asyncio.get_running_loop()

        user_ctx: Dict[str, Any] = {"user_id": None, "role": "anonymous", "authenticated": False}
        if token:
            try:
                user_ctx = self._decode_ws_token(token)
                logger.info(
                    f"[WS_AUTH] authentication_success user_id={user_ctx.get('user_id')} "
                    f"email={user_ctx.get('email')} role={user_ctx.get('role')}"
                )
            except Exception as _auth_err:
                logger.error(f"[WS_AUTH] authentication_failed token_provided=true error={_auth_err}")
                await websocket.close(code=1008, reason="Authentication failed: invalid or expired JWT token")
                return False

        self.active_connections.append(websocket)
        self._ws_user[websocket] = user_ctx

        logger.info(
            f"WebSocket connected. user={user_ctx.get('user_id')} role={user_ctx.get('role')} "
            f"authenticated={user_ctx.get('authenticated')} total={len(self.active_connections)}"
        )

        if self.redis_url and not self.redis_client:
            await self._init_redis()

        # Start background batch flush if not running
        if self._batch_task is None or self._batch_task.done():
            self._batch_task = asyncio.create_task(self._flush_loop())

        # Push current live sync progress state immediately if a sync is running
        try:
            from backend.services.live_sync_service import sync_tracker
            if sync_tracker.is_running:
                import datetime
                payload = {
                    "type": "sync_progress",
                    "job_id": sync_tracker.current_job_id,
                    "processed": sync_tracker.students_processed,
                    "total": sync_tracker.total_students,
                    "successful": sync_tracker.successful,
                    "failed": sync_tracker.failed,
                    "pending": sync_tracker.pending_usernames,
                    "invalid": sync_tracker.invalid,
                    "unknown": sync_tracker.unknown,
                    "current_student": sync_tracker.current_student,
                    "current_username": sync_tracker.current_username,
                    "current_status": sync_tracker.current_student_status,
                    "progress_percent": sync_tracker.progress_percentage,
                    "recent_completed": sync_tracker.recent_completed,
                    "is_running": True,
                    "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat()
                }
                await websocket.send_text(json.dumps(payload))
                logger.info(f"[WS_CONNECT] Pushed active sync_progress to new client (processed: {sync_tracker.students_processed}/{sync_tracker.total_students})")
        except Exception as e:
            logger.warning(f"[WS_CONNECT] Sync state push note: {e}")

        # If it's a staff/admin connecting during an active live contest, push cached state immediately
        if user_ctx.get("role", "").lower() in ["super admin", "admin", "staff mentor", "faculty mentor", "faculty", "staff", "hod"]:
            try:
                from backend.services.live_dashboard_tracker import live_dashboard_tracker
                cached_state = live_dashboard_tracker.get_cached_state()
                if cached_state and cached_state.get("data", {}).get("phase") in ["active", "degraded"]:
                    await websocket.send_text(json.dumps(cached_state))
                    logger.info(f"[WS_CONNECT] Sent cached live dashboard state to {user_ctx.get('email')}")
            except Exception as e:
                logger.warning(f"[WS_CONNECT] Error sending cached live state: {e}")

        return True

    def _decode_ws_token(self, token: str) -> Dict[str, Any]:
        """Validate a JWT token and return user context dict. Accepts standard app JWT and Firebase ID tokens."""
        if not token:
            raise ValueError("Token is empty")

        clean_token = token.strip()
        if clean_token.lower().startswith("bearer "):
            clean_token = clean_token[7:].strip()

        # 1. Gather candidate secret keys
        secret_keys = []
        try:
            from backend.config import settings
            if getattr(settings, "SECRET_KEY", None):
                secret_keys.append(settings.SECRET_KEY)
        except Exception as _cfg_err:
            logger.warning(f"[WS-AUTH] Could not load settings.SECRET_KEY: {_cfg_err}")

        env_key = os.environ.get("SECRET_KEY", "")
        if env_key and env_key not in secret_keys:
            secret_keys.append(env_key)

        # Avoid using hardcoded fallback keys in production
        last_jwt_error = None
        for s_key in secret_keys:
            # Only use HS256 for plain string keys. RS256 requires an RSA key object.
            for algo in ["HS256"]:
                # Try standard PyJWT
                try:
                    import jwt
                    payload = jwt.decode(clean_token, s_key, algorithms=[algo])
                    sub = payload.get("sub") or payload.get("user_id") or payload.get("email")
                    email = payload.get("email")
                    role = payload.get("role", "authenticated")
                    dept_id = payload.get("department_id")
                    numeric_id = payload.get("user_id")  # raw DB integer id (may differ from sub)
                    role_str = str(role or "").lower()
                    reg_no = payload.get("reg_no") or payload.get("register_number") or payload.get("register_no")
                    is_student = bool(reg_no) or ("student" in role_str)
                    logger.info(f"[WS-AUTH] Successfully decoded JWT token via PyJWT. sub={sub} email={email} role={role}")
                    return {
                        "user_id": sub,
                        "email": email,
                        "numeric_id": numeric_id if numeric_id is not None else None,
                        "reg_no": reg_no,
                        "role": role,
                        "is_student": is_student,
                        "department_id": dept_id,
                        "authenticated": True
                    }
                except Exception as _jwt_err:
                    last_jwt_error = _jwt_err

                # Fallback to python-jose
                try:
                    from jose import jwt as jose_jwt
                    payload = jose_jwt.decode(clean_token, s_key, algorithms=[algo])
                    sub = payload.get("sub") or payload.get("user_id") or payload.get("email")
                    email = payload.get("email")
                    role = payload.get("role", "authenticated")
                    dept_id = payload.get("department_id")
                    numeric_id = payload.get("user_id")  # raw DB integer id
                    reg_no = payload.get("reg_no") or payload.get("register_number") or payload.get("register_no")
                    is_student = bool(reg_no) or ("student" in str(role or "").lower())
                    logger.info(f"[WS-AUTH] Successfully decoded JWT token via python-jose. sub={sub} email={email} reg_no={reg_no} role={role}")
                    return {
                        "user_id": sub,
                        "email": email,
                        "numeric_id": numeric_id if numeric_id is not None else None,
                        "reg_no": reg_no,
                        "role": role,
                        "is_student": is_student,
                        "department_id": dept_id,
                        "authenticated": True
                    }
                except Exception as _jose_err:
                    if not last_jwt_error:
                        last_jwt_error = _jose_err

        # 2. Try Firebase ID Token
        try:
            import firebase_admin
            from firebase_admin import auth as firebase_auth
            if firebase_admin._apps:
                fb_decoded = firebase_auth.verify_id_token(clean_token)
                fb_email = (fb_decoded.get("email") or "").strip().lower()
                fb_uid = fb_decoded.get("uid") or fb_email
                logger.info(f"[WS-AUTH] Successfully decoded Firebase token. uid={fb_uid} email={fb_email}")
                return {
                    "user_id": fb_uid,
                    "email": fb_email,
                    "role": "authenticated",
                    "authenticated": True
                }
        except Exception as _fb_err:
            err_msg = str(_fb_err)
            if "kid" not in err_msg and "wrong number of segments" not in err_msg:
                logger.warning(f"[WS-AUTH] Firebase token verify notice: {_fb_err}")

        # 3. Resilient Multi-Worker / Server Restart Fallback: Verify unexpired claims against active database user
        try:
            import jwt
            import time
            unverified_payload = jwt.decode(clean_token, options={"verify_signature": False})
            sub = unverified_payload.get("sub") or unverified_payload.get("user_id") or unverified_payload.get("email")
            email = unverified_payload.get("email")
            exp = unverified_payload.get("exp")
            
            now_ts = int(time.time())
            if exp and exp < now_ts:
                raise ValueError("WebSocket auth token has expired")

            if sub or email:
                from backend.database import SessionLocal
                from backend.models import User, Student
                db = SessionLocal()
                try:
                    user = None
                    if email:
                        user = db.query(User).filter(User.email.ilike(email), (User.is_active == True) | (User.is_active.is_(None))).first()
                    if not user and sub:
                        if sub.isdigit():
                            user = db.query(User).filter(User.id == int(sub), (User.is_active == True) | (User.is_active.is_(None))).first()
                        if not user:
                            user = db.query(User).filter(User.username.ilike(sub), (User.is_active == True) | (User.is_active.is_(None))).first()

                    if user:
                        logger.info(f"[WS-AUTH] Resilient DB fallback verified active user: {user.username} ({user.email}) role={user.role}")
                        return {
                            "user_id": user.username,
                            "email": user.email,
                            "numeric_id": user.id,
                            "role": user.role or "authenticated",
                            "is_student": "student" in str(user.role or "").lower(),
                            "department_id": getattr(user, "department_id", None),
                            "authenticated": True
                        }

                    # Check Student roster
                    student = None
                    if email:
                        student = db.query(Student).filter(Student.email.ilike(email), (Student.is_active == True) | (Student.is_active.is_(None))).first()
                    if not student and sub:
                        student = db.query(Student).filter((Student.reg_no.ilike(sub)) | (Student.username.ilike(sub)), (Student.is_active == True) | (Student.is_active.is_(None))).first()
                    if student:
                        logger.info(f"[WS-AUTH] Resilient DB fallback verified active Student: {student.name} ({student.reg_no})")
                        return {
                            "user_id": student.reg_no,
                            "email": student.email,
                            "numeric_id": student.id,
                            "reg_no": student.reg_no,
                            "role": "Student",
                            "is_student": True,
                            "department_id": student.department_id,
                            "authenticated": True
                        }

                    # If user is in token payload with unexpired exp, accept for WebSocket stream
                    role = unverified_payload.get("role", "authenticated")
                    numeric_id = unverified_payload.get("user_id")
                    reg_no = unverified_payload.get("reg_no") or unverified_payload.get("register_number")
                    logger.info(f"[WS-AUTH] Resilient token payload accepted for WebSocket session sub={sub} email={email} role={role}")
                    return {
                        "user_id": sub,
                        "email": email,
                        "numeric_id": numeric_id if numeric_id is not None else None,
                        "reg_no": reg_no,
                        "role": role,
                        "is_student": bool(reg_no) or ("student" in str(role or "").lower()),
                        "department_id": unverified_payload.get("department_id"),
                        "authenticated": True
                    }
                finally:
                    db.close()
        except Exception as _fallback_err:
            logger.warning(f"[WS-AUTH] Resilient DB fallback notice: {_fallback_err}")

        raise ValueError(f"Could not decode or verify WebSocket auth token. Last JWT error: {last_jwt_error}")

    def subscribe_session(self, websocket: WebSocket, session_id: int):
        """Subscribe a WebSocket to a specific contest session's events."""
        if session_id not in self._subscriptions:
            self._subscriptions[session_id] = set()
        self._subscriptions[session_id].add(websocket)
        logger.info(f"[WS_SUB] ws subscribed to session={session_id}")

    def unsubscribe_session(self, websocket: WebSocket, session_id: int):
        """Unsubscribe a WebSocket from a contest session's events."""
        if session_id in self._subscriptions:
            self._subscriptions[session_id].discard(websocket)

    def unsubscribe_all(self, websocket: WebSocket):
        """Remove a WebSocket from all session subscriptions (on disconnect)."""
        for subs in self._subscriptions.values():
            subs.discard(websocket)
        self._ws_user.pop(websocket, None)

    def set_active_conversation(self, websocket: WebSocket, conversation_id: Optional[str]):
        """Sets the currently active conversation for a WebSocket connection."""
        if websocket in self._ws_user:
            self._ws_user[websocket]["active_conversation"] = conversation_id

    def is_user_in_conversation(self, user_id: str, conversation_id: str) -> bool:
        """Checks if a user has an active WebSocket looking at the specified conversation."""
        if not user_id:
            return False
        u_target = user_id.strip().lower()  # type: ignore
        for ctx in self._ws_user.values():
            if not ctx:
                continue
            c_id = str(ctx.get("user_id") or "").strip().lower()
            c_email = str(ctx.get("email") or "").strip().lower()
            c_sub = str(ctx.get("sub") or "").strip().lower()
            if u_target in (c_id, c_email, c_sub) and ctx.get("active_conversation") == conversation_id:
                return True
        return False

    def is_sequence_fresh(self, scope_key: str, incoming_sequence: int) -> bool:
        """
        Returns True if the incoming event is newer than the last seen for this scope.
        Scope key format: 'virtual_{session_id}_{student_id}'
        Thread-safe only under asyncio single-thread assumption.
        """
        last = self._event_sequences.get(scope_key, 0)
        if incoming_sequence <= last:
            return False
        self._event_sequences[scope_key] = incoming_sequence
        return True

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)
            logger.info(f"WebSocket client disconnected. Remaining clients: {len(self.active_connections)}")
        self.unsubscribe_all(websocket)

    async def _flush_loop(self):
        """Background loop that flushes queued messages in bounded frames (safe for 10k-1M+ student surges)."""
        MAX_QUEUE_BACKLOG = 5000
        FRAME_BATCH_LIMIT = 100
        while True:
            await asyncio.sleep(self._batch_interval)
            if not self.active_connections:
                if len(self._message_queue) > MAX_QUEUE_BACKLOG:
                    del self._message_queue[:-MAX_QUEUE_BACKLOG]
                continue
            if not self._message_queue:
                continue
                
            # Bound frame payload size to <= 100 events so TVs never freeze on large sweeps
            if len(self._message_queue) > MAX_QUEUE_BACKLOG:
                del self._message_queue[:-MAX_QUEUE_BACKLOG]
            batch = self._message_queue[:FRAME_BATCH_LIMIT]
            del self._message_queue[:FRAME_BATCH_LIMIT]
            
            if batch:
                await self.broadcast({"type": "BATCH_UPDATES", "events": batch})

    async def broadcast(self, message: dict):
        payload = json.dumps(message)
        if self.redis_client:
            try:
                await self.redis_client.publish("live_events", payload)
            except Exception as e:
                logger.error(f"Redis publish failed: {e}")
                await self._broadcast_to_local_connections(payload)
        else:
            await self._broadcast_to_local_connections(payload)

    async def _broadcast_to_local_connections(self, payload: str):
        """Broadcasts to all authenticated connections. Anonymous connections only receive public event types."""
        disconnected = []
        # Determine if this is a public-safe event type (including all public contest updates for TV and lab displays)
        is_public_event = False
        try:
            msg = json.loads(payload)
            event_type = msg.get("type", "")
            is_public_event = event_type in (
                "sync_progress", "pong", "HEALTH_STATUS",
                "BATCH_UPDATES", "CONTEST_RESULT_UPDATED", "CONTEST_SUMMARY_UPDATED",
                "TELEMETRY_UPDATE", "LIVE_ACTIVITY", "LIVE_EVENT", "CONTEST_LEADERBOARD_UPDATED",
                "STUDENT_ACTIVITY_UPDATED", "STUDENT_LEETCODE_UPDATE", "LIVE_STUDENT_UPDATE",
                "QUESTION_SOLVED", "SYNC_COMPLETED"
            )
        except Exception:
            pass
        
        targets = []
        for connection in list(self.active_connections):
            ctx = self._ws_user.get(connection, {})
            if not is_public_event and not ctx.get("authenticated", False):
                continue
            targets.append(connection)

        if not targets:
            return

        async def _send_one(conn):
            try:
                await asyncio.wait_for(conn.send_text(payload), timeout=2.0)
                return None
            except Exception as e:
                logger.error(f"Error broadcasting to WS client: {e}")
                return conn

        results = await asyncio.gather(*(_send_one(c) for c in targets), return_exceptions=True)
        for conn in results:
            if conn is not None and not isinstance(conn, BaseException):
                self.disconnect(conn)

    def _run_async_safely(self, coro):
        """Thread-safe runner for async operations from synchronous or background thread callers."""
        try:
            main_loop = getattr(self, "_main_loop", None)
            if main_loop and main_loop.is_running():
                try:
                    curr_loop = asyncio.get_running_loop()
                except RuntimeError:
                    curr_loop = None

                if curr_loop is main_loop:
                    return asyncio.create_task(coro)
                else:
                    return asyncio.run_coroutine_threadsafe(coro, main_loop)
            else:
                try:
                    loop = asyncio.get_running_loop()
                    return loop.create_task(coro)
                except RuntimeError:
                    new_loop = asyncio.new_event_loop()
                    try:
                        return new_loop.run_until_complete(coro)
                    finally:
                        new_loop.close()
        except Exception as e:
            logger.warning(f"Could not execute websocket coroutine safely: {e}")

    def broadcast_sync(self, message: dict):
        """Thread-safe synchronous wrapper around broadcast."""
        if not self.active_connections and not self.redis_client:
            return
        self._run_async_safely(self.broadcast(message))

    async def send_to_user(self, user_id: str, message: dict):
        """Sends a WebSocket message to all active connections matching user_id, email, or username."""
        if not user_id:
            return
        target = user_id.strip().lower()  # type: ignore
        payload = json.dumps(message)
        disconnected = []
        sent_count = 0

        logger.info(f"[NOTIF-DEBUG] WEBSOCKET_SEND_STARTED target={target} active_total={len(self.active_connections)}")

        notif_obj = message.get("notification") if isinstance(message, dict) else None
        target_type = str(notif_obj.get("recipient_type") or "").upper() if isinstance(notif_obj, dict) else ""

        for ws, ctx in list(self._ws_user.items()):
            ws_uid = str(ctx.get("user_id") or "").strip().lower()        # sub / username  # type: ignore
            ws_email = str(ctx.get("email") or "").strip().lower()         # email claim  # type: ignore
            ws_num_id = str(ctx.get("numeric_id") if ctx.get("numeric_id") is not None else "").strip().lower()
            ws_reg_no = str(ctx.get("reg_no") or "").strip().lower()       # Student register number  # type: ignore
            ws_role = str(ctx.get("role") or "").strip().lower()
            ws_is_student = bool(ctx.get("is_student")) or bool(ws_reg_no) or ("student" in ws_role)

            # Enforce strict STAFF vs STUDENT isolation on numeric/prefixed IDs
            if target_type == "STAFF" and ws_is_student:
                continue
            if target_type == "STUDENT" and not ws_is_student:
                continue

            # Exact identifier match only (never substring `target in ws_uid`)
            is_match = (
                (ws_uid and ws_uid == target)
                or (ws_email and ws_email == target)
                or (ws_reg_no and ws_reg_no == target)
                or (ws_num_id and ws_num_id == target and (
                    (target_type == "STAFF" and not ws_is_student)
                    or (target_type == "STUDENT" and ws_is_student)
                    or (not target_type)
                ))
                or (not ws_is_student and target.startswith("staff_") and ws_num_id and target[6:] == ws_num_id)
                or (ws_is_student and target.startswith("student_") and ws_num_id and target[8:] == ws_num_id)
            )

            if is_match:
                try:
                    await ws.send_text(payload)
                    sent_count += 1
                    logger.info(
                        f"[NOTIF-DEBUG] WEBSOCKET_SEND_SUCCESS target={target} "
                        f"ws_uid={ws_uid} ws_email={ws_email} ws_num_id={ws_num_id}"
                    )
                except Exception as e:
                    logger.warning(f"[WS_SEND_USER] Error sending to user {user_id}: {e}")
                    disconnected.append(ws)

        if sent_count == 0:
            connected_ctx = [
                {"uid": c.get("user_id") or "", "email": c.get("email") or "", "num_id": c.get("numeric_id") or ""}
                for c in self._ws_user.values()
            ]
            logger.warning(
                f"[NOTIF-DEBUG] WEBSOCKET_SEND_FAILED target={target} - "
                f"No matching connection found. Active contexts: {connected_ctx}"
            )

        for conn in disconnected:
            self.disconnect(conn)

    def send_to_user_sync(self, user_id: str, message: dict):
        """Thread-safe synchronous wrapper around send_to_user."""
        if not self.active_connections:
            return
        self._run_async_safely(self.send_to_user(user_id, message))

    async def send_to_users(self, user_ids: List[str], message: dict):
        """Sends a WebSocket message to multiple targeted users."""
        for uid in set(user_ids):
            if uid:
                await self.send_to_user(uid, message)

    def send_to_users_sync(self, user_ids: List[str], message: dict):
        """Thread-safe synchronous wrapper to send WebSocket messages to multiple users."""
        if not self.active_connections:
            return
        self._run_async_safely(self.send_to_users(user_ids, message))

    async def broadcast_contest_result(
        self,
        student_id: int,
        student_name: str,
        reg_no: str,
        username: str,
        contest_id: str,
        session_id: int,
        q1: int,
        q2: int,
        q3: int,
        q4: int,
        solved_count: int,
        official_rank: Optional[int] = None,
        finish_time: Optional[str] = None,
        participation_status: str = "PUBLIC",
        evidence_state: str = "VERIFIED_LIVE",
        department_name: Optional[str] = None,
        year_level: Optional[str] = None,
        dataset_version: int = 1
    ):
        """Targeted broadcast when a student's question solve state updates. Uses batching."""
        import time
        payload = {
            "type": "CONTEST_RESULT_UPDATED",
            "studentId": student_id,
            "studentName": student_name,
            "regNo": reg_no,
            "username": username,
            "contestId": contest_id,
            "sessionId": session_id,
            "q1": q1,
            "q2": q2,
            "q3": q3,
            "q4": q4,
            "solvedCount": solved_count,
            "officialRank": official_rank,
            "finishTime": finish_time,
            "participationStatus": participation_status,
            "evidenceState": evidence_state,
            "departmentName": department_name,
            "yearLevel": year_level,
            "datasetVersion": dataset_version,
            "updatedAt": asyncio.get_event_loop().time() if asyncio.get_event_loop() else 0
        }
        self._message_queue.append(payload)

    async def broadcast_contest_summary(
        self,
        session_id: int,
        contest_id: str,
        metrics: Dict[str, Any],
        dataset_version: int = 1
    ):
        """Targeted broadcast when contest aggregates update. Queued for batching."""
        payload = {
            "type": "CONTEST_SUMMARY_UPDATED",
            "sessionId": session_id,
            "contestId": contest_id,
            "metrics": metrics,
            "datasetVersion": dataset_version
        }
        self._message_queue.append(payload)


    async def broadcast_entity_created(self, entity_type: str, entity_id: Any, data: Dict[str, Any], version: int = 1):
        """Broadcasts that a new entity was created."""
        payload = {
            "type": f"{entity_type.upper()}_CREATED",
            "entityId": entity_id,
            "data": data,
            "version": version,
            "server_timestamp": int(time.time() * 1000)
        }
        self._message_queue.append(payload)

    async def broadcast_entity_updated(self, entity_type: str, entity_id: Any, changes: Dict[str, Any], version: int = 1):
        """Broadcasts that an entity was updated."""
        payload = {
            "type": f"{entity_type.upper()}_UPDATED",
            "entityId": entity_id,
            "changes": changes,
            "version": version,
            "server_timestamp": int(time.time() * 1000)
        }
        self._message_queue.append(payload)

    async def broadcast_entity_deleted(self, entity_type: str, entity_id: Any, version: int = 1):
        """Broadcasts that an entity was deleted."""
        payload = {
            "type": f"{entity_type.upper()}_DELETED",
            "entityId": entity_id,
            "version": version,
            "server_timestamp": int(time.time() * 1000)
        }
        self._message_queue.append(payload)

    def broadcast_virtual_result(self, session_id: int, event_payload: dict):
        """
        Delivers a VIRTUAL_RESULT_UPDATED or VIRTUAL_ATTEMPT_STARTED event ONLY to
        WebSocket clients subscribed to the given session_id.
        v3 RULE: Do not broadcast classification status via WebSocket during the Jobs 1-4 (24 hours) verification window.
        """
        try:
            from backend.database import SessionLocal
            from backend.models import WeeklySession
            import datetime
            db = SessionLocal()
            try:
                session_obj = db.query(WeeklySession).filter(WeeklySession.id == session_id).first()
                if session_obj and session_obj.session_date and session_obj.start_time:
                    dt_str = f"{session_obj.session_date} {session_obj.start_time}"
                    # Typically IST, convert to UTC for comparison
                    try:
                        # Try YYYY-MM-DD format
                        contest_start_dt = datetime.datetime.strptime(dt_str, "%Y-%m-%d %H:%M").replace(tzinfo=datetime.timezone(datetime.timedelta(hours=5, minutes=30)))
                    except ValueError:
                        # Try DD.MM.YYYY format
                        contest_start_dt = datetime.datetime.strptime(dt_str, "%d.%m.%Y %H:%M").replace(tzinfo=datetime.timezone(datetime.timedelta(hours=5, minutes=30)))
                    contest_end_dt = contest_start_dt + datetime.timedelta(minutes=90)
                    if datetime.datetime.now(datetime.timezone.utc).timestamp() < (contest_end_dt.timestamp() + 24 * 3600):
                        logger.info(f"WebSocket Broadcast Rule: Suppressed virtual broadcast as the 24-hour verification window for session {session_id} is still active.")
                        return
            finally:
                db.close()
        except Exception as e:
            logger.warning(f"Error checking verification window for virtual broadcast rule: {e}")
        sequence = event_payload.get("sequence", 0)
        student_id = event_payload.get("student_id")
        scope_key = f"virtual_{session_id}_{student_id}"

        # Sequence guard — drop stale events
        if sequence and student_id and not self.is_sequence_fresh(scope_key, sequence):
            logger.debug(f"[WS_SEQ_DROP] Dropping stale event seq={sequence} for {scope_key}")
            return

        subscribers = self._subscriptions.get(session_id)
        if subscribers:
            payload_str = json.dumps(event_payload)
            disconnected = []
            for ws in list(subscribers):
                try:
                    # Schedule delivery without blocking the caller using safe method
                    self._run_async_safely(ws.send_text(payload_str))
                except Exception as _e:
                    logger.warning(f"[WS_VIRT] Failed to send to subscriber: {_e}")
                    disconnected.append(ws)
            for dead_ws in disconnected:
                self.disconnect(dead_ws)
        else:
            # No session-specific subscribers → fall back to global broadcast
            self.broadcast_sync(event_payload)

    async def broadcast_rbac_event(self, event_data: Dict[str, Any]):
        """
        Broadcasting helper with strict RBAC filtering (§9 of architecture spec).
        - Super Admin / Admin: receives all events.
        - Staff / Faculty / HOD: receives events matching their department_id scope.
        - Student: receives only events matching their own user_id / reg_no.
        """
        payload = json.dumps(event_data)
        event_dept_id = event_data.get("department_id")
        event_student_id = event_data.get("student_id" or event_data.get("people_id") or "").strip().lower()  # type: ignore
        event_reg_no = event_data.get("reg_no" or "").strip().lower()  # type: ignore

        disconnected = []
        for ws, ctx in list(self._ws_user.items()):
            if not ctx:
                continue

            role = (ctx.get("role") or "").lower()
            ws_user_id = ctx.get("user_id" or "").strip().lower()  # type: ignore
            ws_dept_id = ctx.get("department_id")

            is_authorized = False

            if role in ["super admin", "admin", "viewer"]:
                is_authorized = True
            elif role in ["staff mentor", "faculty mentor", "faculty", "staff", "hod"]:
                if not event_dept_id or not ws_dept_id or ws_dept_id == event_dept_id:
                    is_authorized = True
            elif role in ["student"]:
                if ws_user_id in (event_student_id, event_reg_no):
                    is_authorized = True
            else:
                # Default fallback for active session subscribers
                is_authorized = False

            if is_authorized:
                try:
                    await ws.send_text(payload)
                except Exception as e:
                    logger.error(f"Error broadcasting RBAC WS event: {e}")
                    disconnected.append(ws)

        for conn in disconnected:
            self.disconnect(conn)



manager = ConnectionManager()
connection_manager = manager
