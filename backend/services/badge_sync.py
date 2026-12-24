import datetime
from typing import Any, Dict, Optional, Tuple
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from backend.models import (
    LeetCodeBadge,
    LeetCodeContest,
    LeetCodeContestRatingHistory,
    LeetCodeLanguageStats,
    LeetCodeSubmission,
    LeetCodeTopicStats,
)


def _parse_awarded_at(raw_val: Any) -> Optional[datetime.datetime]:
    """Parses a badge award date string/datetime from LeetCode GraphQL into datetime."""
    if raw_val is None:
        return None
    if isinstance(raw_val, datetime.datetime):
        return raw_val
    if isinstance(raw_val, datetime.date):
        return datetime.datetime(raw_val.year, raw_val.month, raw_val.day)
    if isinstance(raw_val, str):
        val = raw_val.strip()
        if not val:
            return None
        for fmt in ("%Y-%m-%d", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M:%SZ"):
            try:
                return datetime.datetime.strptime(val[:19], fmt)
            except ValueError:
                continue
        try:
            return datetime.datetime.fromisoformat(val.replace("Z", "+00:00"))
        except ValueError:
            return None
    return None


def sync_student_badges(
    db: Session, student_id: int, badges_payload: Any
) -> Tuple[int, int]:
    """
    Reconciles lc_badges for a student against LeetCode's current live badges list.

    Only acts when badges_payload is an explicit list (from a successful GraphQL
    matchedUser response) so network/timeout failures never prune verified badges.
    Removes any stale/revoked badges (e.g. Knight/Guardian after rating drop) that
    are no longer present in live matchedUser.badges[].

    Returns (upserted_count, removed_count).
    """
    if not isinstance(badges_payload, list):
        return (0, 0)

    live_by_id: Dict[str, Dict[str, Any]] = {}
    for b in badges_payload:
        if not isinstance(b, dict):
            continue
        bid = str(b.get("badge_id") or b.get("id") or "").strip()
        if bid:
            live_by_id[bid] = b

    existing_rows = (
        db.query(LeetCodeBadge)
        .filter(LeetCodeBadge.student_id == student_id)
        .all()
    )

    existing_by_id: Dict[str, LeetCodeBadge] = {}
    removed_count = 0
    for row in existing_rows:
        if row.badge_id not in live_by_id:
            db.delete(row)
            removed_count += 1
        else:
            existing_by_id[row.badge_id] = row

    upserted_count = 0
    for bid, b in live_by_id.items():
        display_name = b.get("display_name") or b.get("displayName")
        icon_url = b.get("icon_url") or b.get("icon")
        awarded_dt = _parse_awarded_at(b.get("awarded_at") or b.get("creationDate"))

        existing_b = existing_by_id.get(bid)
        if existing_b is None:
            existing_b = LeetCodeBadge(
                student_id=student_id,
                badge_id=bid,
                display_name=display_name,
                icon_url=icon_url,
                awarded_at=awarded_dt,
            )
            db.add(existing_b)
        else:
            existing_b.display_name = display_name
            existing_b.icon_url = icon_url
            if awarded_dt is not None:
                existing_b.awarded_at = awarded_dt
        upserted_count += 1

    return (upserted_count, removed_count)


def sync_student_languages(
    db: Session,
    student_id: int,
    languages_payload: Any,
    now_dt: Optional[datetime.datetime] = None,
) -> Tuple[int, int]:
    """Reconciles lc_language_stats against live LeetCode languageProblemCount."""
    if not isinstance(languages_payload, list):
        return (0, 0)

    ts = now_dt or datetime.datetime.now(datetime.timezone.utc)
    live_by_name: Dict[str, int] = {}
    for l_item in languages_payload:
        if not isinstance(l_item, dict):
            continue
        l_name = str(l_item.get("language_name") or l_item.get("language") or "").strip()
        if not l_name:
            continue
        live_by_name[l_name] = int(l_item.get("problems_solved") or 0)

    existing_rows = (
        db.query(LeetCodeLanguageStats)
        .filter(LeetCodeLanguageStats.student_id == student_id)
        .all()
    )
    existing_by_name: Dict[str, LeetCodeLanguageStats] = {}
    removed_count = 0
    for row in existing_rows:
        if row.language_name not in live_by_name:
            db.delete(row)
            removed_count += 1
        else:
            existing_by_name[row.language_name] = row

    upserted_count = 0
    for l_name, solved in live_by_name.items():
        existing_l = existing_by_name.get(l_name)
        if existing_l is None:
            existing_l = LeetCodeLanguageStats(
                student_id=student_id,
                language_name=l_name,
                problems_solved=solved,
            )
            db.add(existing_l)
        else:
            existing_l.problems_solved = solved
        setattr(existing_l, "fetched_at", ts)
        upserted_count += 1

    return (upserted_count, removed_count)


def sync_student_topics(
    db: Session,
    student_id: int,
    skills_payload: Any,
    now_dt: Optional[datetime.datetime] = None,
) -> Tuple[int, int]:
    """Reconciles lc_topic_stats against live LeetCode tagProblemCounts."""
    if not isinstance(skills_payload, list):
        return (0, 0)

    ts = now_dt or datetime.datetime.now(datetime.timezone.utc)
    live_by_name: Dict[str, Dict[str, Any]] = {}
    for s_item in skills_payload:
        if not isinstance(s_item, dict):
            continue
        t_name = str(s_item.get("topic_name") or s_item.get("topic") or "").strip()
        if not t_name:
            continue
        solved = int(s_item.get("problems_solved") or s_item.get("solved") or 0)
        if solved <= 0:
            continue
        live_by_name[t_name] = {
            "topic_slug": str(s_item.get("topic_slug") or ""),
            "problems_solved": solved,
            "topic_tier": str(s_item.get("topic_tier") or s_item.get("tier") or "intermediate"),
        }

    existing_rows = (
        db.query(LeetCodeTopicStats)
        .filter(LeetCodeTopicStats.student_id == student_id)
        .all()
    )
    existing_by_name: Dict[str, LeetCodeTopicStats] = {}
    removed_count = 0
    for row in existing_rows:
        if row.topic_name not in live_by_name:
            db.delete(row)
            removed_count += 1
        else:
            existing_by_name[row.topic_name] = row

    upserted_count = 0
    for t_name, meta in live_by_name.items():
        existing_t = existing_by_name.get(t_name)
        if existing_t is None:
            existing_t = LeetCodeTopicStats(
                student_id=student_id,
                topic_name=t_name,
            )
            db.add(existing_t)
        existing_t.topic_slug = meta["topic_slug"]
        existing_t.problems_solved = meta["problems_solved"]
        existing_t.topic_tier = meta["topic_tier"]
        setattr(existing_t, "fetched_at", ts)
        upserted_count += 1

    return (upserted_count, removed_count)


def sync_student_contest_summary(
    db: Session,
    student_id: int,
    contest_rating: Optional[float] = None,
    contest_global_ranking: Optional[int] = None,
    attended_count: Optional[int] = None,
    top_percentage: Optional[float] = None,
    recent_contest_name: Optional[str] = None,
    recent_contest_type: Optional[str] = None,
    now_dt: Optional[datetime.datetime] = None,
) -> LeetCodeContest:
    """Upserts lc_contest summary so attended_count and ranking match live LeetCode."""
    ts = now_dt or datetime.datetime.now(datetime.timezone.utc)
    lc_c = (
        db.query(LeetCodeContest)
        .filter(LeetCodeContest.student_id == student_id)
        .first()
    )
    if lc_c is None:
        lc_c = LeetCodeContest(student_id=student_id)
        db.add(lc_c)
    if contest_rating is not None:
        lc_c.contest_rating = contest_rating
    if contest_global_ranking is not None:
        lc_c.contest_global_ranking = contest_global_ranking
    if attended_count is not None:
        lc_c.attended_count = int(attended_count)
    if top_percentage is not None:
        lc_c.top_percentage = top_percentage
    if recent_contest_name is not None:
        lc_c.most_recent_contest_name = recent_contest_name
    if recent_contest_type is not None:
        lc_c.most_recent_contest_type = recent_contest_type
    setattr(lc_c, "fetched_at", ts)
    return lc_c


def sync_student_contest_history(
    db: Session,
    student_id: int,
    history_payload: Any,
    prune: bool = True,
) -> Tuple[int, int]:
    """
    Reconciles lc_contest_rating_history against live LeetCode userContestRankingHistory.
    Prunes ghost/stale contest rows (e.g. from a previous handle) when live history is provided.
    """
    if not isinstance(history_payload, list):
        return (0, 0)

    all_live_names = {
        str(h.get("contest_name") or "").strip()
        for h in history_payload
        if isinstance(h, dict) and str(h.get("contest_name") or "").strip()
    }

    existing_rows = (
        db.query(LeetCodeContestRatingHistory)
        .filter(LeetCodeContestRatingHistory.student_id == student_id)
        .all()
    )
    by_name: Dict[str, LeetCodeContestRatingHistory] = {}
    removed_count = 0
    for row in existing_rows:
        cname = (row.contest_name or "").strip()
        if prune and all_live_names and cname not in all_live_names:
            db.delete(row)
            removed_count += 1
        elif cname:
            if cname in by_name:
                db.delete(row)
                removed_count += 1
            else:
                by_name[cname] = row

    upserted_count = 0
    for hist in history_payload:
        if not isinstance(hist, dict):
            continue
        c_name = str(hist.get("contest_name") or "").strip()
        if not c_name:
            continue
        is_att = bool(hist.get("attended", False))
        p_solved = int(hist.get("problems_solved") or 0)
        c_rank = hist.get("contest_rank")
        if c_rank is not None and int(c_rank) <= 0:
            c_rank = None

        existing_hist = by_name.get(c_name)
        if not existing_hist and not is_att and p_solved <= 0:
            continue
        if existing_hist is None:
            existing_hist = LeetCodeContestRatingHistory(
                student_id=student_id,
                contest_name=c_name,
                attended=is_att,
            )
            db.add(existing_hist)
            by_name[c_name] = existing_hist

        existing_hist.attended = is_att
        existing_hist.contest_type = hist.get("contest_type")
        existing_hist.contest_start_time = hist.get("contest_start_time")
        existing_hist.problems_solved = p_solved
        existing_hist.total_problems = hist.get("total_problems", 4)
        existing_hist.finish_time_seconds = hist.get("finish_time_seconds")
        existing_hist.contest_rank = c_rank
        existing_hist.rating_after = hist.get("rating_after")
        upserted_count += 1

    return (upserted_count, removed_count)


def sync_student_submissions(
    db: Session,
    student_id: int,
    submissions_payload: Any,
    *,
    default_status: str = "Accepted",
    now_dt: Optional[datetime.datetime] = None,
) -> int:
    """
    Safely upserts recent LeetCodeSubmission rows for a student without
    autoflush IntegrityError or PendingRollbackError on duplicate timestamps/concurrent writes.
    """
    if not isinstance(submissions_payload, list) or not submissions_payload:
        return 0

    base_now = (now_dt or datetime.datetime.now(datetime.timezone.utc))
    if base_now.tzinfo is not None:
        base_now = base_now.astimezone(datetime.timezone.utc).replace(tzinfo=None)

    deduped: Dict[Tuple[str, datetime.datetime], Dict[str, Any]] = {}
    for sub in submissions_payload:
        if not isinstance(sub, dict):
            continue
        tslug = str(sub.get("title_slug") or "").strip()
        if not tslug:
            continue
        raw_ts = sub.get("submission_timestamp")
        if raw_ts is None:
            raw_ts = sub.get("timestamp")
        try:
            ts_int = int(raw_ts) if raw_ts is not None else 0
        except (TypeError, ValueError):
            ts_int = 0

        if ts_int > 0:
            dt_val = datetime.datetime.fromtimestamp(ts_int, tz=datetime.timezone.utc).replace(tzinfo=None)
        else:
            dt_val = base_now

        key = (tslug, dt_val)
        if key not in deduped:
            deduped[key] = sub
        else:
            # Merge missing metadata if duplicate entry appears in payload
            prev = deduped[key]
            for fld in ("lang", "runtime_display", "memory_display", "title", "status_display"):
                if not prev.get(fld) and sub.get(fld):
                    prev[fld] = sub.get(fld)

    if not deduped:
        return 0

    with db.no_autoflush:
        existing_rows = (
            db.query(LeetCodeSubmission)
            .filter(LeetCodeSubmission.student_id == student_id)
            .all()
        )
        existing_map: Dict[Tuple[str, datetime.datetime], LeetCodeSubmission] = {}
        for row in existing_rows:
            ts_key = row.submission_timestamp
            if ts_key is not None and getattr(ts_key, "tzinfo", None) is not None:
                ts_key = ts_key.astimezone(datetime.timezone.utc).replace(tzinfo=None)
            if row.title_slug and ts_key is not None:
                existing_map[(str(row.title_slug).strip(), ts_key)] = row

        stored = 0
        for (tslug, dt_val), sub in deduped.items():
            existing = existing_map.get((tslug, dt_val))
            if existing is None:
                try:
                    with db.begin_nested():
                        new_row = LeetCodeSubmission(
                            student_id=student_id,
                            title_slug=tslug,
                            title=sub.get("title"),
                            lang=sub.get("lang"),
                            status_display=sub.get("status_display") or default_status,
                            runtime_display=sub.get("runtime_display"),
                            memory_display=sub.get("memory_display"),
                            submission_timestamp=dt_val,
                        )
                        db.add(new_row)
                    existing_map[(tslug, dt_val)] = new_row
                    stored += 1
                except IntegrityError:
                    # Another concurrent writer inserted the same submission first; keep outer session healthy
                    pass
            else:
                if not existing.lang and sub.get("lang"):
                    existing.lang = sub.get("lang")
                if not existing.runtime_display and sub.get("runtime_display"):
                    existing.runtime_display = sub.get("runtime_display")
                if not existing.memory_display and sub.get("memory_display"):
                    existing.memory_display = sub.get("memory_display")
                if not existing.title and sub.get("title"):
                    existing.title = sub.get("title")

        return stored


