from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel


class BlogPostCard(BaseModel):
    """A post as it appears in a list — no body, so the index page can show
    many posts without shipping every word of each one."""
    slug: str
    title_en: str
    title_hy: str
    excerpt_en: str
    excerpt_hy: str
    cover_url: Optional[str] = None
    tag: Optional[str] = None
    author_name: str
    reading_minutes: int
    publish_at: datetime

    model_config = {"from_attributes": True}


class BlogPostOut(BlogPostCard):
    """A post as it appears on its own page."""
    id: int
    body_en: str
    body_hy: str


class BlogPostNeighbour(BaseModel):
    """Just enough of the previous/next post to render its link."""
    slug: str
    title_en: str
    title_hy: str


class BlogPostDetailOut(BaseModel):
    post: BlogPostOut
    # Reading order is by publish date, so "previous" is the post published
    # before this one — resolved server-side because the client holds only
    # one page of the index and generally can't work out the neighbours.
    previous: Optional[BlogPostNeighbour] = None
    next: Optional[BlogPostNeighbour] = None


class BlogListOut(BaseModel):
    posts: List[BlogPostCard]
    total: int
    tags: List[str]


class BlogPostAdminOut(BlogPostOut):
    """Everything the admin table needs, including the fields that are
    deliberately invisible to readers."""
    status: str
    published_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class BlogAdminListOut(BaseModel):
    posts: List[BlogPostAdminOut]
    total: int
    # Counts per status for the tab badges, computed server-side so they
    # reflect every post rather than just the page being shown.
    counts: dict


class BlogPostIn(BaseModel):
    """Create/replace payload. `slug` is optional on create — it's derived
    from the English title when omitted."""
    slug: Optional[str] = None
    title_en: str
    title_hy: str
    excerpt_en: str
    excerpt_hy: str
    body_en: str
    body_hy: str
    cover_url: Optional[str] = None
    tag: Optional[str] = None
    author_name: Optional[str] = None
    reading_minutes: Optional[int] = None
    status: Optional[str] = None
    publish_at: datetime


class BlogPostPatch(BaseModel):
    """Partial update — every field optional so the editor can save one
    change without resending the whole post."""
    slug: Optional[str] = None
    title_en: Optional[str] = None
    title_hy: Optional[str] = None
    excerpt_en: Optional[str] = None
    excerpt_hy: Optional[str] = None
    body_en: Optional[str] = None
    body_hy: Optional[str] = None
    cover_url: Optional[str] = None
    tag: Optional[str] = None
    author_name: Optional[str] = None
    reading_minutes: Optional[int] = None
    status: Optional[str] = None
    publish_at: Optional[datetime] = None
