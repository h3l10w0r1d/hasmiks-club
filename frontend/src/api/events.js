import client from './client'

export const getEvents = () => client.get('/events/').then((r) => r.data)
export const getPublicEvents = () => client.get('/events/public').then((r) => r.data)
export const getEvent = (eventId) => client.get(`/events/${eventId}`).then((r) => r.data)
export const getPublicEvent = (eventId) => client.get(`/events/public/${eventId}`).then((r) => r.data)

export const rsvp = (eventId) => client.post(`/events/${eventId}/rsvp`).then((r) => r.data)
export const cancelRsvp = (eventId) => client.delete(`/events/${eventId}/rsvp`)

export const joinWaitlist = (eventId) => client.post(`/events/${eventId}/waitlist`).then((r) => r.data)
export const leaveWaitlist = (eventId) => client.delete(`/events/${eventId}/waitlist`)
export const getWaitlistPosition = (eventId) => client.get(`/events/${eventId}/waitlist/position`).then((r) => r.data)

export const selfCheckin = (eventId, token) => client.post(`/events/${eventId}/checkin-self`, null, { params: { token } })
export const getCheckinToken = (eventId) => client.get(`/admin/events/${eventId}/checkin-token`).then(r => r.data)

// one-time guest ticket (no account), 3 steps: start (emails a code) -> verify -> checkout (returns { url })
export const guestTicketStart = (eventId, { full_name, email, phone, lang_pref, promo_code }) =>
  client.post(`/events/${eventId}/guest-ticket/start`, { full_name, email, phone, lang_pref, promo_code: promo_code || null }).then((r) => r.data)
// What a promo code makes the ticket cost — informational; /start re-prices it.
export const guestTicketPromoPreview = (eventId, { code, email, lang_pref }) =>
  client.post(`/events/${eventId}/guest-ticket/promo/preview`, { code, email: email || null, lang_pref }).then((r) => r.data)
export const guestTicketResendCode = (eventId, ticketId) =>
  client.post(`/events/${eventId}/guest-ticket/${ticketId}/resend-code`).then((r) => r.data)
export const guestTicketVerify = (eventId, ticketId, code) =>
  client.post(`/events/${eventId}/guest-ticket/${ticketId}/verify`, { code }).then((r) => r.data)
export const guestTicketCheckout = (eventId, ticketId, { full_name, email, lang_pref }) =>
  client.post(`/events/${eventId}/guest-ticket/${ticketId}/checkout`, { full_name, email, lang_pref }).then((r) => r.data)
