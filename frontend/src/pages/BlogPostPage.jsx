import { useState, useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Helmet } from 'react-helmet-async'
import { Clock3, ArrowLeft, ArrowRight } from 'lucide-react'
import { getBlogPost } from '../api/blog'
import { sanitizeHtml, stripHtml } from '../utils/sanitizeHtml'
import { cldOptimize } from '../utils/cloudinary'
import GlobalHeader from '../components/GlobalHeader'
import Footer from '../components/Footer'
import NotFoundPage from './NotFoundPage'
import { installEditGuards } from '../components/Editable'
import { tagLabel, formatPostDate } from '../utils/blog'

const copy = {
  en: {
    back: 'Back to the journal',
    loading: 'Loading…',
    minRead: (n) => `${n} min read`,
    previous: 'Previous',
    next: 'Next',
    by: 'By',
  },
  hy: {
    back: 'Վերադառնալ օրագիր',
    loading: 'Բեռնվում է…',
    minRead: (n) => `${n} րոպե ընթերցում`,
    previous: 'Նախորդը',
    next: 'Հաջորդը',
    by: 'Հեղինակ՝',
  },
}

// Keyed by slug so following a prev/next link remounts rather than resetting
// state from inside an effect — same reason the scroll position resets
// cleanly, and it keeps the fetch effect free of synchronous setState.
export default function BlogPostPage(props) {
  const { slug } = useParams()
  return <BlogPostView key={slug} slug={slug} {...props} />
}

function BlogPostView({ slug, lang = 'en', setLang }) {
  useEffect(() => { installEditGuards() }, [])
  const hy = lang === 'hy'
  const t = copy[lang] ?? copy.en

  const [data, setData] = useState(null)
  const [state, setState] = useState('loading') // loading | ready | missing

  useEffect(() => {
    let cancelled = false
    getBlogPost(slug)
      .then((d) => { if (!cancelled) { setData(d); setState('ready') } })
      .catch(() => { if (!cancelled) setState('missing') })
    return () => { cancelled = true }
  }, [slug])

  // A fresh mount starts wherever the previous page was scrolled to.
  useEffect(() => { window.scrollTo(0, 0) }, [])

  // A slug that doesn't exist and one that isn't published yet are the same
  // 404 by design, so both land on the real not-found page.
  if (state === 'missing') return <NotFoundPage lang={lang} />

  if (state === 'loading') {
    return (
      <div style={styles.page}>
        <GlobalHeader lang={lang} setLang={setLang} />
        <p style={styles.dim}>{t.loading}</p>
      </div>
    )
  }

  const { post, previous, next } = data
  const title = hy ? post.title_hy : post.title_en
  const excerpt = hy ? post.excerpt_hy : post.excerpt_en
  const body = hy ? post.body_hy : post.body_en
  const url = `https://www.hasmiksclub.am/blog/${post.slug}`

  return (
    <div style={styles.page}>
      <Helmet>
        <title>{`${title} — Hasmik's Club`}</title>
        <meta name="description" content={stripHtml(excerpt).slice(0, 160)} />
        <link rel="canonical" href={url} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={stripHtml(excerpt).slice(0, 160)} />
        <meta property="og:type" content="article" />
        <meta property="article:published_time" content={post.publish_at} />
        {post.cover_url && <meta property="og:image" content={post.cover_url} />}
        {/* Tells Google this is an article and who wrote it — the reason a
            daily blog earns anything in search in the first place. */}
        <script type="application/ld+json">{JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: title,
          description: stripHtml(excerpt).slice(0, 200),
          datePublished: post.publish_at,
          author: { '@type': 'Organization', name: post.author_name },
          publisher: { '@type': 'Organization', name: "Hasmik's Club" },
          mainEntityOfPage: url,
          ...(post.cover_url ? { image: post.cover_url } : {}),
          inLanguage: hy ? 'hy-AM' : 'en',
        })}</script>
      </Helmet>

      <GlobalHeader lang={lang} setLang={setLang} />

      <article style={styles.article}>
        <Link to="/blog" style={styles.back}>
          <ArrowLeft size={15} /> {t.back}
        </Link>

        <div style={styles.meta}>
          {post.tag && <span style={styles.tag}>{tagLabel(post.tag, lang)}</span>}
          <span>{formatPostDate(post.publish_at, lang)}</span>
          <span style={styles.read}><Clock3 size={13} /> {t.minRead(post.reading_minutes)}</span>
        </div>

        <h1 style={styles.h1}>{title}</h1>
        <p style={styles.lede}>{excerpt}</p>

        {post.cover_url && (
          <img
            src={cldOptimize(post.cover_url, { width: 1200 })}
            alt=""
            style={styles.cover}
          />
        )}

        {/* Bodies are admin-authored, but sanitize anyway — every render site
            in this app does, and a blog is the surface most likely to end up
            holding pasted HTML from somewhere else. */}
        <div
          className="blog-body"
          dangerouslySetInnerHTML={{ __html: sanitizeHtml(body) }}
        />

        <p style={styles.byline}>{t.by} {post.author_name}</p>

        {(previous || next) && (
          <nav style={styles.neighbours}>
            {previous ? (
              <Link to={`/blog/${previous.slug}`} style={{ ...styles.neighbour, textAlign: 'left' }}>
                <span style={styles.neighbourLabel}><ArrowLeft size={13} /> {t.previous}</span>
                <span style={styles.neighbourTitle}>{hy ? previous.title_hy : previous.title_en}</span>
              </Link>
            ) : <span />}
            {next && (
              <Link to={`/blog/${next.slug}`} style={{ ...styles.neighbour, textAlign: 'right' }}>
                <span style={{ ...styles.neighbourLabel, justifyContent: 'flex-end' }}>
                  {t.next} <ArrowRight size={13} />
                </span>
                <span style={styles.neighbourTitle}>{hy ? next.title_hy : next.title_en}</span>
              </Link>
            )}
          </nav>
        )}
      </article>

      <Footer lang={lang} />
    </div>
  )
}

const styles = {
  page: {
    minHeight: '100vh',
    background: '#fff8f5',
    fontFamily: "'Jost', 'Noto Sans Armenian', 'Inter', sans-serif",
  },
  article: { maxWidth: 720, margin: '0 auto', padding: '40px 24px 72px' },
  back: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    color: '#7E3434',
    textDecoration: 'none',
    fontSize: 14,
    fontWeight: 600,
    marginBottom: 26,
  },
  meta: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
    fontSize: 12,
    color: '#A99B8A',
    marginBottom: 12,
  },
  tag: {
    background: '#FBF6EC',
    border: '1px solid #EFE1C8',
    color: '#7E3434',
    borderRadius: 999,
    padding: '2px 10px',
    fontWeight: 600,
  },
  read: { display: 'inline-flex', alignItems: 'center', gap: 5 },
  h1: {
    fontFamily: "'Cormorant Garamond', 'Noto Sans Armenian', Georgia, serif",
    fontSize: 38,
    lineHeight: 1.2,
    color: '#2c1a1a',
    margin: '0 0 14px',
    fontWeight: 600,
  },
  lede: { fontSize: 18, lineHeight: 1.7, color: '#5c4636', margin: '0 0 28px' },
  cover: {
    width: '100%',
    borderRadius: 16,
    display: 'block',
    marginBottom: 32,
    border: '1px solid #f0e0e5',
  },
  byline: {
    marginTop: 36,
    paddingTop: 20,
    borderTop: '1px solid #f0e0e5',
    color: '#A99B8A',
    fontSize: 13,
  },
  neighbours: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 16,
    marginTop: 28,
  },
  neighbour: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    background: '#fff',
    border: '1px solid #f0e0e5',
    borderRadius: 14,
    padding: '14px 16px',
    textDecoration: 'none',
  },
  neighbourLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    fontSize: 12,
    color: '#A99B8A',
  },
  neighbourTitle: {
    fontFamily: "'Cormorant Garamond', 'Noto Sans Armenian', Georgia, serif",
    fontSize: 17,
    color: '#2c1a1a',
    lineHeight: 1.3,
  },
  dim: { color: '#786050', fontSize: 16, textAlign: 'center', padding: '80px 0' },
}
