"""Matrícula → inscripción en sección, plan de pagos y cobro de la matrícula.

- admission_applications.enrollment_id / student_payment_plan_id /
  payment_transaction_id: lo que dejó la aprobación en Académico y Contabilidad.
- admission_links.payment_plan_id: plan cuya cuota de matrícula se le anuncia a
  la familia en la página pública.

Revision ID: b7d9f1a3c5e2
Revises: a6c8e0f2b4d1
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "b7d9f1a3c5e2"
down_revision = "a6c8e0f2b4d1"
branch_labels = None
depends_on = None

_APPLICATION_FKS = [
    ("enrollment_id", "enrollments", "fk_admission_applications_enrollment"),
    ("student_payment_plan_id", "student_payment_plans", "fk_admission_applications_plan"),
    ("payment_transaction_id", "payment_transactions", "fk_admission_applications_payment"),
]


def upgrade() -> None:
    for column, table, name in _APPLICATION_FKS:
        op.add_column(
            "admission_applications",
            sa.Column(
                column,
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey(f"{table}.id", name=name, ondelete="SET NULL"),
                nullable=True,
            ),
        )
    op.add_column(
        "admission_links",
        sa.Column(
            "payment_plan_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey(
                "payment_plans.id", name="fk_admission_links_payment_plan", ondelete="SET NULL"
            ),
            nullable=True,
        ),
    )


def downgrade() -> None:
    op.drop_constraint("fk_admission_links_payment_plan", "admission_links", type_="foreignkey")
    op.drop_column("admission_links", "payment_plan_id")
    for column, _table, name in reversed(_APPLICATION_FKS):
        op.drop_constraint(name, "admission_applications", type_="foreignkey")
        op.drop_column("admission_applications", column)
