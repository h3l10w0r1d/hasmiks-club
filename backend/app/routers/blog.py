from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.core.audit import log as audit_log
from app.core.blog import (
    DRAFT, PUBLISHED, SCHEDULED, STATUSES,
    estimate_reading_minutes, publish_due_posts, slugify, unique_slug,
)
from app.core.deps import require_permission
from app.database import get_db
from app.models.blog import BlogPost
from app.models.user import User
from app.schemas.blog import (
    BlogAdminListOut, BlogListOut, BlogPostAdminOut, BlogPostDetailOut,
    BlogPostIn, BlogPostNeighbour, BlogPostOut, BlogPostPatch,
)

router = APIRouter(prefix="/blog", tags=["blog"])

# Anything else would let a typo in the editor publish a post as, say,
# "Published " and have it quietly disappear from the admin's published tab.
_MAX_PAGE = 100


def _published_filter(query):
    """The single definition of "a reader can see this".

    Deliberately keyed on publish_at rather than status: the scheduler that
    maintains `status` is a convenience, so a worker that never woke up must
    not be able to hold back a post whose date has arrived. `draft` is the
    one status that does override the clock — it's the admin's off switch
    for a post that shouldn't go out regardless of its date.
    """
    return query.filter(
        BlogPost.status != DRAFT,
        BlogPost.publish_at <= datetime.now(timezone.utc),
    )


@router.get("/posts", response_model=BlogListOut)
def list_posts(
    db: Session = Depends(get_db),
    limit: int = Query(12, ge=1, le=_MAX_PAGE),
    offset: int = Query(0, ge=0),
    tag: Optional[str] = None,
    q: Optional[str] = None,
):
    """Public index — live posts only, newest first."""
    query = _published_filter(db.query(BlogPost))
    if tag:
        query = query.filter(BlogPost.tag == tag)
    if q:
        needle = f"%{q.strip()}%"
        query = query.filter(or_(
            BlogPost.title_en.ilike(needle), BlogPost.title_hy.ilike(needle),
            BlogPost.excerpt_en.ilike(needle), BlogPost.excerpt_hy.ilike(needle),
        ))

    total = query.count()
    posts = query.order_by(BlogPost.publish_at.desc()).offset(offset).limit(limit).all()

    # Tags come from the live set only, so a filter chip can never lead to an
    # empty page — and never leaks the subject of an unpublished post.
    tag_rows = (
        _published_filter(db.query(BlogPost.tag))
        .filter(BlogPost.tag.isnot(None))
        .distinct()
        .all()
    )
    return BlogListOut(posts=posts, total=total, tags=sorted(t[0] for t in tag_rows if t[0]))


@router.get("/posts/{slug}", response_model=BlogPostDetailOut)
def get_post(slug: str, db: Session = Depends(get_db)):
    post = _published_filter(db.query(BlogPost)).filter(BlogPost.slug == slug).first()
    if not post:
        # 404 rather than 403 for a scheduled-but-not-yet-due post: whether a
        # future post exists at this slug isn't public information.
        raise HTTPException(status_code=404, detail="Post not found")

    previous = (
        _published_filter(db.query(BlogPost))
        .filter(BlogPost.publish_at < post.publish_at)
        .order_by(BlogPost.publish_at.desc())
        .first()
    )
    nxt = (
        _published_filter(db.query(BlogPost))
        .filter(BlogPost.publish_at > post.publish_at)
        .order_by(BlogPost.publish_at.asc())
        .first()
    )
    return BlogPostDetailOut(
        post=BlogPostOut.model_validate(post),
        previous=BlogPostNeighbour.model_validate(previous, from_attributes=True) if previous else None,
        next=BlogPostNeighbour.model_validate(nxt, from_attributes=True) if nxt else None,
    )


# ── admin ─────────────────────────────────────────────────────────────────────

def _apply(post: BlogPost, data: dict, db: Session) -> None:
    """Copy validated fields onto a post, handling the three that aren't a
    straight assignment (slug uniqueness, status vocabulary, reading time)."""
    if "status" in data and data["status"] is not None:
        if data["status"] not in STATUSES:
            raise HTTPException(status_code=422, detail=f"status must be one of {list(STATUSES)}")
        post.status = data.pop("status")

    if data.get("slug"):
        post.slug = unique_slug(db, slugify(data.pop("slug")), exclude_id=post.id)
    else:
        data.pop("slug", None)

    for field, value in data.items():
        if value is not None:
            setattr(post, field, value)

    if not data.get("reading_minutes") and (data.get("body_en") or data.get("body_hy")):
        post.reading_minutes = estimate_reading_minutes(post.body_en, post.body_hy)


@router.get("/admin/posts", response_model=BlogAdminListOut)
def admin_list_posts(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("manage_blog")),
    status: Optional[str] = None,
    q: Optional[str] = None,
    limit: int = Query(50, ge=1, le=_MAX_PAGE),
    offset: int = Query(0, ge=0),
):
    """Every post, including drafts and ones dated into the future."""
    query = db.query(BlogPost)
    if status:
        query = query.filter(BlogPost.status == status)
    if q:
        needle = f"%{q.strip()}%"
        query = query.filter(or_(
            BlogPost.title_en.ilike(needle), BlogPost.title_hy.ilike(needle),
            BlogPost.slug.ilike(needle),
        ))

    total = query.count()
    # Newest-first by date, so "what goes out next" and "what just went out"
    # are both near the top rather than 150 rows apart.
    posts = query.order_by(BlogPost.publish_at.desc()).offset(offset).limit(limit).all()
    counts = dict(db.query(BlogPost.status, func.count(BlogPost.id)).group_by(BlogPost.status).all())
    return BlogAdminListOut(posts=posts, total=total, counts=counts)


@router.get("/admin/posts/{post_id}", response_model=BlogPostAdminOut)
def admin_get_post(
    post_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("manage_blog")),
):
    post = db.query(BlogPost).filter(BlogPost.id == post_id).first()
    if not post:
        raise HTTPException(status_code=404, detail="Post not found")
    return post


@router.post("/admin/posts", response_model=BlogPostAdminOut, status_code=201)
def admin_create_post(
    body: BlogPostIn,
    db: Session = Depends(get_db),
    admin: User = Depends(require_permission("manage_blog")),
):
    data = body.model_dump()
    slug = unique_slug(db, slugify(data.pop("slug") or data["title_en"]))
    post = BlogPost(
        slug=slug,
        publish_at=data.pop("publish_at"),
        status=data.pop("status") or DRAFT,
        **{k: v for k, v in data.items() if v is not None},
    )
    if not body.reading_minutes:
        post.reading_minutes = estimate_reading_minutes(post.body_en, post.body_hy)
    if post.status not in STATUSES:
        raise HTTPException(status_code=422, detail=f"status must be one of {list(STATUSES)}")
    db.add(post)
    audit_log(db, f"create_blog_post: {slug}", admin_id=admin.id, entity_type="blog_post")
    db.commit()
    db.refresh(post)
    return post


@router.patch("/admin/posts/{post_id}", response_model=BlogPostAdminOut)
def admin_update_post(
    post_id: int,
    body: BlogPostPatch,
    db: Session = Depends(get_db),
    admin: User = Depends(require_permission("manage_blog")),
):
    post = db.query(BlogPost).filter(BlogPost.id == post_id).first()
    if not post:
        raise HTTPException(status_code=404, detail="Post not found")
    _apply(post, body.model_dump(exclude_unset=True), db)
    audit_log(db, f"update_blog_post: {post.slug}", admin_id=admin.id,
              entity_type="blog_post", entity_id=post.id)
    db.commit()
    db.refresh(post)
    return post


@router.post("/admin/posts/{post_id}/publish-now", response_model=BlogPostAdminOut)
def admin_publish_now(
    post_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_permission("manage_blog")),
):
    """Pull a post's date forward to this moment and publish it."""
    post = db.query(BlogPost).filter(BlogPost.id == post_id).first()
    if not post:
        raise HTTPException(status_code=404, detail="Post not found")
    now = datetime.now(timezone.utc)
    post.publish_at = now
    post.published_at = now
    post.status = PUBLISHED
    audit_log(db, f"publish_blog_post: {post.slug}", admin_id=admin.id,
              entity_type="blog_post", entity_id=post.id)
    db.commit()
    db.refresh(post)
    return post


@router.post("/admin/posts/{post_id}/unpublish", response_model=BlogPostAdminOut)
def admin_unpublish(
    post_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_permission("manage_blog")),
):
    """Take a live post off the site without deleting it or losing its date.
    Status `draft` is the only thing that overrides publish_at, which is
    exactly what's needed to retract something already out."""
    post = db.query(BlogPost).filter(BlogPost.id == post_id).first()
    if not post:
        raise HTTPException(status_code=404, detail="Post not found")
    post.status = DRAFT
    audit_log(db, f"unpublish_blog_post: {post.slug}", admin_id=admin.id,
              entity_type="blog_post", entity_id=post.id)
    db.commit()
    db.refresh(post)
    return post


@router.delete("/admin/posts/{post_id}")
def admin_delete_post(
    post_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_permission("manage_blog")),
):
    post = db.query(BlogPost).filter(BlogPost.id == post_id).first()
    if not post:
        raise HTTPException(status_code=404, detail="Post not found")
    audit_log(db, f"delete_blog_post: {post.slug}", admin_id=admin.id,
              entity_type="blog_post", entity_id=post.id)
    db.delete(post)
    db.commit()
    return {"deleted": True}


@router.post("/admin/run-scheduler")
def admin_run_scheduler(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("manage_blog")),
):
    """Run the due-post sweep by hand. Only ever needed to reconcile the
    admin list after the worker was down — posts whose date has passed are
    already public either way."""
    return {"published": publish_due_posts(db)}
