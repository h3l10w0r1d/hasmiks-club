import { useState, useEffect } from 'react'
import { Ticket, Mail, ArrowRight } from 'lucide-react'
import { guestTicketStart, guestTicketResendCode, guestTicketVerify, guestTicketCheckout, guestTicketPromoPreview } from '../api/events'
import PromoCodeField from './PromoCodeField'

/* Buying a single ticket without an account.
 *
 * Deliberately has no password, no account creation and no profile step —
 * a one-time buyer is not becoming a member, and asking them to register
 * is the fastest way to lose the sale. All they give is a name, an email
 * and a phone number; the ticket and its QR code arrive by email.
 *
 * The one extra screen is the emailed code. It is there because the ticket
 * is DELIVERED by email: a mistyped address would otherwise mean a paid
 * ticket that nobody can ever reach, and that gets discovered at the door.
 * The backend enforces this too (checkout 403s until the email is verified),
 * so it isn't a UI formality.
 */

const copy = {
  en: {
    heading: 'Buy a one-time ticket',
    sub: 'No account needed — your ticket arrives by email.',
    name: 'Full name',
    email: 'Email',
    phone: 'Phone',
    continue: 'Continue',
    sending: 'Sending…',
    codeHeading: 'Check your email',
    codeSub: (email) => `We sent a 6-digit code to ${email}. Enter it to continue to payment.`,
    code: '6-digit code',
    verify: 'Verify & pay',
    verifying: 'Verifying…',
    resend: 'Send a new code',
    resendIn: (s) => `Send a new code (${s}s)`,
    back: 'Use a different email',
    payNote: 'You will be taken to Ameriabank to pay securely.',
    freeNote: 'This code makes your ticket free — no payment needed. It arrives by email right after you confirm.',
    verifyFree: 'Verify & get ticket',
    required: 'Please fill in your name, email and phone number.',
    error: 'Something went wrong — please try again.',
    total: 'Total',
  },
  hy: {
    heading: 'Գնել միանվագ տոմս',
    sub: 'Հաշիվ պետք չէ. ձեր տոմսը կստանաք էլ. փոստով:',
    name: 'Անուն Ազգանուն',
    email: 'Էլ. փոստ',
    phone: 'Հեռախոս',
    continue: 'Շարունակել',
    sending: 'Ուղարկվում է…',
    codeHeading: 'Ստուգե՛ք ձեր էլ. փոստը',
    codeSub: (email) => `${email} հասցեին ուղարկեցինք 6-նիշանոց կոդ: Մուտքագրե՛ք այն՝ վճարմանն անցնելու համար:`,
    code: '6-նիշանոց կոդ',
    verify: 'Հաստատել և վճարել',
    verifying: 'Ստուգվում է…',
    resend: 'Ուղարկել նոր կոդ',
    resendIn: (s) => `Ուղարկել նոր կոդ (${s}վ)`,
    back: 'Օգտագործել այլ էլ. փոստ',
    payNote: 'Դուք կտեղափոխվեք Ameriabank՝ ապահով վճարելու համար:',
    freeNote: 'Այս կոդով ձեր տոմսն անվճար է, վճարել պետք չէ: Տոմսը կստանաք էլ. փոստով՝ հաստատելուց անմիջապես հետո:',
    verifyFree: 'Հաստատել և ստանալ տոմսը',
    required: 'Խնդրում ենք լրացնել անունը, էլ. փոստը և հեռախոսահամարը:',
    error: 'Ինչ-որ բան սխալ գնաց — խնդրում ենք կրկին փորձել:',
    total: 'Ընդամենը',
  },
}

export default function GuestTicketCheckout({ event, lang = 'en', onCancel }) {
  const t = copy[lang] ?? copy.en
  const [step, setStep] = useState('details') // details | code
  const [form, setForm] = useState({ full_name: '', email: '', phone: '' })
  const [ticketId, setTicketId] = useState(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cooldown, setCooldown] = useState(0)
  // Result of a promo preview ({ code, original_price, final_price, ... }).
  // Only shown to the buyer — /start prices the ticket again server-side.
  const [promo, setPromo] = useState(null)

  useEffect(() => {
    if (cooldown <= 0) return undefined
    const id = setTimeout(() => setCooldown((n) => n - 1), 1000)
    return () => clearTimeout(id)
  }, [cooldown])

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const fail = (err) => setError(err?.response?.data?.detail || t.error)

  const submitDetails = async (e) => {
    e.preventDefault()
    if (!form.full_name.trim() || !form.email.trim() || !form.phone.trim()) {
      setError(t.required)
      return
    }
    setBusy(true); setError('')
    try {
      const res = await guestTicketStart(event.id, { ...form, lang_pref: lang, promo_code: promo?.code })
      setTicketId(res.ticket_id)
      setCooldown(res.resend_available_in || 60)
      setStep('code')
    } catch (err) { fail(err) } finally { setBusy(false) }
  }

  const submitCode = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      await guestTicketVerify(event.id, ticketId, code.trim())
      // Verified — go straight on to the bank rather than making them press
      // a second button for something they already committed to.
      const { url } = await guestTicketCheckout(event.id, ticketId, {
        full_name: form.full_name, email: form.email, lang_pref: lang,
      })
      if (url) window.location.href = url
      else setError(t.error)
    } catch (err) { fail(err); setBusy(false) }
  }

  const resend = async () => {
    if (cooldown > 0) return
    setError('')
    try {
      const res = await guestTicketResendCode(event.id, ticketId)
      setCooldown(res.resend_available_in || 60)
    } catch (err) { fail(err) }
  }

  const price = event.ticket_price != null ? Number(event.ticket_price) : null
  const finalPrice = promo ? Number(promo.final_price) : price
  const isFree = promo != null && finalPrice <= 0

  return (
    <div style={styles.box}>
      <div style={styles.head}>
        <Ticket size={16} />
        <div>
          <div style={styles.heading}>{t.heading}</div>
          <div style={styles.sub}>{t.sub}</div>
        </div>
        {price != null && (
          <div style={styles.price}>
            <span style={styles.priceLabel}>{t.total}</span>
            <span style={styles.priceValue}>
              {promo && <s style={styles.priceOld}>֏{price.toLocaleString()}</s>}
              ֏{finalPrice.toLocaleString()}
            </span>
          </div>
        )}
      </div>

      {step === 'details' && (
        <form onSubmit={submitDetails} style={styles.form}>
          <div style={styles.row}>
            <label style={styles.field}>
              <span style={styles.label}>{t.name}</span>
              <input style={styles.input} value={form.full_name} onChange={set('full_name')} autoComplete="name" />
            </label>
            <label style={styles.field}>
              <span style={styles.label}>{t.email}</span>
              <input style={styles.input} type="email" value={form.email} onChange={set('email')} autoComplete="email" />
            </label>
            <label style={styles.field}>
              <span style={styles.label}>{t.phone}</span>
              <input style={styles.input} value={form.phone} onChange={set('phone')} autoComplete="tel" />
            </label>
          </div>
          {price != null && price > 0 && (
            <div className="promo-slot">
              <PromoCodeField
                lang={lang}
                onApplied={setPromo}
                validate={(code) => guestTicketPromoPreview(event.id, { code, email: form.email.trim(), lang_pref: lang })}
              />
            </div>
          )}
          {error && <p style={styles.error}>{error}</p>}
          <div style={styles.actions}>
            <button type="submit" style={styles.primary} disabled={busy}>
              {busy ? t.sending : <>{t.continue} <ArrowRight size={14} /></>}
            </button>
            {onCancel && <button type="button" style={styles.ghost} onClick={onCancel}>×</button>}
          </div>
        </form>
      )}

      {step === 'code' && (
        <form onSubmit={submitCode} style={styles.form}>
          <div style={styles.codeHead}>
            <Mail size={15} />
            <div>
              <div style={styles.heading}>{t.codeHeading}</div>
              <div style={styles.sub}>{t.codeSub(form.email)}</div>
            </div>
          </div>
          <label style={{ ...styles.field, maxWidth: 200 }}>
            <span style={styles.label}>{t.code}</span>
            <input
              style={{ ...styles.input, letterSpacing: '0.4em', fontSize: 18, textAlign: 'center' }}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
            />
          </label>
          {error && <p style={styles.error}>{error}</p>}
          <p style={styles.note}>{isFree ? t.freeNote : t.payNote}</p>
          <div style={styles.actions}>
            <button type="submit" style={styles.primary} disabled={busy || code.length < 6}>
              {busy ? t.verifying : (isFree ? t.verifyFree : t.verify)}
            </button>
            <button type="button" style={styles.ghost} onClick={resend} disabled={cooldown > 0}>
              {cooldown > 0 ? t.resendIn(cooldown) : t.resend}
            </button>
            <button type="button" style={styles.ghost} onClick={() => { setStep('details'); setCode(''); setError('') }}>
              {t.back}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

const styles = {
  box: { border: '1px solid #EFE1C8', background: '#FBF6EC', borderRadius: 14, padding: '18px 20px', marginTop: 20 },
  head: { display: 'flex', alignItems: 'flex-start', gap: 10, color: '#7E3434', marginBottom: 14, flexWrap: 'wrap' },
  codeHead: { display: 'flex', alignItems: 'flex-start', gap: 10, color: '#7E3434', marginBottom: 4 },
  heading: { fontWeight: 700, fontSize: 15, color: '#2c1a1a' },
  sub: { fontSize: 13, color: '#786050', marginTop: 2, lineHeight: 1.5 },
  price: { marginLeft: 'auto', textAlign: 'right' },
  priceLabel: { display: 'block', fontSize: 11, color: '#A99B8A', textTransform: 'uppercase', letterSpacing: '.06em' },
  priceValue: { fontSize: 20, fontWeight: 700, color: '#2c1a1a' },
  priceOld: { color: '#A99B8A', fontSize: 14, fontWeight: 400, marginRight: 8 },
  form: { display: 'flex', flexDirection: 'column', gap: 12 },
  row: { display: 'flex', gap: 12, flexWrap: 'wrap' },
  field: { display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 160px' },
  label: { fontSize: 12, color: '#786050' },
  input: {
    padding: '9px 12px', borderRadius: 9, border: '1px solid #E4D8C5',
    background: '#fff', fontSize: 14, fontFamily: 'inherit', color: '#2c1a1a', outline: 'none',
  },
  actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
  primary: {
    display: 'inline-flex', alignItems: 'center', gap: 6,
    background: '#7E3434', color: '#fff', border: 0, borderRadius: 999,
    padding: '10px 22px', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
  },
  ghost: {
    background: 'none', border: 0, color: '#7E3434', fontSize: 13,
    cursor: 'pointer', fontFamily: 'inherit', padding: '6px 4px',
  },
  error: { color: '#7E3434', fontSize: 13, margin: 0 },
  note: { color: '#A99B8A', fontSize: 12, margin: 0 },
}
