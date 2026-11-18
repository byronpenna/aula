"""subject_grade_levels

Escrita a mano (no solo autogenerate), igual criterio que
7c3f9a2e1b4d_guardian_profiles.py: además de crear `subject_grade_levels` (la
materia tal como se dicta en un grado puntual de un año — ver
academics/models.py::SubjectGradeLevel) hay que migrar datos, porque
`courses.subject_id` deja de apuntar a `subjects.id` directo y pasa a apuntar a
`subject_grade_levels.id`. Cada combinación (año, materia, grado) que ya tenga
al menos un curso hoy recibe una fila nueva, derivando el grado del
`grade_level_id` de la sección de cada curso existente.

Revision ID: 7ed0bc44a1b1
Revises: 1123f4bfa1ae
Create Date: 2026-11-17 09:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '7ed0bc44a1b1'
down_revision: Union[str, None] = '1123f4bfa1ae'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'subject_grade_levels',
        sa.Column('academic_year_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('subject_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('grade_level_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('status', sa.String(), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['academic_year_id'], ['academic_years.id']),
        sa.ForeignKeyConstraint(['subject_id'], ['subjects.id']),
        sa.ForeignKeyConstraint(['grade_level_id'], ['grade_levels.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint(
            'academic_year_id', 'subject_id', 'grade_level_id', name='uq_subject_grade_level_year'
        ),
    )
    op.create_index(
        op.f('ix_subject_grade_levels_school_id'), 'subject_grade_levels', ['school_id'], unique=False
    )

    # Una fila de materia-grado por cada combinación (año, materia, grado) que ya
    # tenga al menos un curso hoy, derivando el grado de la sección del curso.
    op.execute(
        """
        INSERT INTO subject_grade_levels
            (id, school_id, academic_year_id, subject_id, grade_level_id, status, created_at, updated_at)
        SELECT gen_random_uuid(), x.school_id, x.academic_year_id, x.subject_id, x.grade_level_id,
               'active', now(), now()
        FROM (
            SELECT DISTINCT c.school_id, c.academic_year_id, c.subject_id, s.grade_level_id
            FROM courses c
            JOIN sections s ON s.id = c.section_id
        ) x
        """
    )

    op.add_column('courses', sa.Column('subject_grade_level_id', postgresql.UUID(as_uuid=True), nullable=True))
    op.execute(
        """
        UPDATE courses c
        SET subject_grade_level_id = sgl.id
        FROM subject_grade_levels sgl, sections s
        WHERE s.id = c.section_id
          AND sgl.school_id = c.school_id
          AND sgl.academic_year_id = c.academic_year_id
          AND sgl.subject_id = c.subject_id
          AND sgl.grade_level_id = s.grade_level_id
        """
    )
    op.alter_column('courses', 'subject_grade_level_id', nullable=False)
    op.create_foreign_key(
        'courses_subject_grade_level_id_fkey', 'courses', 'subject_grade_levels',
        ['subject_grade_level_id'], ['id'],
    )
    op.drop_constraint('uq_course_section_subject_year', 'courses', type_='unique')
    op.create_unique_constraint(
        'uq_course_section_subject_grade_level_year', 'courses',
        ['section_id', 'subject_grade_level_id', 'academic_year_id'],
    )
    op.drop_constraint('courses_subject_id_fkey', 'courses', type_='foreignkey')
    op.drop_column('courses', 'subject_id')


def downgrade() -> None:
    op.add_column('courses', sa.Column('subject_id', postgresql.UUID(as_uuid=True), nullable=True))
    op.execute(
        """
        UPDATE courses c
        SET subject_id = sgl.subject_id
        FROM subject_grade_levels sgl
        WHERE sgl.id = c.subject_grade_level_id
        """
    )
    op.alter_column('courses', 'subject_id', nullable=False)
    op.create_foreign_key('courses_subject_id_fkey', 'courses', 'subjects', ['subject_id'], ['id'])
    op.drop_constraint('uq_course_section_subject_grade_level_year', 'courses', type_='unique')
    op.create_unique_constraint(
        'uq_course_section_subject_year', 'courses', ['section_id', 'subject_id', 'academic_year_id']
    )
    op.drop_constraint('courses_subject_grade_level_id_fkey', 'courses', type_='foreignkey')
    op.drop_column('courses', 'subject_grade_level_id')

    op.drop_index(op.f('ix_subject_grade_levels_school_id'), table_name='subject_grade_levels')
    op.drop_table('subject_grade_levels')
