"""Persist student direct messages."""

import sqlalchemy as sa
from alembic import op

revision = "62e459f39d1b"
down_revision = "f5e470e47369"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "direct_messages",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("school_id", sa.Uuid(), sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("sender_id", sa.Uuid(), nullable=False),
        sa.Column("recipient_id", sa.Uuid(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(
            ["school_id", "sender_id"], ["school_memberships.school_id", "school_memberships.user_id"],
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "recipient_id"],
            ["school_memberships.school_id", "school_memberships.user_id"],
        ),
    )
    op.create_index("ix_direct_messages_school_id", "direct_messages", ["school_id"])
    op.create_index(
        "ix_direct_messages_thread",
        "direct_messages",
        ["school_id", "sender_id", "recipient_id", "created_at", "id"],
    )


def downgrade() -> None:
    op.drop_table("direct_messages")
