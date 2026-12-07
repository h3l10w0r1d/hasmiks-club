"""several seats on one guest ticket

Revision ID: 0037
Revises: 0036
Create Date: 2026-12-07

A buyer can take more than one seat in a single purchase: one payment, one
confirmation email, one QR that admits `quantity` people. The row therefore
stops meaning "one seat" and starts meaning "an order for N seats", which is
why every seat count now sums this column instead of counting rows.

Existing rows are one seat each, which is what they have always been.
"""
from alembic import op
import sqlalchemy as sa

revision = '0037'
down_revision = '0036'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('guest_tickets', sa.Column('quantity', sa.Integer(), nullable=False, server_default='1'))


def downgrade():
    op.drop_column('guest_tickets', 'quantity')
