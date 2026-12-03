"""Seed the daily blog schedule from the files in scripts/blog_content/.

    python scripts/seed_blog.py            # create/refresh every post
    python scripts/seed_blog.py --dry-run  # show what would change
    python scripts/seed_blog.py --from 2027-01-01   # only this date onward

Idempotent, keyed on slug: running it twice doesn't duplicate anything, and
a post that already exists is updated in place rather than recreated — so
re-running after editing a draft file keeps the same URL.

Deliberately conservative about overwriting: a post that has ALREADY BEEN
PUBLISHED is left completely alone unless --force is passed. Once something
has been public and possibly linked to, quietly rewriting it from a seed
file is the wrong default.

Every post is created with status "scheduled" and a publish_at of 09:00
Yerevan time on its date; from there the app publishes it on its own (see
app/core/blog.py::publish_due_posts).
"""
import argparse
import importlib
import pkgutil
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE.parent))  # the app package
sys.path.insert(0, str(_HERE))         # blog_content, wherever this is run from

import app.main  # noqa: F401  — registers every model (app/models/__init__ is partial)
from app.core.blog import PUBLISHED, SCHEDULED, estimate_reading_minutes, slugify, unique_slug
from app.database import SessionLocal
from app.models.blog import BlogPost

# Yerevan is UTC+4 all year (Armenia dropped DST in 2012), so a fixed offset
# is correct here rather than an approximation.
YEREVAN = timezone(timedelta(hours=4))
PUBLISH_HOUR = 9


def load_posts() -> list[dict]:
    """Every POSTS list from scripts/blog_content/*.py, in date order."""
    import blog_content

    posts: list[dict] = []
    for mod in pkgutil.iter_modules(blog_content.__path__):
        module = importlib.import_module(f"blog_content.{mod.name}")
        posts.extend(getattr(module, "POSTS", []))

    seen: dict[str, str] = {}
    for post in posts:
        if post["date"] in seen:
            raise SystemExit(f"Two posts share the date {post['date']}: {seen[post['date']]} / {post['slug']}")
        seen[post["date"]] = post["slug"]
    return sorted(posts, key=lambda p: p["date"])


def publish_at_for(date_str: str) -> datetime:
    day = datetime.strptime(date_str, "%Y-%m-%d")
    return day.replace(hour=PUBLISH_HOUR, minute=0, tzinfo=YEREVAN).astimezone(timezone.utc)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--force", action="store_true",
                        help="also overwrite posts that are already published")
    parser.add_argument("--from", dest="from_date", help="only seed posts on/after this YYYY-MM-DD")
    args = parser.parse_args()

    posts = load_posts()
    if args.from_date:
        posts = [p for p in posts if p["date"] >= args.from_date]

    db = SessionLocal()
    created = updated = skipped = 0
    try:
        for item in posts:
            slug = item.get("slug") or slugify(item["title_en"])
            row = db.query(BlogPost).filter(BlogPost.slug == slug).first()

            if row and row.status == PUBLISHED and not args.force:
                skipped += 1
                continue

            fields = dict(
                title_en=item["title_en"], title_hy=item["title_hy"],
                excerpt_en=item["excerpt_en"], excerpt_hy=item["excerpt_hy"],
                body_en=item["body_en"], body_hy=item["body_hy"],
                tag=item.get("tag"), cover_url=item.get("cover_url"),
                publish_at=publish_at_for(item["date"]),
                reading_minutes=estimate_reading_minutes(item["body_en"], item["body_hy"]),
            )

            if row:
                for key, value in fields.items():
                    setattr(row, key, value)
                updated += 1
            else:
                db.add(BlogPost(slug=unique_slug(db, slug), status=SCHEDULED, **fields))
                created += 1

        if args.dry_run:
            db.rollback()
            print(f"[dry run] would create {created}, update {updated}, skip {skipped} published")
        else:
            db.commit()
            print(f"created {created}, updated {updated}, skipped {skipped} already-published")
            first, last = posts[0]["date"], posts[-1]["date"]
            print(f"{len(posts)} posts scheduled, {first} → {last}, 09:00 Yerevan each day")
    finally:
        db.close()


if __name__ == "__main__":
    main()
