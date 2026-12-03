"""Daily blog content, one module per month.

Each module exports POSTS: a list of dicts with
    date (YYYY-MM-DD), slug, tag, title_en/_hy, excerpt_en/_hy, body_en/_hy

Bodies are the small HTML subset the blog renders: <p>, <h3>, <ul>/<li>,
<strong>, <em>, <blockquote>.

These are drafts written ahead of time, not published copy — see
scripts/seed_blog.py, which loads them, and docs/blog.md. The Armenian in
particular is a first draft and wants a native read before its date comes
up; a post can be edited in Admin → Blog right up until it publishes.
"""
