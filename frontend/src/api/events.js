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

// One-time ticket, no account: start the order, then go straight to the bank.
// There is no email-confirmation step any more — see GuestTicketCheckout.
export const guestTicketStart = (eventId, { full_name, email, phone, quantity, lang_pref, promo_code }) =>
  client.post(`/events/${eventId}/guest-ticket/start`,
    { full_name, email, phone, quantity, lang_pref, promo_code }).then((r) => r.data)

export const guestTicketCheckout = (eventId, ticketId, { full_name, email, phone, quantity, lang_pref }) =>
  client.post(`/events/${eventId}/guest-ticket/${ticketId}/checkout`,
    { full_name, email, phone, quantity, lang_pref }).then((r) => r.data)

// What a code makes the WHOLE order cost; re-quote it whenever the quantity
// changes, since a fixed-amount code comes off the order once.
export const guestTicketPromoPreview = (eventId, { code, email, lang_pref, quantity }) =>
  client.post(`/events/${eventId}/guest-ticket/promo/preview`,
    { code, email, lang_pref, quantity }).then((r) => r.data)
