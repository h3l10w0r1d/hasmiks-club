"""blog posts with date-based scheduling

Revision ID: 0034
Revises: 0033
Create Date: 2026-10-30

A post carries both languages in one row (the site has no single-language
page anywhere) and goes public on its own once publish_at passes — see
app/models/blog.py for why that timestamp, and not `status`, is what the
public queries filter on.
"""
from alembic import op
import sqlalchemy as sa

revision = '0034'
down_revision = '0033'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'blog_posts',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('slug', sa.String(length=160), nullable=False),
        sa.Column('title_en', sa.String(length=300), nullable=False),
        sa.Column('title_hy', sa.String(length=300), nullable=False),
        sa.Column('excerpt_en', sa.Text(), nullable=False),
        sa.Column('excerpt_hy', sa.Text(), nullable=False),
        sa.Column('body_en', sa.Text(), nullable=False),
        sa.Column('body_hy', sa.Text(), nullable=False),
        sa.Column('cover_url', sa.String(), nullable=True),
        sa.Column('tag', sa.String(length=64), nullable=True),
        sa.Column('author_name', sa.String(length=120), nullable=False, server_default="Hasmik's Club"),
        sa.Column('reading_minutes', sa.Integer(), nullable=False, server_default='3'),
        sa.Column('status', sa.String(length=16), nullable=False, server_default='draft'),
        sa.Column('publish_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('published_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_blog_posts_id', 'blog_posts', ['id'])
    op.create_index('ix_blog_posts_slug', 'blog_posts', ['slug'], unique=True)
    op.create_index('ix_blog_posts_tag', 'blog_posts', ['tag'])
    op.create_index('ix_blog_posts_status', 'blog_posts', ['status'])
    op.create_index('ix_blog_posts_publish_at', 'blog_posts', ['publish_at'])
    # Serves both hot queries: the public index (live, newest first) and the
    # scheduler's "which scheduled posts are now due".
    op.create_index('ix_blog_posts_status_publish_at', 'blog_posts', ['status', 'publish_at'])


def downgrade():
    op.drop_index('ix_blog_posts_status_publish_at', table_name='blog_posts')
    op.drop_index('ix_blog_posts_publish_at', table_name='blog_posts')
    op.drop_index('ix_blog_posts_status', table_name='blog_posts')
    op.drop_index('ix_blog_posts_tag', table_name='blog_posts')
    op.drop_index('ix_blog_posts_slug', table_name='blog_posts')
    op.drop_index('ix_blog_posts_id', table_name='blog_posts')
    op.drop_table('blog_posts')
