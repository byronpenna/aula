"""Matrícula → Alumnos y Tutores: bachillerato del alumno y vínculos de la ficha.

- student_profiles.track_code / program_code: tipo de bachillerato y diplomado o
  especialidad que cursa (códigos del catálogo de matrícula del colegio).
- admission_applications.student_profile_id / guardian_profile_id: alumno y
  tutor (representante de la sección 06) creados o vinculados al aprobar.

Revision ID: a6c8e0f2b4d1
Revises: 7c3f1a9e5b24
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "a6c8e0f2b4d1"
down_revision = "7c3f1a9e5b24"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("student_profiles", sa.Column("track_code", sa.String(), nullable=True))
    op.add_column("student_profiles", sa.Column("program_code", sa.String(), nullable=True))
    op.add_column(
        "admission_applications",
        sa.Column(
            "student_profile_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("student_profiles.id", name="fk_admission_applications_student"),
            nullable=True,
        ),
    )
    op.create_index(
        "ix_admission_applications_student_profile_id",
        "admission_applications",
        ["student_profile_id"],
    )
    op.add_column(
        "admission_applications",
        sa.Column(
            "guardian_profile_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("guardian_profiles.id", name="fk_admission_applications_guardian"),
            nullable=True,
        ),
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_admission_applications_guardian", "admission_applications", type_="foreignkey"
    )
    op.drop_column("admission_applications", "guardian_profile_id")
    op.drop_index(
        "ix_admission_applications_student_profile_id", table_name="admission_applications"
    )
    op.drop_constraint(
        "fk_admission_applications_student", "admission_applications", type_="foreignkey"
    )
    op.drop_column("admission_applications", "student_profile_id")
    op.drop_column("student_profiles", "program_code")
    op.drop_column("student_profiles", "track_code")
