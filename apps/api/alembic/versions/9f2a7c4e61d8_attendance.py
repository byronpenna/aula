"""attendance

Crea el modelo de asistencia por clase (`docs/MEJORAS_PENDIENTES.md`, ítem 1):
`attendance_sessions` (una por curso y fecha) y `attendance_records` (el estado
de cada alumno matriculado dentro de esa sesión: presente/ausente/tardanza/
justificada, ver `app/modules/attendance/models.py`).

Revision ID: 9f2a7c4e61d8
Revises: 3b4d51e7f9a2
Create Date: 2026-11-26 10:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '9f2a7c4e61d8'
down_revision: Union[str, None] = '3b4d51e7f9a2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'attendance_sessions',
        sa.Column('course_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('session_date', sa.Date(), nullable=False),
        sa.Column('taken_by_user_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('notes', sa.String(), nullable=True),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['course_id'], ['courses.id']),
        sa.ForeignKeyConstraint(['taken_by_user_id'], ['users.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('course_id', 'session_date', name='uq_attendance_session_course_date'),
    )
    op.create_index(
        op.f('ix_attendance_sessions_school_id'), 'attendance_sessions', ['school_id'], unique=False
    )
    op.create_index(
        op.f('ix_attendance_sessions_course_id'), 'attendance_sessions', ['course_id'], unique=False
    )

    op.create_table(
        'attendance_records',
        sa.Column('session_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('student_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('status', sa.String(), nullable=False),
        sa.Column('justification', sa.String(), nullable=True),
        sa.Column('recorded_by_user_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('school_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(['session_id'], ['attendance_sessions.id']),
        sa.ForeignKeyConstraint(['student_id'], ['student_profiles.id']),
        sa.ForeignKeyConstraint(['recorded_by_user_id'], ['users.id']),
        sa.ForeignKeyConstraint(['school_id'], ['schools.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('session_id', 'student_id', name='uq_attendance_record_session_student'),
    )
    op.create_index(
        op.f('ix_attendance_records_school_id'), 'attendance_records', ['school_id'], unique=False
    )
    op.create_index(
        op.f('ix_attendance_records_session_id'), 'attendance_records', ['session_id'], unique=False
    )
    op.create_index(
        op.f('ix_attendance_records_student_id'), 'attendance_records', ['student_id'], unique=False
    )


def downgrade() -> None:
    op.drop_index(op.f('ix_attendance_records_student_id'), table_name='attendance_records')
    op.drop_index(op.f('ix_attendance_records_session_id'), table_name='attendance_records')
    op.drop_index(op.f('ix_attendance_records_school_id'), table_name='attendance_records')
    op.drop_table('attendance_records')

    op.drop_index(op.f('ix_attendance_sessions_course_id'), table_name='attendance_sessions')
    op.drop_index(op.f('ix_attendance_sessions_school_id'), table_name='attendance_sessions')
    op.drop_table('attendance_sessions')
