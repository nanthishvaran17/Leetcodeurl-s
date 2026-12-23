import datetime
from typing import Any, Dict, Optional, Tuple
from sqlalchemy.orm import Session
from backend.models import LeetCodeBadge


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
