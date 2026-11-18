from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.errors import NotFoundError
from app.core.permissions import REPORT_READ
from app.modules.academics.models import Course, CourseEnrollment, CourseTeacher
from app.modules.identity import repository as identity_repo


def require_student_report_access(
    db: Session, current: CurrentMembership, student_id: uuid.UUID
) -> set[uuid.UUID] | None:
    """Return the docente's shared courses, or None for school-wide access."""
    profile = identity_repo.get_student_profile(db, student_id)
    if profile is not None and profile.school_id == current.school_id:
        if "school_admin" in current.role_codes and REPORT_READ in current.permission_codes:
            return None
        if "teacher" in current.role_codes:
            courses = set(
                db.scalars(
                    select(Course.id)
                    .join(CourseTeacher, CourseTeacher.course_id == Course.id)
                    .join(CourseEnrollment, CourseEnrollment.course_id == Course.id)
                    .where(
                        Course.school_id == current.school_id,
                        Course.status != "archived",
                        CourseTeacher.school_id == current.school_id,
                        CourseTeacher.teacher_user_id == current.membership.user_id,
                        CourseEnrollment.school_id == current.school_id,
                        CourseEnrollment.student_id == student_id,
                        CourseEnrollment.status == "active",
                    )
                )
            )
            if courses:
                return courses
    raise NotFoundError("No se encontró el reporte de este alumno.")
