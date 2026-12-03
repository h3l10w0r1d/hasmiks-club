from sqlalchemy import Column, Integer, String, Text, DateTime, Index
from sqlalchemy.sql import func

from app.database import Base


class BlogPost(Base):
    """One bilingual blog post, written ahead of time and published on a date.

    Scheduling model — the important part: a post is public when
    `publish_at <= now()` and its status isn't `draft`. That time comparison,
    not the `status` column, is the source of truth for what readers see
    (see app/routers/blog.py::_published_filter). The scheduler job in
    main.py only flips `scheduled` -> `published` and stamps `published_at`
    so the admin list reads honestly; if that job never runs — the worker
    restarted, the dyno slept, APScheduler died — today's post still appears
    on time. A status-driven design would have silently stopped publishing.

    status values:
      draft      — never public, whatever publish_at says. The off switch.
      scheduled  — will become public by itself once publish_at arrives.
      published  — publish_at has passed and the scheduler has seen it.
    """
    __tablename__ = "blog_posts"

    id = Column(Integer, primary_key=True, index=True)

    # URL path segment (/blog/<slug>). ASCII-only and derived from the English
    # title: Armenian titles can't produce a readable or linkable slug, and the
    # same slug has to serve both language versions of the page.
    slug = Column(String(160), unique=True, index=True, nullable=False)

    title_en = Column(String(300), nullable=False)
    title_hy = Column(String(300), nullable=False)
    # One- or two-sentence summary for the index cards, the <meta
    # description> the prerender pass emits, and link previews.
    excerpt_en = Column(Text, nullable=False)
    excerpt_hy = Column(Text, nullable=False)
    # Post body as a small, fixed subset of HTML (<p>, <h3>, <ul>/<li>,
    # <strong>, <em>, <blockquote>) — rendered with dangerouslySetInnerHTML,
    # so everything written here is trusted, admin-authored content.
    body_en = Column(Text, nullable=False)
    body_hy = Column(Text, nullable=False)

    cover_url = Column(String, nullable=True)
    # Single free-text category ("culture", "recipes", ...) used for the
    # filter chips on /blog. Not a table of its own: the set is small, admin-
    # chosen, and never needs anything attached to it.
    tag = Column(String(64), nullable=True, index=True)
    author_name = Column(String(120), nullable=False, server_default="Hasmik's Club")
    # Stored rather than computed per request so both languages agree on one
    # number and the figure can be corrected by hand when it reads wrong.
    reading_minutes = Column(Integer, nullable=False, server_default="3")

    status = Column(String(16), nullable=False, server_default="draft", index=True)
    publish_at = Column(DateTime(timezone=True), nullable=False, index=True)
    # When the scheduler actually flipped it. Nullable because a scheduled
    # post that hasn't come due yet has never been published, and deliberately
    # distinct from publish_at so a late worker is visible rather than hidden.
    published_at = Column(DateTime(timezone=True), nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())


# The two hot queries: "what is live, newest first" for the public index, and
# "what is due" for the scheduler. Both filter status + publish_at together.
Index("ix_blog_posts_status_publish_at", BlogPost.status, BlogPost.publish_at)
