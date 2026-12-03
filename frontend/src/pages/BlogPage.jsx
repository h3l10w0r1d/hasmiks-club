import { useState, useEffect, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { Helmet } from 'react-helmet-async'
import { Clock3 } from 'lucide-react'
import { getBlogPosts } from '../api/blog'
import { tagLabel, formatPostDate } from '../utils/blog'
import { cldOptimize } from '../utils/cloudinary'
import GlobalHeader from '../components/GlobalHeader'
import Footer from '../components/Footer'
import { installEditGuards } from '../components/Editable'

/* ─── i18n ──────────────────────────────────────────────────────────────── */
const copy = {
  en: {
    pageTitle: "Journal — Hasmik's Club",
    pageDesc: "Stories, recipes, and reflections from Hasmik's Club — a circle of Armenian women in Yerevan.",
    heading: 'The Journal',
    sub: 'A little something from our circle, every day.',
    all: 'All',
    empty: 'Nothing here just yet — the first story is on its way.',
    loading: 'Loading…',
    more: 'Read more →',
    loadMore: 'Load more',
    minRead: (n) => `${n} min read`,
    searchPlaceholder: 'Search the journal…',
    noMatch: 'No posts match that search.',
  },
  hy: {
    pageTitle: "Օրագիր — Hasmik's Club",
    pageDesc: 'Պատմություններ, բաղադրատոմսեր և մտորումներ Hasmik\'s Club-ից՝ Երևանի հայ կանանց շրջապատից։',
    heading: 'Օրագիր',
    sub: 'Ամեն օր մի փոքր բան՝ մեր շրջապատից։',
    all: 'Բոլորը',
    empty: 'Առայժմ այստեղ ոչինչ չկա. առաջին պատմությունը ճանապարհին է։',
    loading: 'Բեռնվում է…',
    more: 'Կարդալ ավելին →',
    loadMore: 'Տեսնել ավելին',
    minRead: (n) => `${n} րոպե ընթերցում`,
    searchPlaceholder: 'Որոնել օրագրում…',
    noMatch: 'Այս որոնմանը համապատասխանող գրառում չկա։',
  },
}

const PAGE_SIZE = 12

export default function BlogPage({ lang = 'en', setLang }) {
  useEffect(() => { installEditGuards() }, [])
  const hy = lang === 'hy'
  const t = copy[lang] ?? copy.en

  const [posts, setPosts] = useState([])
  const [total, setTotal] = useState(0)
  const [tags, setTags] = useState([])
  const [tag, setTag] = useState(null)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  // `loading` is switched ON by the event handler that caused the refetch
  // (a chip click, typing, the load-more button) and OFF in the fetch
  // callbacks. Nothing sets state synchronously inside an effect, which is
  // both this project's lint rule and the reason filter changes don't blank
  // the grid before the new posts land.
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)

  // Debounced so typing doesn't fire a request per keystroke.
  useEffect(() => {
    const id = setTimeout(() => setQuery(search.trim()), 350)
    return () => clearTimeout(id)
  }, [search])

  useEffect(() => {
    let cancelled = false
    getBlogPosts({ limit: PAGE_SIZE, offset: 0, ...(tag ? { tag } : {}), ...(query ? { q: query } : {}) })
      .then((data) => {
        if (cancelled) return
        setPosts(data.posts)
        setTotal(data.total)
        // Chips come from the unfiltered tag list only: a search-narrowed
        // response would otherwise make them flicker away mid-typing.
        if (!query) setTags(data.tags)
      })
      .catch(() => { if (!cancelled) { setPosts([]); setTotal(0) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [tag, query])

  const loadMore = useCallback(() => {
    setLoadingMore(true)
    getBlogPosts({ limit: PAGE_SIZE, offset: posts.length, ...(tag ? { tag } : {}), ...(query ? { q: query } : {}) })
      .then((data) => {
        setPosts((prev) => [...prev, ...data.posts])
        setTotal(data.total)
      })
      .catch(() => { /* keep what's already on screen */ })
      .finally(() => setLoadingMore(false))
  }, [posts.length, tag, query])

  const pickTag = (next) => { setLoading(true); setTag(next) }
  const onSearch = (value) => { setLoading(true); setSearch(value) }

  const canLoadMore = posts.length < total

  return (
    <div style={styles.page}>
      <Helmet>
        <title>{t.pageTitle}</title>
        <meta name="description" content={t.pageDesc} />
        <link rel="canonical" href="https://www.hasmiksclub.am/blog" />
        <meta property="og:title" content={t.pageTitle} />
        <meta property="og:description" content={t.pageDesc} />
        <meta property="og:type" content="website" />
      </Helmet>

      <GlobalHeader lang={lang} setLang={setLang} />

      <div style={styles.hero}>
        <h1 style={styles.h1}>{t.heading}</h1>
        <p style={styles.sub}>{t.sub}</p>
      </div>

      <div style={styles.container}>
        <div style={styles.controls}>
          <div style={styles.chips}>
            <button
              type="button"
              onClick={() => pickTag(null)}
              className={`blog-chip${tag === null ? ' blog-chip--on' : ''}`}
            >
              {t.all}
            </button>
            {tags.map((tg) => (
              <button
                key={tg}
                type="button"
                onClick={() => pickTag(tg === tag ? null : tg)}
                className={`blog-chip${tag === tg ? ' blog-chip--on' : ''}`}
              >
                {tagLabel(tg, lang)}
              </button>
            ))}
          </div>
          <input
            type="search"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={t.searchPlaceholder}
            aria-label={t.searchPlaceholder}
            style={styles.search}
          />
        </div>

        {loading && posts.length === 0 ? (
          <p style={styles.dim}>{t.loading}</p>
        ) : posts.length === 0 ? (
          <p style={styles.dim}>{query ? t.noMatch : t.empty}</p>
        ) : (
          <>
            <div className="blog-grid">
              {posts.map((p) => (
                <Link key={p.slug} to={`/blog/${p.slug}`} className="blog-card" style={styles.card}>
                  {p.cover_url && (
                    <div style={styles.coverWrap}>
                      <img
                        src={cldOptimize(p.cover_url, { width: 640 })}
                        alt=""
                        loading="lazy"
                        style={styles.cover}
                      />
                    </div>
                  )}
                  <div style={styles.cardBody}>
                    <div style={styles.meta}>
                      {p.tag && <span style={styles.tag}>{tagLabel(p.tag, lang)}</span>}
                      <span>{formatPostDate(p.publish_at, lang)}</span>
                    </div>
                    <h2 style={styles.cardTitle}>{hy ? p.title_hy : p.title_en}</h2>
                    <p style={styles.excerpt}>{hy ? p.excerpt_hy : p.excerpt_en}</p>
                    <div style={styles.cardFoot}>
                      <span style={styles.read}>
                        <Clock3 size={13} /> {t.minRead(p.reading_minutes)}
                      </span>
                      <span style={styles.more}>{t.more}</span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>

            {canLoadMore && (
              <div style={styles.loadMoreWrap}>
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="blog-loadmore"
                >
                  {loadingMore ? t.loading : t.loadMore}
                </button>
              </div>
            )}
          </>
        )}
      </div>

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
  hero: {
    textAlign: 'center',
    padding: '60px 24px 28px',
    background: 'linear-gradient(to bottom, #fff, #fff8f5)',
  },
  h1: {
    fontFamily: "'Cormorant Garamond', 'Noto Sans Armenian', Georgia, serif",
    fontSize: 42,
    color: '#2c1a1a',
    margin: '0 0 12px',
    fontWeight: 600,
  },
  sub: { color: '#786050', fontSize: 16, margin: 0 },
  container: { maxWidth: 1040, margin: '0 auto', padding: '24px 24px 72px' },
  controls: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 12,
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 26,
  },
  chips: { display: 'flex', flexWrap: 'wrap', gap: 8 },
  search: {
    flex: '0 1 240px',
    padding: '9px 14px',
    borderRadius: 999,
    border: '1px solid #EFE1C8',
    background: '#fff',
    fontSize: 14,
    fontFamily: 'inherit',
    color: '#2c1a1a',
    outline: 'none',
  },
  card: {
    display: 'flex',
    flexDirection: 'column',
    background: '#fff',
    border: '1px solid #f0e0e5',
    borderRadius: 16,
    overflow: 'hidden',
    textDecoration: 'none',
    color: 'inherit',
  },
  coverWrap: { aspectRatio: '16 / 9', overflow: 'hidden', background: '#f7ece4' },
  cover: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  cardBody: { padding: '18px 20px 20px', display: 'flex', flexDirection: 'column', flex: 1 },
  meta: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    fontSize: 12,
    color: '#A99B8A',
    marginBottom: 8,
  },
  tag: {
    background: '#FBF6EC',
    border: '1px solid #EFE1C8',
    color: '#7E3434',
    borderRadius: 999,
    padding: '2px 10px',
    fontWeight: 600,
  },
  cardTitle: {
    fontFamily: "'Cormorant Garamond', 'Noto Sans Armenian', Georgia, serif",
    fontSize: 22,
    lineHeight: 1.25,
    color: '#2c1a1a',
    margin: '0 0 8px',
    fontWeight: 600,
  },
  excerpt: { color: '#786050', fontSize: 14, lineHeight: 1.65, margin: '0 0 16px' },
  cardFoot: {
    marginTop: 'auto',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  read: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: '#A99B8A' },
  more: { fontSize: 13, color: '#7E3434', fontWeight: 600 },
  loadMoreWrap: { textAlign: 'center', marginTop: 34 },
  dim: { color: '#786050', fontSize: 16, textAlign: 'center', padding: '56px 0' },
}
