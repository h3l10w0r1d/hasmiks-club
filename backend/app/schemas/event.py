from decimal import Decimal
from pydantic import BaseModel
from datetime import datetime
from typing import Optional


class EventCreate(BaseModel):
    title: str
    title_hy: Optional[str] = None
    description: Optional[str] = None
    description_hy: Optional[str] = None
    location: str
    map_url: Optional[str] = None
    event_date: datetime
    max_seats: int = 20
    cover_url: Optional[str] = None
    ticket_price: Optional[Decimal] = None
    max_guest_tickets: Optional[int] = None
    # IANA zone the wall clock above belongs to; the admin form sends a true
    # UTC instant in event_date, this says how to write it back out.
    timezone: str = "Asia/Yerevan"
    # subscription | one_time | both — validated in the admin router, which
    # also enforces that one_time/both carry a ticket_price.
    access_mode: str = "subscription"


class EventOut(BaseModel):
    id: int
    title: str
    title_hy: Optional[str]
    description: Optional[str]
    description_hy: Optional[str]
    location: str
    map_url: Optional[str] = None
    event_date: datetime
    max_seats: int
    seats_taken: int
    seats_available: int
    user_has_rsvp: bool = False
    cover_url: Optional[str] = None
    ticket_price: Optional[Decimal] = None
    max_guest_tickets: Optional[int] = None
    guest_seats_taken: int = 0
    # No defaults on purpose: these are outputs, and a default would let a
    # serializer that forgets the field quietly report "subscription" for an
    # event that sells tickets. Required means a missed call site raises.
    timezone: str
    access_mode: str

    model_config = {"from_attributes": True}


class RSVPOut(BaseModel):
    id: int
    event_id: int
    user_id: int
    created_at: datetime

    model_config = {"from_attributes": True}


class PublicEventOut(BaseModel):
    id: int
    title: str
    title_hy: Optional[str]
    description: Optional[str]
    description_hy: Optional[str]
    location: str
    map_url: Optional[str] = None
    event_date: datetime
    max_seats: int
    seats_available: int
    is_full: bool
    cover_url: Optional[str] = None
    ticket_price: Optional[Decimal] = None
    guest_tickets_available: Optional[int] = None
    guest_tickets_full: bool = False
    timezone: str
    access_mode: str

    model_config = {"from_attributes": True}


class GuestCheckoutIn(BaseModel):
    full_name: str
    email: str
    phone: Optional[str] = None
    lang_pref: Optional[str] = "en"
    # Seats in this one order. Capped server-side against the seats actually
    # left and MAX_TICKETS_PER_ORDER, so a hand-sent 500 is refused.
    quantity: int = 1
    # Optional discount code, read at /start only — the price is fixed on the
    # ticket row there and re-validated (never re-read) at checkout.
    promo_code: Optional[str] = None


class TicketPromoPreviewIn(BaseModel):
    code: str
    email: Optional[str] = None  # for the per-person limit, when already typed
    lang_pref: Optional[str] = "en"
    # Quoted for the whole order, so a fixed-amount code is shown coming off
    # the order once rather than off each seat.
    quantity: int = 1


class TicketPromoPreviewOut(BaseModel):
    valid: bool
    message: Optional[str] = None
    code: Optional[str] = None
    original_price: Optional[float] = None
    final_price: Optional[float] = None
    discount_amount: Optional[float] = None


# TEMPORARY: still used by the previously deployed frontend. Remove with the
# compatibility block in routers/events.py.
class GuestVerifyIn(BaseModel):
    code: str


class MemberGuestTicketIn(BaseModel):
    lang_pref: Optional[str] = "en"
    promo_code: Optional[str] = None
    quantity: int = 1


class GuestCheckoutStartOut(BaseModel):
    ticket_id: int
    resend_available_in: int  # seconds until a resend is allowed


class GuestTicketOut(BaseModel):
    id: int
    event_id: int
    event_title: Optional[str] = None
    full_name: str
    email: str
    phone: Optional[str] = None
    quantity: int = 1
    amount: Decimal
    status: str
    email_verified: bool = False
    checked_in: bool
    created_at: datetime
    promo_code: Optional[str] = None
    discount_amount: Optional[Decimal] = None

    model_config = {"from_attributes": True}


class WaitlistOut(BaseModel):
    id: int
    event_id: int
    user_id: int
    position: int
    created_at: datetime

    model_config = {"from_attributes": True}
