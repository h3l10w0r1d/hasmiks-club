import client from './client'

// Public — only posts whose publish_at has arrived. A post dated in the
// future simply isn't in this list, and 404s if its slug is guessed.
export const getBlogPosts = (params = {}) =>
  client.get('/blog/posts', { params }).then((r) => r.data)

// { post, previous, next } — neighbours resolved server-side, since the
// client only ever holds one page of the index.
export const getBlogPost = (slug) =>
  client.get(`/blog/posts/${slug}`).then((r) => r.data)

/* ── admin (requires the manage_blog permission) ───────────────────────── */

export const adminListPosts = (params = {}) =>
  client.get('/blog/admin/posts', { params }).then((r) => r.data)

export const adminGetPost = (id) =>
  client.get(`/blog/admin/posts/${id}`).then((r) => r.data)

export const adminCreatePost = (payload) =>
  client.post('/blog/admin/posts', payload).then((r) => r.data)

export const adminUpdatePost = (id, payload) =>
  client.patch(`/blog/admin/posts/${id}`, payload).then((r) => r.data)

// Pulls publish_at forward to now, so the post goes live immediately rather
// than waiting for its scheduled date.
export const adminPublishNow = (id) =>
  client.post(`/blog/admin/posts/${id}/publish-now`).then((r) => r.data)

// Back to draft — the one state that overrides the publish date, so this
// retracts a post that's already out without losing when it ran.
export const adminUnpublish = (id) =>
  client.post(`/blog/admin/posts/${id}/unpublish`).then((r) => r.data)

export const adminDeletePost = (id) =>
  client.delete(`/blog/admin/posts/${id}`).then((r) => r.data)
