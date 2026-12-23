import os
import time
import datetime
import asyncio
from typing import Dict, Any, List, Optional, cast
from sqlalchemy.orm import Session

from backend.database import SessionLocal
from backend.models import Student, LeetCodeProfileStats, StudentStatSnapshot
from backend.leetcode_fetcher import fetch_leetcode_profile
from backend.ranking import update_all_rankings_and_badges
from backend.logger import logger

class SyncProgressTracker:
    def __init__(self):
        self.is_running: bool = False
        self.total: int = 0
        self.completed: int = 0
        self.success: int = 0
        self.failed: int = 0
        self.mismatch: int = 0
        self.pending: int = 0
        self.progress_percentage: float = 0.0
        self.start_time: Optional[str] = None
        self.end_time: Optional[str] = None
        self.recent_logs: List[str] = []
        self._lock = asyncio.Lock()
        self.run_id: Optional[str] = None  # Firestore syncRuns/{runId}
        self._fs_client = None             # Lazy Firestore client

    def reset(self, total_students: int, run_id: Optional[str] = None):
        self.is_running = True
        self.total = total_students
        self.completed = 0
        self.success = 0
        self.failed = 0
        self.mismatch = 0
        self.pending = total_students
        self.progress_percentage = 0.0
        self.start_time = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        self.end_time = None
        self.recent_logs = []
        self.run_id = run_id
        self._fs_client = None
        # Write initial syncRuns document
        self._write_firestore_progress(status="running")

    def record_completed(self, is_success: bool, log_msg: str, is_mismatch: bool = False):
        self.completed += 1
        if is_success:
            self.success += 1
        elif is_mismatch:
            self.mismatch += 1
            self.failed += 1  # mismatch counts as failed for total
        else:
            self.failed += 1
        self.pending = max(0, self.total - self.completed)
        self.progress_percentage = round((self.completed / max(1, self.total)) * 100.0, 1)
        
        # Keep last 50 logs in memory
        self.recent_logs.append(log_msg)
        if len(self.recent_logs) > 50:
            self.recent_logs.pop(0)

        # Broadcast progress real-time
        try:
            from backend.websocket_manager import manager
            manager.broadcast_sync({
                "type": "sync_progress",
                "job_id": self.run_id,
                "total": self.total,
                "processed": self.completed,
                "successful": self.success,
                "failed": self.failed,
                "pending": self.pending,
                "progress_percent": self.progress_percentage
            })
        except Exception:
            pass

        # Write real-time progress to Firestore every 5 completions
        if self.completed % 5 == 0 or self.completed == self.total:
            self._write_firestore_progress(status="running")

    def _get_fs_client(self):
        """Lazily initialise Firestore Admin SDK (best-effort)."""
        if self._fs_client is not None:
            return self._fs_client
        try:
            from backend.services.firebase_init import get_firebase_app
            app = get_firebase_app()
            if not app:
                return None
            from firebase_admin import firestore as fs_module
            self._fs_client = fs_module.client()
        except Exception:
            self._fs_client = None
        return self._fs_client

    def _write_firestore_progress(self, status: str = "running"):
        """Write current progress to Firestore syncRuns/{runId} (best-effort, never throws)."""
        if not self.run_id:
            return
        try:
            client = self._get_fs_client()
            if not client:
                return
            client.collection("syncRuns").document(self.run_id).set({
                "runId":       self.run_id,
                "status":      status,
                "total":       self.total,
                "processed":   self.completed,
                "successful":  self.success,
                "failed":      self.failed,
                "mismatch":    self.mismatch,
                "pending":     self.pending,
                "startedAt":   self.start_time,
                "completedAt": self.end_time,
                "updatedAt":   datetime.datetime.now().isoformat()
            })
        except Exception:
            pass  # Never let Firestore failures block the sync

    def finish(self):
        self.is_running = False
        self.end_time = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        self._write_firestore_progress(status="completed")
        try:
            from backend.websocket_manager import manager
            manager.broadcast_sync({
                "type": "SYNC_COMPLETED",
                "job_id": self.run_id
            })
        except Exception:
            pass

    def to_dict(self) -> Dict[str, Any]:
        return {
            "is_running": self.is_running,
            "total": self.total,
            "completed": self.completed,
            "success": self.success,
            "failed": self.failed,
            "mismatch": self.mismatch,
            "pending": self.pending,
            "progress_percentage": self.progress_percentage,
            "start_time": self.start_time,
            "end_time": self.end_time,
            "recent_logs": self.recent_logs[-10:] if self.recent_logs else []
        }

sync_tracker = SyncProgressTracker()

def capture_student_snapshot(student: Student, db: Session, run_id: Optional[str] = None, commit: bool = True) -> Optional[StudentStatSnapshot]:
    """
    Captures a historical snapshot of student stats and computes deltas relative to the latest snapshot.
    Only captures if student.stats exists and has valid total_solved count.
    """
    if not student.stats or student.stats.total_solved is None or student.stats.sync_status != "success":
        return None

    try:
        with db.begin_nested():
            prev = db.query(StudentStatSnapshot).filter(
                StudentStatSnapshot.student_id == student.id
            ).order_by(StudentStatSnapshot.captured_at.desc()).first()

            cur_tot = int(cast(Any, student.stats).total_solved or 0)
            cur_ez  = int(cast(Any, student.stats).easy_solved or 0)
            cur_med = int(cast(Any, student.stats).medium_solved or 0)
            cur_hd  = int(cast(Any, student.stats).hard_solved or 0)
            raw_cur_rat = cast(Any, student.stats).contest_rating
            cur_rat = float(raw_cur_rat) if raw_cur_rat is not None else None

            if prev:
                prev_tot = int(cast(Any, prev).total_solved or 0)
                prev_ez  = int(cast(Any, prev).easy_solved or 0)
                prev_med = int(cast(Any, prev).medium_solved or 0)
                prev_hd  = int(cast(Any, prev).hard_solved or 0)
                raw_prev_rat = cast(Any, prev).contest_rating
                prev_rat = float(raw_prev_rat) if raw_prev_rat is not None else None

                delta_total  = max(0, cur_tot - prev_tot)
                delta_easy   = max(0, cur_ez - prev_ez)
                delta_medium = max(0, cur_med - prev_med)
                delta_hard   = max(0, cur_hd - prev_hd)
                if cur_rat is not None and prev_rat is not None:
                    delta_rating = round(cur_rat - prev_rat, 1)
                else:
                    delta_rating = 0.0
            else:
                delta_total = 0
                delta_easy = 0
                delta_medium = 0
                delta_hard = 0
                delta_rating = 0.0

            snapshot = StudentStatSnapshot(
                student_id=int(cast(Any, student).id),
                total_solved=cast(Any, student.stats).total_solved,
                easy_solved=cast(Any, student.stats).easy_solved,
                medium_solved=cast(Any, student.stats).medium_solved,
                hard_solved=cast(Any, student.stats).hard_solved,
                contest_rating=cur_rat,
                global_rank=getattr(student.stats, "contest_global_ranking", None),
                contest_global_ranking=getattr(student.stats, "contest_global_ranking", None),
                delta_total=delta_total,
                delta_easy=delta_easy,
                delta_medium=delta_medium,
                delta_hard=delta_hard,
                delta_rating=delta_rating,
                captured_at=datetime.datetime.now(datetime.timezone.utc),
                sync_run_id=run_id,
                source="sync",
                is_verified=True
            )
            db.add(snapshot)
            db.flush()

        if commit:
            db.commit()
            db.refresh(snapshot)
        return snapshot
    except Exception as e:
        logger.warning(f"Failed to capture snapshot for student {student.id}: {e}")
        return None

def sync_single_student_db(student_id: int, stats_dict: Dict[str, Any], db: Session, commit: bool = True) -> Student:
    """
    Updates student LeetCode statistics in database with strict identity verification
    and Old Data Fallback rule.
    """
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise ValueError(f"Student with ID {student_id} not found.")

    if not student.stats:
        student.stats = LeetCodeProfileStats(student_id=int(cast(Any, student).id))
        db.add(student.stats)

    st_stats = cast(Any, student.stats)

    # Always record this attempt timestamp
    now_utc = datetime.datetime.now(datetime.timezone.utc)
    st_stats.last_attempt_at = now_utc
    st_stats.retry_count = (st_stats.retry_count or 0)

    # Handle empty/missing username explicitly
    if not student.username or not str(student.username).strip():
        st_stats.status = "PENDING_USERNAME"
        st_stats.sync_status = "pending_username"
        st_stats.validation_status = "pending_username"
        st_stats.total_solved = None
        st_stats.easy_solved = None
        st_stats.medium_solved = None
        st_stats.hard_solved = None
        st_stats.contest_rating = None
        st_stats.error_message = "Awaiting valid LeetCode username assignment"
        st_stats.error_code = "PENDING_USERNAME"
        if commit:
            db.commit()
            db.refresh(student)
        return student

    # 1. Identity Mapping Verification
    fetched_username = stats_dict.get("username")
    expected_username = student.username
    if expected_username and fetched_username and expected_username.strip().lower() != fetched_username.strip().lower():
        err_msg = f"CRITICAL IDENTITY MISMATCH: Fetched username '{fetched_username}' does not match expected student username '{expected_username}' for Reg {student.reg_no}"
        logger.error(err_msg)
        st_stats.sync_status = "mismatch"
        st_stats.validation_status = "identity_mismatch"
        st_stats.status = "MISMATCH"
        st_stats.error_message = err_msg
        st_stats.error_code = "IDENTITY_MISMATCH"
        st_stats.retry_count += 1
        if commit:
            db.commit()
            db.refresh(student)
        return student

    status = stats_dict.get("status")
    is_success = status in ["success", "OK"]

    # 2. Sum Validation Check — auto-reconcile total_solved if ez + med + hd differs (e.g. SQL/Pandas problems or minor API offset)
    tot = stats_dict.get("total_solved")   # May be None for failed/missing fetches
    ez  = stats_dict.get("easy_solved")
    med = stats_dict.get("medium_solved")
    hd  = stats_dict.get("hard_solved")

    if is_success and tot is not None and ez is not None and med is not None and hd is not None:
        tot_int, ez_int, med_int, hd_int = int(tot), int(ez), int(med), int(hd)
        sum_solved = ez_int + med_int + hd_int
        if sum_solved > 0 and tot_int == 0:
            stats_dict["total_solved"] = sum_solved
            tot = sum_solved
        elif tot_int < sum_solved:
            stats_dict["total_solved"] = sum_solved
            tot = sum_solved
        logger.info(f"Reconciled stats for {student.reg_no}: Easy({ez_int}) + Med({med_int}) + Hard({hd_int}) vs Total({stats_dict.get('total_solved')})")

    if is_success:
        contest_status = stats_dict.get("contest_status", "failed")

        # Determine contest fields based on explicit contest_status (§5)
        if contest_status == "failed":
            # PRESERVE verified values. Never overwrite with None on failed contest fetch!
            logger.warning(f"[CONTEST_STALE] {student.reg_no}: Preserving last verified contest rating & rank.")
            new_rating = st_stats.contest_rating
            new_grank = st_stats.contest_global_ranking
            st_stats.contest_sync_status = "failed"
        elif contest_status == "unrated":
            # Never fabricate 1500.0; preserve previously verified non-placeholder values if any
            new_rating = st_stats.contest_rating if (st_stats.contest_rating is not None and st_stats.contest_rating != 1500.0) else None
            new_grank = st_stats.contest_global_ranking
            st_stats.contest_sync_status = "unrated"
        else:  # contest_status == "ok"
            raw_r = stats_dict.get("contest_rating")
            new_rating = round(float(raw_r), 1) if raw_r is not None else None
            if new_rating is not None and new_rating <= 0:
                new_rating = None
            new_grank = stats_dict.get("contest_global_ranking") if (new_rating is not None and stats_dict.get("contest_global_ranking") is not None) else (stats_dict.get("contest_global_rank") if new_rating is not None else None)
            st_stats.contest_sync_status = "ok"

        raw_prank = stats_dict.get("public_profile_ranking")
        new_prank = raw_prank if raw_prank is not None else stats_dict.get("leetcode_global_rank")
        new_act = stats_dict.get("active_days")
        new_streak = stats_dict.get("max_streak")

        is_unchanged = (
            st_stats.total_solved == tot and
            st_stats.easy_solved == ez and
            st_stats.medium_solved == med and
            st_stats.hard_solved == hd and
            st_stats.contest_rating == new_rating and
            st_stats.contest_global_ranking == new_grank and
            st_stats.public_profile_ranking == new_prank and
            st_stats.active_days == new_act and
            st_stats.max_streak == new_streak
        )

        now_utc = datetime.datetime.now(datetime.timezone.utc)

        if isinstance(stats_dict.get("badges"), list):
            from backend.services.badge_sync import sync_student_badges
            sync_student_badges(db, int(cast(Any, student).id), stats_dict["badges"])

        if is_unchanged and st_stats.sync_status == "success":
            st_stats.last_verified_at = now_utc
            st_stats.last_updated = now_utc
            st_stats.fetch_duration = stats_dict.get("fetch_duration")
            if contest_status == "ok":
                st_stats.contest_last_verified_at = now_utc
            # Always sync language + topic stats even on unchanged profile (they may be new)
            from backend.models import LeetCodeActivity, LeetCodeLanguageStats, LeetCodeTopicStats
            _raw_langs = stats_dict.get("languages") or []
            for _l in _raw_langs:
                _ln = _l.get("language_name") or _l.get("language")
                if _ln:
                    _el = db.query(LeetCodeLanguageStats).filter(
                        LeetCodeLanguageStats.student_id == student.id,
                        LeetCodeLanguageStats.language_name == _ln
                    ).first()
                    if not _el:
                        _el = LeetCodeLanguageStats(student_id=student.id, language_name=_ln)
                        db.add(_el)
                    _el.problems_solved = _l.get("problems_solved", 0)
                    _el.fetched_at = now_utc
            _raw_skills = stats_dict.get("skills") or stats_dict.get("dsa_topics") or []
            for _s in _raw_skills:
                _tn = _s.get("topic_name") or _s.get("topic")
                if _tn:
                    _et = db.query(LeetCodeTopicStats).filter(
                        LeetCodeTopicStats.student_id == student.id,
                        LeetCodeTopicStats.topic_name == _tn
                    ).first()
                    if not _et:
                        _et = LeetCodeTopicStats(student_id=student.id, topic_name=_tn)
                        db.add(_et)
                    _et.topic_slug = _s.get("topic_slug", "")
                    _et.problems_solved = _s.get("problems_solved", 0) or _s.get("solved", 0)
                    _et.topic_tier = _s.get("topic_tier") or _s.get("tier", "intermediate")
                    _et.fetched_at = now_utc
            if commit:
                db.commit()
                db.refresh(student)
            return student

        st_stats.total_solved = tot
        st_stats.easy_solved = ez
        st_stats.medium_solved = med
        st_stats.hard_solved = hd
        st_stats.contest_rating = new_rating
        st_stats.contest_global_ranking = new_grank
        st_stats.public_profile_ranking = new_prank
        
        st_stats.active_days = stats_dict.get("active_days")
        st_stats.max_streak = stats_dict.get("max_streak")
        st_stats.recent_accepted = stats_dict.get("recent_accepted") or tot
        if contest_status == "ok":
            st_stats.recent_contest_name = stats_dict.get("recent_contest_name")
            st_stats.recent_contest_score = stats_dict.get("recent_contest_score")
        
        st_stats.status = "verified"
        st_stats.sync_status = "success"
        st_stats.validation_status = "verified"
        st_stats.source = "leetcode_public_profile"
        st_stats.error_message = None
        st_stats.error_code = None
        st_stats.retry_count = 0  # Reset on success
        st_stats.last_successful_sync = now_utc
        st_stats.last_verified_at = now_utc  # Profile-level verified timestamp updated on every profile success
        if contest_status == "ok":
            st_stats.contest_last_verified_at = now_utc
        st_stats.fetch_duration = stats_dict.get("fetch_duration")

        # Process Contest Participations ONLY if contest call succeeded (§5)
        raw_parts = stats_dict.get("contest_participations") or []
        fetched_username = stats_dict.get("username") or student.username
        if contest_status != "failed":
            from backend.models import ContestParticipation
            for p in raw_parts:
                c_name = p.get("contest_name")
                p_type = p.get("participation_type", "UNKNOWN")
                if not c_name:
                    continue

                existing_p = db.query(ContestParticipation).filter(
                    ContestParticipation.student_id == student.id,
                    ContestParticipation.contest_name == c_name,
                    ContestParticipation.participation_type == p_type
                ).first()

                if not existing_p:
                    existing_p = ContestParticipation(
                        student_id=student.id,
                        contest_name=c_name,
                        participation_type=p_type
                    )
                    db.add(existing_p)

                p_obj = cast(Any, existing_p)
                p_obj.contest_date = p.get("contest_date")
                p_obj.registered = p.get("registered", True)
                p_obj.started = p.get("started", True)
                p_obj.submitted = p.get("submitted", True)
                p_obj.problems_solved = p.get("problems_solved", 0)
                p_obj.total_problems = p.get("total_problems", 4)
                p_obj.contest_rank = p.get("contest_rank")
                p_obj.contest_rating_after = p.get("contest_rating_after")
                p_obj.verified_at = now_utc
                p_obj.source = p.get("source", "leetcode_api")
                try:
                    p_obj.source_username = fetched_username
                except AttributeError:
                    pass

        # Sync LeetCodeActivity model ALWAYS on profile success (streak, active days, calendar)
        from backend.models import LeetCodeActivity, LeetCodeContestRatingHistory, LeetCodeLanguageStats, LeetCodeTopicStats
        lc_act = db.query(LeetCodeActivity).filter(LeetCodeActivity.student_id == student.id).first()
        if not lc_act:
            lc_act = LeetCodeActivity(student_id=student.id)
            db.add(lc_act)
        
        streak_val = stats_dict.get("max_streak")
        act_days_val = stats_dict.get("active_days")
        sub_cal_json = stats_dict.get("submission_calendar_json")

        if streak_val is not None:
            lc_act.current_streak = streak_val
            lc_act.longest_streak = max(getattr(lc_act, "longest_streak", 0) or 0, streak_val)
        if act_days_val is not None:
            lc_act.total_active_days = act_days_val
        if sub_cal_json:
            lc_act.submission_calendar_json = sub_cal_json
        lc_act.fetched_at = now_utc

        # Sync LeetCodeLanguageStats
        raw_langs = stats_dict.get("languages") or []
        for l_item in raw_langs:
            l_name = l_item.get("language_name") or l_item.get("language")
            if l_name:
                existing_l = db.query(LeetCodeLanguageStats).filter(
                    LeetCodeLanguageStats.student_id == student.id,
                    LeetCodeLanguageStats.language_name == l_name
                ).first()
                if not existing_l:
                    existing_l = LeetCodeLanguageStats(student_id=student.id, language_name=l_name)
                    db.add(existing_l)
                existing_l.problems_solved = l_item.get("problems_solved", 0)
                existing_l.fetched_at = now_utc

        # Sync LeetCodeTopicStats (DSA Skills)
        raw_skills = stats_dict.get("skills") or stats_dict.get("dsa_topics") or []
        for s_item in raw_skills:
            t_name = s_item.get("topic_name") or s_item.get("topic")
            if t_name:
                existing_t = db.query(LeetCodeTopicStats).filter(
                    LeetCodeTopicStats.student_id == student.id,
                    LeetCodeTopicStats.topic_name == t_name
                ).first()
                if not existing_t:
                    existing_t = LeetCodeTopicStats(student_id=student.id, topic_name=t_name)
                    db.add(existing_t)
                existing_t.topic_slug = s_item.get("topic_slug", "")
                existing_t.problems_solved = s_item.get("problems_solved", 0) or s_item.get("solved", 0)
                existing_t.topic_tier = s_item.get("topic_tier") or s_item.get("tier", "intermediate")
                existing_t.fetched_at = now_utc

        # Sync Recent Accepted Submissions (LeetCodeSubmission)
        raw_recent_subs = stats_dict.get("recent_submissions") or []
        if raw_recent_subs:
            try:
                from backend.services.live_sync_service import upsert_recent_submissions_for_student
                upsert_recent_submissions_for_student(db, student.id, raw_recent_subs)
            except Exception as _sub_err:
                logger.warning(f"[SYNC_ENGINE] Recent submission upsert note for {student.id}: {_sub_err}")

        # Sync LeetCodeContestRatingHistory ONLY if contest call succeeded (§5)
        if contest_status != "failed":
            for p in raw_parts:
                c_name = p.get("contest_name")
                if not c_name:
                    continue
                is_att = (p.get("participation_type") == "OFFICIAL") or p.get("attended", False)
                existing_hist = db.query(LeetCodeContestRatingHistory).filter(
                    LeetCodeContestRatingHistory.student_id == student.id,
                    LeetCodeContestRatingHistory.contest_name == c_name
                ).first()
                if not existing_hist:
                    existing_hist = LeetCodeContestRatingHistory(
                        student_id=student.id,
                        contest_name=c_name,
                        attended=is_att
                    )
                    db.add(existing_hist)
                existing_hist.attended = is_att
                if p.get("contest_date"):
                    try:
                        existing_hist.contest_start_time = datetime.datetime.strptime(p.get("contest_date"), "%Y-%m-%d")
                    except Exception:
                        pass
                if not getattr(existing_hist, "contest_start_time", None):
                    try:
                        from backend.services.canonical_contest_engine import derive_contest_datetime
                        existing_hist.contest_start_time = derive_contest_datetime(c_name)
                    except Exception:
                        pass
                if p.get("contest_rating_after") is not None:
                    existing_hist.rating_after = p.get("contest_rating_after")
                if p.get("contest_rank") is not None:
                    existing_hist.contest_rank = p.get("contest_rank")
                if p.get("problems_solved") is not None:
                    existing_hist.problems_solved = p.get("problems_solved")

    else:
        # Check if student previously had verified stats
        has_prev_verified = bool(st_stats.last_successful_sync and st_stats.total_solved is not None)
        raw_status = stats_dict.get("status", "")
        err_detail = stats_dict.get("error") or stats_dict.get("error_message") or "Sync failed"
        is_404 = (
            raw_status in ("INVALID_USERNAME", "PROFILE NOT FOUND")
            or stats_dict.get("sync_status") in ("invalid_username", "invalid_profile")
            or "not found (404)" in str(err_detail).lower()
            or "matchedUser is null" in str(err_detail).lower()
        )

        if is_404:
            # Confirmed 404: profile deleted/renamed — ALWAYS wipe stats, never preserve fake data
            st_stats.status = "INVALID_USERNAME"
            st_stats.sync_status = "invalid_profile"
            st_stats.validation_status = "invalid_profile"
            st_stats.total_solved = None
            st_stats.easy_solved = None
            st_stats.medium_solved = None
            st_stats.hard_solved = None
            st_stats.contest_rating = None
            st_stats.contest_global_ranking = None
            st_stats.public_profile_ranking = None
            st_stats.error_message = err_detail
            st_stats.error_code = "PROFILE_NOT_FOUND"
        elif has_prev_verified:
            # Network/timeout failure only: Preserve previous verified numbers!
            st_stats.status = "STALE"
            st_stats.sync_status = "stale"
            st_stats.validation_status = "stale"
            st_stats.error_message = f"Refresh failed: {err_detail}"
        else:
            # Genuinely unverified / failed record: Never invent zero!
            st_stats.status = status or "failed"
            st_stats.sync_status = "failed"
            st_stats.validation_status = "failed"
            st_stats.total_solved = None
            st_stats.easy_solved = None
            st_stats.medium_solved = None
            st_stats.hard_solved = None
            st_stats.contest_rating = None
            st_stats.error_message = err_detail

        # Determine error_code from status (only if not already set above for 404)
        if not is_404:
            if "timeout" in str(err_detail).lower():
                st_stats.error_code = "NETWORK_TIMEOUT"
            elif raw_status == "PROFILE NOT FOUND" or "404" in str(err_detail):
                st_stats.error_code = "PROFILE_NOT_FOUND"
            elif raw_status in ("MISSING LINK", "INVALID LINK"):
                st_stats.error_code = raw_status.replace(" ", "_")
            else:
                st_stats.error_code = "FETCH_FAILED"

        st_stats.retry_count = (st_stats.retry_count or 0) + 1
        st_stats.fetch_duration = stats_dict.get("fetch_duration")

    st_stats.last_updated = datetime.datetime.now(datetime.timezone.utc)
    if commit:
        db.commit()
        db.refresh(student)

    # Capture historical snapshot upon successful sync
    if is_success:
        capture_student_snapshot(student, db, run_id=sync_tracker.run_id, commit=commit)

    return student

async def sync_single_student_by_id(student_id: int, timeout: float = 10.0) -> Dict[str, Any]:
    """
    Fetches LeetCode stats for a single student by ID with optimal 10-second timeout constraint.
    If timeout occurs, preserves last known good data and returns timeout status.
    """
    db = SessionLocal()
    try:
        student = db.query(Student).filter(Student.id == student_id).first()
        if not student:
            return {"status": "failed", "error": f"Student ID {student_id} not found."}

        url_or_username = str(student.leetcode_url or student.username or "")
        logger.info(f"[INFO] Syncing single student (Timeout <= 10s): {student.reg_no} ({student.name}) - {url_or_username}")

        try:
            stats_dict = await asyncio.wait_for(
                fetch_leetcode_profile(url_or_username, force_refresh=True, timeout=10.0),
                timeout=timeout
            )
            updated_student = sync_single_student_db(int(cast(Any, student).id), stats_dict, db)
            try:
                from backend.cache import cache
                cache.clear()
            except Exception:
                pass

            # Offload heavy institutional rank recalculation & Firestore sync to background
            # thread so single-student refresh HTTP response completes immediately!
            def _async_post_sync():
                bg_db = SessionLocal()
                try:
                    update_all_rankings_and_badges(bg_db)
                    from backend.assets.sync_firestore import sync_database_to_firestore
                    sync_database_to_firestore()
                except Exception as r_err:
                    logger.warning(f"Background Rankings/Firestore sync note: {r_err}")
                finally:
                    bg_db.close()

            asyncio.create_task(asyncio.to_thread(_async_post_sync))

            # Broadcast live update over websocket if available
            try:
                from backend.websocket_manager import manager
                # Never send false-zero — only send stats if actually verified
                stats_obj = updated_student.stats
                is_verified = stats_obj and stats_obj.sync_status in ("success", "OK")
                await manager.broadcast({
                    "type": "STUDENT_UPDATED",
                    "student_id": updated_student.id,
                    "version": updated_student.version if hasattr(updated_student, 'version') else 0,
                    "changes": {
                        "name": updated_student.name,
                        "reg_no": updated_student.reg_no,
                        "username": updated_student.username,
                        "total_solved": stats_obj.total_solved if (stats_obj and is_verified) else None,
                        "stats": {
                            "sync_status": stats_obj.sync_status if stats_obj else "pending",
                            "status": stats_obj.status if stats_obj else "pending",
                            "total_solved": stats_obj.total_solved if (stats_obj and is_verified) else None,
                            "easy_solved": stats_obj.easy_solved if (stats_obj and is_verified) else None,
                            "medium_solved": stats_obj.medium_solved if (stats_obj and is_verified) else None,
                            "hard_solved": stats_obj.hard_solved if (stats_obj and is_verified) else None,
                            "contest_rating": stats_obj.contest_rating if (stats_obj and is_verified) else None,
                            "contest_global_ranking": stats_obj.contest_global_ranking if (stats_obj and is_verified) else None,
                            "public_profile_ranking": stats_obj.public_profile_ranking if (stats_obj and is_verified) else None,
                            "last_verified_at": stats_obj.last_verified_at.isoformat() if (stats_obj and is_verified and stats_obj.last_verified_at) else None
                        }
                    }
                })
            except Exception:
                pass

            last_ver = updated_student.stats.last_verified_at if updated_student.stats else None
            return {
                "status": "success" if updated_student.stats and updated_student.stats.sync_status == "success" else "failed",
                "student_id": updated_student.id,
                "reg_no": updated_student.reg_no,
                "name": updated_student.name,
                "username": updated_student.username,
                "last_verified_at": last_ver.isoformat() if last_ver else None,
                "stats": stats_dict
            }
        except asyncio.TimeoutError:
            err_msg = f"Refresh timed out for {student.name} (> 30s limit). Showing last verified data."
            logger.warning(err_msg)
            st = student.stats
            last_ver = st.last_verified_at if (st and st.last_verified_at) else None
            # Preserve previously verified stats — never invent zeros
            is_prev_verified = st and st.sync_status in ("success", "OK") and st.last_verified_at is not None
            return {
                "status": "timeout",
                "message": f"Refresh timed out. Last verified data: {last_ver.isoformat() if last_ver else 'Never'}",
                "student_id": student.id,
                "name": student.name,
                "last_verified_at": last_ver.isoformat() if last_ver else None,
                "stats": {
                    "total_solved":   (st.total_solved   if is_prev_verified else None),
                    "easy_solved":    (st.easy_solved    if is_prev_verified else None),
                    "medium_solved":  (st.medium_solved  if is_prev_verified else None),
                    "hard_solved":    (st.hard_solved    if is_prev_verified else None),
                    "contest_rating": (st.contest_rating if is_prev_verified else None),
                    "status": "TIMEOUT",
                    "sync_status": "timeout"
                }
            }
    finally:
        db.close()

async def run_batch_sync(limit: Optional[int] = None, max_workers: int = 15, per_worker_delay: float = 0.0, pre_run_id: Optional[str] = None) -> Dict[str, Any]:
    """
    Executes extremely fast controlled queue sync for active students.
    Respects SYNC_LIMIT and LEETCODE_SYNC_CONCURRENCY env variables.
    """
    env_limit = os.environ.get("SYNC_LIMIT")
    if limit is None and env_limit:
        try:
            limit = int(env_limit)
        except ValueError:
            pass

    env_workers = os.environ.get("LEETCODE_SYNC_CONCURRENCY")
    if env_workers:
        try:
            max_workers = int(env_workers)
        except ValueError:
            pass

    # Ensure schema migrations are up to date before querying
    try:
        from backend.migrate_db import run_db_migrations
        from backend.database import run_migrations
        run_db_migrations()
        run_migrations()
    except Exception as _mig_err:
        logger.warning(f"[SYNC_ENGINE] Pre-flight schema migration check note: {_mig_err}")

    # Fetch active student metadata upfront with short-lived session
    with SessionLocal() as init_db:
        query = init_db.query(
            Student.id,
            Student.reg_no,
            Student.username,
            Student.leetcode_url
        ).filter((Student.is_active == True) | (Student.is_active.is_(None)))
        student_rows = query.order_by(Student.id.asc()).all()

    if limit and limit > 0:
        student_rows = student_rows[:limit]

    total_count = len(student_rows)
    # Use pre_run_id if provided (so Firestore document matches what frontend subscribed to)
    run_id = pre_run_id or f"sync_{datetime.datetime.now().strftime('%Y%m%d_%H%M%S')}"
    sync_tracker.reset(total_count, run_id=run_id)

    logger.info(f"[INFO] Starting batch LeetCode sync for {total_count} students (Concurrency: {max_workers}, RunID: {run_id})...")
    sync_tracker.recent_logs.append(f"[INFO] Starting sync for {total_count} students, RunID: {run_id}...")

    queue = asyncio.Queue()
    for row in student_rows:
        queue.put_nowait({
            "id": row[0],
            "reg_no": row[1],
            "username": row[2],
            "leetcode_url": row[3]
        })

    async def worker(worker_id: int):
        while not queue.empty():
            try:
                item = queue.get_nowait()
            except asyncio.QueueEmpty:
                break

            student_id = item["id"]
            reg_no = item["reg_no"]
            username = item["username"]
            leetcode_url = item["leetcode_url"]

            max_retries = 3
            base_delay = 0.1

            for attempt in range(1, max_retries + 1):
                url_or_username = str(leetcode_url or username or "")
                logger.info(f"[INFO] Fetching Reg: {reg_no} | Username: {username or url_or_username} (Attempt {attempt}/{max_retries})")

                # Perform network fetch WITHOUT holding any database session open!
                # This prevents Postgres connection pool starvation and SSL timeout drops.
                stats = await fetch_leetcode_profile(url_or_username, force_refresh=True)
                is_ok = stats.get("status") in ["success", "OK"]
                is_mismatch = stats.get("status") == "MISMATCH"

                # Dedicated short-lived session strictly for persisting results
                w_db = SessionLocal()
                try:
                    updated_st = sync_single_student_db(student_id, stats, w_db, commit=False)

                    if is_ok:
                        w_db.commit() # Commit the successful sync
                        w_db.refresh(updated_st)
                        
                        log_msg = f"[INFO] Success - {username or reg_no} (Solved: {stats.get('total_solved')}, Time: {stats.get('fetch_duration')}s)"
                        logger.info(log_msg)
                        sync_tracker.record_completed(True, log_msg, is_mismatch=False)
                        
                        try:
                            from backend.websocket_manager import manager
                            stats_obj = updated_st.stats
                            asyncio.create_task(manager.broadcast({
                                "type": "STUDENT_UPDATED",
                                "student_id": updated_st.id,
                                "version": updated_st.version if hasattr(updated_st, 'version') else 0,
                                "changes": {
                                    "name": updated_st.name,
                                    "stats": {
                                        "sync_status": stats_obj.sync_status if stats_obj else "pending",
                                        "total_solved": stats_obj.total_solved
                                    }
                                }
                            }))
                        except Exception:
                            pass
                        
                        break # Exit retry loop on success
                    else:
                        err_detail = stats.get("error") or stats.get("error_message") or "Unknown error"
                        
                        try:
                            from backend.websocket_manager import manager
                            asyncio.create_task(manager.broadcast({
                                "type": "STUDENT_UPDATED",
                                "student_id": student_id,
                                "changes": {
                                    "stats": {
                                        "sync_status": "retrying" if attempt < max_retries else "failed"
                                    }
                                }
                            }))
                        except Exception:
                            pass
                            
                        if attempt < max_retries:
                            delay = base_delay * (2 ** (attempt - 1))
                            log_msg = f"[WARN] Failed - {username or reg_no} ({err_detail}). Retrying in {delay}s..."
                            logger.warning(log_msg)
                            await asyncio.sleep(delay)
                        else:
                            log_msg = f"[ERROR] Permanently Failed - {username or reg_no} after {max_retries} attempts ({err_detail})"
                            logger.error(log_msg)
                            try:
                                w_db.commit() # Commit the failed status
                            except Exception:
                                w_db.rollback()
                            sync_tracker.record_completed(False, log_msg, is_mismatch=is_mismatch)

                except Exception as ex:
                    try:
                        w_db.rollback()
                    except Exception:
                        pass
                    if attempt < max_retries:
                        delay = base_delay * (2 ** (attempt - 1))
                        logger.error(f"[ERROR] Worker error for student {student_id}: {ex}. Retrying in {delay}s...")
                        await asyncio.sleep(delay)
                    else:
                        log_msg = f"[ERROR] Worker permanently failed for student {student_id}: {ex}"
                        logger.error(log_msg)
                        sync_tracker.record_completed(False, log_msg)
                finally:
                    w_db.close()
            
            queue.task_done()
            await asyncio.sleep(per_worker_delay)

    workers = [asyncio.create_task(worker(i)) for i in range(max_workers)]
    await asyncio.gather(*workers)

    # Dispose connection pool to clear any stale/closed sockets from the long run
    try:
        from backend.database import engine
        engine.dispose()
    except Exception:
        pass

    # Recalculate college & department rankings after batch complete using a fresh connection
    logger.info("[INFO] Recalculating rankings and badges...")
    for rank_attempt in range(1, 4):
        try:
            with SessionLocal() as rank_db:
                update_all_rankings_and_badges(rank_db)
            break
        except Exception as _rank_err:
            logger.warning(f"Rankings recalculation attempt {rank_attempt}/3 note: {_rank_err}")
            if rank_attempt == 3:
                logger.error(f"Failed to update rankings after 3 attempts: {_rank_err}")
            else:
                await asyncio.sleep(2)

    # Sync 100% updated data directly to Cloud Firestore & trigger WebSocket update
    try:
        from backend.assets.sync_firestore import sync_database_to_firestore
        sync_database_to_firestore()
    except Exception as _fs_err:
        logger.warning(f"Firestore sync note: {_fs_err}")

    try:
        from backend.websocket_manager import manager
        asyncio.create_task(manager.broadcast({"type": "LEADERBOARD_UPDATED", "timestamp": time.time()}))
    except Exception as _ws_err:
        logger.warning(f"WebSocket broadcast note: {_ws_err}")

    sync_tracker.finish()
    summary_log = f"[INFO] Sync completed! Total: {sync_tracker.total}, Success: {sync_tracker.success}, Failed: {sync_tracker.failed}"
    logger.info(summary_log)
    sync_tracker.recent_logs.append(summary_log)

    result = sync_tracker.to_dict()
    result["runId"] = run_id
    return result


async def run_full_sync(db: Optional[Session] = None, limit: Optional[int] = None, max_workers: int = 15) -> Dict[str, Any]:
    """
    Executes a full pipeline LeetCode sync across all active students.
    Exported entry point for GitHub Actions workflows (weekly_sync.yml), CLI scripts, and background workers.
    """
    return await run_batch_sync(limit=limit, max_workers=max_workers)

