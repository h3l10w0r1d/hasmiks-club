// Dates in a specific timezone, and in Armenian.
//
// Two problems this solves, both of which the site had wrong:
//
// 1. An event happens at a wall clock in a place. Rendering its instant with
//    the viewer's own timezone (what `new Date(iso).toLocaleString()` does)
//    tells a member in Los Angeles that a gathering in Yerevan starts at
//    06:30. For a room you walk into, the event's zone is the only right
//    answer, so every event time goes through formatInZone().
//
// 2. Plenty of browsers ship no `hy-AM` locale data at all — Chrome resolves
//    it straight to `en-US` — so toLocaleDateString('hy-AM', …) silently
//    prints "December 20, 2026" on the Armenian side of the site. Armenian
//    months are therefore spelled out here rather than left to Intl.

// Genitive form, which is what Armenian dates take: "20 դեկտեմբերի 2026".
export const HY_MONTHS = [
  'հունվարի', 'փետրվարի', 'մարտի', 'ապրիլի', 'մայիսի', 'հունիսի',
  'հուլիսի', 'օգոստոսի', 'սեպտեմբերի', 'հոկտեմբերի', 'նոյեմբերի', 'դեկտեմբերի',
]

export const HY_WEEKDAYS = [
  'կիրակի', 'երկուշաբթի', 'երեքշաբթի', 'չորեքշաբթի', 'հինգշաբթի', 'ուրբաթ', 'շաբաթ',
]

// Short, curated list rather than the full IANA set: these are the places
// the club actually runs or streams events from, and a 400-entry dropdown
// is worse than a 12-entry one for the person filling the form. Any other
// valid IANA name still works if it reaches the API.
export const EVENT_TIMEZONES = [
  { value: 'Asia/Yerevan', label: 'Yerevan (UTC+4)' },
  { value: 'Europe/Moscow', label: 'Moscow (UTC+3)' },
  { value: 'Asia/Tbilisi', label: 'Tbilisi (UTC+4)' },
  { value: 'Asia/Dubai', label: 'Dubai (UTC+4)' },
  { value: 'Europe/Berlin', label: 'Berlin' },
  { value: 'Europe/Paris', label: 'Paris' },
  { value: 'Europe/London', label: 'London' },
  { value: 'America/New_York', label: 'New York' },
  { value: 'America/Los_Angeles', label: 'Los Angeles' },
  { value: 'America/Toronto', label: 'Toronto' },
  { value: 'Asia/Beirut', label: 'Beirut' },
  { value: 'UTC', label: 'UTC' },
]

export const DEFAULT_TZ = 'Asia/Yerevan'

const pad = (n) => String(n).padStart(2, '0')

/** The parts of `date` as they read in `timeZone`. */
function partsInZone(date, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
  const out = {}
  for (const p of dtf.formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = p.value
  }
  // Some engines render midnight as hour 24 rather than 00.
  return { ...out, hour: String(Number(out.hour) % 24) }
}

/** How far `timeZone` is from UTC at this instant, in ms. */
function zoneOffsetMs(date, timeZone) {
  const p = partsInZone(date, timeZone)
  const asIfUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return asIfUtc - date.getTime()
}

/**
 * 'YYYY-MM-DDTHH:mm' read as a wall clock in `timeZone` -> ISO UTC instant.
 *
 * Done by guessing the instant, measuring the zone's offset there, and
 * correcting — twice, because near a DST change the first guess can land on
 * the wrong side of the transition and report the wrong offset. Armenia has
 * no DST, but the admin can pick Berlin or New York, which do.
 */
export function wallClockToIso(wall, timeZone = DEFAULT_TZ) {
  if (!wall) return null
  const guess = new Date(`${wall.length === 16 ? wall : wall.slice(0, 16)}:00Z`)
  if (Number.isNaN(guess.getTime())) return null
  let instant = new Date(guess.getTime() - zoneOffsetMs(guess, timeZone))
  instant = new Date(guess.getTime() - zoneOffsetMs(instant, timeZone))
  return instant.toISOString()
}

/** ISO instant -> 'YYYY-MM-DDTHH:mm' as it reads in `timeZone`. */
export function isoToWallClock(iso, timeZone = DEFAULT_TZ) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = partsInZone(d, timeZone)
  return `${p.year}-${p.month}-${p.day}T${pad(p.hour)}:${p.minute}`
}

/** "Yerevan" from "Asia/Yerevan". */
export function zoneLabel(timeZone = DEFAULT_TZ) {
  return String(timeZone).split('/').pop().replace(/_/g, ' ')
}

/**
 * An event's date and time, written in the event's own zone.
 *
 * `withTime`  include the clock time (default true)
 * `weekday`   prefix the weekday
 * `withZone`  append "(Yerevan)" — worth it wherever the reader might not
 *             be in that zone, noise on a list of local gatherings
 */
export function formatInZone(iso, lang = 'en', timeZone = DEFAULT_TZ, opts = {}) {
  const { withTime = true, weekday = false, withZone = false } = opts
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = partsInZone(d, timeZone)
  const time = withTime ? `${pad(p.hour)}:${p.minute}` : ''

  let text
  if (lang === 'hy') {
    // Weekday needs the actual day-of-week in that zone, which only a real
    // Date can tell us — build one from the zone's own parts.
    const local = new Date(Date.UTC(+p.year, +p.month - 1, +p.day))
    const wd = weekday ? `${HY_WEEKDAYS[local.getUTCDay()]}, ` : ''
    text = `${wd}${+p.day} ${HY_MONTHS[+p.month - 1]} ${p.year}`
    if (time) text += `, ժամը ${time}`
  } else {
    const local = new Date(Date.UTC(+p.year, +p.month - 1, +p.day))
    const wd = weekday
      ? `${local.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })}, `
      : ''
    const month = local.toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })
    text = `${wd}${+p.day} ${month} ${p.year}`
    if (time) text += ` at ${time}`
  }
  return withZone ? `${text} (${zoneLabel(timeZone)})` : text
}

/**
 * The calendar fields of an instant as they read in `timeZone`:
 * { year, month (1-12), day, hour, minute, weekday (0=Sunday) }.
 *
 * For anything that needs the parts rather than a formatted string — the
 * date tile on an event card, for instance, where an event at 00:30 Yerevan
 * must not show yesterday's date to a reader in London.
 */
export function zonedDateParts(iso, timeZone = DEFAULT_TZ) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const p = partsInZone(d, timeZone)
  return {
    year: +p.year,
    month: +p.month,
    day: +p.day,
    hour: +p.hour,
    minute: +p.minute,
    weekday: new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay(),
  }
}
