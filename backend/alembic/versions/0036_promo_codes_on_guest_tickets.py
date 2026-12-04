"""allow promo codes on one-time event tickets

Revision ID: 0036
Revises: 0035
Create Date: 2026-12-04

Same pattern 0033 used for gifts. A guest ticket is bought anonymously, so a
redemption identifies itself by guest_ticket_id + email (the per-person limit
is enforced against the email), and the ticket row snapshots which code it
used and what it was worth — the promo row stays editable afterwards.

guest_tickets.amount already exists and becomes the price actually charged
(ticket_price minus any discount); before this it always equalled
ticket_price.
"""
from alembic import op
import sqlalchemy as sa

revision = '0036'
down_revision = '0035'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('guest_tickets', sa.Column('promo_code_id', sa.Integer(), sa.ForeignKey('promo_codes.id', ondelete='SET NULL'), nullable=True))
    op.add_column('guest_tickets', sa.Column('promo_code', sa.String(32), nullable=True))
    op.add_column('guest_tickets', sa.Column('discount_amount', sa.Numeric(12, 2), nullable=False, server_default='0'))
    op.add_column('promo_redemptions', sa.Column('guest_ticket_id', sa.Integer(), sa.ForeignKey('guest_tickets.id', ondelete='SET NULL'), nullable=True))
    op.create_index('ix_promo_redemptions_guest_ticket_id', 'promo_redemptions', ['guest_ticket_id'])


def downgrade():
    op.drop_index('ix_promo_redemptions_guest_ticket_id', table_name='promo_redemptions')
    op.drop_column('promo_redemptions', 'guest_ticket_id')
    op.drop_column('guest_tickets', 'discount_amount')
    op.drop_column('guest_tickets', 'promo_code')
    op.drop_column('guest_tickets', 'promo_code_id')
