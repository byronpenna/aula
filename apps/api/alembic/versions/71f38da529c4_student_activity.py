"""Record deduplicated student activity intervals."""

import sqlalchemy as sa
from alembic import op

revision = "71f38da529c4"
down_revision = "b2c3d4e5f6a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "student_activity_slots",
        sa.Column("school_id", sa.Uuid(), sa.ForeignKey("schools.id"), primary_key=True),
        sa.Column("student_id", sa.Uuid(), sa.ForeignKey("student_profiles.id"), primary_key=True),
        sa.Column("started_at_epoch", sa.BigInteger(), primary_key=True),
        sa.Column("book_id", sa.Uuid(), sa.ForeignKey("books.id"), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("student_activity_slots")
