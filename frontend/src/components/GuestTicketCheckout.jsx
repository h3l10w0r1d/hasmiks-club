import { useState, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { Ticket, X, Minus, Plus, ArrowRight } from 'lucide-react'
import { guestTicketStart, guestTicketCheckout, guestTicketPromoPreview } from '../api/events'
import PromoCodeField from './PromoCodeField'

/* Buying seats at an event without an account, as a popup.
 *
 * Three deliberate choices, all for the same audience — women in their 60s
 * and 70s buying on a phone, often for the first time:
 *
 *  - No account, no password, no profile. A one-time buyer is not becoming
 *    a member; asking her to register is where the sale is lost.
 *  - No emailed confirmation code. It used to sit between the form and the
 *    bank to catch a mistyped address (the ticket is delivered by email, so
 *    a typo means a paid ticket nobody receives). It cost a whole extra
 *    screen, which is the step this audience abandons, so the address is
 *    instead shown back in large type beside the pay button.
 *  - A popup rather than a panel further down the page. Inline, the form
 *    appeared below the fold and people did not realise anything had
 *    happened when they pressed the button.
 */

const MAX_PER_ORDER = 10

const copy = {
  en: {
    heading: 'Buy a ticket',
    sub: 'No account needed — your ticket arrives by email.',
    howMany: 'How many tickets?',
    name: 'Full name',
    email: 'Email',
    phone: 'Phone',
    pay: 'Continue to payment',
    payFree: 'Get my ticket',
    sending: 'Please wait…',
    ticketTo: 'The ticket will be sent to:',
    checkEmail: 'Please check this address is correct.',
    payNote: 'You will be taken to Ameriabank to pay securely by card.',
    freeNote: 'This code makes your ticket free — no payment needed.',
    required: 'Please fill in your name, email and phone number.',
    error: 'Something went wrong — please try again.',
    total: 'Total',
    each: 'each',
    seatsLeft: (n) => `only ${n} left`,
    close: 'Close',
    oneQr: (n) => `One QR code for all ${n} of you.`,
  },
  hy: {
    heading: 'Գնել տոմս',
    sub: 'Հաշիվ պետք չէ։ Տոմսը կստանաք էլ. փոստով։',
    howMany: 'Քանի՞ տոմս',
    name: 'Անուն Ազգանուն',
    email: 'Էլ. փոստ',
    phone: 'Հեռախոս',
    pay: 'Անցնել վճարման',
    payFree: 'Ստանալ տոմսը',
    sending: 'Խնդրում ենք սպասել…',
    ticketTo: 'Տոմսը կուղարկվի այս հասցեին՝',
    checkEmail: 'Խնդրում ենք ստուգել, որ հասցեն ճիշտ է։',
    payNote: 'Դուք կտեղափոխվեք Ameriabank՝ քարտով ապահով վճարելու համար։',
    freeNote: 'Այս կոդով ձեր տոմսն անվճար է։ Վճարել պետք չէ։',
    required: 'Խնդրում ենք լրացնել անունը, էլ. փոստը և հեռախոսահամարը։',
    error: 'Ինչ-որ բան սխալ գնաց։ Խնդրում ենք կրկին փորձել։',
    total: 'Ընդամենը',
    each: 'մեկը',
    seatsLeft: (n) => `մնացել է ${n}`,
    close: 'Փակել',
    oneQr: (n) => `Մեկ QR կոդ՝ բոլոր ${n}-ի համար։`,
  },
}

export default function GuestTicketCheckout({ event, lang = 'en', onCancel }) {
  const t = copy[lang] ?? copy.en
  const [form, setForm] = useState({ full_name: '', email: '', phone: '' })
  const [quantity, setQuantity] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Result of the last promo preview, priced for the CURRENT quantity.
  const [promo, setPromo] = useState(null)

  const unit = event.ticket_price != null ? Number(event.ticket_price) : 0
  // Never offer more seats than the event can actually sell; the server
  // refuses an over-large order anyway, but the picker shouldn't invite one.
  const available = event.guest_tickets_available ?? event.seats_available ?? MAX_PER_ORDER
  const maxQty = Math.max(1, Math.min(MAX_PER_ORDER, available))

  const fullTotal = unit * quantity
  const total = promo ? Number(promo.final_price) : fullTotal
  const isFree = promo != null && total <= 0

  const preview = useCallback(
    (code, qty) => guestTicketPromoPreview(event.id, {
      code, email: form.email.trim(), lang_pref: lang, quantity: qty,
    }),
    [event.id, form.email, lang],
  )

  // Changing the quantity changes the order total, so an already-applied
  // code has to be re-quoted against it. Done in the handler rather than an
  // effect, and the badge shows no figure (showAmount={false}) so nothing
  // stale can be on screen between the two.
  const changeQty = async (next) => {
    const q = Math.min(maxQty, Math.max(1, next))
    setQuantity(q)
    if (!promo?.code) return
    try {
      const res = await preview(promo.code, q)
      setPromo(res.valid ? res : null)
    } catch { setPromo(null) }
  }

  const close = useCallback(() => { if (!busy) onCancel?.() }, [busy, onCancel])

  // Escape closes, and the page behind must not scroll while this is open.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [close])

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    if (!form.full_name.trim() || !form.email.trim() || !form.phone.trim()) {
      setError(t.required)
      return
    }
    setBusy(true); setError('')
    try {
      // Open the order, then go straight on to the bank — there is nothing
      // in between any more.
      const started = await guestTicketStart(event.id, {
        ...form, quantity, lang_pref: lang, promo_code: promo?.code,
      })
      const { url } = await guestTicketCheckout(event.id, started.ticket_id, {
        full_name: form.full_name, email: form.email, phone: form.phone,
        quantity, lang_pref: lang,
      })
      if (url) window.location.href = url
      else { setError(t.error); setBusy(false) }
    } catch (err) {
      setError(err?.response?.data?.detail || t.error)
      setBusy(false)
    }
  }

  return createPortal(
    <div className="gt-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="gt-modal" role="dialog" aria-modal="true" aria-label={t.heading}>
        <button type="button" className="gt-close" onClick={close} aria-label={t.close}><X size={20} /></button>

        <div className="gt-head">
          <span className="gt-icon"><Ticket size={18} /></span>
          <div>
            <h2 className="gt-title">{t.heading}</h2>
            <p className="gt-sub">{t.sub}</p>
          </div>
        </div>

        <form onSubmit={submit} className="gt-form">
          <div className="gt-qty-block">
            <span className="gt-qty-label">{t.howMany}</span>
            <div className="gt-qty">
              <button type="button" onClick={() => changeQty(quantity - 1)}
                disabled={quantity <= 1} aria-label="−"><Minus size={20} /></button>
              <span className="gt-qty-value" aria-live="polite">{quantity}</span>
              <button type="button" onClick={() => changeQty(quantity + 1)}
                disabled={quantity >= maxQty} aria-label="+"><Plus size={20} /></button>
            </div>
            {quantity >= maxQty && available <= MAX_PER_ORDER && (
              <span className="gt-qty-note">{t.seatsLeft(available)}</span>
            )}
          </div>

          <div className="gt-total">
            <span className="gt-total-label">{t.total}</span>
            <span className="gt-total-value">
              {promo && <s className="gt-total-old">֏{fullTotal.toLocaleString()}</s>}
              ֏{total.toLocaleString()}
            </span>
            {quantity > 1 && <span className="gt-total-each">{quantity} × ֏{unit.toLocaleString()} {t.each}</span>}
          </div>

          <label className="gt-field">
            <span>{t.name}</span>
            <input value={form.full_name} onChange={set('full_name')} autoComplete="name" />
          </label>
          <label className="gt-field">
            <span>{t.email}</span>
            <input type="email" value={form.email} onChange={set('email')} autoComplete="email" inputMode="email" />
          </label>
          <label className="gt-field">
            <span>{t.phone}</span>
            <input value={form.phone} onChange={set('phone')} autoComplete="tel" inputMode="tel" />
          </label>

          <div className="promo-slot">
            <PromoCodeField
              lang={lang}
              showAmount={false}
              onApplied={setPromo}
              validate={(code) => preview(code, quantity)}
            />
          </div>

          {/* The one safeguard that replaced the emailed code: the address is
              repeated, large, right where she is about to pay. */}
          {form.email.trim() && (
            <div className="gt-confirm">
              <span className="gt-confirm-label">{t.ticketTo}</span>
              <strong className="gt-confirm-email">{form.email.trim()}</strong>
              <span className="gt-confirm-hint">{t.checkEmail}</span>
            </div>
          )}

          {error && <p className="gt-error">{error}</p>}

          <button type="submit" className="gt-pay" disabled={busy}>
            {busy ? t.sending : <>{isFree ? t.payFree : t.pay} <ArrowRight size={18} /></>}
          </button>

          <p className="gt-note">
            {isFree ? t.freeNote : t.payNote}
            {quantity > 1 && ` ${t.oneQr(quantity)}`}
          </p>
        </form>
      </div>
    </div>,
    document.body,
  )
}
