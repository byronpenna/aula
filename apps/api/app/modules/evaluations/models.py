"""Evaluaciones de un curso (sección nueva): exámenes y otras actividades que
pueden o no contar para nota ("evaluada"/"no evaluada"). Una evaluación
"evaluada" lleva su propia nota por alumno (`EvaluationGrade`, siempre 0-10,
mismo criterio que `grading/models.py::CriterionGrade`), independiente de la
rúbrica; opcionalmente puede ligarse 1 a 1 a un criterio de la rúbrica del
curso (`rubric_criterion_id`) — al registrar la nota de la evaluación, esa
misma nota se replica en el criterio ligado como un trigger (ver
`evaluations/service.py::_sync_criterion_grade_from_evaluation`), pero el
criterio conserva su propio estado borrador/publicado, controlado solo por
"Publicar notas del período" en la pestaña Notas.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Numeric, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, SchoolScopedMixin, TimestampMixin, UUIDPKMixin


class Evaluation(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    __tablename__ = "evaluations"
    __table_args__ = (
        UniqueConstraint(
            "course_id", "rubric_criterion_id", name="uq_evaluation_course_criterion"
        ),
    )

    course_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("courses.id"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(nullable=False)
    description: Mapped[str | None] = mapped_column(nullable=True)
    event_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    # "evaluada" (True) cuenta para nota y admite registrar EvaluationGrade;
    # "no evaluada" (False) es puramente informativa (examen de práctica,
    # diagnóstico) y nunca tiene notas ni vínculo a un criterio.
    is_graded: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # Visibilidad de la ficha de la evaluación misma (título/fecha/descripción)
    # para alumno/tutor, igual criterio que Assignment.status — nunca se revierte
    # de "published" a "draft" (ver evaluations/service.py::publish_evaluation).
    status: Mapped[str] = mapped_column(nullable=False, default="draft")
    grading_period_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grading_periods.id"), nullable=True
    )
    rubric_criterion_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("rubric_criteria.id"), nullable=True, index=True
    )
    created_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )


class EvaluationGrade(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Nota de un alumno en una evaluación puntual, siempre 0-10 (igual
    convención que el resto del colegio): independiente de `CriterionGrade`
    salvo por la sincronización unidireccional descrita arriba."""

    __tablename__ = "evaluation_grades"
    __table_args__ = (
        UniqueConstraint("evaluation_id", "student_id", name="uq_evaluation_grade_student"),
    )

    evaluation_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("evaluations.id"), nullable=False, index=True
    )
    course_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("courses.id"), nullable=False, index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("student_profiles.id"), nullable=False, index=True
    )
    score: Mapped[Decimal] = mapped_column(Numeric(4, 2), nullable=False)
    status: Mapped[str] = mapped_column(nullable=False, default="draft")
    recorded_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )


class EvaluationGradeRevision(UUIDPKMixin, Base):
    """Inmutable: mismo criterio que `CriterionGradeRevision`."""

    __tablename__ = "evaluation_grade_revisions"
    __table_args__ = (
        UniqueConstraint(
            "evaluation_grade_id", "revision_number", name="uq_evaluation_grade_revision"
        ),
    )

    evaluation_grade_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("evaluation_grades.id"), nullable=False
    )
    revision_number: Mapped[int] = mapped_column(nullable=False)
    score: Mapped[Decimal] = mapped_column(Numeric(4, 2), nullable=False)
    changed_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


# --- Banco de preguntas y presentación del examen (sección nueva: "evaluaciones
# estilo examen") ---
#
# Una `Evaluation` puede llevar preguntas propias (`EvaluationQuestion`): si las
# tiene, deja de ser una simple ficha de nota manual y se convierte en un examen
# que el alumno resuelve en línea (`EvaluationAttempt`/`EvaluationAnswer`). Las
# preguntas solo se arman mientras la evaluación está en "draft" — una vez
# publicada queda congelada (igual que su ficha, nunca vuelve a "draft"), porque
# ya puede haber alumnos con un intento en curso.
#
# Tipos soportados (`EvaluationQuestion.kind`): "single_choice" (una opción
# correcta), "multiple_choice" (una o más), "true_false" (single_choice con
# exactamente 2 opciones fijas, solo para que la UI la muestre distinto) y
# "short_answer" (texto libre, sin opciones, nunca autocalificable: el docente
# le asigna el puntaje manualmente desde la revisión del intento).
class EvaluationQuestion(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    __tablename__ = "evaluation_questions"
    __table_args__ = (
        UniqueConstraint(
            "evaluation_id", "sort_order", name="uq_evaluation_question_sort_order"
        ),
    )

    evaluation_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("evaluations.id"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(nullable=False)
    prompt: Mapped[str] = mapped_column(nullable=False)
    points: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False, default=1)
    sort_order: Mapped[int] = mapped_column(nullable=False, default=0)
    # "archived" = baja lógica: una pregunta con respuestas ya registradas nunca
    # se borra físicamente (igual criterio que RubricCriterion/Evaluation).
    status: Mapped[str] = mapped_column(nullable=False, default="active")


class EvaluationQuestionOption(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Opción de una pregunta de selección (single_choice/multiple_choice/
    true_false); `short_answer` nunca tiene filas aquí."""

    __tablename__ = "evaluation_question_options"
    __table_args__ = (
        UniqueConstraint(
            "question_id", "sort_order", name="uq_evaluation_question_option_sort_order"
        ),
    )

    question_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("evaluation_questions.id"), nullable=False, index=True
    )
    label: Mapped[str] = mapped_column(nullable=False)
    is_correct: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    sort_order: Mapped[int] = mapped_column(nullable=False, default=0)


class EvaluationAttempt(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """El intento de un alumno en una evaluación-examen: uno solo por alumno
    (igual que `EvaluationGrade`, no hay reintentos en esta entrega).
    "in_progress" mientras responde, "submitted" si quedan preguntas de texto
    libre pendientes de calificar a mano, "graded" cuando ya tiene `score`
    final (ver `evaluations/service.py::_maybe_finalize_attempt`)."""

    __tablename__ = "evaluation_attempts"
    __table_args__ = (
        UniqueConstraint("evaluation_id", "student_id", name="uq_evaluation_attempt_student"),
    )

    evaluation_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("evaluations.id"), nullable=False, index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("student_profiles.id"), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(nullable=False, default="in_progress")
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    graded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    score: Mapped[Decimal | None] = mapped_column(Numeric(4, 2), nullable=True)


class EvaluationAnswer(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Respuesta de un intento a una pregunta puntual. `points_awarded` se
    calcula solo al enviar el intento (selección) o al calificarla a mano
    (texto libre) — mientras es `None` la pregunta sigue pendiente."""

    __tablename__ = "evaluation_answers"
    __table_args__ = (
        UniqueConstraint("attempt_id", "question_id", name="uq_evaluation_answer_question"),
    )

    attempt_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("evaluation_attempts.id"), nullable=False, index=True
    )
    question_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("evaluation_questions.id"), nullable=False, index=True
    )
    answer_text: Mapped[str | None] = mapped_column(nullable=True)
    points_awarded: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)


class EvaluationAnswerOption(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Opción(es) marcadas por el alumno en una respuesta de selección: una fila
    por opción elegida (una sola para single_choice/true_false, una o más para
    multiple_choice)."""

    __tablename__ = "evaluation_answer_options"
    __table_args__ = (
        UniqueConstraint("answer_id", "option_id", name="uq_evaluation_answer_option"),
    )

    answer_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("evaluation_answers.id"), nullable=False, index=True
    )
    option_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("evaluation_question_options.id"), nullable=False, index=True
    )
