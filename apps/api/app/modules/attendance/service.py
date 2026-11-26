from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.errors import NotFoundError, UnprocessableError
from app.modules.academics import repository as academics_repo
from app.modules.academics import service as academics_service
from app.modules.academics.models import Course
from app.modules.attendance import repository as attendance_repo
from app.modules.attendance.models import AttendanceRecord, AttendanceSession
from app.modules.identity.service import record_audit_event

STATUSES = {"present", "absent", "late", "justified"}


class RosterRecord:
    """Un alumno del curso con su registro de asistencia de la fecha consultada,
    o `None` si todavía no se le tomó asistencia ese día."""

    def __init__(
        self,
        student_id: uuid.UUID,
        display_name: str | None,
        record: AttendanceRecord | None,
    ):
        self.student_id = student_id
        self.display_name = display_name
        self.record = record


def _require_course(db: Session, school_id: uuid.UUID, course_id: uuid.UUID) -> Course:
    course = academics_repo.get_course(db, school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    return course


def get_attendance_for_course_date(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
    session_date: date,
) -> tuple[AttendanceSession | None, list[RosterRecord]]:
    """Alumnado matriculado activamente en el curso (mismo criterio que
    `academics_service.list_course_students`) más el registro de asistencia de la
    fecha pedida, si ya se tomó. Requiere administrar el curso (ver
    `require_course_staff_access`): nunca lo ve un alumno o tutor por este camino,
    ellos consultan su propio historial en `get_student_attendance_history`."""
    course = _require_course(db, current.school_id, course_id)
    academics_service.require_course_staff_access(db, current, user_id, course)

    session = attendance_repo.get_session(db, current.school_id, course_id, session_date)
    records_by_student: dict[uuid.UUID, AttendanceRecord] = {}
    if session is not None:
        for record in attendance_repo.list_records_for_session(db, current.school_id, session.id):
            records_by_student[record.student_id] = record

    roster = [
        RosterRecord(profile.id, display_name, records_by_student.get(profile.id))
        for profile, display_name in academics_repo.list_students_in_course(db, course_id)
    ]
    return session, roster


def take_attendance(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
    session_date: date,
    entries: list[tuple[uuid.UUID, str, str | None]],
    request_id: str | None,
) -> tuple[AttendanceSession, list[AttendanceRecord]]:
    """Registra o edita la asistencia de un curso en una fecha (upsert): volver a
    tomar asistencia del mismo día actualiza los registros existentes en vez de
    duplicarlos, en una sola transacción con su evento de auditoría (mismo
    criterio que `academics/bulk_enrollment.py`)."""
    course = _require_course(db, current.school_id, course_id)
    academics_service.require_course_staff_access(db, current, user_id, course)

    roster_ids = {
        profile.id for profile, _ in academics_repo.list_students_in_course(db, course_id)
    }
    seen: set[uuid.UUID] = set()
    for student_id, status, _justification in entries:
        if student_id in seen:
            raise UnprocessableError("No se puede repetir el mismo alumno en una misma solicitud.")
        seen.add(student_id)
        if student_id not in roster_ids:
            raise UnprocessableError(
                "Uno de los alumnos indicados no está matriculado activamente en este curso."
            )
        if status not in STATUSES:
            raise UnprocessableError(f"Estado de asistencia inválido: {status}.")

    session = attendance_repo.get_session(db, current.school_id, course_id, session_date)
    if session is None:
        session = AttendanceSession(
            school_id=current.school_id,
            course_id=course_id,
            session_date=session_date,
            taken_by_user_id=user_id,
        )
        db.add(session)
        db.flush()

    records: list[AttendanceRecord] = []
    for student_id, status, justification in entries:
        record = attendance_repo.get_record(db, current.school_id, session.id, student_id)
        if record is None:
            record = AttendanceRecord(
                school_id=current.school_id,
                session_id=session.id,
                student_id=student_id,
                status=status,
                justification=justification,
                recorded_by_user_id=user_id,
            )
            db.add(record)
        else:
            record.status = status
            record.justification = justification
            record.recorded_by_user_id = user_id
        records.append(record)
    db.flush()

    record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="attendance.recorded",
        target_type="attendance_session",
        target_id=str(session.id),
        changes={
            "course_id": str(course_id),
            "session_date": session_date.isoformat(),
            "statuses": {str(sid): status for sid, status, _ in entries},
        },
        request_id=request_id,
    )
    db.commit()
    for record in records:
        db.refresh(record)
    db.refresh(session)
    return session, records


def get_student_attendance_history(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, student_id: uuid.UUID
) -> list[tuple[AttendanceRecord, AttendanceSession]]:
    """Historial para la ficha del alumno: mismo control de acceso que sus
    matrículas/entregas/notas (`require_student_access`) — admin/coordinación, el
    docente que comparte un curso con él, su tutor vinculado, o el propio alumno."""
    academics_service.require_student_access(db, current, user_id, student_id)
    return attendance_repo.list_records_for_student(db, current.school_id, student_id)
