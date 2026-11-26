"""Allow a student to return to a course while retaining transfer history."""

import sqlalchemy as sa
from alembic import op

revision = "3b4d51e7f9a2"
down_revision = "4d852b3b276e"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "uq_course_enrollment_active_student",
        "course_enrollments",
        ["course_id", "student_id"],
        unique=True,
        postgresql_where=sa.text("status = 'active'"),
    )
    op.drop_constraint("uq_course_enrollment_student", "course_enrollments", type_="unique")


def downgrade() -> None:
    op.create_unique_constraint(
        "uq_course_enrollment_student", "course_enrollments", ["course_id", "student_id"]
    )
    op.drop_index("uq_course_enrollment_active_student", table_name="course_enrollments")
