// Month names live in utils/datetime.js, which also handles event
// timezones — one Armenian month table for the whole site.
import { HY_MONTHS } from './datetime'

// Shared by BlogPage and BlogPostPage. In their own module rather than
// exported from the page component, so fast refresh keeps working on both
// pages (react-refresh/only-export-components).

// Tag keys are data, not copy — they're stored in English on the post row —
// so the display label is looked up here. An unknown tag falls through to
// itself rather than disappearing from the UI.
export const TAG_LABELS = {
  culture: { en: 'Culture', hy: 'Մշակույթ' },
  recipes: { en: 'Recipes', hy: 'Բաղադրատոմսեր' },
  gatherings: { en: 'Gatherings', hy: 'Հանդիպումներ' },
  wellbeing: { en: 'Wellbeing', hy: 'Բարեկեցություն' },
  stories: { en: 'Stories', hy: 'Պատմություններ' },
  yerevan: { en: 'Yerevan', hy: 'Երևան' },
  traditions: { en: 'Traditions', hy: 'Ավանդույթներ' },
}

export function tagLabel(tag, lang) {
  if (!tag) return ''
  return TAG_LABELS[tag]?.[lang === 'hy' ? 'hy' : 'en'] ?? tag
}

export function formatPostDate(iso, lang) {
  const d = new Date(iso)
  if (lang === 'hy') return `${d.getDate()} ${HY_MONTHS[d.getMonth()]} ${d.getFullYear()}`
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
}
