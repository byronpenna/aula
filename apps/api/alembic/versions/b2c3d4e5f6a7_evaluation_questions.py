"""evaluation_questions

Agrega el banco de preguntas estilo examen a una evaluación (sección nueva):
`evaluation_questions` (enunciado, tipo, puntaje), `evaluation_question_options`
(opciones de selección, con cuál es correcta), `evaluation_attempts` (el
intento de un alumno, uno por evaluación), `evaluation_answers` (su respuesta
por pregunta, con el puntaje obtenido una vez calificada) y
`evaluation_answer_options` (las opciones que marcó en una respuesta de
selección). Ver `app/modules/evaluations/models.py`.

Revision ID: b2c3d4e5f6a7
Revises: a1b2c3d4e5f6
Create Date: 2026-11-18 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = 'b2c3d4e5f6a7'
down_revision: Union[str, None] = 'a1b2c3d4e5f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'evaluation_questions',
        sa.Column('evaluation_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('kind', sa.String(), nullable=False),
        sa.Column('prompt', sa.String(), nullable=False),
        sa.Column('points', sa.Numeric(5, 2), nullable=False),
        sa.Column('sort_order', sa.Integer(), nullable=False),
        sa.Column('status', sa.String(), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['evaluation_id'], ['evaluations.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('evaluation_id', 'sort_order', name='uq_evaluation_question_sort_order'),
    )
    op.create_index(
        op.f('ix_evaluation_questions_school_id'), 'evaluation_questions', ['school_id'], unique=False
    )
    op.create_index(
        op.f('ix_evaluation_questions_evaluation_id'), 'evaluation_questions', ['evaluation_id'],
        unique=False,
    )

    op.create_table(
        'evaluation_question_options',
        sa.Column('question_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('label', sa.String(), nullable=False),
        sa.Column('is_correct', sa.Boolean(), nullable=False),
        sa.Column('sort_order', sa.Integer(), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['question_id'], ['evaluation_questions.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint(
            'question_id', 'sort_order', name='uq_evaluation_question_option_sort_order'
        ),
    )
    op.create_index(
        op.f('ix_evaluation_question_options_school_id'), 'evaluation_question_options',
        ['school_id'], unique=False,
    )
    op.create_index(
        op.f('ix_evaluation_question_options_question_id'), 'evaluation_question_options',
        ['question_id'], unique=False,
    )

    op.create_table(
        'evaluation_attempts',
        sa.Column('evaluation_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('student_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('status', sa.String(), nullable=False),
        sa.Column('submitted_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('graded_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('score', sa.Numeric(4, 2), nullable=True),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['evaluation_id'], ['evaluations.id']),
        sa.ForeignKeyConstraint(['student_id'], ['student_profiles.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('evaluation_id', 'student_id', name='uq_evaluation_attempt_student'),
    )
    op.create_index(
        op.f('ix_evaluation_attempts_school_id'), 'evaluation_attempts', ['school_id'], unique=False
    )
    op.create_index(
        op.f('ix_evaluation_attempts_evaluation_id'), 'evaluation_attempts', ['evaluation_id'],
        unique=False,
    )
    op.create_index(
        op.f('ix_evaluation_attempts_student_id'), 'evaluation_attempts', ['student_id'],
        unique=False,
    )

    op.create_table(
        'evaluation_answers',
        sa.Column('attempt_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('question_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('answer_text', sa.String(), nullable=True),
        sa.Column('points_awarded', sa.Numeric(5, 2), nullable=True),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['attempt_id'], ['evaluation_attempts.id']),
        sa.ForeignKeyConstraint(['question_id'], ['evaluation_questions.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('attempt_id', 'question_id', name='uq_evaluation_answer_question'),
    )
    op.create_index(
        op.f('ix_evaluation_answers_school_id'), 'evaluation_answers', ['school_id'], unique=False
    )
    op.create_index(
        op.f('ix_evaluation_answers_attempt_id'), 'evaluation_answers', ['attempt_id'], unique=False
    )
    op.create_index(
        op.f('ix_evaluation_answers_question_id'), 'evaluation_answers', ['question_id'],
        unique=False,
    )

    op.create_table(
        'evaluation_answer_options',
        sa.Column('answer_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('option_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['answer_id'], ['evaluation_answers.id']),
        sa.ForeignKeyConstraint(['option_id'], ['evaluation_question_options.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('answer_id', 'option_id', name='uq_evaluation_answer_option'),
    )
    op.create_index(
        op.f('ix_evaluation_answer_options_school_id'), 'evaluation_answer_options', ['school_id'],
        unique=False,
    )
    op.create_index(
        op.f('ix_evaluation_answer_options_answer_id'), 'evaluation_answer_options', ['answer_id'],
        unique=False,
    )
    op.create_index(
        op.f('ix_evaluation_answer_options_option_id'), 'evaluation_answer_options', ['option_id'],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f('ix_evaluation_answer_options_option_id'), table_name='evaluation_answer_options')
    op.drop_index(op.f('ix_evaluation_answer_options_answer_id'), table_name='evaluation_answer_options')
    op.drop_index(op.f('ix_evaluation_answer_options_school_id'), table_name='evaluation_answer_options')
    op.drop_table('evaluation_answer_options')

    op.drop_index(op.f('ix_evaluation_answers_question_id'), table_name='evaluation_answers')
    op.drop_index(op.f('ix_evaluation_answers_attempt_id'), table_name='evaluation_answers')
    op.drop_index(op.f('ix_evaluation_answers_school_id'), table_name='evaluation_answers')
    op.drop_table('evaluation_answers')

    op.drop_index(op.f('ix_evaluation_attempts_student_id'), table_name='evaluation_attempts')
    op.drop_index(op.f('ix_evaluation_attempts_evaluation_id'), table_name='evaluation_attempts')
    op.drop_index(op.f('ix_evaluation_attempts_school_id'), table_name='evaluation_attempts')
    op.drop_table('evaluation_attempts')

    op.drop_index(
        op.f('ix_evaluation_question_options_question_id'), table_name='evaluation_question_options'
    )
    op.drop_index(
        op.f('ix_evaluation_question_options_school_id'), table_name='evaluation_question_options'
    )
    op.drop_table('evaluation_question_options')

    op.drop_index(op.f('ix_evaluation_questions_evaluation_id'), table_name='evaluation_questions')
    op.drop_index(op.f('ix_evaluation_questions_school_id'), table_name='evaluation_questions')
    op.drop_table('evaluation_questions')
