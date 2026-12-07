from sqlalchemy import Column, Integer, String, Numeric, DateTime, Boolean, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from app.database import Base


class GuestTicket(Base):
    """A one-time paid ticket for a single event, bought by someone without a
    member account. Mirrors AmeriaPayment's payment-tracking fields but is
    kept as its own table rather than reusing AmeriaPayment/User — a guest
    never gets membership_status, a password, or a directory entry, and
    existing membership-payment code (admin Payments tab, analytics) assumes
    every AmeriaPayment row has a real member behind it.

    status values: started | error | approved | deposited | declined | refunded | void
    (same vocabulary as AmeriaPayment, see ameriabank.status_from_details)
    """
    __tablename__ = "guest_tickets"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("events.id", ondelete="CASCADE"), nullable=False)
    gift_card_id = Column(Integer, ForeignKey("gift_cards.id", ondelete="SET NULL"), nullable=True, index=True)
    full_name = Column(String, nullable=False)
    email = Column(String, nullable=False, index=True)
    phone = Column(String(32), nullable=True)

    # Seats bought in this one purchase. The row is an ORDER, not a seat:
    # one payment, one confirmation email, one check-in QR that admits this
    # many people. Every seat count sums this rather than counting rows
    # (events.py::_paid_guest_count) — miss that and a party of four reads
    # as one seat and the event oversells.
    quantity = Column(Integer, nullable=False, default=1, server_default='1')

    # Total for the whole order (unit price x quantity, less any promo).
    amount = Column(Numeric(12, 2), nullable=False)
    currency = Column(String(3), nullable=False, default="051")
    order_id = Column(Integer, unique=True, index=True, nullable=True)
    payment_id = Column(String, nullable=True, index=True)
    status = Column(String(20), nullable=False, default="started")
    response_code = Column(String(20), nullable=True)
    response_message = Column(String(255), nullable=True)
    card_number = Column(String(20), nullable=True)
    approval_code = Column(String(20), nullable=True)
    rrn = Column(String(64), nullable=True)
    checked_in = Column(Boolean, nullable=False, default=False, server_default='false')
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # Email ownership check — a mistyped email means a paid ticket nobody can
    # ever retrieve, so this is verified BEFORE the Ameriabank checkout starts,
    # not after. See events.py's guest-ticket start/verify/checkout split.
    email_verified = Column(Boolean, nullable=False, default=False, server_default='false')
    verification_code = Column(String(6), nullable=True)
    verification_sent_at = Column(DateTime(timezone=True), nullable=True)
    verification_attempts = Column(Integer, nullable=False, default=0, server_default='0')

    # Door check-in — a random per-ticket secret embedded in the QR code sent
    # with the confirmation email, distinct from Event.checkin_token (which is
    # one shared code members self-scan with their own phone). This one is
    # scanned BY STAFF, since a guest has no logged-in account to self-check.
    checkin_token = Column(String(32), nullable=True, unique=True, index=True)

    # Promo code snapshot (see migration 0036). `amount` above is what is
    # actually charged: event.ticket_price minus discount_amount. A 100%-off
    # code makes it 0, and that ticket is issued without any bank payment
    # (payment_id stays NULL) — see events.py's _issue_free_guest_ticket.
    promo_code_id = Column(Integer, ForeignKey("promo_codes.id", ondelete="SET NULL"), nullable=True)
    promo_code = Column(String(32), nullable=True)
    discount_amount = Column(Numeric(12, 2), nullable=False, default=0, server_default='0')

    event = relationship("Event", back_populates="guest_tickets")
