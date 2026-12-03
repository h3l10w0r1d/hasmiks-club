# The blog, and how the scheduling works

A daily bilingual journal at `/blog`. Posts are written ahead of time and go
public on their own date — nobody has to click anything on the day.

## The one thing to understand

**A post is public when `publish_at <= now()` and its status isn't `draft`.**

That time comparison is the source of truth, not the `status` column. The
scheduler job only relabels `scheduled` → `published` and stamps
`published_at` so the admin list reads honestly. If that job never runs — the
worker restarted, the service slept, APScheduler died — **today's post still
appears on time**. A status-driven design would have silently stopped
publishing, and nobody would have noticed for days.

Consequences worth knowing:

- A post sitting in the admin list as `scheduled` with a past date **is
  already live**. The Blog tab shows it as **Live** for exactly this reason.
- `draft` is the only status that overrides the clock. It's the off switch,
  and it's also how you retract something already published (Take off the
  site).
- Running the sweep by hand (Admin → Blog, or `POST /blog/admin/run-scheduler`)
  only reconciles labels. It never makes a post public earlier than its date.

## Pieces

| Where | What |
| --- | --- |
| `app/models/blog.py` | `blog_posts` — both languages in one row |
| `app/core/blog.py` | slugs, reading time, `publish_due_posts()` |
| `app/routers/blog.py` | public `/blog/posts`, admin CRUD under `/blog/admin` |
| `app/main.py` | `_publish_due_blog_posts`, every 15 minutes |
| `scripts/seed_blog.py` | loads the drafts in `scripts/blog_content/` |
| `frontend/src/pages/BlogPage.jsx` | the index, tag chips, search |
| `frontend/src/pages/BlogPostPage.jsx` | one post, prev/next, JSON-LD |
| `frontend/src/components/admin/BlogPostsCard.jsx` | Admin → Blog |

Permission: `manage_blog`. Admins have it automatically (role `admin` gets
every permission); moderators do **not** by default — grant it per person in
Admin → Roles.

## Writing and scheduling

Day to day, use **Admin → Blog**. "New post" defaults to 09:00 tomorrow,
because the point is to schedule ahead; status `scheduled` means it publishes
itself.

Bodies are a small HTML subset: `<p>`, `<h3>`, `<ul>`/`<li>`, `<strong>`,
`<em>`, `<blockquote>`. Anything else is stripped when rendered.

### Bulk-loading a run of posts

`scripts/blog_content/` holds one module per batch, each exporting `POSTS`
(date, slug, tag, titles, excerpts, bodies). Then:

```bash
python scripts/seed_blog.py --dry-run     # show what would change
python scripts/seed_blog.py               # create/update
python scripts/seed_blog.py --from 2027-01-01
```

Idempotent on slug: re-running updates in place and keeps the URL. **A post
that has already been published is skipped** unless you pass `--force` —
rewriting something that has been public and possibly linked is not a safe
default.

Publish time is 09:00 Yerevan (UTC+4 year-round; Armenia has no DST).

## SEO

`frontend/scripts/prerender.js` snapshots `/blog` plus the newest
`BLOG_PRERENDER_LIMIT` (30) posts, and lists **every** published post in
`sitemap.xml`. Older posts still render client-side; they just don't ship
pre-rendered HTML.

**Known limitation:** the sitemap is built at deploy time, so a post that goes
live after the last deploy isn't in it until the next build. For a daily blog
that means the sitemap can lag. The fix, if it matters, is a dynamic
`/blog/sitemap.xml` served by the backend.

## Dates in Armenian

`frontend/src/utils/blog.js` formats Armenian dates from a hard-coded month
table rather than `Intl`. Plenty of browsers ship no `hy-AM` locale data —
Chrome resolves it straight to `en-US` — so `toLocaleDateString('hy-AM', …)`
silently prints "October 30, 2026" on the Armenian side of the site. Don't
"simplify" that back to `Intl`.

(The same bug is still live on `EventsPage`, which formats event dates with
`hy-AM`.)
