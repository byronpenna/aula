"""rubrics_and_criterion_grades

Crea el modelo de notas (sección nueva, "manejar notas"): `rubrics` (una por
materia-grado y período, ver `app/modules/grading/models.py`), `rubric_criteria`
(sus componentes evaluables con puntaje máximo), `criterion_grades` (la nota de
un alumno en un criterio dentro de un curso puntual) y `criterion_grade_revisions`
(historial inmutable de cambios, mismo criterio que `submission_revisions`).

Revision ID: f5e470e47369
Revises: 7ed0bc44a1b1
Create Date: 2026-11-17 09:10:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = 'f5e470e47369'
down_revision: Union[str, None] = '7ed0bc44a1b1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'rubrics',
        sa.Column('subject_grade_level_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('grading_period_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('status', sa.String(), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['subject_grade_level_id'], ['subject_grade_levels.id']),
        sa.ForeignKeyConstraint(['grading_period_id'], ['grading_periods.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint(
            'subject_grade_level_id', 'grading_period_id', name='uq_rubric_subject_grade_period'
        ),
    )
    op.create_index(op.f('ix_rubrics_school_id'), 'rubrics', ['school_id'], unique=False)
    op.create_index(
        op.f('ix_rubrics_subject_grade_level_id'), 'rubrics', ['subject_grade_level_id'], unique=False
    )
    op.create_index(
        op.f('ix_rubrics_grading_period_id'), 'rubrics', ['grading_period_id'], unique=False
    )

    op.create_table(
        'rubric_criteria',
        sa.Column('rubric_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('name', sa.String(), nullable=False),
        sa.Column('max_points', sa.Numeric(5, 2), nullable=False),
        sa.Column('sort_order', sa.Integer(), nullable=False),
        sa.Column('status', sa.String(), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['rubric_id'], ['rubrics.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(
        op.f('ix_rubric_criteria_school_id'), 'rubric_criteria', ['school_id'], unique=False
    )
    op.create_index(
        op.f('ix_rubric_criteria_rubric_id'), 'rubric_criteria', ['rubric_id'], unique=False
    )

    op.create_table(
        'criterion_grades',
        sa.Column('course_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('student_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('rubric_criterion_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('score', sa.Numeric(5, 2), nullable=False),
        sa.Column('status', sa.String(), nullable=False),
        sa.Column('recorded_by_user_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['course_id'], ['courses.id']),
        sa.ForeignKeyConstraint(['student_id'], ['student_profiles.id']),
        sa.ForeignKeyConstraint(['rubric_criterion_id'], ['rubric_criteria.id']),
        sa.ForeignKeyConstraint(['recorded_by_user_id'], ['users.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint(
            'course_id', 'student_id', 'rubric_criterion_id', name='uq_criterion_grade_student'
        ),
    )
    op.create_index(
        op.f('ix_criterion_grades_school_id'), 'criterion_grades', ['school_id'], unique=False
    )
    op.create_index(
        op.f('ix_criterion_grades_course_id'), 'criterion_grades', ['course_id'], unique=False
    )
    op.create_index(
        op.f('ix_criterion_grades_student_id'), 'criterion_grades', ['student_id'], unique=False
    )
    op.create_index(
        op.f('ix_criterion_grades_rubric_criterion_id'), 'criterion_grades', ['rubric_criterion_id'],
        unique=False,
    )

    op.create_table(
        'criterion_grade_revisions',
        sa.Column('criterion_grade_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('revision_number', sa.Integer(), nullable=False),
        sa.Column('score', sa.Numeric(5, 2), nullable=False),
        sa.Column('changed_by_user_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['criterion_grade_id'], ['criterion_grades.id']),
        sa.ForeignKeyConstraint(['changed_by_user_id'], ['users.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint(
            'criterion_grade_id', 'revision_number', name='uq_criterion_grade_revision'
        ),
    )


def downgrade() -> None:
    op.drop_table('criterion_grade_revisions')

    op.drop_index(op.f('ix_criterion_grades_rubric_criterion_id'), table_name='criterion_grades')
    op.drop_index(op.f('ix_criterion_grades_student_id'), table_name='criterion_grades')
    op.drop_index(op.f('ix_criterion_grades_course_id'), table_name='criterion_grades')
    op.drop_index(op.f('ix_criterion_grades_school_id'), table_name='criterion_grades')
    op.drop_table('criterion_grades')

    op.drop_index(op.f('ix_rubric_criteria_rubric_id'), table_name='rubric_criteria')
    op.drop_index(op.f('ix_rubric_criteria_school_id'), table_name='rubric_criteria')
    op.drop_table('rubric_criteria')

    op.drop_index(op.f('ix_rubrics_grading_period_id'), table_name='rubrics')
    op.drop_index(op.f('ix_rubrics_subject_grade_level_id'), table_name='rubrics')
    op.drop_index(op.f('ix_rubrics_school_id'), table_name='rubrics')
    op.drop_table('rubrics')
