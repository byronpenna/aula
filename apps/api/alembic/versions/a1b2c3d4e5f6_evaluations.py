"""evaluations

Crea el modelo de evaluaciones (sección nueva, "sección de evaluaciones en los
cursos"): `evaluations` (examen u otra actividad de un curso, "evaluada"/"no
evaluada", opcionalmente ligada 1 a 1 a un criterio de la rúbrica del curso vía
`rubric_criterion_id`), `evaluation_grades` (la nota 0-10 de un alumno en una
evaluación, independiente de la rúbrica salvo sincronización unidireccional al
registrarse, ver `app/modules/evaluations/service.py`) y
`evaluation_grade_revisions` (historial inmutable, mismo criterio que
`criterion_grade_revisions`).

Revision ID: a1b2c3d4e5f6
Revises: 6a01929bca75
Create Date: 2026-11-18 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = 'a1b2c3d4e5f6'
down_revision: Union[str, None] = '6a01929bca75'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'evaluations',
        sa.Column('course_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('title', sa.String(), nullable=False),
        sa.Column('description', sa.String(), nullable=True),
        sa.Column('event_date', sa.Date(), nullable=True),
        sa.Column('is_graded', sa.Boolean(), nullable=False),
        sa.Column('status', sa.String(), nullable=False),
        sa.Column('grading_period_id', postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column('rubric_criterion_id', postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column('created_by_user_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['course_id'], ['courses.id']),
        sa.ForeignKeyConstraint(['grading_period_id'], ['grading_periods.id']),
        sa.ForeignKeyConstraint(['rubric_criterion_id'], ['rubric_criteria.id']),
        sa.ForeignKeyConstraint(['created_by_user_id'], ['users.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('course_id', 'rubric_criterion_id', name='uq_evaluation_course_criterion'),
    )
    op.create_index(op.f('ix_evaluations_school_id'), 'evaluations', ['school_id'], unique=False)
    op.create_index(op.f('ix_evaluations_course_id'), 'evaluations', ['course_id'], unique=False)
    op.create_index(
        op.f('ix_evaluations_rubric_criterion_id'), 'evaluations', ['rubric_criterion_id'],
        unique=False,
    )

    op.create_table(
        'evaluation_grades',
        sa.Column('evaluation_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('course_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('student_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('score', sa.Numeric(4, 2), nullable=False),
        sa.Column('status', sa.String(), nullable=False),
        sa.Column('recorded_by_user_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['evaluation_id'], ['evaluations.id']),
        sa.ForeignKeyConstraint(['course_id'], ['courses.id']),
        sa.ForeignKeyConstraint(['student_id'], ['student_profiles.id']),
        sa.ForeignKeyConstraint(['recorded_by_user_id'], ['users.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('evaluation_id', 'student_id', name='uq_evaluation_grade_student'),
    )
    op.create_index(
        op.f('ix_evaluation_grades_school_id'), 'evaluation_grades', ['school_id'], unique=False
    )
    op.create_index(
        op.f('ix_evaluation_grades_evaluation_id'), 'evaluation_grades', ['evaluation_id'],
        unique=False,
    )
    op.create_index(
        op.f('ix_evaluation_grades_course_id'), 'evaluation_grades', ['course_id'], unique=False
    )
    op.create_index(
        op.f('ix_evaluation_grades_student_id'), 'evaluation_grades', ['student_id'], unique=False
    )

    op.create_table(
        'evaluation_grade_revisions',
        sa.Column('evaluation_grade_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('revision_number', sa.Integer(), nullable=False),
        sa.Column('score', sa.Numeric(4, 2), nullable=False),
        sa.Column('changed_by_user_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['evaluation_grade_id'], ['evaluation_grades.id']),
        sa.ForeignKeyConstraint(['changed_by_user_id'], ['users.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint(
            'evaluation_grade_id', 'revision_number', name='uq_evaluation_grade_revision'
        ),
    )


def downgrade() -> None:
    op.drop_table('evaluation_grade_revisions')

    op.drop_index(op.f('ix_evaluation_grades_student_id'), table_name='evaluation_grades')
    op.drop_index(op.f('ix_evaluation_grades_course_id'), table_name='evaluation_grades')
    op.drop_index(op.f('ix_evaluation_grades_evaluation_id'), table_name='evaluation_grades')
    op.drop_index(op.f('ix_evaluation_grades_school_id'), table_name='evaluation_grades')
    op.drop_table('evaluation_grades')

    op.drop_index(op.f('ix_evaluations_rubric_criterion_id'), table_name='evaluations')
    op.drop_index(op.f('ix_evaluations_course_id'), table_name='evaluations')
    op.drop_index(op.f('ix_evaluations_school_id'), table_name='evaluations')
    op.drop_table('evaluations')
