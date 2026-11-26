import sqlalchemy as sa

from alembic import op

revision = "73af604e3b1a"
down_revision = "9f2a7c4e61d8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "schools",
        sa.Column("payment_provider", sa.String(), nullable=False, server_default="wompi"),
    )


def downgrade() -> None:
    op.drop_column("schools", "payment_provider")
