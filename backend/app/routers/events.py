import secrets
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import RedirectResponse
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.event import Event
from app.models.rsvp import RSVP
from app.models.waitlist import EventWaitlist
from app.models.user import User
from app.models.guest_ticket import GuestTicket
from app.schemas.event import (
    EventCreate, EventOut, RSVPOut, PublicEventOut,
    GuestCheckoutIn, GuestVerifyIn, GuestCheckoutStartOut, GuestTicketOut, MemberGuestTicketIn,
    TicketPromoPreviewIn, TicketPromoPreviewOut,
)
from app.core import promo as promo_core
from app.models.promo_code import PromoCode, PromoRedemption
from app.core.deps import get_current_user, get_current_active_member
from app.core import ameriabank
from app.core import email as mailer
from app.core.eventtime import format_for_email
from app.core import notify
from app.core.config import settings
from app.core.payment_log import log_guest_ticket_event
from app.models.member_package import MemberPackage
from app.routers.packages import _consume_event_credit, _credits_available

router = APIRouter(prefix="/events", tags=["events"])

LANG_MAP = {"en": "en", "hy": "am", "ru": "ru"}


def _paid_guest_count(event: Event) -> int:
    """Seats taken by one-time tickets. Sums `quantity`, because one row is
    an order that may hold several seats, not a single seat."""
    return sum((g.quantity or 1) for g in event.guest_tickets if g.status in ameriabank.PAID_STATUSES)


# SUPERSEDED — RSVP eligibility used to be a monthly cap keyed by
# membership_plan under the recurring-subscription model. Replaced by
# credit-pack consumption (see app/routers/packages.py's
# _consume_event_credit/_credits_available, wired into rsvp()/cancel_rsvp()
# below). Kept commented as a rollback reference, not deleted.
#
# MONTHLY_RSVP_LIMITS = {"1": 1, "2": 2}
#
#
# def _month_bounds(dt: datetime) -> tuple[datetime, datetime]:
#     start = dt.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
#     end = start.replace(year=start.year + 1, month=1) if start.month == 12 else start.replace(month=start.month + 1)
#     return start, end
#
#
# def _rsvp_count_for_month(db: Session, user_id: int, event_date: datetime) -> int:
#     """How many events this member is already RSVP'd to in the calendar
#     month containing `event_date` — bucketed by each event's OWN date, not
#     by when the RSVP was created, so a February sign-up for a March event
#     counts against March."""
#     start, end = _month_bounds(event_date)
#     return (
#         db.query(RSVP)
#         .join(Event, RSVP.event_id == Event.id)
#         .filter(RSVP.user_id == user_id, Event.event_date >= start, Event.event_date < end)
#         .count()
#     )
#
#
# def _check_monthly_rsvp_limit(db: Session, user: User, event: Event) -> None:
#     limit = MONTHLY_RSVP_LIMITS.get(user.membership_plan)
#     if limit is None:
#         return
#     if _rsvp_count_for_month(db, user.id, event.event_date) >= limit:
#         month_name = event.event_date.strftime("%B")
#         plural = "s" if limit != 1 else ""
#         raise HTTPException(
#             status_code=409,
#             detail=f"Your plan allows {limit} event{plural} per month, and you've already used that for {month_name}",
#         )


def _serialize_event(event: Event, user_id: int) -> EventOut:
    guest_seats_taken = _paid_guest_count(event)
    seats_taken = len(event.rsvps) + guest_seats_taken
    user_has_rsvp = any(r.user_id == user_id for r in event.rsvps)
    return EventOut(
        id=event.id,
        title=event.title,
        title_hy=event.title_hy,
        description=event.description,
        description_hy=event.description_hy,
        location=event.location,
        map_url=event.map_url,
        event_date=event.event_date,
        max_seats=event.max_seats,
        seats_taken=seats_taken,
        seats_available=max(event.max_seats - seats_taken, 0),
        user_has_rsvp=user_has_rsvp,
        cover_url=event.cover_url,
        ticket_price=event.ticket_price,
        max_guest_tickets=event.max_guest_tickets,
        guest_seats_taken=guest_seats_taken,
        timezone=event.timezone,
        access_mode=event.access_mode,
    )


def _serialize_public(event: Event) -> PublicEventOut:
    guest_seats_taken = _paid_guest_count(event)
    seats_taken = len(event.rsvps) + guest_seats_taken
    available = max(event.max_seats - seats_taken, 0)
    guest_tickets_available = None
    guest_tickets_full = False
    if event.ticket_price is not None:
        guest_tickets_available = available
        if event.max_guest_tickets is not None:
            guest_tickets_available = min(available, max(event.max_guest_tickets - guest_seats_taken, 0))
        guest_tickets_full = guest_tickets_available <= 0
    return PublicEventOut(
        id=event.id,
        title=event.title,
        title_hy=event.title_hy,
        description=event.description,
        description_hy=event.description_hy,
        location=event.location,
        map_url=event.map_url,
        event_date=event.event_date,
        max_seats=event.max_seats,
        seats_available=available,
        is_full=available == 0,
        cover_url=event.cover_url,
        ticket_price=event.ticket_price,
        guest_tickets_available=guest_tickets_available,
        guest_tickets_full=guest_tickets_full,
        timezone=event.timezone,
        access_mode=event.access_mode,
    )


# ── public (no auth) ──────────────────────────────────────────────────────────

@router.get("/public", response_model=List[PublicEventOut])
def list_public_events(db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    events = db.query(Event).filter(Event.event_date >= now).order_by(Event.event_date).all()
    return [_serialize_public(e) for e in events]


@router.get("/public/{event_id}", response_model=PublicEventOut)
def get_public_event(event_id: int, db: Session = Depends(get_db)):
    """Unlike the list above, not restricted to future events — a direct
    link to an event's detail page (e.g. shared before the event happens)
    should keep resolving after it's passed, just without RSVP/ticket
    actions available (those already self-guard on event_date)."""
    event = db.query(Event).filter(Event.id == event_id).first()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    return _serialize_public(event)


# ── authenticated ─────────────────────────────────────────────────────────────

@router.get("/", response_model=List[EventOut])
def list_events(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    events = db.query(Event).filter(Event.event_date >= now).order_by(Event.event_date).all()
    return [_serialize_event(e, current_user.id) for e in events]


@router.get("/{event_id}", response_model=EventOut)
def get_event(event_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    event = db.query(Event).filter(Event.id == event_id).first()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    return _serialize_event(event, current_user.id)


@router.post("/{event_id}/rsvp", response_model=RSVPOut, status_code=status.HTTP_201_CREATED)
def rsvp(event_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_active_member)):
    event = db.query(Event).filter(Event.id == event_id).first()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    if event.access_mode == "one_time":
        # Enforced here and not merely hidden in the UI — the endpoint is
        # reachable by anyone with a member token and an event id.
        raise HTTPException(
            status_code=400,
            detail="This event is one-time tickets only — it can't be booked with a package credit.",
        )
    if len(event.rsvps) >= event.max_seats:
        raise HTTPException(status_code=409, detail="Event is fully booked")
    existing = db.query(RSVP).filter(RSVP.user_id == current_user.id, RSVP.event_id == event_id).first()
    if existing:
        raise HTTPException(status_code=409, detail="Already RSVP'd")
    spent_package = _consume_event_credit(db, current_user)
    # Remove from waitlist if they were on it
    db.query(EventWaitlist).filter(
        EventWaitlist.user_id == current_user.id,
        EventWaitlist.event_id == event_id,
    ).delete()
    rsvp_obj = RSVP(user_id=current_user.id, event_id=event_id, member_package_id=spent_package.id)
    db.add(rsvp_obj)
    notify.push(db, current_user.id, "rsvp", f"You're confirmed for {event.title}!", link="/dashboard?tab=home")
    db.commit()
    db.refresh(rsvp_obj)
    mailer.send_rsvp_confirmation(
        current_user.email, current_user.full_name, event.title,
        format_for_email(event), event.location,
    )
    mailer.track_event_async(current_user.email, "event_rsvp", {"event_title": event.title, "event_date": event.event_date.isoformat()})
    mailer.sync_member_to_brevo(db, current_user)
    return rsvp_obj


@router.delete("/{event_id}/rsvp", status_code=status.HTTP_204_NO_CONTENT)
def cancel_rsvp(event_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    rsvp_obj = db.query(RSVP).filter(RSVP.user_id == current_user.id, RSVP.event_id == event_id).first()
    if not rsvp_obj:
        raise HTTPException(status_code=404, detail="RSVP not found")
    event = db.query(Event).filter(Event.id == event_id).first()
    # Refund the credit this RSVP spent (see rsvp()) back onto the exact
    # package it came from — even if that package has since expired, this
    # just returns what was spent; it doesn't extend eligibility.
    if rsvp_obj.member_package_id:
        spent_package = db.query(MemberPackage).filter(MemberPackage.id == rsvp_obj.member_package_id).first()
        if spent_package:
            spent_package.credits_remaining += 1
    db.delete(rsvp_obj)
    db.flush()

    # Promote the first waitlisted person who still has an event credit
    # available — skip over (but leave on the waitlist, untouched) anyone
    # who doesn't, so a member who's run out of credits doesn't block the
    # next eligible person in line.
    if event:
        next_in_line = None
        promoted_user = None
        promoted_package = None
        for candidate in (
            db.query(EventWaitlist)
            .filter(EventWaitlist.event_id == event_id)
            .order_by(EventWaitlist.created_at)
            .all()
        ):
            candidate_user = db.query(User).filter(User.id == candidate.user_id).first()
            if not candidate_user or _credits_available(db, candidate_user.id) <= 0:
                continue
            next_in_line, promoted_user = candidate, candidate_user
            break
        if next_in_line:
            promoted_package = _consume_event_credit(db, promoted_user)
            db.delete(next_in_line)
            db.add(RSVP(user_id=next_in_line.user_id, event_id=event_id, member_package_id=promoted_package.id))
            notify.push(
                db, next_in_line.user_id, "waitlist",
                f"A spot opened for {event.title} — you're in!",
                link="/dashboard?tab=home",
            )
            db.flush()
            if promoted_user:
                mailer.send_waitlist_promoted(
                    promoted_user.email, promoted_user.full_name, event.title,
                    format_for_email(event), event.location,
                )
                mailer.track_event_async(promoted_user.email, "event_waitlist_promoted", {"event_title": event.title})
                mailer.sync_member_to_brevo(db, promoted_user)
        mailer.send_rsvp_cancelled(current_user.email, current_user.full_name, event.title)
        mailer.track_event_async(current_user.email, "event_rsvp_cancelled", {"event_title": event.title})
        mailer.sync_member_to_brevo(db, current_user)

    db.commit()


# ── waitlist ──────────────────────────────────────────────────────────────────

@router.post("/{event_id}/waitlist", status_code=status.HTTP_201_CREATED)
def join_waitlist(event_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    event = db.query(Event).filter(Event.id == event_id).first()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    if len(event.rsvps) < event.max_seats:
        raise HTTPException(status_code=400, detail="Event still has seats — RSVP directly")
    existing_rsvp = db.query(RSVP).filter(RSVP.user_id == current_user.id, RSVP.event_id == event_id).first()
    if existing_rsvp:
        raise HTTPException(status_code=409, detail="Already RSVP'd")
    existing_wl = db.query(EventWaitlist).filter(
        EventWaitlist.user_id == current_user.id, EventWaitlist.event_id == event_id
    ).first()
    if existing_wl:
        raise HTTPException(status_code=409, detail="Already on waitlist")
    entry = EventWaitlist(user_id=current_user.id, event_id=event_id)
    db.add(entry)
    db.flush()
    position = (
        db.query(EventWaitlist)
        .filter(EventWaitlist.event_id == event_id)
        .order_by(EventWaitlist.created_at)
        .all()
        .index(entry) + 1
    )
    db.commit()
    mailer.send_waitlist_joined(current_user.email, current_user.full_name, event.title, position)
    mailer.track_event_async(current_user.email, "event_waitlist_joined", {"event_title": event.title, "position": position})
    return {"position": position, "event_id": event_id}


@router.delete("/{event_id}/waitlist", status_code=status.HTTP_204_NO_CONTENT)
def leave_waitlist(event_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    entry = db.query(EventWaitlist).filter(
        EventWaitlist.user_id == current_user.id, EventWaitlist.event_id == event_id
    ).first()
    if not entry:
        raise HTTPException(status_code=404, detail="Not on waitlist")
    db.delete(entry)
    db.commit()


@router.get("/{event_id}/waitlist/position")
def waitlist_position(event_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    entries = (
        db.query(EventWaitlist)
        .filter(EventWaitlist.event_id == event_id)
        .order_by(EventWaitlist.created_at)
        .all()
    )
    for i, e in enumerate(entries):
        if e.user_id == current_user.id:
            return {"on_waitlist": True, "position": i + 1, "total": len(entries)}
    return {"on_waitlist": False}


@router.post("/{event_id}/checkin-self", status_code=204)
def self_checkin(
    event_id: int,
    token: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Member self-check-in by scanning the event QR code."""
    event = db.query(Event).filter(Event.id == event_id).first()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    if event.checkin_token != token:
        raise HTTPException(status_code=400, detail="Invalid check-in token")
    rsvp = db.query(RSVP).filter(RSVP.event_id == event_id, RSVP.user_id == current_user.id).first()
    if not rsvp:
        raise HTTPException(status_code=400, detail="You don't have an RSVP for this event")
    rsvp.checked_in = True
    db.commit()
    mailer.track_event_async(current_user.email, "event_checked_in", {"event_title": event.title})
    mailer.sync_member_to_brevo(db, current_user)


# ── one-time guest tickets (no account required) ───────────────────────────────

# ── TEMPORARY: compatibility with the previously deployed frontend ──────────
# The backend shipped ahead of the frontend, and the old bundle still walks
# the emailed-code path. Without these the live site dead-ends on a "check
# your email" screen for a code that is never sent. The new UI never calls
# any of it. Delete all three once the new frontend is live everywhere.
CODE_EXPIRY_MINUTES = 10
RESEND_COOLDOWN_SECONDS = 60
MAX_VERIFICATION_ATTEMPTS = 5


def _gen_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


MAX_TICKETS_PER_ORDER = 10


def _validate_event_ticket_available(db: Session, event_id: int, quantity: int = 1) -> Event:
    """Guardrails shared by both the anonymous-guest and logged-in-member
    one-time-ticket flows: does this event sell tickets, and are there
    `quantity` seats left for this buyer."""
    event = db.query(Event).filter(Event.id == event_id).first()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    if event.access_mode == "subscription" or event.ticket_price is None:
        raise HTTPException(status_code=400, detail="This event doesn't offer one-time tickets — membership required")
    if event.event_date < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="This event has already happened")

    if quantity < 1 or quantity > MAX_TICKETS_PER_ORDER:
        raise HTTPException(status_code=422, detail=f"Choose between 1 and {MAX_TICKETS_PER_ORDER} tickets.")

    guest_seats_taken = _paid_guest_count(event)
    seats_left = event.max_seats - (len(event.rsvps) + guest_seats_taken)
    if seats_left <= 0:
        raise HTTPException(status_code=409, detail="This event is fully booked")
    if event.max_guest_tickets is not None:
        seats_left = min(seats_left, event.max_guest_tickets - guest_seats_taken)
        if seats_left <= 0:
            raise HTTPException(status_code=409, detail="All one-time tickets for this event are sold out")
    # Checked against the whole order, not one seat: a party of four must not
    # squeeze into the last two places.
    if quantity > seats_left:
        raise HTTPException(
            status_code=409,
            detail=f"Only {seats_left} seat{'s' if seats_left != 1 else ''} left — please choose fewer tickets.",
        )
    return event


def _validate_guest_checkout_request(db: Session, event_id: int, email: str, quantity: int = 1) -> Event:
    """Anonymous-guest flow only: also blocks emails that already have an
    account, since those people should use the member checkout instead (see
    /guest-ticket/member-checkout) — an account-holder identity shouldn't be
    self-declared through the unauthenticated guest form."""
    event = _validate_event_ticket_available(db, event_id, quantity)
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(
            status_code=409,
            detail="An account already exists for this email — please log in to buy a one-time ticket",
        )
    return event


GUEST_DOUBLE_SUBMIT_SECONDS = 60


def _reject_double_submit(db: Session, event_id: int, email: str) -> None:
    """Guards an accidental double-charge (double-click, a retry after a slow
    redirect) without standing in the way of a real second purchase.

    This replaces an older rule that refused any second ticket under the same
    name: buying several seats is now the normal case, so only a repeat
    within a minute of an unfinished attempt is treated as a mistake.
    """
    cutoff = datetime.now(timezone.utc) - timedelta(seconds=GUEST_DOUBLE_SUBMIT_SECONDS)
    in_flight = (
        db.query(GuestTicket)
        .filter(
            GuestTicket.event_id == event_id,
            GuestTicket.email == email,
            GuestTicket.status == "started",
            GuestTicket.created_at >= cutoff,
        )
        .first()
    )
    if in_flight:
        raise HTTPException(
            status_code=409,
            detail="A purchase for this event is already in progress — please wait a moment.",
        )


# ── promo codes on one-time tickets ─────────────────────────────────────────
# Same model as gift purchases (routers/gift.py): the price is fixed on the
# ticket row when the code is entered, re-validated at checkout, and a use is
# only burned once the ticket is actually paid (or issued free).

def _price_ticket(db: Session, event: Event, code: str | None, *, email: str | None = None,
                  user_id: int | None = None, lang: str | None = "en",
                  quantity: int = 1) -> tuple[PromoCode | None, Decimal, Decimal]:
    """(promo or None, amount to charge, discount) for the WHOLE order.

    The discount is worked out PER TICKET and then multiplied by the
    quantity, so "4000 off" takes 4000 off each seat: two tickets save 8000.
    Evaluating against the order total instead would have taken a fixed
    amount off once no matter how many seats were bought, which is not what
    a per-ticket offer means to the person who was given the code.

    A percentage behaves identically either way. The clamp inside
    promo_core.evaluate also lands in the right place here: an amount larger
    than one ticket makes that ticket free rather than eating into the next
    one."""
    unit = Decimal(str(event.ticket_price))
    if not code or not code.strip():
        return None, unit * quantity, Decimal("0")
    try:
        promo, original, final, _bonus = promo_core.evaluate(db, code, amount=unit, email=email, user_id=user_id)
    except promo_core.PromoError as exc:
        raise HTTPException(status_code=400, detail=exc.message(lang))
    if final >= original:
        # A bonus-credits-only code has nothing to give a ticket buyer —
        # accepting it would quietly "apply" a code that changes nothing.
        raise HTTPException(status_code=400, detail=promo_core.PromoError(
            "This promo code doesn't apply to event tickets.",
            "Այս պրոմո կոդը չի գործում միջոցառման տոմսերի համար:",
        ).message(lang))
    return promo, final * quantity, (original - final) * quantity


def _apply_promo_to_ticket(db: Session, ticket: GuestTicket, event: Event, code: str | None, *,
                           user_id: int | None = None, lang: str | None = "en") -> None:
    promo, amount, discount = _price_ticket(db, event, code, email=ticket.email, user_id=user_id,
                                            lang=lang, quantity=ticket.quantity or 1)
    ticket.amount = amount
    ticket.discount_amount = discount
    ticket.promo_code_id = promo.id if promo else None
    ticket.promo_code = promo.code if promo else None


def _recheck_ticket_promo(db: Session, ticket: GuestTicket, event: Event, *,
                          user_id: int | None = None, lang: str | None = "en") -> None:
    """At checkout: the code may have run out or expired since /start, or the
    admin may have edited it. Re-price from scratch rather than trusting the
    amount stored minutes ago."""
    if ticket.promo_code:
        _apply_promo_to_ticket(db, ticket, event, ticket.promo_code, user_id=user_id, lang=lang)
        db.commit()


def _finalize_ticket_promo(db: Session, ticket: GuestTicket) -> None:
    """Burn the promo use for a ticket that just became paid. Idempotent: the
    bank callback can legitimately fire more than once for one order."""
    if not ticket.promo_code_id:
        return
    if db.query(PromoRedemption).filter(PromoRedemption.guest_ticket_id == ticket.id).first():
        return
    promo = db.query(PromoCode).filter(PromoCode.id == ticket.promo_code_id).first()
    if promo:
        promo_core.record_redemption(
            db, promo, email=ticket.email, guest_ticket_id=ticket.id,
            discount_amount=Decimal(str(ticket.discount_amount or 0)),
        )


def _deliver_paid_ticket(db: Session, ticket: GuestTicket, event: Event | None) -> None:
    """Everything that happens once a ticket counts as paid: the check-in QR,
    the confirmation email, the promo use, analytics. Shared by the bank
    callback and the free (100%-off) path so neither can drift."""
    if not ticket.checkin_token:
        ticket.checkin_token = secrets.token_urlsafe(24)
        db.commit()
    if event:
        mailer.send_guest_ticket_confirmation(
            ticket.email, ticket.full_name, event.title,
            format_for_email(event), event.location,
            checkin_payload=f"HC-GT:{ticket.id}:{ticket.checkin_token}",
            quantity=ticket.quantity or 1,
        )
    _finalize_ticket_promo(db, ticket)
    mailer.track_event_async(ticket.email, "guest_ticket_purchased", {
        "event_title": event.title if event else None, "amount": float(ticket.amount),
        "promo_code": ticket.promo_code, "quantity": ticket.quantity or 1,
    })
    parts = ticket.full_name.split(" ", 1)
    mailer.sync_contact_async(ticket.email, {
        "FIRSTNAME": parts[0], "LASTNAME": parts[1] if len(parts) > 1 else "",
        "SIGNUP_METHOD": "guest_ticket",
    })


def _issue_free_ticket(db: Session, ticket: GuestTicket, event: Event) -> dict:
    """A 100%-off code: nothing to charge, and Ameriabank can't take a zero
    amount — so the ticket is issued directly. Marked with a paid status so
    seat counts, the door scanner and the admin lists treat it exactly like a
    paid ticket; payment_id stays NULL, which is what marks it as free."""
    ticket.status = "deposited"
    ticket.response_message = f"Free — promo code {ticket.promo_code}"
    db.commit()
    log_guest_ticket_event(db, ticket.id, "free_with_promo",
                           request_payload={"promo_code": ticket.promo_code},
                           response_payload={"amount": 0}, success=True)
    _deliver_paid_ticket(db, ticket, event)
    return {"url": f"{settings.AMERIABANK_GUEST_SUCCESS_URL}?ticket=success", "free": True}


@router.post("/{event_id}/guest-ticket/promo/preview", response_model=TicketPromoPreviewOut)
def preview_ticket_promo(event_id: int, body: TicketPromoPreviewIn, db: Session = Depends(get_db)):
    """What a code makes this ticket cost, so the buyer sees the new total
    before giving any details. Public (the buyer has no account) and purely
    informational — /start prices the ticket again itself."""
    event = _validate_event_ticket_available(db, event_id)
    try:
        promo, amount, discount = _price_ticket(
            db, event, body.code, email=(body.email or "").strip().lower() or None, lang=body.lang_pref, quantity=max(1, int(body.quantity or 1)),
        )
    except HTTPException as exc:
        return TicketPromoPreviewOut(valid=False, message=exc.detail)
    # Order totals, not unit prices, so the struck-through figure beside the
    # new one is the same thing the buyer is about to pay for.
    qty = max(1, int(body.quantity or 1))
    return TicketPromoPreviewOut(
        valid=True, code=promo.code if promo else None,
        original_price=float(Decimal(str(event.ticket_price)) * qty),
        final_price=float(amount), discount_amount=float(discount),
    )


@router.post("/{event_id}/guest-ticket/start", response_model=GuestCheckoutStartOut, status_code=status.HTTP_201_CREATED)
def guest_ticket_start(event_id: int, payload: GuestCheckoutIn, db: Session = Depends(get_db)):
    """Open an order: name, email, phone, how many seats, any promo code.

    There is no emailed confirmation code — the buyer goes straight on to
    payment from here. That was a deliberate trade: the code protected
    against a mistyped address (the ticket is delivered by email, so a typo
    means a paid ticket nobody receives), but it cost a whole extra screen,
    which is the step this audience abandons. The address is instead shown
    back to the buyer beside the pay button so a typo is visible before any
    money moves.
    """
    email = payload.email.strip().lower()
    phone = (payload.phone or "").strip()
    if not phone:
        raise HTTPException(status_code=400, detail="Phone number is required")
    quantity = max(1, int(payload.quantity or 1))
    event = _validate_guest_checkout_request(db, event_id, email, quantity)
    _reject_double_submit(db, event_id, email)

    ticket = GuestTicket(
        event_id=event.id, full_name=payload.full_name, email=email, phone=phone,
        quantity=quantity,
        amount=event.ticket_price, currency=settings.AMERIABANK_CURRENCY, status="started",
        # Nothing gates on this any more. It stays true so the new UI, which
        # never verifies, can check out immediately.
        email_verified=True,
        # TEMPORARY, with the block above: the old frontend shows a code
        # screen, so a code still has to exist and be sent for those clients.
        verification_code=_gen_code(), verification_sent_at=datetime.now(timezone.utc),
    )
    # Rejects an unusable code here, before the buyer reaches the bank.
    _apply_promo_to_ticket(db, ticket, event, payload.promo_code, lang=payload.lang_pref)
    db.add(ticket)
    db.commit()
    db.refresh(ticket)

    # TEMPORARY (see the compatibility block above).
    mailer.send_guest_verification_code(ticket.email, ticket.full_name, ticket.verification_code, event.title)
    return GuestCheckoutStartOut(ticket_id=ticket.id, resend_available_in=RESEND_COOLDOWN_SECONDS)


@router.post("/{event_id}/guest-ticket/{ticket_id}/resend-code", response_model=GuestCheckoutStartOut)
def guest_ticket_resend_code(event_id: int, ticket_id: int, db: Session = Depends(get_db)):
    ticket = db.query(GuestTicket).filter(GuestTicket.id == ticket_id, GuestTicket.event_id == event_id).first()
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")
    if ticket.email_verified:
        raise HTTPException(status_code=400, detail="Already verified")
    elapsed = (datetime.now(timezone.utc) - ticket.verification_sent_at.replace(tzinfo=timezone.utc)).total_seconds()
    if elapsed < RESEND_COOLDOWN_SECONDS:
        raise HTTPException(status_code=429, detail=f"Please wait {int(RESEND_COOLDOWN_SECONDS - elapsed)}s before requesting another code")

    event = db.query(Event).filter(Event.id == event_id).first()
    ticket.verification_code = _gen_code()
    ticket.verification_sent_at = datetime.now(timezone.utc)
    ticket.verification_attempts = 0
    db.commit()
    mailer.send_guest_verification_code(ticket.email, ticket.full_name, ticket.verification_code, event.title if event else "your event")
    return GuestCheckoutStartOut(ticket_id=ticket.id, resend_available_in=RESEND_COOLDOWN_SECONDS)


@router.post("/{event_id}/guest-ticket/{ticket_id}/verify")
def guest_ticket_verify(event_id: int, ticket_id: int, payload: GuestVerifyIn, db: Session = Depends(get_db)):
    """Step 2 of 3: check the code. Locks after too many wrong guesses,
    forcing a fresh resend rather than allowing a brute-force loop."""
    ticket = db.query(GuestTicket).filter(GuestTicket.id == ticket_id, GuestTicket.event_id == event_id).first()
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")
    if ticket.email_verified:
        return {"verified": True}
    if ticket.verification_attempts >= MAX_VERIFICATION_ATTEMPTS:
        raise HTTPException(status_code=429, detail="Too many incorrect attempts — request a new code")
    expires_at = ticket.verification_sent_at.replace(tzinfo=timezone.utc) + timedelta(minutes=CODE_EXPIRY_MINUTES)
    if datetime.now(timezone.utc) > expires_at:
        raise HTTPException(status_code=400, detail="This code has expired — request a new one")
    if payload.code.strip() != ticket.verification_code:
        ticket.verification_attempts += 1
        db.commit()
        remaining = MAX_VERIFICATION_ATTEMPTS - ticket.verification_attempts
        raise HTTPException(status_code=400, detail=f"Incorrect code — {remaining} attempt{'s' if remaining != 1 else ''} left")

    ticket.email_verified = True
    ticket.status = "started"
    db.commit()
    return {"verified": True}


@router.post("/{event_id}/guest-ticket/{ticket_id}/checkout")
def guest_ticket_checkout(event_id: int, ticket_id: int, payload: GuestCheckoutIn, db: Session = Depends(get_db)):
    """Start the Ameriabank payment for an order opened by /start. Seats and
    the promo code are re-checked here, since time has passed and the event
    may have filled up in between."""
    ticket = db.query(GuestTicket).filter(GuestTicket.id == ticket_id, GuestTicket.event_id == event_id).first()
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")
    if ticket.status in ameriabank.PAID_STATUSES:
        # Double-submit of an already-issued ticket (e.g. a free one).
        return {"url": f"{settings.AMERIABANK_GUEST_SUCCESS_URL}?ticket=success"}

    event = _validate_guest_checkout_request(db, event_id, ticket.email, ticket.quantity or 1)
    _recheck_ticket_promo(db, ticket, event, lang=payload.lang_pref)

    if Decimal(str(ticket.amount)) <= 0:
        return _issue_free_ticket(db, ticket, event)

    if not (settings.AMERIABANK_CLIENT_ID and settings.AMERIABANK_USERNAME and settings.AMERIABANK_PASSWORD):
        raise HTTPException(status_code=503, detail="Ticket purchases are not configured")

    try:
        ticket.order_id = ameriabank.next_order_id(db)
    except ameriabank.AmeriaBankError as exc:
        ticket.status = "error"
        ticket.response_message = str(exc)
        db.commit()
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    db.commit()

    # ticket.amount, not event.ticket_price: it already has any promo
    # discount taken off (and equals ticket_price when there's no code).
    charge = ameriabank.charge_amount(ticket.amount)
    init_request = {"OrderID": ticket.order_id, "Amount": float(charge), "Currency": ticket.currency, "BackURL": settings.AMERIABANK_GUEST_BACK_URL}
    try:
        resp = ameriabank.init_payment(
            order_id=ticket.order_id,
            amount=charge,
            description=f"{event.title} — one-time ticket ({ticket.full_name})",
            back_url=settings.AMERIABANK_GUEST_BACK_URL,
        )
    except ameriabank.AmeriaBankError as exc:
        ticket.status = "error"
        ticket.response_message = str(exc)
        db.commit()
        log_guest_ticket_event(db, ticket.id, "init_payment", request_payload=init_request, response_payload={"error": str(exc)}, success=False)
        raise HTTPException(status_code=502, detail="Could not start payment — please try again shortly") from exc

    init_ok = resp.get("ResponseCode") == 1
    log_guest_ticket_event(db, ticket.id, "init_payment", request_payload=init_request, response_payload=resp, success=init_ok)
    if not init_ok:
        ticket.status = "error"
        ticket.response_message = resp.get("ResponseMessage")
        db.commit()
        raise HTTPException(status_code=502, detail=resp.get("ResponseMessage") or "Payment initialization failed")

    ticket.payment_id = resp.get("PaymentID")
    db.commit()

    mailer.track_event_async(ticket.email, "guest_checkout_started", {"event_title": event.title, "amount": float(ticket.amount), "promo_code": ticket.promo_code})

    lang = LANG_MAP.get(payload.lang_pref, "en")
    return {"url": ameriabank.payment_page_url(ticket.payment_id, lang)}


@router.post("/{event_id}/guest-ticket/member-checkout")
def member_guest_ticket_checkout(
    event_id: int, payload: MemberGuestTicketIn,
    db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
):
    """Subscribing isn't mandatory just because someone has an account — a
    logged-in member without an active membership can still buy a one-time
    ticket to events that offer one, the same as an anonymous guest would.
    Skips the account-conflict check the anonymous flow has (this *is* the
    account)."""
    quantity = max(1, int(payload.quantity or 1))
    event = _validate_event_ticket_available(db, event_id, quantity)
    _reject_double_submit(db, event_id, current_user.email)

    ticket = GuestTicket(
        event_id=event.id, full_name=current_user.full_name, email=current_user.email,
        phone=current_user.whatsapp or current_user.phone,
        quantity=quantity,
        amount=event.ticket_price, currency=settings.AMERIABANK_CURRENCY, status="started",
        email_verified=True,
    )
    _apply_promo_to_ticket(db, ticket, event, payload.promo_code, user_id=current_user.id, lang=payload.lang_pref)
    db.add(ticket)
    db.commit()
    db.refresh(ticket)

    if Decimal(str(ticket.amount)) <= 0:
        return _issue_free_ticket(db, ticket, event)

    if not (settings.AMERIABANK_CLIENT_ID and settings.AMERIABANK_USERNAME and settings.AMERIABANK_PASSWORD):
        raise HTTPException(status_code=503, detail="Ticket purchases are not configured")

    try:
        ticket.order_id = ameriabank.next_order_id(db)
    except ameriabank.AmeriaBankError as exc:
        ticket.status = "error"
        ticket.response_message = str(exc)
        db.commit()
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    db.commit()

    # ticket.amount, not event.ticket_price: it already has any promo
    # discount taken off (and equals ticket_price when there's no code).
    charge = ameriabank.charge_amount(ticket.amount)
    init_request = {"OrderID": ticket.order_id, "Amount": float(charge), "Currency": ticket.currency, "BackURL": settings.AMERIABANK_GUEST_BACK_URL}
    try:
        resp = ameriabank.init_payment(
            order_id=ticket.order_id,
            amount=charge,
            description=f"{event.title} — one-time ticket ({ticket.full_name})",
            back_url=settings.AMERIABANK_GUEST_BACK_URL,
        )
    except ameriabank.AmeriaBankError as exc:
        ticket.status = "error"
        ticket.response_message = str(exc)
        db.commit()
        log_guest_ticket_event(db, ticket.id, "init_payment", request_payload=init_request, response_payload={"error": str(exc)}, success=False)
        raise HTTPException(status_code=502, detail="Could not start payment — please try again shortly") from exc

    init_ok = resp.get("ResponseCode") == 1
    log_guest_ticket_event(db, ticket.id, "init_payment", request_payload=init_request, response_payload=resp, success=init_ok)
    if not init_ok:
        ticket.status = "error"
        ticket.response_message = resp.get("ResponseMessage")
        db.commit()
        raise HTTPException(status_code=502, detail=resp.get("ResponseMessage") or "Payment initialization failed")

    ticket.payment_id = resp.get("PaymentID")
    db.commit()

    mailer.track_event_async(ticket.email, "guest_checkout_started", {"event_title": event.title, "amount": float(ticket.amount), "promo_code": ticket.promo_code})

    lang = LANG_MAP.get(payload.lang_pref, "en")
    return {"url": ameriabank.payment_page_url(ticket.payment_id, lang)}


@router.api_route("/guest-checkout/callback", methods=["GET", "POST"])
async def guest_checkout_callback(request: Request, db: Session = Depends(get_db)):
    """BackURL target for one-time guest ticket purchases — same verify-before-
    trust pattern as /payments/callback, kept as a separate route/table so
    guest purchases can never touch membership_status or the User model."""
    if request.method == "POST":
        params = dict(await request.form())
    else:
        params = dict(request.query_params)

    payment_id = params.get("paymentID") or params.get("PaymentID")
    order_id_raw = params.get("orderID") or params.get("OrderID")

    ticket = None
    if payment_id:
        ticket = db.query(GuestTicket).filter(GuestTicket.payment_id == payment_id).first()
    if not ticket and order_id_raw:
        try:
            ticket = db.query(GuestTicket).filter(GuestTicket.order_id == int(order_id_raw)).first()
        except ValueError:
            ticket = None

    outcome = "failed"
    if ticket and ticket.payment_id:
        verify_request = {"PaymentID": ticket.payment_id}
        try:
            details = ameriabank.get_payment_details(ticket.payment_id)
        except ameriabank.AmeriaBankError as exc:
            details = None
            log_guest_ticket_event(db, ticket.id, "verify_callback", request_payload=verify_request, response_payload={"error": str(exc)}, success=False)

        if details:
            was_already_paid = ticket.status in ameriabank.PAID_STATUSES
            ticket.response_code = details.get("ResponseCode")
            ticket.response_message = details.get("ResponseMessage")
            ticket.card_number = details.get("CardNumber")
            ticket.approval_code = details.get("ApprovalCode")
            ticket.rrn = details.get("rrn")

            ticket.status = ameriabank.status_from_details(details)
            is_success = ameriabank.is_paid(details)
            if is_success:
                outcome = "success"
            db.commit()
            log_guest_ticket_event(db, ticket.id, "verify_callback", request_payload=verify_request, response_payload=details, success=is_success)

            if not was_already_paid:
                event = db.query(Event).filter(Event.id == ticket.event_id).first()
                if is_success:
                    _deliver_paid_ticket(db, ticket, event)
                else:
                    mailer.track_event_async(ticket.email, "guest_checkout_failed", {"response_message": ticket.response_message})

    target = settings.AMERIABANK_GUEST_SUCCESS_URL if outcome == "success" else settings.AMERIABANK_GUEST_CANCEL_URL
    return RedirectResponse(url=f"{target}?ticket={outcome}")
