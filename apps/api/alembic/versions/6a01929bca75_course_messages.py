"""Persist course group messages."""

import sqlalchemy as sa
from alembic import op

revision = "6a01929bca75"
down_revision = "62e459f39d1b"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "course_messages",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("school_id", sa.Uuid(), sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("course_id", sa.Uuid(), sa.ForeignKey("courses.id"), nullable=False),
        sa.Column("sender_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_course_messages_school_id", "course_messages", ["school_id"])
    op.create_index(
        "ix_course_messages_feed", "course_messages", ["school_id", "course_id", "created_at", "id"]
    )


def downgrade() -> None:
    op.drop_table("course_messages")
