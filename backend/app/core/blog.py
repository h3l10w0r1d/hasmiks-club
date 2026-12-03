"""Blog scheduling helpers — slug generation and the due-post sweep.

Kept out of the router so main.py's scheduler job doesn't have to import a
router module just to run the sweep, the same way promo.py sits beside the
routers that use it.
"""
import re
import unicodedata
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy.orm import Session

from app.models.blog import BlogPost

DRAFT = "draft"
SCHEDULED = "scheduled"
PUBLISHED = "published"
STATUSES = (DRAFT, SCHEDULED, PUBLISHED)

_SLUG_STRIP = re.compile(r"[^a-z0-9]+")


def slugify(value: str, max_length: int = 150) -> str:
    """An ASCII, URL-safe slug. Armenian input collapses to nothing useful
    here by design — callers derive slugs from the English title, and fall
    back to a dated slug when that leaves an empty string."""
    normalized = unicodedata.normalize("NFKD", value or "")
    ascii_only = normalized.encode("ascii", "ignore").decode("ascii").lower()
    slug = _SLUG_STRIP.sub("-", ascii_only).strip("-")
    return slug[:max_length].strip("-")


def unique_slug(db: Session, desired: str, *, exclude_id: Optional[int] = None) -> str:
    """`desired`, or `desired-2`, `desired-3`... if it's taken. `exclude_id`
    lets a post keep its own slug while being edited."""
    base = desired or f"post-{datetime.now(timezone.utc):%Y-%m-%d}"
    candidate, suffix = base, 1
    while True:
        query = db.query(BlogPost).filter(BlogPost.slug == candidate)
        if exclude_id is not None:
            query = query.filter(BlogPost.id != exclude_id)
        if not query.first():
            return candidate
        suffix += 1
        candidate = f"{base[:150 - len(str(suffix)) - 1]}-{suffix}"


def estimate_reading_minutes(*bodies: str) -> int:
    """Longest of the supplied language versions at ~200 words/minute, floored
    at 1 — a reader only reads one of them, so averaging would understate it."""
    best = 0
    for body in bodies:
        words = len(re.sub(r"<[^>]+>", " ", body or "").split())
        best = max(best, words)
    return max(1, round(best / 200))


def publish_due_posts(db: Session) -> int:
    """Flip every scheduled post whose time has come, and report how many.

    Idempotent — it only ever selects rows still marked `scheduled`, so
    running it twice in a row (or on top of a run that half-finished) does
    nothing the second time. Note this sweep is a bookkeeping convenience,
    NOT what makes a post public: the public queries filter on publish_at
    directly, so a post still goes live on time even if this never runs.
    """
    now = datetime.now(timezone.utc)
    due = (
        db.query(BlogPost)
        .filter(BlogPost.status == SCHEDULED, BlogPost.publish_at <= now)
        .all()
    )
    for post in due:
        post.status = PUBLISHED
        post.published_at = now
    if due:
        db.commit()
    return len(due)
