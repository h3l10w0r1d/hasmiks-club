// Torn-calendar-page date tile: weekday+month on the rose header strip, the
// day number large underneath — pinned over an event cover image's corner.
// Shared by EventsPage.jsx and the dashboard's home event list so both
// render events identically.
import { zonedDateParts, DEFAULT_TZ } from '../utils/datetime'

// Intl has no short-month data for hy-AM in most JS engines (silently falls
// back to English), so Armenian abbreviations are spelled out by hand here.
const MONTHS_HY = ['ՀՆՎ', 'ՓԵՏ', 'ՄԱՐ', 'ԱՊՐ', 'ՄԱՅ', 'ՀՈՒՆ', 'ՀՈՒԼ', 'ՕԳՍ', 'ՍԵՊ', 'ՀՈԿ', 'ՆՈՅ', 'ԴԵԿ']
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const styles = {
  dateTile: {
    position: 'absolute',
    top: 20,
    left: 20,
    width: 62,
    borderRadius: 12,
    overflow: 'hidden',
    background: '#fff',
    boxShadow: '0 8px 24px rgba(24,12,4,.22)',
    textAlign: 'center',
    fontFamily: "'Jost', 'Noto Sans Armenian', 'Inter', sans-serif",
  },
  dateTileTop: {
    background: '#7E3434',
    color: '#fff',
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    padding: '4px 0',
  },
  dateTileDay: {
    color: '#2c1a1a',
    fontFamily: "'Cormorant Garamond', 'Noto Sans Armenian', Georgia, serif",
    fontSize: 26,
    fontWeight: 700,
    padding: '4px 0 6px',
    lineHeight: 1,
  },
}

// `timeZone` is the event's own zone — an event at 00:30 in Yerevan has to
// show its Yerevan date, not yesterday's, to someone reading from London.
export default function DateTile({ iso, lang, timeZone = DEFAULT_TZ }) {
  const parts = zonedDateParts(iso, timeZone)
  if (!parts) return null
  const top = lang === 'hy' ? MONTHS_HY[parts.month - 1] : MONTHS_EN[parts.month - 1]
  const day = String(parts.day)
  return (
    <div style={styles.dateTile}>
      <div style={styles.dateTileTop}>{top}</div>
      <div style={styles.dateTileDay}>{day}</div>
    </div>
  )
}
