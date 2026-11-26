"""Store read status for in-app notifications."""

import sqlalchemy as sa
from alembic import op

revision = "4d852b3b276e"
down_revision = "71f38da529c4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "notification_reads",
        sa.Column("school_id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), primary_key=True),
        sa.Column("event_key", sa.String(140), primary_key=True),
        sa.Column("read_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(
            ["school_id", "user_id"],
            ["school_memberships.school_id", "school_memberships.user_id"],
            ondelete="CASCADE",
        ),
    )


def downgrade() -> None:
    op.drop_table("notification_reads")
