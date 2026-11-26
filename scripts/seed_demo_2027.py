#!/usr/bin/env python3
"""Migración de datos local y opcional para el demo de bachillerato 2027."""

from datetime import date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from seed import get_or_create
from sqlalchemy import text

from app.core.config import get_settings
from app.core.permissions import ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS
from app.db.session import SessionLocal
from app.modules.academics.models import (
    AcademicYear,
    Course,
    CourseEnrollment,
    CourseScheduleSlot,
    CourseTeacher,
    Enrollment,
    GradeLevel,
    GradingPeriod,
    Section,
    Subject,
    SubjectGradeLevel,
)
from app.modules.attendance.models import AttendanceRecord, AttendanceSession
from app.modules.billing.models import (
    PaymentPlan,
    PaymentPlanInstallment,
    StudentInstallment,
    StudentPaymentPlan,
)
from app.modules.conduct.service import ensure_default_catalog as ensure_conduct_catalog
from app.modules.evaluations.models import Evaluation, EvaluationGrade
from app.modules.grading.models import CriterionGrade, Rubric, RubricCriterion
from app.modules.identity.models import (
    GuardianProfile,
    GuardianStudentLink,
    LocalAuthCredential,
    MembershipRole,
    Permission,
    Role,
    RolePermission,
    School,
    SchoolMembership,
    StudentProfile,
    User,
)
from app.modules.identity.service import hash_password
from app.modules.learning.models import (
    Assignment,
    CourseCalendarEvent,
    CoursePost,
    ResourceLink,
    ResourceSection,
)

PASSWORD = "AulaDemo2027!"
START = date(2027, 1, 18)
END = date(2027, 11, 12)
PERIODS = (
    ("Primer período", START, date(2027, 3, 26)),
    ("Segundo período", date(2027, 3, 27), date(2027, 6, 11)),
    ("Tercer período", date(2027, 6, 12), date(2027, 8, 27)),
    ("Cuarto período", date(2027, 8, 28), END),
)
CORE_SUBJECTS = (
    ("MAT", "Matemática", "interpreta los datos de una encuesta escolar"),
    ("LEN", "Lenguaje y Literatura", "redacta una crónica de la comunidad"),
    ("CNA", "Ciencias Naturales", "explica cómo reducir los residuos del colegio"),
    ("SOC", "Estudios Sociales", "describe un cambio reciente en tu comunidad"),
    ("ING", "Inglés", "escribe en inglés una presentación de tu comunidad"),
)
SPECIALTIES = (
    (
        "com",
        "Comunicaciones",
        (
            ("COM1", "Comunicación y Redacción", "prepara el guion de una entrevista"),
            (
                "COM2",
                "Producción Audiovisual",
                "dibuja el storyboard de un video de un minuto",
            ),
        ),
    ),
    (
        "tur",
        "Turismo",
        (
            ("TUR1", "Patrimonio Cultural", "prepara una ficha de un lugar histórico"),
            ("TUR2", "Diseño de Rutas Turísticas", "diseña un itinerario de medio día"),
        ),
    ),
)
STUDENTS = {
    (1, "com"): (("Ana", "Reyes"), ("Mateo", "Vega")),
    (1, "tur"): (("Sofía", "Rivas"), ("Diego", "Cruz")),
    (2, "com"): (("Valeria", "Mora"), ("Lucas", "Ríos")),
    (2, "tur"): (("Camila", "Luna"), ("Daniel", "Solís")),
}


def ensure(db, model, defaults=None, **filters):
    return get_or_create(db, model, defaults, **filters)[0]


def ensure_roles(db):
    permissions = {
        code: ensure(db, Permission, {"description": description}, code=code)
        for code, description in ALL_PERMISSIONS.items()
    }
    roles = {}
    for code, permission_codes in DEFAULT_ROLE_PERMISSIONS.items():
        role = ensure(db, Role, {"name": code.replace("_", " ").title()}, code=code)
        roles[code] = role
        for permission_code in permission_codes:
            ensure(
                db,
                RolePermission,
                role_id=role.id,
                permission_id=permissions[permission_code].id,
            )
    return roles


def seed_school(db):
    roles = ensure_roles(db)
    school = ensure(db, School, name="Colegio Demo 2027")
    ensure_conduct_catalog(db, school.id)

    def row(model, defaults=None, **filters):
        return ensure(db, model, defaults, school_id=school.id, **filters)

    def account(alias, display_name, role):
        username = f"{alias}.demo27"
        user = ensure(
            db,
            User,
            {"display_name": display_name, "status": "active"},
            cognito_sub=f"local|{username}",
        )
        credential = (
            db.query(LocalAuthCredential).filter_by(username=username).one_or_none()
        )
        if credential is None:
            db.add(
                LocalAuthCredential(
                    username=username,
                    user_id=user.id,
                    password_hash=hash_password(PASSWORD),
                )
            )
        elif credential.user_id != user.id:
            raise RuntimeError(f"El usuario {username} pertenece a otra cuenta.")
        membership = row(SchoolMembership, {"status": "active"}, user_id=user.id)
        ensure(db, MembershipRole, membership_id=membership.id, role_id=roles[role].id)
        return user

    account("admin", "Dirección Demo 2027", "school_admin")
    account("coord", "Coordinación Demo 2027", "coordinator")
    account("caja", "Colecturía Demo 2027", "finance")
    guardian = account("tutor", "Elena Reyes", "guardian")
    guardian_profile = row(
        GuardianProfile, {"full_name": "Elena Reyes"}, user_id=guardian.id
    )
    teachers = {
        "com": account("docente.com", "Laura Campos", "teacher"),
        "tur": account("docente.tur", "Javier Pineda", "teacher"),
    }
    year = row(AcademicYear, {"starts_on": START, "ends_on": END}, label="2027")
    periods = [
        row(
            GradingPeriod,
            {"starts_on": start, "ends_on": end},
            academic_year_id=year.id,
            name=name,
        )
        for name, start, end in PERIODS
    ]
    plan = row(
        PaymentPlan,
        {"total_amount": 300},
        academic_year_id=year.id,
        name="Colegiatura 2027",
    )
    fees = [
        row(
            PaymentPlanInstallment,
            {"amount": 30},
            payment_plan_id=plan.id,
            due_date=date(2027, month, 10),
        )
        for month in range(2, 12)
    ]

    for level, ordinal in ((1, "Primer"), (2, "Segundo")):
        grade = row(
            GradeLevel,
            {"sort_order": 10 + level},
            name=f"{ordinal} año de Bachillerato General",
        )
        for track, specialty, subjects in SPECIALTIES:
            section = row(
                Section,
                academic_year_id=year.id,
                grade_level_id=grade.id,
                name=specialty,
            )
            students = []
            for index, (first, last) in enumerate(STUDENTS[level, track], start=1):
                alias = f"alumno{level}.{track}" + (".b" if index == 2 else "")
                user = account(alias, f"{first} {last}", "student")
                student = row(
                    StudentProfile,
                    {"user_id": user.id, "first_name": first, "last_name": last},
                    student_number=f"2027-{level}{track.upper()}-{index:02}",
                )
                enrollment = row(
                    Enrollment,
                    {"starts_on": START, "status": "active"},
                    academic_year_id=year.id,
                    section_id=section.id,
                    student_id=student.id,
                )
                students.append((student, enrollment))
                if user.cognito_sub == "local|alumno1.com.demo27":
                    row(
                        GuardianStudentLink,
                        {"valid_from": START, "relationship_label": "madre"},
                        guardian_id=guardian_profile.id,
                        student_id=student.id,
                    )
                student_plan = row(
                    StudentPaymentPlan,
                    {"enrollment_id": enrollment.id},
                    student_id=student.id,
                    academic_year_id=year.id,
                    payment_plan_id=plan.id,
                )
                for fee in fees:
                    row(
                        StudentInstallment,
                        {"amount": fee.amount},
                        student_payment_plan_id=student_plan.id,
                        due_date=fee.due_date,
                    )

            for slot, (code, name, activity) in enumerate(
                CORE_SUBJECTS + (subjects[level - 1],)
            ):
                subject = row(Subject, {"name": name}, code=code)
                mapping = row(
                    SubjectGradeLevel,
                    academic_year_id=year.id,
                    subject_id=subject.id,
                    grade_level_id=grade.id,
                )
                course = row(
                    Course,
                    {
                        "name": f"{name} · {level}.° {specialty}",
                        "starts_on": START,
                        "ends_on": END,
                        "modality": "mixto",
                    },
                    section_id=section.id,
                    academic_year_id=year.id,
                    subject_grade_level_id=mapping.id,
                )
                teacher = teachers[track]
                row(CourseTeacher, course_id=course.id, teacher_user_id=teacher.id)
                hour = 7 + slot // 5 + (level - 1) * 2
                row(
                    CourseScheduleSlot,
                    {"end_time": time(hour + 1), "location": f"Aula {level}"},
                    course_id=course.id,
                    weekday=slot % 5,
                    start_time=time(hour),
                )
                for student, enrollment in students:
                    row(
                        CourseEnrollment,
                        {"enrollment_id": enrollment.id},
                        course_id=course.id,
                        student_id=student.id,
                        status="active",
                    )
                seed_course(
                    row, course, mapping, teacher, students, periods, activity, slot % 5
                )


def seed_course(row, course, mapping, teacher, students, periods, activity, weekday):
    row(
        CoursePost,
        course_id=course.id,
        author_user_id=teacher.id,
        body=f"Bienvenida al curso. Para iniciar, {activity}. Comparte tus avances en clase.",
    )
    folder = row(ResourceSection, course_id=course.id, name="Material de consulta")
    row(
        ResourceLink,
        {"created_by_user_id": teacher.id},
        resource_section_id=folder.id,
        title="Biblioteca de consulta",
        url="https://es.wikipedia.org/",
    )
    period = periods[0]
    row(
        Assignment,
        {
            "instructions": f"En una página, {activity}. Incluye un ejemplo y cita una fuente.",
            "due_at": datetime(2027, 2, 12, 17, tzinfo=ZoneInfo("America/El_Salvador")),
            "status": "published",
            "grading_period_id": period.id,
        },
        course_id=course.id,
        title="Actividad inicial",
    )
    row(
        CourseCalendarEvent,
        {"created_by_user_id": teacher.id, "event_time": time(9)},
        course_id=course.id,
        title="Presentación del proyecto",
        event_date=date(2027, 3, 15),
    )
    attendance = row(
        AttendanceSession,
        {"taken_by_user_id": teacher.id},
        course_id=course.id,
        session_date=START + timedelta(days=weekday),
    )

    for rubric_period in periods:
        rubric = row(
            Rubric,
            grading_period_id=rubric_period.id,
            subject_grade_level_id=mapping.id,
        )
        practice = row(
            RubricCriterion,
            {"max_points": 6},
            rubric_id=rubric.id,
            name="Trabajo de clase",
        )
        exam = row(
            RubricCriterion,
            {"max_points": 4, "sort_order": 1},
            rubric_id=rubric.id,
            name="Evaluación",
        )
        if rubric_period == period:
            seed_results(
                row, course, teacher, students, period, attendance, practice, exam
            )


def seed_results(row, course, teacher, students, period, attendance, practice, exam):
    evaluation = row(
        Evaluation,
        {
            "title": "Evaluación del primer período",
            "event_date": date(2027, 3, 19),
            "status": "published",
            "grading_period_id": period.id,
            "created_by_user_id": teacher.id,
        },
        course_id=course.id,
        rubric_criterion_id=exam.id,
    )
    for index, (student, _) in enumerate(students):
        row(
            AttendanceRecord,
            {
                "status": "present" if index == 0 else "late",
                "recorded_by_user_id": teacher.id,
            },
            session_id=attendance.id,
            student_id=student.id,
        )
        grade = {
            "score": 9 - index,
            "status": "published",
            "recorded_by_user_id": teacher.id,
        }
        row(
            EvaluationGrade,
            {**grade, "course_id": course.id},
            evaluation_id=evaluation.id,
            student_id=student.id,
        )
        for criterion in (practice, exam):
            points = criterion.max_points * Decimal(9 - index) / 10
            row(
                CriterionGrade,
                {**grade, "score": points},
                course_id=course.id,
                student_id=student.id,
                rubric_criterion_id=criterion.id,
            )


def main():
    settings = get_settings()
    if settings.app_env != "local" or not settings.local_auth_enabled:
        raise SystemExit("El demo requiere APP_ENV=local y LOCAL_AUTH_ENABLED=true.")
    with SessionLocal.begin() as db:
        db.execute(text("SELECT pg_advisory_xact_lock(2027, 42701)"))
        seed_school(db)
    print(
        "Demo 2027 listo: Colegio Demo 2027. Consulta docs/DEMO_2027.md para ingresar."
    )


if __name__ == "__main__":
    main()
