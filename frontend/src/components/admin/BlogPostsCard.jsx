import { useEffect, useState, useCallback } from 'react'
import { Plus, Trash2, ExternalLink, Send, EyeOff, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '../ui/button'
import { Badge } from '../ui/badge'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../ui/card'
import { Input } from '../ui/input'
import { Textarea } from '../ui/textarea'
import { Field, fmtDateTime } from '../ui/AdminShared'
import {
  adminListPosts, adminCreatePost, adminUpdatePost,
  adminPublishNow, adminUnpublish, adminDeletePost,
} from '../../api/blog'

const PAGE = 25

const TAGS = ['culture', 'recipes', 'gatherings', 'wellbeing', 'stories', 'yerevan', 'traditions']

const EMPTY = {
  slug: '', title_en: '', title_hy: '', excerpt_en: '', excerpt_hy: '',
  body_en: '', body_hy: '', cover_url: '', tag: '', author_name: '',
  status: 'scheduled', publish_at: '',
}

// <input type="datetime-local"> carries no timezone; send an ISO instant.
const toIso = (v) => (v ? new Date(v).toISOString() : null)
const toLocalInput = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function StatusBadge({ post }) {
  const due = new Date(post.publish_at) <= new Date()
  if (post.status === 'draft') return <Badge variant="secondary">Draft</Badge>
  // A scheduled post whose time has passed is already public — the sweep just
  // hasn't relabelled it yet. Saying "Scheduled" here would be a lie.
  if (post.status === 'published' || due) return <Badge>Live</Badge>
  return <Badge variant="outline">Scheduled</Badge>
}

/** The Blog tab — writes posts and schedules the date each one goes public.
 * Posts publish themselves when their date arrives; nothing here has to be
 * clicked on the day. */
export default function BlogPostsCard({ flash }) {
  const [data, setData] = useState(null)
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)

  const [form, setForm] = useState(EMPTY)
  const [editingId, setEditingId] = useState(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const id = setTimeout(() => { setQuery(search.trim()); setPage(0) }, 350)
    return () => clearTimeout(id)
  }, [search])

  // Bumped after a save/publish/delete to re-run the fetch effect below.
  // Reloading this way (rather than calling a loader straight from the
  // effect) keeps every setState inside a promise callback or an event
  // handler, which is what react-hooks/set-state-in-effect asks for.
  const [reloadKey, setReloadKey] = useState(0)
  const reload = useCallback(() => setReloadKey((n) => n + 1), [])

  useEffect(() => {
    let alive = true
    adminListPosts({
      limit: PAGE, offset: page * PAGE,
      ...(status ? { status } : {}), ...(query ? { q: query } : {}),
    })
      .then((d) => { if (alive) setData(d) })
      .catch(() => { if (alive) setData({ posts: [], total: 0, counts: {} }) })
    return () => { alive = false }
  }, [page, status, query, reloadKey])

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const startCreate = () => {
    // Default to tomorrow morning: the whole point is scheduling ahead, and
    // "now" would publish the moment it's saved.
    const t = new Date()
    t.setDate(t.getDate() + 1)
    t.setHours(9, 0, 0, 0)
    setForm({ ...EMPTY, publish_at: toLocalInput(t.toISOString()) })
    setEditingId(null); setError(''); setOpen(true)
  }

  const startEdit = (p) => {
    setForm({
      slug: p.slug, title_en: p.title_en, title_hy: p.title_hy,
      excerpt_en: p.excerpt_en, excerpt_hy: p.excerpt_hy,
      body_en: p.body_en, body_hy: p.body_hy,
      cover_url: p.cover_url || '', tag: p.tag || '',
      author_name: p.author_name || '', status: p.status,
      publish_at: toLocalInput(p.publish_at),
    })
    setEditingId(p.id); setError(''); setOpen(true)
  }

  const save = async () => {
    setBusy(true); setError('')
    const payload = {
      slug: form.slug.trim() || null,
      title_en: form.title_en.trim(), title_hy: form.title_hy.trim(),
      excerpt_en: form.excerpt_en.trim(), excerpt_hy: form.excerpt_hy.trim(),
      body_en: form.body_en.trim(), body_hy: form.body_hy.trim(),
      cover_url: form.cover_url.trim() || null,
      tag: form.tag.trim() || null,
      author_name: form.author_name.trim() || null,
      status: form.status,
      publish_at: toIso(form.publish_at),
    }
    try {
      if (editingId) await adminUpdatePost(editingId, payload)
      else await adminCreatePost(payload)
      setOpen(false); setForm(EMPTY); setEditingId(null)
      reload()
      flash?.(editingId ? 'Post updated' : 'Post scheduled')
    } catch (err) {
      setError(err?.response?.data?.detail || 'Could not save this post')
    } finally {
      setBusy(false)
    }
  }

  const act = async (fn, p, message) => {
    try { await fn(p.id); reload(); flash?.(message) } catch { /* ignore */ }
  }

  const remove = async (p) => {
    if (!window.confirm(`Delete "${p.title_en}"? This can't be undone.`)) return
    act(adminDeletePost, p, 'Post deleted')
  }

  const counts = data?.counts || {}
  const total = data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE))

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Blog</CardTitle>
        <CardDescription>
          Posts publish themselves on their scheduled date — nothing needs clicking on the day.
          A post is public as soon as its date passes; set it to <strong>Draft</strong> to hold it back
          or to pull a published one off the site.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {[
            ['', `All (${(counts.draft || 0) + (counts.scheduled || 0) + (counts.published || 0)})`],
            ['scheduled', `Scheduled (${counts.scheduled || 0})`],
            ['published', `Published (${counts.published || 0})`],
            ['draft', `Draft (${counts.draft || 0})`],
          ].map(([key, label]) => (
            <Button
              key={key || 'all'}
              type="button"
              size="sm"
              variant={status === key ? 'default' : 'outline'}
              onClick={() => { setStatus(key); setPage(0) }}
            >
              {label}
            </Button>
          ))}
          <Input
            className="ml-auto max-w-[220px]"
            placeholder="Search title or slug…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {data === null && <p className="text-sm text-muted-foreground">Loading…</p>}
        {data?.posts.length === 0 && !open && (
          <p className="text-sm text-muted-foreground">No posts here yet.</p>
        )}

        {data?.posts.length > 0 && (
          <div className="space-y-2">
            {data.posts.map((p) => {
              const due = new Date(p.publish_at) <= new Date()
              return (
                <div key={p.id} className="flex flex-wrap items-center gap-3 rounded-md border p-3">
                  <span className="w-[140px] shrink-0 text-xs text-muted-foreground">
                    {fmtDateTime(p.publish_at)}
                  </span>
                  <StatusBadge post={p} />
                  <div className="min-w-[200px] flex-1">
                    <div className="text-sm font-medium">{p.title_en}</div>
                    <div className="text-xs text-muted-foreground">{p.title_hy}</div>
                  </div>
                  {p.tag && <Badge variant="outline">{p.tag}</Badge>}
                  <div className="ml-auto flex items-center gap-1">
                    {due && p.status !== 'draft' && (
                      <a
                        href={`/blog/${p.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        title="View on the site"
                        className="inline-flex h-8 items-center px-2 text-muted-foreground hover:text-foreground"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                    {!due && p.status !== 'draft' && (
                      <Button type="button" variant="ghost" size="sm" title="Publish now"
                        onClick={() => act(adminPublishNow, p, 'Published')}>
                        <Send className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {p.status !== 'draft' && (
                      <Button type="button" variant="ghost" size="sm" title="Take off the site"
                        onClick={() => act(adminUnpublish, p, 'Moved to draft')}>
                        <EyeOff className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button type="button" variant="outline" size="sm" onClick={() => startEdit(p)}>Edit</Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => remove(p)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {total > PAGE && (
          <div className="flex items-center justify-center gap-3 text-sm">
            <Button type="button" variant="outline" size="sm" disabled={page === 0}
              onClick={() => setPage((n) => n - 1)}>
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="text-muted-foreground">Page {page + 1} of {pages} · {total} posts</span>
            <Button type="button" variant="outline" size="sm" disabled={page + 1 >= pages}
              onClick={() => setPage((n) => n + 1)}>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}

        {!open && (
          <Button type="button" variant="outline" size="sm" onClick={startCreate}>
            <Plus className="h-3.5 w-3.5" /> New post
          </Button>
        )}

        {open && (
          <div className="space-y-4 rounded-md border p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Title (English)">
                <Input value={form.title_en} onChange={set('title_en')} placeholder="The First Cup of Coffee" />
              </Field>
              <Field label="Վերնագիր (Armenian)">
                <Input value={form.title_hy} onChange={set('title_hy')} placeholder="Առավոտվա առաջին սուրճը" />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Excerpt (English) — shown on cards and in search results">
                <Textarea rows={2} value={form.excerpt_en} onChange={set('excerpt_en')} />
              </Field>
              <Field label="Համառոտագիր (Armenian)">
                <Textarea rows={2} value={form.excerpt_hy} onChange={set('excerpt_hy')} />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Body (English) — HTML: <p>, <h3>, <ul>/<li>, <strong>, <blockquote>">
                <Textarea rows={10} className="font-mono text-xs" value={form.body_en} onChange={set('body_en')} />
              </Field>
              <Field label="Բովանդակություն (Armenian)">
                <Textarea rows={10} className="font-mono text-xs" value={form.body_hy} onChange={set('body_hy')} />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-4">
              <Field label="Publish date & time">
                <Input type="datetime-local" value={form.publish_at} onChange={set('publish_at')} />
              </Field>
              <Field label="Status">
                <select
                  className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                  value={form.status}
                  onChange={set('status')}
                >
                  <option value="scheduled">Scheduled — goes live on its date</option>
                  <option value="published">Published</option>
                  <option value="draft">Draft — never public</option>
                </select>
              </Field>
              <Field label="Tag">
                <select
                  className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                  value={form.tag}
                  onChange={set('tag')}
                >
                  <option value="">None</option>
                  {TAGS.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </Field>
              <Field label="Slug (blank = from the English title)">
                <Input value={form.slug} onChange={set('slug')} placeholder="the-first-cup-of-coffee" />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Cover image URL (optional)">
                <Input value={form.cover_url} onChange={set('cover_url')} placeholder="https://res.cloudinary.com/…" />
              </Field>
              <Field label="Author (blank = Hasmik's Club)">
                <Input value={form.author_name} onChange={set('author_name')} />
              </Field>
            </div>

            {error && <p className="text-sm text-destructive">{error}</p>}

            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={save} disabled={busy}>
                {busy ? 'Saving…' : editingId ? 'Save changes' : 'Schedule post'}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => { setOpen(false); setError('') }}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
