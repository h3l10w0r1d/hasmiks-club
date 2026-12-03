import { Link, useLocation } from 'react-router-dom'
import { useState, useEffect } from 'react'
import { Menu, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useAuthModal } from '../context/AuthModalContext'
import { useContent } from '../context/SiteContentContext'
import { E, EditableImage } from './Editable'
import LangSwitch from './LangSwitch'

/**
 * GlobalHeader — used on every page except the dashboard and admin panel,
 * which have their own dedicated navigation.
 *
 * Props (all optional):
 *   lang      string   'en' | 'hy'  — current language
 *   setLang   fn       setter — shows language toggle when provided
 */
export default function GlobalHeader({ lang = 'hy', setLang }) {
  const { user } = useAuth()
  const { openLogin, openRegister } = useAuthModal()
  const { pathname } = useLocation()
  // /login and /register already render the same card as a full page (for
  // direct links/bookmarks/SEO) — popping the modal open on top of itself
  // there would be redundant, so those two keep plain in-page navigation.
  const isAuthPage = pathname === '/login' || pathname === '/register'
  const [menuOpen, setMenuOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const site = useContent()
  const nav = site.nav
  const sfx = lang === 'hy' ? 'Hy' : 'En'

  const isActive = (path) => pathname === path
  const close = () => setMenuOpen(false)

  // close the mobile menu whenever the route changes
  useEffect(() => { setMenuOpen(false) }, [pathname])

  // give the header a subtle shadow once the page has scrolled
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // internal app labels (dashboard/admin) — not marketing content, stay fixed
  const t = { hy: { dashboard: 'Իմ հաշիվը', admin: 'Ադմին' }, en: { dashboard: 'My Account', admin: 'Admin' } }[lang]
    ?? { dashboard: 'My Account', admin: 'Admin' }

  // Admin-created pages beyond the fixed set (see data/sitePages.js), shown in
  // nav when the admin has toggled "Show in nav" for them.
  const extraPages = (Array.isArray(site.__pages) ? site.__pages : []).filter((pg) => pg.showInNav)

  const navLinks = (
    <>
      <Link to="/"        className={`gh-link${isActive('/')        ? ' gh-link--active' : ''}`} onClick={close}><E as="span" path={`nav.home${sfx}`} value={nav[`home${sfx}`]} /></Link>
      <Link to="/events"  className={`gh-link${isActive('/events')  ? ' gh-link--active' : ''}`} onClick={close}><E as="span" path={`nav.events${sfx}`} value={nav[`events${sfx}`]} /></Link>
      <Link to="/about"   className={`gh-link${isActive('/about')   ? ' gh-link--active' : ''}`} onClick={close}><E as="span" path={`nav.about${sfx}`} value={nav[`about${sfx}`]} /></Link>
      <Link to="/contact" className={`gh-link${isActive('/contact') ? ' gh-link--active' : ''}`} onClick={close}><E as="span" path={`nav.contact${sfx}`} value={nav[`contact${sfx}`]} /></Link>
      <Link to="/blog" className={`gh-link${isActive('/blog') ? ' gh-link--active' : ''}`} onClick={close}><E as="span" path={`nav.blog${sfx}`} value={nav[`blog${sfx}`]} /></Link>
      <Link to="/gift" className={`gh-link${isActive('/gift') ? ' gh-link--active' : ''}`} onClick={close}><E as="span" path={`nav.gift${sfx}`} value={nav[`gift${sfx}`]} /></Link>
      {extraPages.map((pg) => {
        const path = `/p/${pg.slug}`
        const label = (lang === 'hy' ? pg.navHy : pg.navEn) || (lang === 'hy' ? pg.titleHy : pg.titleEn) || pg.slug
        return <Link key={pg.id} to={path} className={`gh-link${isActive(path) ? ' gh-link--active' : ''}`} onClick={close}>{label}</Link>
      })}
    </>
  )

  const authLinks = user ? (
    <>
      {user.is_admin && <Link to="/admin" className="gh-btn gh-btn--ghost" onClick={close}>{t.admin}</Link>}
      <Link to="/dashboard" className="gh-btn gh-btn--outline" onClick={close}>{t.dashboard}</Link>
    </>
  ) : (
    <>
      {isAuthPage ? (
        <Link to="/login" className="gh-btn gh-btn--ghost" onClick={close}><E as="span" path={`nav.signIn${sfx}`} value={nav[`signIn${sfx}`]} /></Link>
      ) : (
        <button type="button" className="gh-btn gh-btn--ghost" onClick={() => { close(); openLogin() }}><E as="span" path={`nav.signIn${sfx}`} value={nav[`signIn${sfx}`]} /></button>
      )}
      {isAuthPage ? (
        <Link to="/register" className="gh-btn gh-btn--solid" onClick={close}><E as="span" path={`nav.join${sfx}`} value={nav[`join${sfx}`]} /></Link>
      ) : (
        <button type="button" className="gh-btn gh-btn--solid" onClick={() => { close(); openRegister() }}><E as="span" path={`nav.join${sfx}`} value={nav[`join${sfx}`]} /></button>
      )}
    </>
  )

  const langToggle = <LangSwitch lang={lang} setLang={setLang} />

  return (
    <header className={`gh${scrolled ? ' gh--scrolled' : ''}`}>
      {/* ── brand ─────────────────────────────────────── */}
      <Link to="/" className="gh-brand" onClick={close}>
        <EditableImage src={nav.logo || '/logo-h.png'} alt="" className="gh-logo" path="nav.logo" />
        <span className="gh-brand-text">Hasmik's <span>Club</span></span>
      </Link>

      {/* ── centre nav (desktop) ──────────────────────── */}
      <div className="gh-links" role="navigation" aria-label="Site navigation">
        {navLinks}
      </div>

      {/* ── right side ────────────────────────────────── */}
      <div className="gh-right">
        {langToggle}
        <div className="gh-auth">{authLinks}</div>
        <button
          className="gh-burger"
          aria-label="Menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(o => !o)}
        >
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      {/* ── mobile dropdown ───────────────────────────── */}
      {menuOpen && (
        <div className="gh-mobile">
          <nav className="gh-mobile-nav">{navLinks}</nav>
          <div className="gh-mobile-auth">{authLinks}</div>
        </div>
      )}
    </header>
  )
}
