from fastapi import APIRouter, Depends, Request, Query
from sqlalchemy.orm import Session
from typing import Optional

from backend.database import get_db
from backend.models import Student

router = APIRouter(prefix="/api/public", tags=["Public Endpoints"])

@router.get("/leaderboard")
async def get_public_leaderboard(
    request: Request,
    limit: int = Query(100, ge=1, le=500),
    page: int = 1,
    paginated: bool = False,
    search: Optional[str] = None,
    sort_by: Optional[str] = "solved_desc",
    dept_id: Optional[int] = None,
    year_level: Optional[str] = None,
    db: Session = Depends(get_db)
):
    """
    Public read-only leaderboard route requiring no authentication.
    """
    from backend.routes.students import get_students
    return await get_students(
        request=request,
        dept_id=dept_id,
        department=None,
        dept=None,
        year_level=year_level,
        section_id=None,
        search=search,
        session_id=None,
        sort_by=sort_by or "solved_desc",
        min_solved=None,
        max_solved=None,
        verified_only=False,
        paginated=paginated,
        page=page,
        limit=limit,
        college=None,
        request_db=db
    )

@router.get("/verify-certificate/{cert_code}")
def verify_certificate(cert_code: str, db: Session = Depends(get_db)):
    """
    Public verification endpoint alias forwarding to the canonical certificate verifier.
    """
    from backend.routes.certificates import verify_certificate_public
    return verify_certificate_public(verification_id=cert_code, db=db)

@router.get("/stats")
def get_public_stats(db: Session = Depends(get_db)):
    """
    Lightweight endpoint to fetch total and verified student counts for public displays
    using single-pass SQL aggregations with RAM caching.
    """
    from sqlalchemy import func, case
    from backend.models import Department
    from backend.cache import cache
    from backend.constants import is_production_department, get_test_student_exclusion_clauses

    def _compute_stats():
        prod_dept_ids = [
            d.id for d in db.query(Department).all()
            if is_production_department(str(d.code or ""), str(d.name or ""))
        ]
        base_filter = [Student.is_active == True, *get_test_student_exclusion_clauses(Student)]
        if prod_dept_ids:
            base_filter.append(Student.department_id.in_(prod_dept_ids))

        stats = db.query(
            func.count(Student.id).label("total"),
            func.count(case((Student.is_active == True, 1))).label("active"),
            func.count(case((Student.username.isnot(None) & (Student.username != ''), 1))).label("with_handle"),
            func.count(func.distinct(case((Student.department_id.isnot(None), Student.department_id)))).label("dept_count"),
        ).filter(*base_filter).first()

        total = getattr(stats, "total", 0) or 0
        active = getattr(stats, "active", 0) or 0
        with_handle = getattr(stats, "with_handle", 0) or 0
        dept_count = getattr(stats, "dept_count", 0) or 0

        return {
            "total": total,
            "active": active,
            "inactive": max(0, total - active),
            "verified": with_handle,
            "with_leetcode_handle": with_handle,
            "without_leetcode_handle": max(0, total - with_handle),
            "department_count": dept_count,
        }

    try:
        return cache.get_or_compute("public_stats_v1", _compute_stats, ttl_seconds=300, tags=["students", "departments"])
    except Exception as e:
        return {"total": 0, "active": 0, "inactive": 0, "verified": 0, "department_count": 0, "error": str(e)}


@router.get("/whats-new")
def get_public_whats_new():
    """
    Returns the latest human-readable release highlights parsed from CHANGELOG.md
    together with a deterministic revision_id so Web and Android APK clients show
    each new deployment update once per user without manual version edits.
    """
    import hashlib
    import pathlib
    import re
    from backend.cache import cache

    def _clean_markdown(text: str) -> str:
        # Remove inline parenthetical file lists like (`foo.ts`, `bar.py`)
        cleaned = re.sub(r"\s*\((?:`[^`]+`(?:,\s*)?)+\)", "", text)
        # Remove markdown links [label](url) -> label
        cleaned = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", cleaned)
        # Strip bold/code markers and leading non-ASCII decorative icons
        cleaned = cleaned.replace("**", "").replace("`", "")
        cleaned = re.sub(r"^[^\w\d]+", "", cleaned).strip()
        cleaned = re.sub(r"\s{2,}", " ", cleaned)
        return cleaned

    def _build_release_notes():
        repo_root = pathlib.Path(__file__).resolve().parents[2]
        changelog_path = repo_root / "CHANGELOG.md"
        version = "4.9.3"
        date_str = ""
        title = "Platform Update"
        raw_section = ""

        if changelog_path.exists():
            text = changelog_path.read_text(encoding="utf-8", errors="ignore")
            sections = re.split(r"(?=^###\s+\[)", text, flags=re.MULTILINE)
            for sec in sections:
                hdr = re.match(r"^###\s+\[([^\]]+)\]\s*(?:-\s*([0-9-]+))?(?:\s*\(([^)]+)\))?", sec.strip())
                if hdr:
                    version = (hdr.group(1) or version).strip()
                    date_str = (hdr.group(2) or "").strip()
                    title = (hdr.group(3) or "Platform Update").strip()
                    raw_section = sec.strip()
                    break

        highlights = []
        if raw_section:
            for line in raw_section.splitlines()[1:]:
                stripped = line.strip()
                if not stripped.startswith("- "):
                    continue
                body = stripped[2:].strip()
                if ":" in body:
                    raw_label, raw_detail = body.split(":", 1)
                else:
                    raw_label, raw_detail = "Update", body
                label = _clean_markdown(raw_label)
                detail = _clean_markdown(raw_detail)
                # Skip pure APK binary size / SHA-256 packaging lines for end users
                if label.lower().startswith("signed play store") or "sha-256" in detail.lower():
                    continue
                if len(detail) > 150:
                    detail = detail[:147].rstrip(" ,.;") + "..."
                if label and detail:
                    highlights.append({"label": label, "detail": detail})
                if len(highlights) >= 4:
                    break

        digest_source = f"{version}|{title}|" + "|".join(
            f"{h['label']}:{h['detail']}" for h in highlights
        )
        rev_hash = hashlib.sha256(digest_source.encode("utf-8")).hexdigest()[:8]
        return {
            "version": version,
            "date": date_str,
            "title": title,
            "revision_id": f"{version}-{rev_hash}",
            "highlights": highlights,
        }

    return cache.get_or_compute("public_whats_new_v1", _build_release_notes, ttl_seconds=120, tags=["system"])


