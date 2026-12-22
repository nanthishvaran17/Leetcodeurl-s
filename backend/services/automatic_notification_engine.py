"""
automatic_notification_engine.py — Fully Automatic LeetCode Notification & Intelligence System

Features:
1. Daily Faculty Performance Analysis (10:00 AM IST):
   - Dynamic assigned student lookup (no hardcoded counts).
   - Real-time performance metric calculation (active, inactive, solved, milestones).
   - Automatic multi-channel dispatch (DB, WebSocket, FCM Push, Email).
   - Event deduplication (1 notification per faculty per calendar day).
2. Daily HOD Department Digest (10:05 AM IST):
   - Department-wide student statistics and faculty group tracking.
3. Daily Principal Executive Digest (10:10 AM IST):
   - College-wide performance trends and executive summaries.
4. Sunday Contest Automation Digests (Post-Finalization 9:40 AM IST):
   - Dynamic calculations of assigned, participated, absent (assigned - participated), completed, and follow-up.
   - Role-scoped delivery (Faculty -> assigned students, HOD -> department, Principal -> college).
5. Student Milestone & Inactivity Detection:
   - Configurable milestone rules (50, 100, 200, 300, 500, etc.) with strict single-trigger deduplication.
   - Verified inactivity detection with deduplicated weekly/daily alerts.
6. Admin System & Automation Failures:
   - Real-time alerts for system maintenance, scheduler errors, or delivery issues.
"""

import os
import json
import datetime
from typing import Dict, Any, List, Optional, cast
from sqlalchemy.orm import Session
from sqlalchemy import func, or_, and_

from backend.time_utils import ensure_utc
from backend.models import (
    User, Student, Department, FacultyStudentAssignment, HODDepartmentAllocation,
    LeetCodeProfileStats, WeeklySession, WeeklyPublicResult,
    ContestParticipationRecord, NotificationRecord, StudentStatSnapshot
)
from backend.services.notification_service import NotificationService
from backend.services.authorization_service import (
    _STAFF_ROLES,
    get_hod_authorized_department_ids,
    is_hod_only_role,
)
from backend.constants import get_test_student_exclusion_clauses, is_production_department
from backend.time_utils import IST
from backend.logger import logger

# Configurable Milestones
MILESTONE_THRESHOLDS = [50, 100, 150, 200, 250, 300, 400, 500, 750, 1000]

def _today_ist_str() -> str:
    """Returns current date string in YYYY-MM-DD under Asia/Kolkata timezone."""
    return datetime.datetime.now(tz=IST).strftime("%Y-%m-%d")


class AutomaticNotificationEngine:

    @staticmethod
    def _compute_daily_cohort_metrics(db: Session, students: List[Student]) -> Dict[str, Any]:
        """
        Shared daily Yesterday-vs-Today analytics helper across Faculty, HOD, Principal, and Admin.
        Computes real 0-24h vs 24-48h solved increases, active solvers, cumulative totals, milestones, and follow-ups.
        """
        student_ids = [s.id for s in students]
        now_utc = datetime.datetime.now(datetime.timezone.utc)
        cutoff_24h = now_utc - datetime.timedelta(hours=24)
        cutoff_48h = now_utc - datetime.timedelta(hours=48)
        cutoff_3d = now_utc - datetime.timedelta(days=3)
        cutoff_4d = now_utc - datetime.timedelta(days=4)

        active_today = db.query(LeetCodeProfileStats).filter(
            LeetCodeProfileStats.student_id.in_(student_ids),
            LeetCodeProfileStats.last_updated >= cutoff_24h
        ).count()
        active_yesterday = db.query(LeetCodeProfileStats).filter(
            LeetCodeProfileStats.student_id.in_(student_ids),
            LeetCodeProfileStats.last_updated >= cutoff_48h,
            LeetCodeProfileStats.last_updated < cutoff_24h
        ).count()
        diff_active = active_today - active_yesterday

        attention_today = db.query(LeetCodeProfileStats).filter(
            LeetCodeProfileStats.student_id.in_(student_ids),
            or_(
                LeetCodeProfileStats.last_updated < cutoff_3d,
                LeetCodeProfileStats.total_solved == 0,
                LeetCodeProfileStats.last_updated.is_(None)
            )
        ).count()
        attention_yesterday = db.query(LeetCodeProfileStats).filter(
            LeetCodeProfileStats.student_id.in_(student_ids),
            or_(
                LeetCodeProfileStats.last_updated < cutoff_4d,
                LeetCodeProfileStats.total_solved == 0,
                LeetCodeProfileStats.last_updated.is_(None)
            )
        ).count()
        diff_attention = attention_today - attention_yesterday

        # Per-student net delta today (0-24h) and yesterday (24-48h)
        today_rows = (
            db.query(
                StudentStatSnapshot.student_id,
                func.coalesce(func.sum(StudentStatSnapshot.delta_total), 0),
            )
            .filter(
                StudentStatSnapshot.student_id.in_(student_ids),
                StudentStatSnapshot.captured_at >= cutoff_24h,
            )
            .group_by(StudentStatSnapshot.student_id)
            .all()
        )
        today_delta_map = {int(sid): max(0, int(d or 0)) for sid, d in today_rows}

        yest_rows = (
            db.query(
                StudentStatSnapshot.student_id,
                func.coalesce(func.sum(StudentStatSnapshot.delta_total), 0),
            )
            .filter(
                StudentStatSnapshot.student_id.in_(student_ids),
                StudentStatSnapshot.captured_at >= cutoff_48h,
                StudentStatSnapshot.captured_at < cutoff_24h,
            )
            .group_by(StudentStatSnapshot.student_id)
            .all()
        )
        yest_delta_map = {int(sid): max(0, int(d or 0)) for sid, d in yest_rows}

        new_problems = sum(today_delta_map.values())
        problems_yesterday = sum(yest_delta_map.values())
        diff_problems = new_problems - problems_yesterday

        solvers_today = sum(1 for v in today_delta_map.values() if v > 0)
        solvers_yesterday = sum(1 for v in yest_delta_map.values() if v > 0)
        diff_solvers = solvers_today - solvers_yesterday

        total_solved_now = sum(int((s.stats.total_solved or 0)) for s in students if s.stats)
        total_solved_yesterday = max(0, total_solved_now - new_problems)

        attention_students = db.query(Student).outerjoin(
            LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id
        ).filter(
            Student.id.in_(student_ids),
            or_(
                LeetCodeProfileStats.id.is_(None),
                LeetCodeProfileStats.last_updated < cutoff_3d,
                LeetCodeProfileStats.total_solved == 0,
                LeetCodeProfileStats.last_updated.is_(None),
            )
        ).order_by(Student.reg_no.asc()).all()

        # 7-day rolling delta map for weekly momentum & top weekly improvers
        cutoff_7d = now_utc - datetime.timedelta(days=7)
        week_rows = (
            db.query(
                StudentStatSnapshot.student_id,
                func.coalesce(func.sum(StudentStatSnapshot.delta_total), 0),
            )
            .filter(
                StudentStatSnapshot.student_id.in_(student_ids),
                StudentStatSnapshot.captured_at >= cutoff_7d,
            )
            .group_by(StudentStatSnapshot.student_id)
            .all()
        )
        weekly_delta_map = {int(sid): max(0, int(d or 0)) for sid, d in week_rows}
        weekly_problems = sum(weekly_delta_map.values())
        weekly_solvers = sum(1 for v in weekly_delta_map.values() if v > 0)

        new_milestones = 0
        improver_pairs = []
        weekly_improver_pairs = []
        easy_total = 0
        medium_total = 0
        hard_total = 0
        completed_100_count = 0
        below_target_students: List[Dict[str, Any]] = []
        leader_rows: List[Dict[str, Any]] = []
        rated_values: List[float] = []
        max_streak_leader: Optional[Dict[str, Any]] = None
        sync_issue_students: List[Dict[str, Any]] = []

        for s in students:
            st = s.stats
            cur_total = int((st.total_solved or 0)) if st else 0
            cur_easy = int((st.easy_solved or 0)) if st else 0
            cur_med = int((st.medium_solved or 0)) if st else 0
            cur_hard = int((st.hard_solved or 0)) if st else 0
            easy_total += cur_easy
            medium_total += cur_med
            hard_total += cur_hard

            if cur_total >= 100:
                completed_100_count += 1
            else:
                below_target_students.append({
                    "name": s.name,
                    "reg_no": s.reg_no or s.username or "N/A",
                    "solved": cur_total,
                    "remaining": max(0, 100 - cur_total),
                })

            rating_val = float(st.contest_rating) if (st and st.contest_rating is not None and float(st.contest_rating) > 0) else None
            if rating_val is not None:
                rated_values.append(rating_val)

            streak_val = int(st.max_streak or 0) if st else 0
            if streak_val > 0 and (max_streak_leader is None or streak_val > max_streak_leader["max_streak"]):
                max_streak_leader = {
                    "name": s.name,
                    "reg_no": s.reg_no or s.username or "N/A",
                    "max_streak": streak_val,
                }

            leader_rows.append({
                "name": s.name,
                "reg_no": s.reg_no or s.username or "N/A",
                "solved": cur_total,
                "rating": round(rating_val) if rating_val is not None else None,
                "max_streak": streak_val,
            })

            st_status = (getattr(st, "status", None) or "").strip().upper() if st else "PENDING"
            if not st or st_status in ("MISSING LINK", "INVALID LINK", "PROFILE NOT FOUND"):
                sync_issue_students.append({
                    "name": s.name,
                    "reg_no": s.reg_no or s.username or "N/A",
                    "status": st_status if st else "NO STATS",
                })

            delta_24h = today_delta_map.get(s.id, 0)
            if delta_24h > 0:
                improver_pairs.append((delta_24h, s.name, s.reg_no))
                prev_total = max(0, cur_total - delta_24h)
                for m_thresh in MILESTONE_THRESHOLDS:
                    if prev_total < m_thresh <= cur_total:
                        new_milestones += 1
                        break

            delta_7d = weekly_delta_map.get(s.id, 0)
            if delta_7d > 0:
                weekly_improver_pairs.append((delta_7d, s.name, s.reg_no))

        improver_pairs.sort(key=lambda x: (-x[0], x[2] or ""))
        weekly_improver_pairs.sort(key=lambda x: (-x[0], x[2] or ""))
        top_improvers_str = ", ".join(f"{name} (+{d})" for d, name, _ in improver_pairs[:3]) if improver_pairs else "None today"
        top_weekly_improvers_str = ", ".join(f"{name} (+{d})" for d, name, _ in weekly_improver_pairs[:3]) if weekly_improver_pairs else "None in last 7d"

        total_count = max(1, len(students))
        avg_solved = round(total_solved_now / total_count, 1)
        completed_100_pct = round((completed_100_count / total_count) * 100, 1)
        below_target_students.sort(key=lambda x: (-x["solved"], x["reg_no"]))
        leader_rows.sort(key=lambda x: (-x["solved"], -(x["rating"] or 0), x["reg_no"]))
        avg_contest_rating = round(sum(rated_values) / len(rated_values)) if rated_values else None

        # Latest Weekly Contest standing for this exact cohort
        latest_contest: Optional[Dict[str, Any]] = None
        latest_session = db.query(WeeklySession).order_by(WeeklySession.id.desc()).first()
        if latest_session:
            sess_results = (
                db.query(WeeklyPublicResult)
                .filter(
                    WeeklyPublicResult.session_id == latest_session.id,
                    WeeklyPublicResult.student_id.in_(student_ids),
                )
                .all()
            )
            classified = AutomaticNotificationEngine._classify_contest_students(students, sess_results)
            attended_cnt = len(classified["participated_students"])
            official_cnt = classified["official_count"]
            virtual_cnt = classified["virtual_count"]
            absent_cnt = len(classified["absent_students"])
            att_pct = round((attended_cnt / total_count) * 100, 1)

            res_by_sid = {r.student_id: r for r in sess_results}
            total_q_solved = 0
            best_scorer: Optional[tuple[int, int, str]] = None
            for s in classified["participated_students"]:
                wr = res_by_sid.get(s.id)
                raw_qs = getattr(wr, "total_contest_solved", None) if wr else None
                if raw_qs is None and wr is not None:
                    raw_qs = getattr(wr, "total_solved", 0)
                qs = int(raw_qs or 0)
                rk = int(getattr(wr, "contest_rank", 0) or 0) if wr else 0
                total_q_solved += qs
                rank_sort = rk if rk > 0 else 9999999
                if best_scorer is None or (qs > best_scorer[0]) or (qs == best_scorer[0] and rank_sort < best_scorer[1]):
                    best_scorer = (qs, rank_sort, s.name)

            avg_q_solved = round(total_q_solved / attended_cnt, 1) if attended_cnt > 0 else 0.0
            top_scorer_str = "None"
            if best_scorer and best_scorer[0] > 0:
                rk_part = f", Rank {best_scorer[1]:,}" if best_scorer[1] < 9999999 else ""
                top_scorer_str = f"{best_scorer[2]} ({best_scorer[0]}/4{rk_part})"

            absent_preview = ", ".join(
                f"{s.name} ({s.reg_no or s.username or 'N/A'})"
                for s in classified["absent_students"][:5]
            )
            if absent_cnt > 5:
                absent_preview += f" +{absent_cnt - 5} more"

            latest_contest = {
                "contest_name": latest_session.contest_name or f"Session #{latest_session.id}",
                "attended": attended_cnt,
                "official": official_cnt,
                "virtual": virtual_cnt,
                "absent": absent_cnt,
                "participation_pct": att_pct,
                "total_q_solved": total_q_solved,
                "avg_q_solved": avg_q_solved,
                "top_scorer_str": top_scorer_str,
                "absent_preview": absent_preview or "None (100% Attended!)",
            }

        return {
            "total_students": len(students),
            "active_today": active_today,
            "active_yesterday": active_yesterday,
            "diff_active": diff_active,
            "solvers_today": solvers_today,
            "solvers_yesterday": solvers_yesterday,
            "diff_solvers": diff_solvers,
            "attention_today": attention_today,
            "attention_yesterday": attention_yesterday,
            "diff_attention": diff_attention,
            "new_problems": new_problems,
            "problems_yesterday": problems_yesterday,
            "diff_problems": diff_problems,
            "weekly_problems": weekly_problems,
            "weekly_solvers": weekly_solvers,
            "total_solved_now": total_solved_now,
            "total_solved_yesterday": total_solved_yesterday,
            "avg_solved": avg_solved,
            "easy_total": easy_total,
            "medium_total": medium_total,
            "hard_total": hard_total,
            "completed_100_count": completed_100_count,
            "completed_100_pct": completed_100_pct,
            "below_target_count": len(below_target_students),
            "below_target_students": below_target_students,
            "top_leaders": leader_rows[:3],
            "rated_count": len(rated_values),
            "avg_contest_rating": avg_contest_rating,
            "max_streak_leader": max_streak_leader,
            "sync_issue_students": sync_issue_students,
            "new_milestones": new_milestones,
            "top_improvers_str": top_improvers_str,
            "top_weekly_improvers_str": top_weekly_improvers_str,
            "attention_students": attention_students,
            "today_delta_map": today_delta_map,
            "latest_contest": latest_contest,
        }

    @staticmethod
    def _build_deep_daily_body(
        m: Dict[str, Any],
        recipient_greeting: Optional[str],
        scope_label: str,
        students_label: str,
        footer_cta: str,
        dept_breakdown: Optional[str] = None,
    ) -> str:
        """Build a richly structured, deep Yesterday-vs-Today & 7-day daily summary."""
        fmt_diff = AutomaticNotificationEngine._fmt_diff
        total_n = m["total_students"]
        active_pct = round((m["active_today"] / max(1, total_n)) * 100, 1)

        rating_line = (
            f"{m['rated_count']}/{total_n} Rated (Avg {m['avg_contest_rating']})"
            if m.get("avg_contest_rating") is not None
            else f"0/{total_n} Rated yet"
        )
        streak_part = (
            f" | Max Streak: {m['max_streak_leader']['name']} ({m['max_streak_leader']['max_streak']}d)"
            if m.get("max_streak_leader")
            else ""
        )

        lines: List[str] = []
        if recipient_greeting:
            lines.append(recipient_greeting)
            lines.append("")

        lines.extend([
            f"COHORT OVERVIEW ({total_n} {students_label})",
            f"• Cumulative Solved (Yest -> Today): {m['total_solved_yesterday']:,} -> {m['total_solved_now']:,} (+{m['new_problems']} today) | Avg {m['avg_solved']}/student",
            f"• Difficulty Mix: Easy {m['easy_total']:,} | Medium {m['medium_total']:,} | Hard {m['hard_total']:,}",
            f"• 100-Solved Target: {m['completed_100_count']}/{total_n} Achieved ({m['completed_100_pct']}%) | {m['below_target_count']} In Progress",
            f"• Contest Standing: {rating_line}{streak_part}",
            "",
            f"DAILY & 7-DAY MOMENTUM ({scope_label})",
            f"• Net Solved (24h): +{m['new_problems']} (Yesterday: +{m['problems_yesterday']} | {fmt_diff(m['diff_problems'])})",
            f"• Active Solvers (24h Solved >0): {m['solvers_today']}/{total_n} (Yesterday: {m['solvers_yesterday']} | {fmt_diff(m['diff_solvers'])})",
            f"• Rolling 7-Day Momentum: +{m['weekly_problems']:,} solved across {m['weekly_solvers']}/{total_n} active solvers",
            f"• Synced Profiles (24h): {m['active_today']}/{total_n} ({active_pct}%) | Inactive 3d+: {m['attention_today']} ({fmt_diff(m['diff_attention'])}) | Milestones (24h): {m['new_milestones']}",
            f"• Top 24h Improvers: {m['top_improvers_str']}",
            f"• Top 7d Improvers: {m['top_weekly_improvers_str']}",
        ])

        if dept_breakdown:
            lines.append(f"• Dept Net Increases (24h): {dept_breakdown}")

        lc = m.get("latest_contest")
        if lc:
            lines.extend([
                "",
                f"LATEST CONTEST ({lc['contest_name']})",
                f"• Attendance: {lc['attended']}/{total_n} ({lc['participation_pct']}%) — Official: {lc['official']} | Virtual: {lc['virtual']} | Absent: {lc['absent']}",
                f"• Contest Output: {lc['total_q_solved']} Q solved (Avg {lc['avg_q_solved']}/attendee) | Top Scorer: {lc['top_scorer_str']}",
            ])
            if lc["absent"] > 0:
                lines.append(f"• Contest Absentees ({lc['absent']}): {lc['absent_preview']}")

        leaders = m.get("top_leaders") or []
        if leaders:
            lines.extend(["", "TOP PORTFOLIO LEADERS"])
            for idx, ldr in enumerate(leaders, 1):
                rt = f" | Rating {ldr['rating']}" if ldr.get("rating") else ""
                sk = f" | Streak {ldr['max_streak']}d" if ldr.get("max_streak") else ""
                lines.append(f"• #{idx} {ldr['name']} ({ldr['reg_no']}) — {ldr['solved']} solved{rt}{sk}")

        below_list = m.get("below_target_students") or []
        att_list = m.get("attention_students") or []
        issue_list = m.get("sync_issue_students") or []

        lines.extend(["", f"ACTION & FOLLOW-UP ({len(att_list)} Inactive · {len(below_list)} Below 100 Target · {len(issue_list)} Sync Issues)"])
        if below_list:
            below_preview = ", ".join(
                f"{st['name']} ({st['solved']}/100, -{st['remaining']})"
                for st in below_list[:4]
            )
            if len(below_list) > 4:
                below_preview += f" +{len(below_list) - 4} more"
            lines.append(f"• Closest to 100 Target: {below_preview}")

        if att_list:
            att_preview = ", ".join(
                f"{s.name} ({s.reg_no or s.username or 'N/A'})"
                for s in att_list[:5]
            )
            if len(att_list) > 5:
                att_preview += f" +{len(att_list) - 5} more"
            lines.append(f"• Inactive 3d+ / Zero Solved: {att_preview}")
        else:
            lines.append("• Inactive 3d+ / Zero Solved: None (100% Active Sync!)")

        if issue_list:
            iss_preview = ", ".join(f"{it['name']} [{it['status']}]" for it in issue_list[:4])
            if len(issue_list) > 4:
                iss_preview += f" +{len(issue_list) - 4} more"
            lines.append(f"• Profile Link Issues: {iss_preview}")

        lines.extend(["", footer_cta])
        return "\n".join(lines)

    @staticmethod
    def _fmt_diff(val: int) -> str:
        return f"+{val}" if val > 0 else str(val)

    @staticmethod
    def _is_faculty_staff_role(role: Optional[str]) -> bool:
        r = (role or "").strip().lower()
        if not r or r == "student" or is_hod_only_role(r):
            return False
        if r == "principal" or "admin" in r or r in ("management", "director", "executive"):
            return False
        if r in _STAFF_ROLES:
            return True
        return any(tok in r for tok in ("faculty", "staff", "mentor", "professor", "instructor", "tutor", "proctor", "advisor", "coordinator", "stc", "plc"))

    @staticmethod
    def _classify_users_for_rbac_notifications(db: Session) -> Dict[str, List[User]]:
        """Partition active staff users into mutually exclusive RBAC buckets: faculty, hod, leadership."""
        users = db.query(User).filter(or_(User.is_active == True, User.is_active.is_(None))).all()
        faculty_users: List[User] = []
        hod_users: List[User] = []
        leadership_users: List[User] = []
        for u in users:
            r = (getattr(u, "role", None) or "").strip().lower()
            if not r or r == "student" or r in ("viewer", "deleted_staff"):
                continue
            if "admin" in r or r in ("principal", "management", "director", "executive"):
                leadership_users.append(u)
            elif is_hod_only_role(r):
                hod_users.append(u)
            elif AutomaticNotificationEngine._is_faculty_staff_role(r):
                faculty_users.append(u)
        return {
            "faculty": faculty_users,
            "hod": hod_users,
            "leadership": leadership_users,
        }

    @staticmethod
    def _get_active_allocated_mentees(db: Session, faculty_id: int) -> List[Student]:
        """Return active students currently allocated to this faculty member via active FacultyStudentAssignment."""
        return (
            db.query(Student)
            .join(FacultyStudentAssignment, Student.id == FacultyStudentAssignment.student_id)
            .filter(
                FacultyStudentAssignment.faculty_id == faculty_id,
                or_(FacultyStudentAssignment.is_active == True, FacultyStudentAssignment.is_active.is_(None)),
                or_(Student.is_active == True, Student.is_active.is_(None)),
                *get_test_student_exclusion_clauses(Student),
            )
            .order_by(Student.reg_no.asc())
            .all()
        )

    @staticmethod
    def _get_active_mentors_for_student(db: Session, student_id: int) -> List[User]:
        """Return active faculty users currently assigned to mentor this student."""
        assignments = (
            db.query(FacultyStudentAssignment)
            .filter(
                FacultyStudentAssignment.student_id == student_id,
                or_(FacultyStudentAssignment.is_active == True, FacultyStudentAssignment.is_active.is_(None)),
            )
            .all()
        )
        fac_ids = sorted({int(a.faculty_id) for a in assignments if a.faculty_id})
        if not fac_ids:
            return []
        return db.query(User).filter(User.id.in_(fac_ids), User.is_active == True).all()

    @staticmethod
    def _get_hod_authorized_students(db: Session, hod: User) -> tuple[List[int], List[Student]]:
        """Resolve all authorized department IDs (including HODDepartmentAllocation) and active students."""
        dept_ids = get_hod_authorized_department_ids(db, hod)
        if not dept_ids:
            return [], []
        students = (
            db.query(Student)
            .filter(
                Student.department_id.in_(dept_ids),
                or_(Student.is_active == True, Student.is_active.is_(None)),
                *get_test_student_exclusion_clauses(Student),
            )
            .order_by(Student.reg_no.asc())
            .all()
        )
        return dept_ids, students

    @staticmethod
    def _get_production_active_students(db: Session) -> List[Student]:
        """Return all active production-department students (excluding synthetic test records)."""
        prod_depts = [
            d.id for d in db.query(Department).all()
            if is_production_department(str(d.code or ""), str(d.name or ""))
        ]
        q = db.query(Student).filter(
            or_(Student.is_active == True, Student.is_active.is_(None)),
            *get_test_student_exclusion_clauses(Student),
        )
        if prod_depts:
            q = q.filter(or_(Student.department_id.in_(prod_depts), Student.department_id.is_(None)))
        return q.order_by(Student.reg_no.asc()).all()

    @staticmethod
    def run_daily_faculty_performance_job(db: Session) -> Dict[str, Any]:
        """
        Runs automatically every day at 10:00 AM Asia/Kolkata IST.
        Dynamically calculates Yesterday vs Today student performance for each Faculty user.
        """
        today_str = _today_ist_str()
        logger.info(f"[AUTO_NOTIF] Starting Daily 10:00 AM IST Faculty Performance Analysis for {today_str}...")

        buckets = AutomaticNotificationEngine._classify_users_for_rbac_notifications(db)
        # Include HODs only if they directly have allocated mentees in FacultyStudentAssignment
        faculty_users = buckets["faculty"] + buckets["hod"]

        logger.info(f"[DAILY_FACULTY_INTELLIGENCE] faculty_count={len(faculty_users)}")
        dispatched_count = 0
        skipped_count = 0
        fmt_diff = AutomaticNotificationEngine._fmt_diff

        for faculty in faculty_users:
            try:
                assigned_students = AutomaticNotificationEngine._get_active_allocated_mentees(db, int(faculty.id))

                total_assigned = len(assigned_students)
                loaded_students = [s for s in assigned_students if s.username]
                excluded_count = total_assigned - len(loaded_students)

                logger.info(
                    f"[FACULTY_ROSTER] faculty_id={faculty.id} "
                    f"assigned_students={total_assigned} eligible_students={len(loaded_students)} "
                    f"excluded_students={excluded_count} exclusion_reason={'Profiles missing username/data' if excluded_count > 0 else 'None'}"
                )
                logger.info(f"[DAILY_FACULTY_INTELLIGENCE] faculty_id={faculty.id} students={total_assigned}")

                if total_assigned == 0:
                    skipped_count += 1
                    continue

                m = AutomaticNotificationEngine._compute_daily_cohort_metrics(db, assigned_students)

                logger.info(f"[DAILY_FACULTY_INTELLIGENCE] intelligence_calculated faculty_id={faculty.id}")

                title = "Daily Allocated Mentees Status (10:00 AM)"
                faculty_display = faculty.full_name or faculty.username or "Faculty"
                body = AutomaticNotificationEngine._build_deep_daily_body(
                    m=m,
                    recipient_greeting=f"Dear {faculty_display},",
                    scope_label="10:00 AM IST",
                    students_label="Allocated Mentees",
                    footer_cta="Tap to review full mentee analytics, contest scores & follow-ups.",
                )

                idempotency_key = f"faculty_daily_intelligence:{faculty.id}:{today_str}"
                res = NotificationService.emit_event(
                    event_type="DAILY_FACULTY_SUMMARY",
                    title=title,
                    body=body,
                    priority="normal",
                    recipient_scope="USER",
                    recipient_target=str(faculty.email) if faculty.email else f"STAFF_{faculty.id}",
                    route="/faculty-actions",
                    event_id=idempotency_key,
                    metadata={
                        "total_assigned": total_assigned,
                        "total_solved_now": m["total_solved_now"],
                        "avg_solved": m["avg_solved"],
                        "easy_total": m["easy_total"],
                        "medium_total": m["medium_total"],
                        "hard_total": m["hard_total"],
                        "completed_100_count": m["completed_100_count"],
                        "weekly_problems": m["weekly_problems"],
                        "new_problems": m["new_problems"],
                    },
                )

                try:
                    from backend.services.bot_notification_service import BotNotificationService
                    bot_msg = (
                        f"Daily Allocation Status (10:00 AM IST)\n"
                        f"Faculty: {faculty.username}\n"
                        f"Allocated Mentees: {total_assigned}\n"
                        f"Solved Today: +{m['new_problems']} vs Yesterday: +{m['problems_yesterday']} ({fmt_diff(m['diff_problems'])})\n"
                        f"Roster Total: {m['total_solved_yesterday']:,} -> {m['total_solved_now']:,}\n"
                        f"Solvers Today: {m['solvers_today']} vs Yesterday: {m['solvers_yesterday']} ({fmt_diff(m['diff_solvers'])})"
                    )
                    BotNotificationService.send_telegram_message(f"tg_fac_{faculty.id}", bot_msg)
                    if getattr(faculty, "phone_number", None) and getattr(faculty, "whatsapp_verified", False):
                        BotNotificationService.send_whatsapp_message(str(faculty.phone_number), bot_msg)
                except Exception as b_err:
                    logger.debug(f"[AUTO_NOTIF] Bot notification dispatch note: {b_err}")

                logger.info(f"[DAILY_FACULTY_INTELLIGENCE] notification_created faculty_id={faculty.id}")

                if res.get("success"):
                    dispatched_count += 1

            except Exception as f_err:
                logger.error(f"[AUTO_NOTIF] Error processing Faculty {faculty.email}: {f_err}", exc_info=True)

        logger.info(f"[DAILY_FACULTY_INTELLIGENCE] job_completed date={today_str} dispatched={dispatched_count} skipped={skipped_count}")
        return {"dispatched": dispatched_count, "skipped": skipped_count, "date": today_str}

    @staticmethod
    def run_daily_hod_performance_job(db: Session) -> Dict[str, Any]:
        """
        Runs daily at 10:05 AM Asia/Kolkata IST for HOD users.
        Calculates Yesterday vs Today department solve increases, active solvers, milestones, and follow-ups.
        """
        today_str = _today_ist_str()
        hod_users = db.query(User).filter(
            User.is_active == True,
            or_(
                func.lower(User.role) == "hod",
                func.lower(User.role).like("%head of department%"),
            )
        ).all()

        dispatched = 0
        fmt_diff = AutomaticNotificationEngine._fmt_diff
        for hod in hod_users:
            try:
                alloc_dept_ids = [
                    r[0] for r in db.query(HODDepartmentAllocation.department_id)
                    .filter(HODDepartmentAllocation.user_id == hod.id)
                    .all()
                ]
                dept_ids = sorted(set(([hod.department_id] if hod.department_id else []) + alloc_dept_ids))
                if not dept_ids:
                    continue

                depts = db.query(Department).filter(Department.id.in_(dept_ids)).all()
                dept_name = ", ".join(d.code or d.name for d in depts) if depts else "Department"

                dept_students = (
                    db.query(Student)
                    .filter(Student.department_id.in_(dept_ids), Student.is_active == True)
                    .order_by(Student.reg_no.asc())
                    .all()
                )
                total_students = len(dept_students)
                if total_students == 0:
                    continue

                m = AutomaticNotificationEngine._compute_daily_cohort_metrics(db, dept_students)

                title = f"Daily Dept Report (Yest vs Today) — {dept_name}"
                body = AutomaticNotificationEngine._build_deep_daily_body(
                    m=m,
                    recipient_greeting=f"Dear {hod.full_name or hod.username or 'HOD'},",
                    scope_label=f"{dept_name} · 10:05 AM IST",
                    students_label="Dept Students",
                    footer_cta="Tap to view department command center.",
                )

                idempotency_key = f"daily_hod_summary_{hod.id}_{today_str}"
                res = NotificationService.emit_event(
                    event_type="DAILY_HOD_SUMMARY",
                    title=title,
                    body=body,
                    priority="normal",
                    recipient_scope="USER",
                    recipient_target=str(hod.email) if hod.email else f"STAFF_{hod.id}",
                    route="/department-dashboard",
                    event_id=idempotency_key
                )
                if res.get("success"):
                    dispatched += 1

            except Exception as h_err:
                logger.error(f"[AUTO_NOTIF] Error processing HOD {hod.email}: {h_err}")

        return {"success": True, "dispatched": dispatched, "date": today_str}

    @staticmethod
    def _build_college_executive_digest(db: Session) -> Optional[Dict[str, Any]]:
        """Builds shared college-wide Yesterday vs Today executive summary with per-department increases."""
        all_students = db.query(Student).filter(Student.is_active == True).all()
        total_students = len(all_students)
        if total_students == 0:
            return None

        m = AutomaticNotificationEngine._compute_daily_cohort_metrics(db, all_students)
        active_pct = round((m["active_today"] / total_students) * 100, 1)

        dept_map = {d.id: (d.code or d.name) for d in db.query(Department).all()}
        dept_increases: Dict[str, int] = {}
        today_delta_map = m["today_delta_map"]
        for s in all_students:
            d_label = dept_map.get(s.department_id, "Other")
            dept_increases[d_label] = dept_increases.get(d_label, 0) + today_delta_map.get(s.id, 0)

        sorted_depts = sorted(dept_increases.items(), key=lambda kv: (-kv[1], kv[0]))
        dept_breakdown = ", ".join(f"{k}: +{v}" for k, v in sorted_depts if v > 0) or "No net solve increases in last 24h"

        body = AutomaticNotificationEngine._build_deep_daily_body(
            m=m,
            recipient_greeting=None,
            scope_label="College-Wide · 10:15 AM IST",
            students_label="Enrolled Students",
            footer_cta="Tap to open college executive dashboard.",
            dept_breakdown=dept_breakdown,
        )
        return {"metrics": m, "body": body}

    @staticmethod
    def run_daily_principal_executive_job(db: Session) -> Dict[str, Any]:
        """
        Runs daily at 10:10 AM Asia/Kolkata IST for Principal users.
        Dynamically calculates Yesterday vs Today college-wide statistics and department increases.
        """
        today_str = _today_ist_str()
        principal_users = db.query(User).filter(
            User.is_active == True,
            func.lower(User.role) == "principal"
        ).all()

        digest = AutomaticNotificationEngine._build_college_executive_digest(db)
        if not digest:
            return {"dispatched": 0, "date": today_str}

        dispatched = 0
        for principal in principal_users:
            try:
                title = "Daily Executive Report (Yest vs Today)"
                idempotency_key = f"daily_principal_summary_{principal.id}_{today_str}"

                res = NotificationService.emit_event(
                    event_type="DAILY_PRINCIPAL_SUMMARY",
                    title=title,
                    body=digest["body"],
                    priority="normal",
                    recipient_scope="USER",
                    recipient_target=str(principal.email) if principal.email else f"STAFF_{principal.id}",
                    route="/dashboard",
                    event_id=idempotency_key
                )
                if res.get("success"):
                    dispatched += 1

            except Exception as p_err:
                logger.error(f"[AUTO_NOTIF] Error processing Principal {principal.email}: {p_err}")

        return {"dispatched": dispatched, "date": today_str}

    @staticmethod
    def run_daily_admin_executive_job(db: Session) -> Dict[str, Any]:
        """
        Runs daily at 10:15 AM Asia/Kolkata IST for Admin, Super Admin, and Management users.
        Delivers Yesterday vs Today institution-wide solved increases and department breakdown.
        """
        today_str = _today_ist_str()
        admin_users = db.query(User).filter(
            User.is_active == True,
            or_(
                func.lower(User.role) == "admin",
                func.lower(User.role) == "super_admin",
                func.lower(User.role) == "super admin",
                func.lower(User.role) == "management",
            )
        ).all()

        digest = AutomaticNotificationEngine._build_college_executive_digest(db)
        if not digest:
            return {"dispatched": 0, "date": today_str}

        dispatched = 0
        for adm in admin_users:
            try:
                title = "Daily Admin Student Progress (Yest vs Today)"
                idempotency_key = f"daily_admin_summary_{adm.id}_{today_str}"
                res = NotificationService.emit_event(
                    event_type="DAILY_ADMIN_SUMMARY",
                    title=title,
                    body=digest["body"],
                    priority="normal",
                    recipient_scope="USER",
                    recipient_target=str(adm.email) if adm.email else f"STAFF_{adm.id}",
                    route="/dashboard",
                    event_id=idempotency_key,
                )
                if res.get("success"):
                    dispatched += 1
            except Exception as a_err:
                logger.error(f"[AUTO_NOTIF] Error processing Admin {adm.email}: {a_err}")

        return {"dispatched": dispatched, "date": today_str}

    @staticmethod
    def _format_absentee_roster(
        absent_students: List[Student],
        limit: int = 12,
        dept_code_map: Optional[Dict[int, str]] = None,
    ) -> str:
        """Format absent student names for concise mobile push notification payloads."""
        if not absent_students:
            return "  None (100% Participation!)"
        lines = []
        for s in absent_students[:limit]:
            reg = s.reg_no or s.username or "N/A"
            dept_tag = f" - {dept_code_map[s.department_id]}" if (dept_code_map and s.department_id in dept_code_map) else ""
            lines.append(f"  • {s.name} ({reg}{dept_tag})")
        if len(absent_students) > limit:
            lines.append(f"  ...and {len(absent_students) - limit} more absentees")
        return "\n".join(lines)

    @staticmethod
    def _classify_contest_students(students: List[Student], results: List[WeeklyPublicResult]) -> Dict[str, Any]:
        """Partition active students into participated vs absent cohorts from contest results (deduped by student_id)."""
        official_statuses = {"OFFICIAL_ATTENDED", "PUBLIC_ATTENDED", "PUBLIC", "ATTENDED", "LIVE"}
        virtual_statuses = {"VIRTUAL_ATTENDED", "VIRTUAL"}
        attended_statuses = official_statuses | virtual_statuses
        student_id_set = {s.id for s in students}

        official_ids = set()
        virtual_ids = set()
        completed_ids = set()
        partial_ids = set()

        for r in results:
            if r.student_id not in student_id_set:
                continue
            status = (r.participation_status or "").upper()
            solved = r.total_contest_solved or 0
            if status in attended_statuses or solved > 0:
                if status in virtual_statuses and r.student_id not in official_ids:
                    virtual_ids.add(r.student_id)
                else:
                    virtual_ids.discard(r.student_id)
                    official_ids.add(r.student_id)
                if solved >= 4:
                    completed_ids.add(r.student_id)
                    partial_ids.discard(r.student_id)
                elif solved >= 1 and r.student_id not in completed_ids:
                    partial_ids.add(r.student_id)

        participated_ids = official_ids | virtual_ids
        participated_students = [s for s in students if s.id in participated_ids]
        absent_students = [s for s in students if s.id not in participated_ids]
        return {
            "participated_students": participated_students,
            "absent_students": absent_students,
            "official_count": len(official_ids),
            "virtual_count": len(virtual_ids),
            "completed_count": len(completed_ids),
            "partial_count": len(partial_ids),
        }

    @staticmethod
    def emit_sunday_contest_role_summaries(db: Session, session_id: Optional[int] = None) -> Dict[str, Any]:
        """
        Executed after Sunday contest finalization (e.g. 09:30 / 09:40 AM IST).
        Sends participation stats & absentee student names to Faculty, HOD, Principal, and Admin.
        """
        logger.info("[AUTO_NOTIF] Generating Sunday Contest Role Summaries...")

        # Determine target session
        if session_id:
            session = db.query(WeeklySession).filter_by(id=session_id).first()
        else:
            session = db.query(WeeklySession).order_by(WeeklySession.id.desc()).first()

        if not session:
            logger.warning("[AUTO_NOTIF] No active WeeklySession found for Sunday summary.")
            return {"success": False, "error": "No session found"}

        sess_id = session.id
        contest_name = session.contest_name or "Weekly Contest"
        dept_code_map = {d.id: (d.code or d.name) for d in db.query(Department).all()}
        buckets = AutomaticNotificationEngine._classify_users_for_rbac_notifications(db)
        all_session_results = db.query(WeeklyPublicResult).filter(WeeklyPublicResult.session_id == sess_id).all()
        results_by_student: Dict[int, WeeklyPublicResult] = {r.student_id: r for r in all_session_results}

        # 1. FACULTY CONTEST SUMMARIES (strictly active allocated mentees)
        fac_dispatched = 0
        for faculty in buckets["faculty"]:
            try:
                assigned_students = AutomaticNotificationEngine._get_active_allocated_mentees(db, int(faculty.id))
                assigned_count = len(assigned_students)
                if assigned_count == 0:
                    continue

                results = [results_by_student[s.id] for s in assigned_students if s.id in results_by_student]
                stats = AutomaticNotificationEngine._classify_contest_students(assigned_students, results)
                participated_students = stats["participated_students"]
                absent_students = stats["absent_students"]
                participated_count = len(participated_students)
                absent_count = len(absent_students)

                att_list_str = "\n".join([f"  • {s.name} ({s.reg_no})" for s in participated_students[:8]])
                if len(participated_students) > 8:
                    att_list_str += f"\n  ...and {len(participated_students) - 8} more"

                abs_list_str = AutomaticNotificationEngine._format_absentee_roster(absent_students, limit=12)

                title = f"Sunday Contest Attendance & Absentees — {contest_name}"
                fac_name = faculty.full_name or faculty.username or "Faculty"
                body = (
                    f"Dear {fac_name},\n\n"
                    f"Contest Attendance & Absentee Roster for {contest_name}:\n\n"
                    f"• Total Assigned Mentees: {assigned_count}\n"
                    f"• Attended Students: {participated_count}\n"
                    f"• Absent Students (Not Attended): {absent_count}\n"
                    f"• Completed (All Solved): {stats['completed_count']}\n"
                    f"• Partial Solvers: {stats['partial_count']}\n\n"
                    f"Absent Students ({absent_count}):\n"
                    f"{abs_list_str}\n\n"
                    f"Attended Students:\n"
                    f"{att_list_str or '  None'}\n\n"
                    f"Tap to view the full live contest report and mentor action center."
                )

                idempotency_key = f"sunday_contest_faculty_{faculty.id}_{sess_id}"
                res = NotificationService.emit_event(
                    event_type="SUNDAY_CONTEST_FACULTY_SUMMARY",
                    title=title,
                    body=body,
                    priority="high",
                    recipient_scope="USER",
                    recipient_target=str(faculty.email) if faculty.email else f"STAFF_{faculty.id}",
                    route="/weekly-contest",
                    event_id=idempotency_key
                )
                if res.get("success"):
                    fac_dispatched += 1

            except Exception as f_err:
                logger.error(f"[AUTO_NOTIF] Error in Sunday contest summary for Faculty {faculty.email}: {f_err}")

        # 2. HOD CONTEST SUMMARIES (includes Department Absentee Student Names)
        hod_dispatched = 0
        for hod in buckets["hod"]:
            try:
                dept_ids, dept_students = AutomaticNotificationEngine._get_hod_authorized_students(db, hod)
                total_dept = len(dept_students)
                if total_dept == 0:
                    continue

                dept_name = ", ".join(dept_code_map.get(did, "Department") for did in dept_ids) or "Department"
                results = [results_by_student[s.id] for s in dept_students if s.id in results_by_student]

                stats = AutomaticNotificationEngine._classify_contest_students(dept_students, results)
                participated_count = len(stats["participated_students"])
                absent_students = stats["absent_students"]
                absent_count = len(absent_students)
                part_pct = round((participated_count / total_dept) * 100, 1)
                abs_list_str = AutomaticNotificationEngine._format_absentee_roster(absent_students, limit=15)

                title = f"Contest Attendance & Absentees ({dept_name}) — {contest_name}"
                hod_name = hod.full_name or hod.username or "HOD"
                body = (
                    f"Dear {hod_name} (HOD - {dept_name}),\n\n"
                    f"Contest Summary for {contest_name} ({dept_name}):\n\n"
                    f"• Total Students: {total_dept}\n"
                    f"• Participated: {participated_count} ({part_pct}%)\n"
                    f"• Absent: {absent_count}\n\n"
                    f"Absentee Names ({absent_count}):\n"
                    f"{abs_list_str}\n\n"
                    f"Tap to view full department contest breakdown & export."
                )

                idempotency_key = f"sunday_contest_hod_{hod.id}_{sess_id}"
                res = NotificationService.emit_event(
                    event_type="SUNDAY_CONTEST_HOD_SUMMARY",
                    title=title,
                    body=body,
                    priority="high",
                    recipient_scope="USER",
                    recipient_target=str(hod.email) if hod.email else f"STAFF_{hod.id}",
                    route="/department-dashboard",
                    event_id=idempotency_key
                )
                if res.get("success"):
                    hod_dispatched += 1

            except Exception as h_err:
                logger.error(f"[AUTO_NOTIF] Error in Sunday contest summary for HOD {hod.email}: {h_err}")

        # 3. PRINCIPAL & ADMIN CONTEST EXECUTIVE SUMMARIES (includes College Absentees + Names)
        leadership_users = buckets["leadership"]

        prin_dispatched = 0
        admin_dispatched = 0
        if leadership_users:
            all_active_students = AutomaticNotificationEngine._get_production_active_students(db)
            total_college = len(all_active_students)
            if total_college > 0:
                college_stats = AutomaticNotificationEngine._classify_contest_students(all_active_students, all_session_results)
                total_part = len(college_stats["participated_students"])
                absent_students = college_stats["absent_students"]
                absent_count = len(absent_students)
                official_cnt = college_stats["official_count"]
                virtual_cnt = college_stats["virtual_count"]
                part_pct = round((total_part / total_college) * 100, 1)

                dept_abs_counts: Dict[str, int] = {}
                for abs_s in absent_students:
                    d_lbl = dept_code_map.get(abs_s.department_id, "Other")
                    dept_abs_counts[d_lbl] = dept_abs_counts.get(d_lbl, 0) + 1
                dept_abs_line = ", ".join(f"{k}: {v}" for k, v in sorted(dept_abs_counts.items())) or "None"
                abs_list_str = AutomaticNotificationEngine._format_absentee_roster(
                    absent_students, limit=15, dept_code_map=dept_code_map
                )

                for leader in leadership_users:
                    try:
                        role_lower = (leader.role or "").lower()
                        is_principal = "principal" in role_lower and "admin" not in role_lower
                        evt_type = "SUNDAY_CONTEST_PRINCIPAL_SUMMARY" if is_principal else "SUNDAY_CONTEST_ADMIN_SUMMARY"
                        key_prefix = "sunday_contest_principal" if is_principal else "sunday_contest_admin"
                        route = "/dashboard" if is_principal else "/weekly-contest"

                        l_name = leader.full_name or leader.username or ("Principal" if is_principal else "Admin")
                        title = f"Contest Final Summary & Absentees — {contest_name}"
                        body = (
                            f"Dear {l_name},\n\n"
                            f"Executive Contest Report for {contest_name}:\n\n"
                            f"• Enrolled: {total_college} | Participated: {total_part} ({part_pct}%)\n"
                            f"• Official Live: {official_cnt} | Virtual: {virtual_cnt}\n"
                            f"• Absent: {absent_count} ({dept_abs_line})\n\n"
                            f"Absentee Names ({absent_count}):\n"
                            f"{abs_list_str}\n\n"
                            f"Tap to view complete absentee roster and analytics."
                        )

                        res = NotificationService.emit_event(
                            event_type=evt_type,
                            title=title,
                            body=body,
                            priority="high",
                            recipient_scope="USER",
                            recipient_target=str(leader.email) if leader.email else f"STAFF_{leader.id}",
                            route=route,
                            event_id=f"{key_prefix}_{leader.id}_{sess_id}"
                        )
                        if res.get("success"):
                            if is_principal:
                                prin_dispatched += 1
                            else:
                                admin_dispatched += 1
                    except Exception as l_err:
                        logger.error(f"[AUTO_NOTIF] Error in Sunday contest summary for {leader.email}: {l_err}")

        return {
            "faculty_dispatched": fac_dispatched,
            "hod_dispatched": hod_dispatched,
            "principal_dispatched": prin_dispatched,
            "admin_dispatched": admin_dispatched,
            "session_id": sess_id
        }

    @staticmethod
    def emit_rbac_contest_live_update(
        db: Session,
        session: WeeklySession,
        checkpoint_tag: str,
        event_type: str,
        title_suffix: str,
        student_body: str,
        priority: str = "high",
    ) -> Dict[str, Any]:
        """
        Dispatches Role-Based Access Controlled (RBAC) live contest progress notifications:
        - Allocated Faculty/Mentor: sees ONLY their allocated mentees' solved / not-yet-attended status + names.
        - HOD: sees ONLY their department's solved / not-yet-attended status + names.
        - Principal & Admin: sees college-wide totals & department-wise breakdown.
        - Students: receives clean personal contest progress reminder (no peer absentee data).
        """
        sess_id = session.id
        contest_name = session.contest_name or f"Weekly Contest {sess_id}"
        dept_code_map = {d.id: (d.code or d.name) for d in db.query(Department).all()}
        date_tag = session.session_date or _today_ist_str()
        base_event_id = f"contest_rbac_{checkpoint_tag}_{sess_id}_{date_tag}"

        all_results = db.query(WeeklyPublicResult).filter(WeeklyPublicResult.session_id == sess_id).all()
        results_by_student: Dict[int, WeeklyPublicResult] = {r.student_id: r for r in all_results}

        def _partition_live(cohort: List[Student]) -> tuple[List[Student], List[Student]]:
            live_solvers: List[Student] = []
            not_yet: List[Student] = []
            for st in cohort:
                res_row = results_by_student.get(st.id)
                st_status = (res_row.participation_status or "").upper() if res_row else ""
                st_solved = (res_row.total_contest_solved or 0) if res_row else 0
                if st_status in ("OFFICIAL_ATTENDED", "PUBLIC", "ATTENDED", "LIVE") or st_solved > 0:
                    live_solvers.append(st)
                else:
                    not_yet.append(st)
            return live_solvers, not_yet

        dispatched = {"faculty": 0, "hod": 0, "leadership": 0, "student_broadcast": False}
        buckets = AutomaticNotificationEngine._classify_users_for_rbac_notifications(db)

        # 1. Allocated Faculty / Staff / Mentors (strictly their allocated mentees)
        for faculty in buckets["faculty"]:
            try:
                mentees = AutomaticNotificationEngine._get_active_allocated_mentees(db, int(faculty.id))
                if not mentees:
                    continue
                solved_list, not_att_list = _partition_live(mentees)
                not_att_names = AutomaticNotificationEngine._format_absentee_roster(not_att_list, limit=10)
                f_name = faculty.full_name or faculty.username or "Faculty"
                res_f = NotificationService.emit_event(
                    event_type=event_type,
                    title=f"{contest_name} — {title_suffix} (Allocated: {len(solved_list)}/{len(mentees)})",
                    body=(
                        f"Dear {f_name},\n\n"
                        f"Allocated Mentees Live Contest Status ({contest_name}):\n"
                        f"• Total Allocated: {len(mentees)}\n"
                        f"• Live Solved / Attended: {len(solved_list)}\n"
                        f"• Not Yet Attended / 0 Solved: {len(not_att_list)}\n\n"
                        f"Pending / Not Yet Attended ({len(not_att_list)}):\n"
                        f"{not_att_names}\n\n"
                        f"Tap to open live contest monitor."
                    ),
                    priority=priority,
                    recipient_scope="USER",
                    recipient_target=str(faculty.email) if faculty.email else f"STAFF_{faculty.id}",
                    route="/weekly-contest",
                    event_id=f"{base_event_id}_fac_{faculty.id}",
                )
                if res_f.get("success") and not res_f.get("duplicate_prevented"):
                    dispatched["faculty"] += 1
            except Exception as err:
                logger.warning(f"[AUTO_NOTIF] RBAC live contest faculty note: {err}")

        # 2. Department HODs (strictly their authorized department(s))
        for hod in buckets["hod"]:
            try:
                dept_ids, dept_students = AutomaticNotificationEngine._get_hod_authorized_students(db, hod)
                if not dept_students:
                    continue
                dept_lbl = ", ".join(dept_code_map.get(did, "Department") for did in dept_ids) or "Department"
                solved_list, not_att_list = _partition_live(dept_students)
                not_att_names = AutomaticNotificationEngine._format_absentee_roster(not_att_list, limit=12)
                h_name = hod.full_name or hod.username or "HOD"
                res_h = NotificationService.emit_event(
                    event_type=event_type,
                    title=f"{contest_name} — {title_suffix} ({dept_lbl}: {len(solved_list)}/{len(dept_students)})",
                    body=(
                        f"Dear {h_name} (HOD - {dept_lbl}),\n\n"
                        f"Department Live Contest Status ({dept_lbl}):\n"
                        f"• Department Students: {len(dept_students)}\n"
                        f"• Live Solved / Attended: {len(solved_list)}\n"
                        f"• Not Yet Attended / Absent: {len(not_att_list)}\n\n"
                        f"Not Yet Attended ({len(not_att_list)}):\n"
                        f"{not_att_names}"
                    ),
                    priority=priority,
                    recipient_scope="USER",
                    recipient_target=str(hod.email) if hod.email else f"STAFF_{hod.id}",
                    route="/department-dashboard",
                    event_id=f"{base_event_id}_hod_{hod.id}",
                )
                if res_h.get("success") and not res_h.get("duplicate_prevented"):
                    dispatched["hod"] += 1
            except Exception as err:
                logger.warning(f"[AUTO_NOTIF] RBAC live contest HOD note: {err}")

        # 3. Admin & Principal (college-wide live summary + dept pending counts)
        leaders = buckets["leadership"]
        if leaders:
            all_students = AutomaticNotificationEngine._get_production_active_students(db)
            solved_all, not_att_all = _partition_live(all_students)
            dept_pending: Dict[str, int] = {}
            for ns in not_att_all:
                d_key = dept_code_map.get(ns.department_id, "Other")
                dept_pending[d_key] = dept_pending.get(d_key, 0) + 1
            dept_line = ", ".join(f"{k}: {v}" for k, v in sorted(dept_pending.items())) or "None"
            for leader in leaders:
                try:
                    l_name = leader.full_name or leader.username or "Admin"
                    res_l = NotificationService.emit_event(
                        event_type=event_type,
                        title=f"{contest_name} — {title_suffix} ({len(solved_all)}/{len(all_students)} Live)",
                        body=(
                            f"Dear {l_name},\n\n"
                            f"College-Wide Live Contest Status ({contest_name}):\n"
                            f"• Total Enrolled: {len(all_students)}\n"
                            f"• Live Solved / Attended: {len(solved_all)}\n"
                            f"• Not Yet Attended: {len(not_att_all)} ({dept_line})\n\n"
                            f"Tap to view live executive contest command center."
                        ),
                        priority=priority,
                        recipient_scope="USER",
                        recipient_target=str(leader.email) if leader.email else f"STAFF_{leader.id}",
                        route="/weekly-contest",
                        event_id=f"{base_event_id}_lead_{leader.id}",
                    )
                    if res_l.get("success") and not res_l.get("duplicate_prevented"):
                        dispatched["leadership"] += 1
                except Exception as err:
                    logger.warning(f"[AUTO_NOTIF] RBAC live contest leadership note: {err}")

        # 4. Students (clean student-only alert)
        res_std = NotificationService.emit_event(
            event_type=event_type,
            title=f"{contest_name} — {title_suffix}",
            body=student_body,
            priority=priority,
            recipient_scope="ROLE",
            recipient_target="STUDENT",
            route="/weekly-contest",
            event_id=f"{base_event_id}_students",
        )
        dispatched["student_broadcast"] = bool(res_std.get("success"))
        return dispatched

    @staticmethod
    def emit_friday_old_vs_new_comparison(
        db: Session,
        dataset: Dict[str, Any],
        period_id: str,
        contest_label: str,
    ) -> Dict[str, Any]:
        """
        Emits Friday Old-vs-New LeetCode solved & growth comparison notifications with strict RBAC:
        - Allocated Faculty/Mentor: sees ONLY their allocated mentees (Old -> New, +Delta, Stalled list).
        - HOD: sees ONLY their department's Old -> New metrics & top/stalled students.
        - Principal & Admin: sees college-wide Old -> New summary + department breakdown + top movers.
        """
        meta = dataset.get("metadata", {}) or {}
        summary = dataset.get("summary", {}) or {}
        student_rows = dataset.get("students", []) or []
        dept_rows = dataset.get("department_list", []) or []
        w_old = meta.get("period_w1", "Last Week")
        w_new = meta.get("period_w0", "This Week")

        rows_by_id: Dict[int, Dict[str, Any]] = {
            int(r["id"]): r for r in student_rows if r.get("id") is not None
        }
        dept_code_map = {d.id: (d.code or d.name) for d in db.query(Department).all()}

        def _fmt_movers(rows: List[Dict[str, Any]], reverse: bool = True, limit: int = 5) -> str:
            ordered = sorted(rows, key=lambda x: x.get("weekly_delta") or 0, reverse=reverse)[:limit]
            if not ordered:
                return "  None"
            lines = []
            for r in ordered:
                old_v = r.get("prev_solved") or 0
                new_v = r.get("current_solved") or 0
                delta_v = r.get("weekly_delta") or 0
                sign = "+" if delta_v > 0 else ""
                lines.append(f"  • {r.get('name')} ({r.get('reg_no')}): {old_v} -> {new_v} ({sign}{delta_v})")
            return "\n".join(lines)

        dispatched = {"faculty": 0, "hod": 0, "leadership": 0}
        buckets = AutomaticNotificationEngine._classify_users_for_rbac_notifications(db)

        # 1. Allocated Faculty / Staff / Mentors
        for faculty in buckets["faculty"]:
            try:
                mentees = AutomaticNotificationEngine._get_active_allocated_mentees(db, int(faculty.id))
                m_rows = [rows_by_id[m.id] for m in mentees if m.id in rows_by_id]
                if not m_rows:
                    continue
                old_sum = sum((r.get("prev_solved") or 0) for r in m_rows)
                new_sum = sum((r.get("current_solved") or 0) for r in m_rows)
                delta_sum = sum((r.get("weekly_delta") or 0) for r in m_rows)
                improved_cnt = sum(1 for r in m_rows if (r.get("weekly_delta") or 0) > 0)
                stalled_rows = [r for r in m_rows if (r.get("weekly_delta") or 0) <= 0]
                movers_txt = _fmt_movers([r for r in m_rows if (r.get("weekly_delta") or 0) > 0], reverse=True, limit=5)
                stalled_txt = _fmt_movers(stalled_rows, reverse=False, limit=6)
                f_name = faculty.full_name or faculty.username or "Faculty"

                res_f = NotificationService.emit_event(
                    event_type="FRIDAY_OLD_VS_NEW_SUMMARY",
                    title=f"Friday Old vs New LeetCode Update (+{delta_sum}) — {contest_label}",
                    body=(
                        f"Dear {f_name},\n\n"
                        f"Friday Weekly Old vs New Update ({w_old} -> {w_new}) for Your Allocated Mentees ({len(m_rows)}):\n"
                        f"• Old Total Solved: {old_sum} -> New Total Solved: {new_sum} (+{delta_sum} net new)\n"
                        f"• Improved: {improved_cnt} | Zero-Growth / Stalled: {len(stalled_rows)}\n\n"
                        f"Top Weekly Solvers:\n{movers_txt}\n\n"
                        f"Needs Follow-Up (0 New Solved):\n{stalled_txt}\n\n"
                        f"Tap to open Friday Weekly Intelligence report."
                    ),
                    priority="high",
                    recipient_scope="USER",
                    recipient_target=str(faculty.email) if faculty.email else f"STAFF_{faculty.id}",
                    route="/reports",
                    event_id=f"friday_old_new_fac_{faculty.id}_{period_id}",
                )
                if res_f.get("success") and not res_f.get("duplicate_prevented"):
                    dispatched["faculty"] += 1
            except Exception as err:
                logger.warning(f"[AUTO_NOTIF] Friday Old/New faculty note: {err}")

        # 2. Department HODs
        for hod in buckets["hod"]:
            try:
                dept_ids, dept_students = AutomaticNotificationEngine._get_hod_authorized_students(db, hod)
                if not dept_students:
                    continue
                dept_lbl = ", ".join(dept_code_map.get(did, "Department") for did in dept_ids) or "Department"
                dept_student_ids = {s.id for s in dept_students}
                d_rows = [rows_by_id[sid] for sid in dept_student_ids if sid in rows_by_id]
                if not d_rows:
                    continue
                old_sum = sum((r.get("prev_solved") or 0) for r in d_rows)
                new_sum = sum((r.get("current_solved") or 0) for r in d_rows)
                delta_sum = sum((r.get("weekly_delta") or 0) for r in d_rows)
                improved_cnt = sum(1 for r in d_rows if (r.get("weekly_delta") or 0) > 0)
                stalled_cnt = len(d_rows) - improved_cnt
                growth_pct = round((delta_sum / max(1, old_sum)) * 100, 1) if old_sum > 0 else 0.0
                movers_txt = _fmt_movers([r for r in d_rows if (r.get("weekly_delta") or 0) > 0], reverse=True, limit=5)
                h_name = hod.full_name or hod.username or "HOD"

                res_h = NotificationService.emit_event(
                    event_type="FRIDAY_OLD_VS_NEW_SUMMARY",
                    title=f"Friday Old vs New ({dept_lbl}: +{delta_sum}) — {contest_label}",
                    body=(
                        f"Dear {h_name} (HOD - {dept_lbl}),\n\n"
                        f"Friday Old vs New Comparison ({w_old} -> {w_new}):\n"
                        f"• Old Total: {old_sum} -> New Total: {new_sum} (+{delta_sum} | {growth_pct}%)\n"
                        f"• Improved: {improved_cnt}/{len(d_rows)} | Zero-Growth: {stalled_cnt}\n\n"
                        f"Department Top Movers:\n{movers_txt}"
                    ),
                    priority="high",
                    recipient_scope="USER",
                    recipient_target=str(hod.email) if hod.email else f"STAFF_{hod.id}",
                    route="/reports",
                    event_id=f"friday_old_new_hod_{hod.id}_{period_id}",
                )
                if res_h.get("success") and not res_h.get("duplicate_prevented"):
                    dispatched["hod"] += 1
            except Exception as err:
                logger.warning(f"[AUTO_NOTIF] Friday Old/New HOD note: {err}")

        # 3. Admin & Principal (College-wide Old vs New Comparison)
        leaders = buckets["leadership"]
        if leaders and student_rows:
            total_new = summary.get("total_solved") or sum((r.get("current_solved") or 0) for r in student_rows)
            weekly_new = summary.get("weekly_new_solved") or sum((r.get("weekly_delta") or 0) for r in student_rows)
            total_old = max(0, total_new - weekly_new)
            growth_pct = summary.get("growth_pct") or (round((weekly_new / max(1, total_old)) * 100, 1) if total_old > 0 else 0.0)
            improved_all = summary.get("improved_students") or sum(1 for r in student_rows if (r.get("weekly_delta") or 0) > 0)
            dept_deltas = ", ".join(
                f"{d.get('department')}: +{d.get('weekly_new', 0)}" for d in dept_rows
            ) or "All active departments synced"
            movers_all = _fmt_movers([r for r in student_rows if (r.get("weekly_delta") or 0) > 0], reverse=True, limit=5)

            for leader in leaders:
                try:
                    l_name = leader.full_name or leader.username or "Admin"
                    res_l = NotificationService.emit_event(
                        event_type="FRIDAY_OLD_VS_NEW_SUMMARY",
                        title=f"Friday Old vs New LeetCode Update (+{weekly_new}) — {contest_label}",
                        body=(
                            f"Dear {l_name},\n\n"
                            f"Friday Institutional Old vs New Comparison ({w_old} -> {w_new}):\n"
                            f"• Old Solved Total: {total_old} -> New Solved Total: {total_new}\n"
                            f"• Net Weekly Growth: +{weekly_new} problems (+{growth_pct}%)\n"
                            f"• Improved Students: {improved_all}/{len(student_rows)}\n"
                            f"• Dept New Solves: {dept_deltas}\n\n"
                            f"Top College Weekly Movers:\n{movers_all}\n\n"
                            f"Tap to open full Friday Intelligence PDF & Excel report."
                        ),
                        priority="high",
                        recipient_scope="USER",
                        recipient_target=str(leader.email) if leader.email else f"STAFF_{leader.id}",
                        route="/reports",
                        event_id=f"friday_old_new_lead_{leader.id}_{period_id}",
                    )
                    if res_l.get("success") and not res_l.get("duplicate_prevented"):
                        dispatched["leadership"] += 1
                except Exception as err:
                    logger.warning(f"[AUTO_NOTIF] Friday Old/New leadership note: {err}")

        return dispatched

    @staticmethod
    def check_and_emit_student_milestones(db: Session, student_id: int, old_solved: int, new_solved: int) -> List[Dict[str, Any]]:
        """
        Detects milestone transitions (e.g. crossing 50, 100, 200, 500) and emits deduplicated alerts.
        """
        results = []
        student = db.query(Student).filter_by(id=student_id).first()
        if not student:
            return results

        for m_val in MILESTONE_THRESHOLDS:
            if old_solved < m_val and new_solved >= m_val:
                idempotency_key = f"milestone_{student_id}_{m_val}"

                # Find assigned faculty
                assignments = db.query(FacultyStudentAssignment).filter_by(student_id=student_id).all()
                fac_user_ids = [str(a.faculty_id) for a in assignments]

                title = f"Student Milestone Reached: {student.name}"
                body = (
                    f"Student {student.name} ({student.reg_no}) has officially reached "
                    f"the {m_val} LeetCode Problems Solved milestone! (Current total: {new_solved})"
                )

                student_target = str(student.email or student.reg_no or f"STUDENT_{student_id}")
                res = NotificationService.emit_event(
                    event_type="STUDENT_MILESTONE_REACHED",
                    title=title,
                    body=body,
                    priority="high",
                    recipient_scope="USER",
                    recipient_target=student_target,
                    entity_type="student",
                    entity_id=str(student_id),
                    route=f"/student/{student_id}",
                    event_id=idempotency_key
                )
                results.append(res)

        return results

    @staticmethod
    def check_and_emit_single_day_surge(
        db: Session,
        student_id: int,
        current_total: int,
        force_check: bool = False,
        simulated_solved_today: Optional[int] = None
    ) -> List[Dict[str, Any]]:
        """
        Detects students who have solved a massive number of problems (e.g. 100) in a single day.
        Emits personalized 'Dear Sir/Ma'am' alerts to their assigned mentors, staff role, and the student.
        """
        results = []
        student = db.query(Student).filter_by(id=student_id).first()
        if not student:
            return results

        now_ist = datetime.datetime.now(tz=IST)
        today_ist_str = now_ist.strftime("%d-%b-%Y")
        today_date_key = now_ist.strftime("%Y-%m-%d")
        time_ist_str = now_ist.strftime("%I:%M %p IST")

        solved_today = 0
        if simulated_solved_today is not None:
            solved_today = simulated_solved_today
        else:
            start_of_today_ist = now_ist.replace(hour=0, minute=0, second=0, microsecond=0)
            start_of_today_utc = start_of_today_ist.astimezone(datetime.timezone.utc)
            
            cutoff_24h_utc = start_of_today_utc - datetime.timedelta(hours=24)
            baseline_snap = db.query(StudentStatSnapshot).filter(
                StudentStatSnapshot.student_id == student_id,
                StudentStatSnapshot.captured_at >= cutoff_24h_utc,
                StudentStatSnapshot.captured_at <= start_of_today_utc
            ).order_by(StudentStatSnapshot.captured_at.desc()).first()

            if baseline_snap and baseline_snap.total_solved is not None:
                solved_today = max(0, current_total - baseline_snap.total_solved)
            else:
                first_snap_today = db.query(StudentStatSnapshot).filter(
                    StudentStatSnapshot.student_id == student_id,
                    StudentStatSnapshot.captured_at >= start_of_today_utc
                ).order_by(StudentStatSnapshot.captured_at.asc()).first()
                if first_snap_today and first_snap_today.total_solved is not None:
                    solved_today = max(0, current_total - first_snap_today.total_solved)
                else:
                    solved_today = 0

            try:
                from backend.models import LeetCodeActivity
                act = db.query(LeetCodeActivity).filter_by(student_id=student_id).first()
                if act and act.submission_calendar_json:
                    cal_data = json.loads(act.submission_calendar_json) if isinstance(act.submission_calendar_json, str) else act.submission_calendar_json
                    if isinstance(cal_data, dict):
                        midnight_today_utc = int(datetime.datetime.now(datetime.timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
                        cal_today = cal_data.get(str(midnight_today_utc)) or cal_data.get(midnight_today_utc) or 0
                        if cal_today > solved_today:
                            solved_today = int(cal_today)
            except Exception:
                pass

        if solved_today < 100 and not (force_check and solved_today > 0):
            return results

        dept_name = student.department.name if student.department else (student.dept or "N/A")

        assignments = db.query(FacultyStudentAssignment).filter(
            FacultyStudentAssignment.student_id == student_id,
            or_(FacultyStudentAssignment.is_active == True, FacultyStudentAssignment.is_active.is_(None)),
        ).all()
        fac_targets = set()
        for a in assignments:
            if a.faculty_id:
                u = db.query(User).filter_by(id=a.faculty_id, is_active=True).first()
                if u:
                    fac_targets.add(str(u.email) if u.email else f"STAFF_{u.id}")

        contest_day_tag = " (Sunday Contest Day)" if now_ist.weekday() == 6 else ""
        staff_title = f"100+ Solved Same Day{contest_day_tag}: {student.name} ({student.reg_no})"
        staff_body = (
            f"Dear Sir/Ma'am,\n\n"
            f"Student {student.name} (Roll No: {student.reg_no}, Dept: {dept_name}) achieved a remarkable milestone "
            f"of solving {solved_today} LeetCode problems on the same day today ({today_ist_str}){contest_day_tag}!\n\n"
            f"Student Details:\n"
            f"• Student Name: {student.name}\n"
            f"• Roll Number: {student.reg_no}\n"
            f"• Department: {dept_name}\n"
            f"• Problems Solved Today: {solved_today}\n"
            f"• Cumulative Total Solved: {current_total}\n"
            f"• Recorded At: {time_ist_str}\n\n"
            f"This extraordinary dedication demonstrates top problem-solving consistency."
        )

        idempotency_key = f"single_day_surge_100_{student_id}_{today_date_key}"

        for ft in fac_targets:
            res_fac = NotificationService.emit_event(
                event_type="STUDENT_DAILY_SURGE_MILESTONE",
                title=staff_title,
                body=staff_body,
                priority="high",
                recipient_scope="USER",
                recipient_target=ft,
                entity_type="student",
                entity_id=str(student_id),
                route=f"/student/{student_id}",
                event_id=f"{idempotency_key}_{ft}"
            )
            results.append(res_fac)

        # RBAC: Notify Department HOD strictly for their own department's student (even when mentor exists)
        if student.department_id:
            dept_hods = db.query(User).filter(
                User.is_active == True,
                or_(func.lower(User.role) == "hod", func.lower(User.role).like("%head of department%")),
                User.department_id == student.department_id
            ).all()
            for h in dept_hods:
                h_target = str(h.email) if h.email else f"STAFF_{h.id}"
                if h_target in fac_targets:
                    continue
                res_hod = NotificationService.emit_event(
                    event_type="STUDENT_DAILY_SURGE_MILESTONE",
                    title=staff_title,
                    body=staff_body,
                    priority="high",
                    recipient_scope="USER",
                    recipient_target=h_target,
                    entity_type="student",
                    entity_id=str(student_id),
                    route=f"/student/{student_id}",
                    event_id=f"{idempotency_key}_hod_{h.id}"
                )
                results.append(res_hod)

        # RBAC: Notify Admin & Principal (college-wide executive visibility)
        leaders = db.query(User).filter(
            User.is_active == True,
            or_(func.lower(User.role) == "principal", func.lower(User.role).like("%admin%")),
        ).all()
        for ld in leaders:
            l_target = str(ld.email) if ld.email else f"STAFF_{ld.id}"
            if l_target in fac_targets:
                continue
            res_ld = NotificationService.emit_event(
                event_type="STUDENT_DAILY_SURGE_MILESTONE",
                title=staff_title,
                body=staff_body,
                priority="high",
                recipient_scope="USER",
                recipient_target=l_target,
                entity_type="student",
                entity_id=str(student_id),
                route=f"/student/{student_id}",
                event_id=f"{idempotency_key}_lead_{ld.id}"
            )
            results.append(res_ld)

        student_title = f"100 Problems Solved in One Day! Keep It Up, {student.name}!"
        student_body = (
            f"Outstanding accomplishment, {student.name}!\n\n"
            f"You solved {solved_today} LeetCode problems in a single day today ({today_ist_str})!\n"
            f"Your current total problems solved is now {current_total}.\n"
            f"Your mentor and department faculty have been notified of your brilliant milestone.\n"
            f"Keep up this stellar consistency!"
        )
        res_std = NotificationService.emit_event(
            event_type="STUDENT_DAILY_SURGE_MILESTONE",
            title=student_title,
            body=student_body,
            priority="high",
            recipient_scope="USER",
            recipient_target=str(student.email or student.reg_no or f"STUDENT_{student_id}"),
            entity_type="student",
            entity_id=str(student_id),
            route=f"/student/{student_id}",
            event_id=f"{idempotency_key}_student"
        )
        results.append(res_std)

        logger.info(f"[AUTO_NOTIF] Single-day surge 100 solved emitted for student {student.name} ({student.reg_no}): solved_today={solved_today}")
        return results

    @staticmethod
    def check_and_emit_fetch_surge_alert(
        db: Session,
        student_id: int,
        previous_total: int,
        current_total: int,
        previous_timestamp: Optional[datetime.datetime] = None,
        delta_easy: int = 0,
        delta_medium: int = 0,
        delta_hard: int = 0,
        threshold: int = 50
    ) -> List[Dict[str, Any]]:
        """
        Detects when a student's total solved jumps significantly (e.g. >= 50) between sync/fetch cycles.
        Example: Sanjay had 150 at last fetch, now 201 -> delta = 51.
        Emits full telemetry notification with previous count, new count, delta, and exact timestamps.
        """
        results = []
        delta = current_total - previous_total
        if delta < threshold:
            return results

        student = db.query(Student).filter_by(id=student_id).first()
        if not student:
            return results

        now_ist = datetime.datetime.now(tz=IST)
        curr_time_str = now_ist.strftime("%d-%b-%Y %I:%M %p IST")

        if previous_timestamp:
            if previous_timestamp.tzinfo is None:
                prev_utc = previous_timestamp.replace(tzinfo=datetime.timezone.utc)
            else:
                prev_utc = previous_timestamp
            prev_time_str = prev_utc.astimezone(IST).strftime("%d-%b-%Y %I:%M %p IST")
        else:
            prev_time_str = "Previous Sync Cycle"

        dept_name = student.department.name if student.department else (student.dept or "N/A")

        fac_targets = set()
        for u in AutomaticNotificationEngine._get_active_mentors_for_student(db, student_id):
            fac_targets.add(str(u.email) if u.email else f"STAFF_{u.id}")

        title = f"High Problem Surge Alert: {student.name} (+{delta} Solved)"
        body = (
            f"Dear Sir/Ma'am,\n\n"
            f"Significant problem-solving growth detected for your student {student.name} ({student.reg_no}) between sync cycles!\n\n"
            f"• Student Name: {student.name}\n"
            f"• Roll Number: {student.reg_no}\n"
            f"• Department: {dept_name}\n"
            f"• Previous Solved: {previous_total} (Recorded: {prev_time_str})\n"
            f"• Current Solved: {current_total} (Recorded: {curr_time_str})\n"
            f"• Net Delta Increase: +{delta} problems solved\n"
            f"  [Breakdown: Easy +{delta_easy} | Medium +{delta_medium} | Hard +{delta_hard}]\n\n"
            f"Sync Interval: From {prev_time_str} to {curr_time_str}\n\n"
            f"This substantial surge has been verified and synchronized to the live database."
        )

        idempotency_key = f"fetch_surge_{student_id}_{previous_total}_{current_total}"

        for ft in fac_targets:
            res_fac = NotificationService.emit_event(
                event_type="STUDENT_FETCH_SURGE_DELTA",
                title=title,
                body=body,
                priority="high",
                recipient_scope="USER",
                recipient_target=ft,
                entity_type="student",
                entity_id=str(student_id),
                route=f"/student/{student_id}",
                event_id=f"{idempotency_key}_{ft}"
            )
            results.append(res_fac)

        if not fac_targets and student.department_id:
            dept_hods = db.query(User).filter(
                User.is_active == True,
                func.lower(User.role) == "hod",
                User.department_id == student.department_id
            ).all()
            for h in dept_hods:
                h_target = str(h.email) if h.email else f"STAFF_{h.id}"
                res_hod = NotificationService.emit_event(
                    event_type="STUDENT_FETCH_SURGE_DELTA",
                    title=title,
                    body=body,
                    priority="high",
                    recipient_scope="USER",
                    recipient_target=h_target,
                    entity_type="student",
                    entity_id=str(student_id),
                    route=f"/student/{student_id}",
                    event_id=f"{idempotency_key}_hod_{h.id}"
                )
                results.append(res_hod)

        logger.info(f"[AUTO_NOTIF] Fetch surge alert (+{delta}) emitted for student {student.name} ({student.reg_no})")
        return results

    @staticmethod
    def check_and_emit_contest_attendance(
        db: Session,
        student_id: int,
        session_id: int,
        attendance_status: str
    ) -> List[Dict[str, Any]]:
        """
        NOTIFICATION TYPE 4 & 11: CONTEST ATTENDANCE STATUS & TRANSITIONS
        Emits notification when student attendance status is classified (PUBLIC_ATTENDED, VIRTUAL_ATTENDED, NOT_VERIFIED).
        """
        results = []
        student = db.query(Student).filter_by(id=student_id).first()
        if not student:
            return results

        session = db.query(WeeklySession).filter_by(id=session_id).first()
        sess_title = session.contest_name if session else f"Weekly Contest Session {session_id}"

        idempotency_key = f"contest_attendance_{student_id}_{session_id}_{attendance_status}"
        title = f"Contest Attendance: {student.name} ({attendance_status})"
        body = (
            f"Dear Faculty, assigned student {student.name} ({student.reg_no}) contest attendance "
            f"classified as {attendance_status} for {sess_title}."
        )

        for u in AutomaticNotificationEngine._get_active_mentors_for_student(db, student_id):
            target_user = str(u.email) if u.email else f"STAFF_{u.id}"
            res = NotificationService.emit_event(
                event_type="CONTEST_ATTENDANCE_UPDATE",
                title=title,
                body=body,
                priority="normal",
                recipient_scope="USER",
                recipient_target=target_user,
                entity_type="student",
                entity_id=str(student_id),
                route="/weekly-contest",
                event_id=f"{idempotency_key}_{target_user}",
                send_email_notification=False
            )
            if res.get("created_count", 0) > 0:
                results.append(res)
        return results

    @staticmethod
    def emit_contest_finalized_sync_broadcast(db: Session, session_id: Optional[int] = None) -> Dict[str, Any]:
        """
        Emitted when weekly contest results are officially published and synchronized.
        Strictly RBAC-scoped per recipient:
        - Faculty / Staff / Mentors: receives ONLY their allocated mentees' count, attended, and absent breakdown.
        - HOD: receives ONLY their authorized department(s)' count, attended, and absent breakdown.
        - Principal & Admin: receives live institutional count, attended, and real absent breakdown.
        """
        if session_id:
            session = db.query(WeeklySession).filter_by(id=session_id).first()
        else:
            session = db.query(WeeklySession).order_by(WeeklySession.id.desc()).first()

        if not session:
            return {"success": False, "error": "No session found"}

        sess_id = session.id
        contest_name = session.contest_name or f"Weekly Contest {sess_id}"
        dept_code_map = {d.id: (d.code or d.name) for d in db.query(Department).all()}
        buckets = AutomaticNotificationEngine._classify_users_for_rbac_notifications(db)
        all_results = db.query(WeeklyPublicResult).filter(WeeklyPublicResult.session_id == sess_id).all()
        results_by_student: Dict[int, WeeklyPublicResult] = {r.student_id: r for r in all_results}

        fac_dispatched = 0
        hod_dispatched = 0
        leadership_dispatched = 0
        created_total = 0

        # 1. Allocated Faculty / Staff / Mentors (strictly their allocated mentees — e.g. 21, never 563)
        for faculty in buckets["faculty"]:
            try:
                mentees = AutomaticNotificationEngine._get_active_allocated_mentees(db, int(faculty.id))
                total_mentees = len(mentees)
                if total_mentees == 0:
                    continue

                mentee_results = [results_by_student[s.id] for s in mentees if s.id in results_by_student]
                stats = AutomaticNotificationEngine._classify_contest_students(mentees, mentee_results)
                attended_cnt = len(stats["participated_students"])
                absent_students = stats["absent_students"]
                absent_cnt = len(absent_students)
                official_cnt = stats["official_count"]
                virtual_cnt = stats["virtual_count"]
                abs_list_str = AutomaticNotificationEngine._format_absentee_roster(absent_students, limit=8)

                fac_name = faculty.full_name or faculty.username or "Faculty"
                title = f"Mentees Contest Published ({attended_cnt}/{total_mentees}) — {contest_name}"
                body = (
                    f"Dear {fac_name},\n\n"
                    f"Official results and attendance datasets for {contest_name} have been finalized and published for your allocated mentees!\n\n"
                    f"Allocated Mentees Contest Summary:\n"
                    f"• Total Allocated Mentees: {total_mentees}\n"
                    f"• Attended: {attended_cnt} (Official Live: {official_cnt} | Virtual: {virtual_cnt})\n"
                    f"• Absent / Not Attended: {absent_cnt}\n\n"
                    f"Absent / Not Attended ({absent_cnt}):\n"
                    f"{abs_list_str}\n\n"
                    f"Data Synchronization Status:\n"
                    f"• Web Portal & Mobile App: Leaderboards, streaks, ratings, and attendance records for your mentees are fully synchronized!\n"
                    f"• Student Profiles: Individual contest statistics and badges updated.\n\n"
                    f"Tap to view your allocated mentees' contest leaderboard and report."
                )

                res = NotificationService.emit_event(
                    event_type="CONTEST_RESULTS_SYNCED",
                    title=title,
                    body=body,
                    priority="high",
                    recipient_scope="USER",
                    recipient_target=str(faculty.email) if faculty.email else f"STAFF_{faculty.id}",
                    route="/weekly-contest",
                    event_id=f"contest_results_synced_fac_{faculty.id}_{sess_id}",
                )
                if res.get("success"):
                    fac_dispatched += 1
                    created_total += int(res.get("created_count", 0) or 0)
            except Exception as err:
                logger.warning(f"[AUTO_NOTIF] Contest sync broadcast faculty note ({faculty.email}): {err}")

        # 2. Department HODs (strictly their authorized department(s))
        for hod in buckets["hod"]:
            try:
                dept_ids, dept_students = AutomaticNotificationEngine._get_hod_authorized_students(db, hod)
                total_dept = len(dept_students)
                if total_dept == 0:
                    continue

                dept_lbl = ", ".join(dept_code_map.get(did, "Department") for did in dept_ids) or "Department"
                dept_results = [results_by_student[s.id] for s in dept_students if s.id in results_by_student]
                stats = AutomaticNotificationEngine._classify_contest_students(dept_students, dept_results)
                attended_cnt = len(stats["participated_students"])
                absent_students = stats["absent_students"]
                absent_cnt = len(absent_students)
                official_cnt = stats["official_count"]
                virtual_cnt = stats["virtual_count"]
                abs_list_str = AutomaticNotificationEngine._format_absentee_roster(absent_students, limit=12)

                hod_name = hod.full_name or hod.username or "HOD"
                title = f"Dept Contest Published ({dept_lbl}: {attended_cnt}/{total_dept}) — {contest_name}"
                body = (
                    f"Dear {hod_name} (HOD - {dept_lbl}),\n\n"
                    f"Official results and attendance datasets for {contest_name} ({dept_lbl}) have been finalized and published!\n\n"
                    f"Department Contest Summary:\n"
                    f"• Total {dept_lbl} Students: {total_dept}\n"
                    f"• Attended: {attended_cnt} (Official Live: {official_cnt} | Virtual: {virtual_cnt})\n"
                    f"• Absent / Not Attended: {absent_cnt}\n\n"
                    f"Absent / Not Attended ({absent_cnt}):\n"
                    f"{abs_list_str}\n\n"
                    f"Data Synchronization Status:\n"
                    f"• Web Portal & Mobile App: Leaderboards, streaks, ratings, and department attendance records are fully synchronized!\n\n"
                    f"Tap to view department contest standings and export."
                )

                res = NotificationService.emit_event(
                    event_type="CONTEST_RESULTS_SYNCED",
                    title=title,
                    body=body,
                    priority="high",
                    recipient_scope="USER",
                    recipient_target=str(hod.email) if hod.email else f"STAFF_{hod.id}",
                    route="/department-dashboard",
                    event_id=f"contest_results_synced_hod_{hod.id}_{sess_id}",
                )
                if res.get("success"):
                    hod_dispatched += 1
                    created_total += int(res.get("created_count", 0) or 0)
            except Exception as err:
                logger.warning(f"[AUTO_NOTIF] Contest sync broadcast HOD note ({hod.email}): {err}")

        # 3. Admin & Principal (college-wide live totals + real absent count)
        leaders = buckets["leadership"]
        if leaders:
            all_active_students = AutomaticNotificationEngine._get_production_active_students(db)
            if not all_active_students:
                all_active_students = db.query(Student).filter(Student.is_active == True).order_by(Student.reg_no.asc()).all()
            total_students = len(all_active_students) or (session.total_students or 0)
            college_stats = AutomaticNotificationEngine._classify_contest_students(all_active_students, all_results)
            total_attended = len(college_stats["participated_students"])
            absent_students = college_stats["absent_students"]
            official_part = college_stats["official_count"]
            virtual_part = college_stats["virtual_count"]
            not_part = len(absent_students) if all_active_students else max(0, total_students - total_attended)

            for leader in leaders:
                try:
                    l_name = leader.full_name or leader.username or "Admin"
                    title = f"Contest Results Published & Web/App Synced — {contest_name}"
                    body = (
                        f"Dear {l_name},\n\n"
                        f"Official results and attendance datasets for {contest_name} have been finalized and published!\n\n"
                        f"Contest Summary:\n"
                        f"• Total Students Tracked: {total_students}\n"
                        f"• Attended: {total_attended} (Official Live: {official_part} | Virtual: {virtual_part})\n"
                        f"• Absent / Not Attended: {not_part}\n\n"
                        f"Data Synchronization Status:\n"
                        f"• Web Portal & Mobile App: Leaderboards, streaks, ratings, and attendance records are fully synchronized!\n"
                        f"• Student Profiles: Individual contest statistics and badges updated.\n\n"
                        f"Tap to view the updated leaderboards and download the finalized contest report."
                    )
                    res = NotificationService.emit_event(
                        event_type="CONTEST_RESULTS_SYNCED",
                        title=title,
                        body=body,
                        priority="high",
                        recipient_scope="USER",
                        recipient_target=str(leader.email) if leader.email else f"STAFF_{leader.id}",
                        route="/weekly-contest",
                        event_id=f"contest_results_synced_lead_{leader.id}_{sess_id}",
                    )
                    if res.get("success"):
                        leadership_dispatched += 1
                        created_total += int(res.get("created_count", 0) or 0)
                except Exception as err:
                    logger.warning(f"[AUTO_NOTIF] Contest sync broadcast leadership note ({leader.email}): {err}")

        return {
            "success": True,
            "event_type": "CONTEST_RESULTS_SYNCED",
            "session_id": sess_id,
            "created_count": created_total,
            "faculty_dispatched": fac_dispatched,
            "hod_dispatched": hod_dispatched,
            "leadership_dispatched": leadership_dispatched,
        }

    @staticmethod
    def emit_admin_system_alert(db: Session, alert_title: str, alert_message: str, error_details: Optional[str] = None) -> Dict[str, Any]:
        """
        Emits system failure or automation alert to Admin users.
        """
        admin_users = db.query(User).filter(
            User.is_active == True,
            or_(func.lower(User.role) == "admin", func.lower(User.role) == "administrator")
        ).all()

        admin_ids = [str(a.id) for a in admin_users] + [a.email for a in admin_users if a.email]
        if not admin_ids:
            return {"success": False, "error": "No admin users found"}

        idempotency_key = f"admin_alert_{hash(alert_title + alert_message)}_{_today_ist_str()}"

        return NotificationService.emit_event(
            event_type="SYSTEM_AUTOMATION_ALERT",
            title=f"System Alert: {alert_title}",
            body=f"{alert_message}\n\nDetails: {error_details or 'None'}",
            priority="critical",
            recipient_scope="ROLE",
            recipient_target="Admin",
            route="/settings",
            event_id=idempotency_key
        )

    @staticmethod
    def check_and_emit_student_growth(
        db: Session,
        student_id: int,
        old_total: int,
        new_total: int,
        old_timestamp: Optional[datetime.datetime] = None,
        delta_easy: int = 0,
        delta_medium: int = 0,
        delta_hard: int = 0
    ) -> List[Dict[str, Any]]:
        """
        NOTIFICATION TYPE 1: STUDENT GROWTH
        Generates notification when a student's verified solved count genuinely increases.
        Example: 150 -> 201 = +51 solved.
        Flags discrepancies if total decreases unexpectedly instead of reporting false growth.
        """
        results = []
        if new_total <= old_total or old_total <= 0:
            if new_total < old_total and old_total > 0:
                AutomaticNotificationEngine.emit_data_verification_issue(
                    db, student_id,
                    f"Unexpected solved count decrease for student (Previous: {old_total}, New: {new_total}). Snapshot flagged for review."
                )
            return results

        student = db.query(Student).filter_by(id=student_id).first()
        if not student:
            return results

        net_increase = new_total - old_total

        if net_increase > 150:
            AutomaticNotificationEngine.emit_large_growth_review(db, student_id, old_total, new_total)

        now_ist = datetime.datetime.now(tz=IST)
        curr_time_str = now_ist.strftime("%d-%b-%Y %I:%M %p IST")

        if old_timestamp:
            prev_utc = old_timestamp.replace(tzinfo=datetime.timezone.utc) if old_timestamp.tzinfo is None else old_timestamp
            prev_time_str = prev_utc.astimezone(IST).strftime("%d-%b-%Y %I:%M %p IST")
        else:
            prev_time_str = "Previous Verified Snapshot"

        profile_url = student.leetcode_url or (f"https://leetcode.com/{student.username}" if student.username else "N/A")

        title = f"Student Growth — +{net_increase} Problems ({student.name})"
        body = (
            f"Dear Sir/Madam, your assigned student {student.name}'s verified LeetCode solved count "
            f"increased from {old_total} to {new_total}, a net increase of {net_increase} problems since the previous verified fetch.\n\n"
            f"Student Details:\n"
            f"• Student Name: {student.name}\n"
            f"• Register Number: {student.reg_no}\n"
            f"• LeetCode Username: {student.username or 'N/A'}\n"
            f"• Profile Link: {profile_url}\n"
            f"• Previous Verified Total: {old_total} (Recorded: {prev_time_str})\n"
            f"• Current Verified Total: {new_total} (Recorded: {curr_time_str})\n"
            f"• Net Increase: +{net_increase} problems\n"
            f"  [Breakdown: Easy +{delta_easy} | Medium +{delta_medium} | Hard +{delta_hard}]\n\n"
            f"Measurement Window: From {prev_time_str} to {curr_time_str}\n\n"
            f"Tap to view student growth & history details."
        )

        idempotency_key = f"student_growth_{student_id}_{old_total}_{new_total}"

        for u in AutomaticNotificationEngine._get_active_mentors_for_student(db, student_id):
            target_user = str(u.email) if u.email else f"STAFF_{u.id}"
            res_fac = NotificationService.emit_event(
                event_type="STUDENT_GROWTH_ALERT",
                title=title,
                body=body,
                priority="normal",
                recipient_scope="USER",
                recipient_target=target_user,
                entity_type="student",
                entity_id=str(student_id),
                route=f"/student/{student_id}",
                event_id=f"{idempotency_key}_{target_user}"
            )
            results.append(res_fac)

        return results

    @staticmethod
    def check_and_emit_inactivity_review(
        db: Session,
        student_id: Optional[int] = None,
        inactivity_days: int = 7
    ) -> Dict[str, Any]:
        """
        NOTIFICATION TYPE 8: STUDENT INACTIVITY REVIEW
        Scans assigned students who have shown 0 verified increase over the configured review period.
        Alerts authorized mentors with actionable review guidance.
        """
        now_utc = datetime.datetime.now(datetime.timezone.utc)
        cutoff = now_utc - datetime.timedelta(days=inactivity_days)
        today_str = _today_ist_str()

        q = db.query(Student).filter_by(is_active=True)
        if student_id:
            q = q.filter(Student.id == student_id)
        active_students = q.all()
        dispatched_count = 0

        for student in active_students:
            stats = db.query(LeetCodeProfileStats).filter_by(student_id=student.id).first()
            if not stats or stats.sync_status == "failed":
                continue

            last_upd = ensure_utc(cast(Any, stats.last_updated))
            if last_upd and last_upd < cutoff:
                idempotency_key = f"inactivity_review_{student.id}_{today_str}"
                mentors = AutomaticNotificationEngine._get_active_mentors_for_student(db, int(student.id))

                title = f"Student Activity Review: {student.name}"
                body = (
                    f"Dear Sir/Madam, {student.name} ({student.reg_no}) has shown no verified increase "
                    f"in the monitored LeetCode statistics during the configured {inactivity_days}-day review period.\n\n"
                    f"Last verified activity: {last_upd.strftime('%d-%b-%Y') if last_upd else 'N/A'}.\n"
                    f"Please review the student's progress and mentor them."
                )

                for u in mentors:
                    target_user = str(u.email) if u.email else f"STAFF_{u.id}"
                    res = NotificationService.emit_event(
                        event_type="STUDENT_INACTIVITY_REVIEW",
                        title=title,
                        body=body,
                        priority="normal",
                        recipient_scope="USER",
                        recipient_target=target_user,
                        entity_type="student",
                        entity_id=str(student.id),
                        route=f"/student/{student.id}",
                        event_id=f"{idempotency_key}_{target_user}"
                    )
                    if res.get("success"):
                        dispatched_count += 1

        return {"dispatched": dispatched_count, "inactivity_days": inactivity_days}

    @staticmethod
    def check_and_emit_rating_improvement(
        db: Session,
        student_id: int,
        old_rating: float,
        new_rating: float
    ) -> List[Dict[str, Any]]:
        """
        NOTIFICATION TYPE 10: CONTEST RATING IMPROVEMENT
        Notifies the student's authorized mentor when contest rating increases between valid comparable contest records.
        """
        results = []
        if new_rating <= old_rating:
            return results

        student = db.query(Student).filter_by(id=student_id).first()
        if not student:
            return results

        rating_delta = round(new_rating - old_rating, 1)
        now_ist = datetime.datetime.now(tz=IST).strftime("%d-%b-%Y %I:%M %p IST")

        title = f"Contest Rating Improvement: {student.name} (+{rating_delta})"
        body = (
            f"Dear Sir/Madam, your assigned student {student.name} ({student.reg_no}) has achieved a contest rating improvement!\n\n"
            f"• Previous Rating: {round(old_rating, 1)}\n"
            f"• New Verified Rating: {round(new_rating, 1)}\n"
            f"• Net Delta Increase: +{rating_delta} points\n"
            f"• Recorded At: {now_ist}\n\n"
            f"Tap to view student profile."
        )

        idempotency_key = f"rating_improvement_{student_id}_{int(old_rating)}_{int(new_rating)}"

        for u in AutomaticNotificationEngine._get_active_mentors_for_student(db, student_id):
            target_user = str(u.email) if u.email else f"STAFF_{u.id}"
            res = NotificationService.emit_event(
                event_type="CONTEST_RATING_IMPROVED",
                title=title,
                body=body,
                priority="high",
                recipient_scope="USER",
                recipient_target=target_user,
                entity_type="student",
                entity_id=str(student_id),
                route=f"/student/{student_id}",
                event_id=f"{idempotency_key}_{target_user}"
            )
            results.append(res)

        return results

    @staticmethod
    def check_and_emit_new_student_added(db: Session, student_id: int) -> Dict[str, Any]:
        """
        NOTIFICATION TYPE 3: NEW STUDENT ADDED
        Notifies Admin and relevant HOD when a genuinely new student is added to the roster.
        """
        student = db.query(Student).filter_by(id=student_id).first()
        if not student:
            return {"success": False, "error": "Student not found"}

        dept_name = student.department.name if student.department else "N/A"
        now_ist = datetime.datetime.now(tz=IST).strftime("%d-%b-%Y %I:%M %p IST")

        title = f"New Student Enrolled: {student.name} ({student.reg_no})"
        body = (
            f"A new student record has been added to the institutional roster:\n\n"
            f"• Name: {student.name}\n"
            f"• Register Number: {student.reg_no}\n"
            f"• Department: {dept_name}\n"
            f"• Academic Year Level: {student.year_level}\n"
            f"• LeetCode Username: {student.username or 'Not Configured'}\n"
            f"• Created At: {now_ist}\n\n"
            f"Tap to review student assignment and allocation."
        )

        idempotency_key = f"new_student_added_{student_id}"

        res_admin = NotificationService.emit_event(
            event_type="NEW_STUDENT_ADDED",
            title=title,
            body=body,
            priority="normal",
            recipient_scope="ROLE",
            recipient_target="Admin",
            entity_type="student",
            entity_id=str(student_id),
            route=f"/student/{student_id}",
            event_id=f"{idempotency_key}_admin"
        )

        if student.department_id:
            hods = db.query(User).filter(
                User.is_active == True,
                func.lower(User.role) == "hod",
                User.department_id == student.department_id
            ).all()
            for h in hods:
                NotificationService.emit_event(
                    event_type="NEW_STUDENT_ADDED",
                    title=title,
                    body=body,
                    priority="normal",
                    recipient_scope="USER",
                    recipient_target=str(h.email) if h.email else f"STAFF_{h.id}",
                    entity_type="student",
                    entity_id=str(student_id),
                    route=f"/student/{student_id}",
                    event_id=f"{idempotency_key}_hod_{h.id}"
                )

        return res_admin

    @staticmethod
    def check_and_emit_sync_completed_summary(db: Session, job_id: str, summary_data: Dict[str, Any]) -> Dict[str, Any]:
        """
        NOTIFICATION TYPE 6: SYNC COMPLETED
        Reports actual metrics after a sync run finishes persistence operations.
        """
        now_ist = datetime.datetime.now(tz=IST).strftime("%d-%b-%Y %I:%M %p IST")
        total_eligible = (
            summary_data.get("total_eligible")
            if summary_data.get("total_eligible") is not None
            else summary_data.get("total_students", 0)
        )
        fetched = (
            summary_data.get("fetched")
            if summary_data.get("fetched") is not None
            else summary_data.get("full_dataset_synced", summary_data.get("profile_verified", 0))
        )
        updated = (
            summary_data.get("updated")
            if summary_data.get("updated") is not None
            else summary_data.get("full_dataset_synced", summary_data.get("profile_verified", 0))
        )
        unchanged = summary_data.get("unchanged", 0)
        failed = (
            summary_data.get("failed")
            if summary_data.get("failed") is not None
            else summary_data.get("fetch_failed", 0)
        )
        skipped = (
            summary_data.get("skipped")
            if summary_data.get("skipped") is not None
            else (
                summary_data.get("pending_username", 0)
                + summary_data.get("invalid_username", 0)
                + summary_data.get("partial_sync", 0)
            )
        )

        title = f"LeetCode Data Sync Run Completed (Job: {job_id})"
        body = (
            f"LeetCode institutional synchronization run completed at {now_ist}:\n\n"
            f"• Job ID: {job_id}\n"
            f"• Total Eligible Roster: {total_eligible}\n"
            f"• Successfully Fetched: {fetched}\n"
            f"• Profiles Updated: {updated}\n"
            f"• Unchanged Statistics: {unchanged}\n"
            f"• Fetch Failures: {failed}\n"
            f"• Skipped Profiles: {skipped}\n\n"
            f"All verified statistics have been committed to the live database."
        )

        idempotency_key = f"sync_completed_summary_{job_id}"
        return NotificationService.emit_event(
            event_type="SYNC_COMPLETED_SUMMARY",
            title=title,
            body=body,
            priority="normal",
            recipient_scope="ROLE",
            recipient_target="Admin",
            route="/settings",
            event_id=idempotency_key
        )

    @staticmethod
    def check_and_emit_sync_failed_summary(db: Session, job_id: str, error_message: str, affected_count: int = 0) -> Dict[str, Any]:
        """
        NOTIFICATION TYPE 7: SYNC FAILED
        Notifies authorized Admin recipients when a sync run fails or encounters a critical error.
        Preserves previously verified data.
        """
        now_ist = datetime.datetime.now(tz=IST).strftime("%d-%b-%Y %I:%M %p IST")

        title = f"Critical Alert: LeetCode Sync Run Failed (Job: {job_id})"
        body = (
            f"The automatic LeetCode sync job encountered a critical execution failure at {now_ist}:\n\n"
            f"• Job ID: {job_id}\n"
            f"• Failure Reason: {error_message}\n"
            f"• Scope Affected: {affected_count} student records\n"
            f"• Automatic Retry: Scheduled according to resilience policy.\n\n"
            f"Data Safety: Previously verified student data has been preserved intact."
        )

        idempotency_key = f"sync_failed_summary_{job_id}"
        return NotificationService.emit_event(
            event_type="SYNC_FAILED_SUMMARY",
            title=title,
            body=body,
            priority="critical",
            recipient_scope="ROLE",
            recipient_target="Admin",
            route="/settings",
            event_id=idempotency_key
        )

    @staticmethod
    def emit_data_verification_issue(db: Session, student_id: int, issue_description: str) -> Dict[str, Any]:
        """
        ADDITIONAL ALERT A: DATA VERIFICATION ISSUE
        Notifies Admin recipients when student data is missing, inconsistent, or stale after retries.
        """
        student = db.query(Student).filter_by(id=student_id).first()
        s_name = student.name if student else f"Student ID {student_id}"
        s_reg = student.reg_no if student else "N/A"

        title = f"Data Verification Issue: {s_name} ({s_reg})"
        body = (
            f"A data verification issue was flagged for {s_name} ({s_reg}):\n\n"
            f"Details: {issue_description}\n\n"
            f"Previously verified data remains preserved. Please inspect student profile mapping."
        )

        idempotency_key = f"data_verification_issue_{student_id}_{hash(issue_description)}"
        return NotificationService.emit_event(
            event_type="DATA_VERIFICATION_ISSUE",
            title=title,
            body=body,
            priority="high",
            recipient_scope="ROLE",
            recipient_target="Admin",
            route=f"/student/{student_id}",
            event_id=idempotency_key
        )

    @staticmethod
    def emit_account_mapping_issue(db: Session, people_id: str, duplicate_usernames: List[str]) -> Dict[str, Any]:
        """
        ADDITIONAL ALERT B: ACCOUNT MAPPING ISSUE
        Notifies Admin when duplicate or conflicting LeetCode account mappings are detected.
        """
        title = f"Conflicting LeetCode Account Mapping Detected"
        body = (
            f"Duplicate or conflicting student-to-LeetCode-account mappings detected:\n\n"
            f"• Student Identity / People ID: {people_id}\n"
            f"• Conflicting Usernames: {', '.join(str(u) for u in (duplicate_usernames or []))}\n\n"
            f"No automatic merge was performed. Please resolve mapping in administrative console."
        )

        idempotency_key = f"account_mapping_issue_{people_id}_{hash(str(duplicate_usernames))}"
        return NotificationService.emit_event(
            event_type="ACCOUNT_MAPPING_ISSUE",
            title=title,
            body=body,
            priority="high",
            recipient_scope="ROLE",
            recipient_target="Admin",
            route="/settings",
            event_id=idempotency_key
        )

    @staticmethod
    def emit_recovery_completed(db: Session, job_id: str, recovered_count: int) -> Dict[str, Any]:
        """
        ADDITIONAL ALERT C: RECOVERY COMPLETED
        Notifies operational recipients when a previously failed sync or data fetch recovers.
        """
        title = f"Sync Recovery Completed (Job: {job_id})"
        body = (
            f"Operational sync recovery completed successfully:\n\n"
            f"• Job ID: {job_id}\n"
            f"• Recovered Student Profiles: {recovered_count}\n"
            f"• Status: Operational"
        )

        idempotency_key = f"recovery_completed_{job_id}"
        return NotificationService.emit_event(
            event_type="RECOVERY_COMPLETED",
            title=title,
            body=body,
            priority="normal",
            recipient_scope="ROLE",
            recipient_target="Admin",
            route="/settings",
            event_id=idempotency_key
        )

    @staticmethod
    def emit_large_growth_review(db: Session, student_id: int, prev_solved: int, curr_solved: int) -> Dict[str, Any]:
        """
        ADDITIONAL ALERT D: LARGE GROWTH REVIEW
        Flags unusually large jumps (>150 problems in 1 fetch without sub-day proof) for manual review.
        """
        student = db.query(Student).filter_by(id=student_id).first()
        s_name = student.name if student else f"Student ID {student_id}"
        delta = curr_solved - prev_solved

        title = f"Large Growth Review Flagged: {s_name} (+{delta})"
        body = (
            f"Unusually large problem-solving increase detected for {s_name}:\n\n"
            f"• Previous Solved: {prev_solved}\n"
            f"• Current Solved: {curr_solved}\n"
            f"• Net Increase: +{delta} problems\n\n"
            f"This growth exceeds typical single-fetch thresholds and has been flagged for staff verification."
        )

        idempotency_key = f"large_growth_review_{student_id}_{prev_solved}_{curr_solved}"
        for u in AutomaticNotificationEngine._get_active_mentors_for_student(db, student_id):
            target_user = str(u.email) if u.email else f"STAFF_{u.id}"
            NotificationService.emit_event(
                event_type="LARGE_GROWTH_REVIEW",
                title=title,
                body=body,
                priority="high",
                recipient_scope="USER",
                recipient_target=target_user,
                route=f"/student/{student_id}",
                event_id=f"{idempotency_key}_{target_user}"
            )
        return NotificationService.emit_event(
            event_type="LARGE_GROWTH_REVIEW",
            title=title,
            body=body,
            priority="high",
            recipient_scope="ROLE",
            recipient_target="Admin",
            route=f"/student/{student_id}",
            event_id=f"{idempotency_key}_admin"
        )


automatic_engine = AutomaticNotificationEngine()

