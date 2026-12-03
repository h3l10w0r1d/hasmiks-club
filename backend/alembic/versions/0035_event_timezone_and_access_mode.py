"""event timezone + access mode

Revision ID: 0035
Revises: 0034
Create Date: 2026-12-02

Two columns on events:

  timezone     — the IANA zone the event happens in, so its time can be shown
                 as the same wall clock to everyone instead of being
                 translated into each viewer's own zone.
  access_mode  — subscription | one_time | both.

Backfill of access_mode deliberately reads the existing data rather than
taking the column default for everything: an event that already had a
ticket_price was set up to sell one-time tickets, so it becomes 'both'
(members could always still RSVP). Everything else is 'subscription', which
is exactly what it did yesterday.

No event_date values are touched. Existing rows keep whatever instant they
hold; 'Asia/Yerevan' only changes how that instant is written out, and for a
viewer already in Yerevan that is the same string as before.
"""
from alembic import op
import sqlalchemy as sa

revision = '0035'
down_revision = '0034'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('events', sa.Column('timezone', sa.String(length=64),
                                      nullable=False, server_default='Asia/Yerevan'))
    op.add_column('events', sa.Column('access_mode', sa.String(length=16),
                                      nullable=False, server_default='subscription'))
    op.execute("UPDATE events SET access_mode = 'both' WHERE ticket_price IS NOT NULL")


def downgrade():
    op.drop_column('events', 'access_mode')
    op.drop_column('events', 'timezone')
