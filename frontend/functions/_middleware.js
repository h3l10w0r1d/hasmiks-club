// Cloudflare Pages Function — port of the old Vercel Edge middleware.js.
//
// The SPA catch-all (`/* /index.html 200` in public/_redirects) means every
// path without a real static file returns 200 with the app shell — including
// genuinely nonexistent URLs, which should 404. This checks the path against
// every route src/App.jsx defines and returns a real 404 *status* for anything
// else, while still serving the SPA shell as the body so NotFoundPage renders
// for a human who followed a bad link.
//
// Paths containing a dot (static assets, robots.txt, sitemap.xml, favicons,
// manifest, service worker …) always pass straight through.

// Static routes exactly as declared in src/App.jsx's <Routes>.
const STATIC_ROUTES = new Set([
  '/', '/preview', '/login', '/register', '/forgot-password', '/reset-password',
  '/events', '/about', '/contact', '/terms', '/gift', '/blog',
  '/dashboard', '/welcome', '/admin', '/admin/scan', '/auth/telegram/complete',
])

// Dynamic route patterns, same shapes as src/App.jsx.
const DYNAMIC_ROUTES = [
  /^\/events\/[^/]+$/,
  /^\/blog\/[^/]+$/,
  /^\/p\/[^/]+$/,
  /^\/gift\/claim\/[^/]+$/,
  /^\/admin\/members\/[^/]+$/,
]

function isKnownRoute(pathname) {
  // Tolerate a trailing slash (prerendered routes are served as /about/ too).
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  if (STATIC_ROUTES.has(p)) return true
  return DYNAMIC_ROUTES.some((re) => re.test(p))
}

export async function onRequest(context) {
  const { request, env, next } = context
  const { pathname } = new URL(request.url)

  // Files (anything with an extension) pass straight through. A MISSING file
  // must get a real 404 — never the HTML shell — which public/404.html now
  // guarantees by switching off Pages' blanket SPA fallback.
  if (/\.[^/]*$/.test(pathname)) return next()

  if (isKnownRoute(pathname)) {
    // Prerendered snapshots live at <route>/index.html, which Pages would
    // 308-redirect to "<route>/". Canonical URLs and the sitemap use the
    // slash-less form, so serve the snapshot in place instead of redirecting.
    if (pathname !== '/' && !pathname.endsWith('/')) {
      const snap = await env.ASSETS.fetch(new URL(`${pathname}/`, request.url))
      if (snap.status === 200) return snap
    }
    const res = await next()
    if (res.status !== 404) return res
    // A real app route with no prerendered file (/dashboard, /events/8, …):
    // serve the app shell with 200. This used to be Pages' SPA fallback,
    // which 404.html switched off so it no longer applies to missing files.
    const shell = await env.ASSETS.fetch(new URL('/', request.url))
    return new Response(shell.body, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  }

  // Unknown path: serve the SPA shell with a genuine 404 status.
  const shell = await env.ASSETS.fetch(new URL('/', request.url))
  return new Response(shell.body, {
    status: 404,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}
