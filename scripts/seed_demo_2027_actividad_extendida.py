#!/usr/bin/env python3
"""Migración de datos local y opcional: más actividad para el Colegio Demo 2027.

Se ejecuta DESPUÉS de `seed_demo_2027.py` y `seed_demo_2027_actividad.py`. Agrega
tiempo de uso del aula virtual, asistencia y entregas de tareas en dos tramos:

* Resto del año 2027 (29 de marzo al 12 de noviembre), sobre los cursos que ya
  existen, para que Consolidado y Gráficas muestren el año escolar completo.
* Agosto a noviembre de 2026. Los reportes solo cuentan lo que cae dentro de
  una matrícula activa, así que se crea el año lectivo 2026 con los mismos
  ocho alumnos un grado atrás: los de segundo año cursaron primero y los de
  primero cursaron noveno grado. Con esto los atajos «Últimos 30 días» y
  «Últimos 90 días» ya muestran datos, y como esas fechas ya pasaron también
  aparecen entregas vencidas. El año 2026 también tiene notas de los cuatro
  períodos y su plan de colegiatura, con dos alumnos en mora.

Cada alumno sigue el perfil de `seed_demo_2027_actividad.PROFILES` y los valores
salen de un generador con semilla fija: correr el script dos veces produce lo
mismo y no duplica filas.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal

from app.core.config import get_settings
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
    Payment,
    PaymentPlan,
    PaymentPlanInstallment,
    PaymentTransaction,
    StudentInstallment,
    StudentPaymentPlan,
)
from app.modules.books.models import Book
from app.modules.evaluations.models import Evaluation, EvaluationGrade
from app.modules.grading.models import CriterionGrade, Rubric, RubricCriterion
from app.modules.identity.models import School, StudentProfile
from app.modules.learning.models import Assignment, Submission, SubmissionRevision
from app.modules.student_activity.models import StudentActivitySlot
from app.modules.student_activity.router import SLOT_SECONDS
from seed import get_or_create
from seed_demo_2027_actividad import (
    ATTENDANCE_STATUSES,
    JUSTIFICATIONS,
    PROFILES,
    SCHOOL_NAME,
    TZ,
    rng,
    user_by_alias,
)
from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert

# --- Resto de 2027 ---------------------------------------------------------
FROM_2027 = date(2027, 3, 29)  # lunes siguiente al cierre del primer período
UNTIL_2027 = date(2027, 11, 12)
# (título, fecha de entrega, período 0-based, admite tardías)
ASSIGNMENTS_2027 = (
    ("Guía de práctica 1", date(2027, 4, 16), 1, True),
    ("Guía de práctica 2", date(2027, 5, 14), 1, True),
    ("Proyecto del segundo período", date(2027, 6, 4), 1, True),
    ("Guía de práctica 3", date(2027, 6, 25), 2, True),
    ("Informe de lectura", date(2027, 7, 16), 2, False),
    ("Proyecto del tercer período", date(2027, 8, 20), 2, True),
    ("Guía de práctica 4", date(2027, 9, 10), 3, True),
    ("Exposición grupal", date(2027, 10, 1), 3, False),
    ("Proyecto final", date(2027, 10, 22), 3, True),
)

# --- Año lectivo 2026 ------------------------------------------------------
YEAR_2026 = ("2026", date(2026, 1, 19), date(2026, 11, 20))
PERIODS_2026 = (
    ("Primer período", date(2026, 1, 19), date(2026, 3, 27)),
    ("Segundo período", date(2026, 3, 28), date(2026, 6, 12)),
    ("Tercer período", date(2026, 6, 13), date(2026, 8, 28)),
    ("Cuarto período", date(2026, 8, 29), date(2026, 11, 20)),
)
FROM_2026 = date(2026, 8, 10)  # después de las fiestas agostinas
UNTIL_2026 = date(2026, 11, 20)
ASSIGNMENTS_2026 = tuple(
    (title, due, 2 if due <= date(2026, 8, 28) else 3, True)
    for title, due in (
        ("Guía de repaso 1", date(2026, 8, 21)),
        ("Guía de repaso 2", date(2026, 9, 4)),
        ("Investigación de campo", date(2026, 9, 18)),
        ("Guía de repaso 3", date(2026, 10, 2)),
        ("Ensayo corto", date(2026, 10, 16)),
        ("Guía de repaso 4", date(2026, 10, 30)),
        ("Proyecto de cierre", date(2026, 11, 13)),
    )
)
# Sección de 2026 → (grado, nombre de la sección, matrículas, [(código de
# materia, docente, día de la semana, hora)]). Los grados de bachillerato ya
# existen; noveno se crea aquí.
NINTH_GRADE = ("Noveno grado", 9)
FIRST_YEAR = "Primer año de Bachillerato General"
SECTIONS_2026 = (
    (
        NINTH_GRADE[0],
        "Noveno A",
        ("2027-1COM-01", "2027-1COM-02", "2027-1TUR-01", "2027-1TUR-02"),
        (("MAT", "com", 0, 7), ("LEN", "com", 2, 8), ("CNA", "tur", 4, 9)),
    ),
    (
        FIRST_YEAR,
        "Comunicaciones",
        ("2027-2COM-01", "2027-2COM-02"),
        (("MAT", "com", 1, 7), ("LEN", "com", 3, 8), ("COM1", "com", 4, 10)),
    ),
    (
        FIRST_YEAR,
        "Turismo",
        ("2027-2TUR-01", "2027-2TUR-02"),
        (("MAT", "tur", 1, 9), ("LEN", "tur", 3, 10), ("TUR1", "tur", 2, 11)),
    ),
)

# Rúbrica de cada período 2026, igual que la de 2027: (criterio, puntos máximos).
CRITERIA_2026 = (("Trabajo de clase", Decimal(6)), ("Evaluación", Decimal(4)))
# Colegiatura 2026: diez cuotas de USD 30 que vencen el 10 de febrero a noviembre.
FEE_2026 = Decimal(30)
FEE_MONTHS_2026 = range(2, 12)
# Quién dejó de pagar y desde qué cuota; el resto paga todo. Daniel paga, pero
# siempre después del vencimiento.
STOPPED_PAYING_2026 = {"2027-1COM-02": date(2026, 8, 10), "2027-2COM-02": date(2026, 10, 10)}
PAYS_LATE_2026 = {"2027-2TUR-02"}

# Semanas sin clases: fiestas agostinas.
HOLIDAYS = (
    (date(2026, 8, 1), date(2026, 8, 9)),
    (date(2027, 8, 2), date(2027, 8, 8)),
)


def is_school_day(day: date) -> bool:
    return day.weekday() < 5 and not any(start <= day <= end for start, end in HOLIDAYS)


def days(start: date, end: date):
    day = start
    while day <= end:
        yield day
        day += timedelta(days=1)


# --- Estructura del año 2026 -----------------------------------------------


def ensure_year_2026(db, school, students_by_number):
    """Crea el año 2026 con sus secciones, cursos y matrículas. Devuelve los
    cursos con sus alumnos y docentes, igual que se arman los de 2027."""
    label, starts_on, ends_on = YEAR_2026

    def row(model, defaults=None, **filters):
        return get_or_create(db, model, defaults, school_id=school.id, **filters)[0]

    year = row(AcademicYear, {"starts_on": starts_on, "ends_on": ends_on}, label=label)
    periods = [
        row(
            GradingPeriod, {"starts_on": start, "ends_on": end}, academic_year_id=year.id, name=name
        )
        for name, start, end in PERIODS_2026
    ]
    row(GradeLevel, {"sort_order": NINTH_GRADE[1]}, name=NINTH_GRADE[0])
    teachers = {track: user_by_alias(db, f"docente.{track}.demo27").id for track in ("com", "tur")}

    courses, enrolled, course_teachers = [], {}, {}
    for grade_name, section_name, numbers, subjects in SECTIONS_2026:
        grade = db.scalars(
            select(GradeLevel).where(
                GradeLevel.school_id == school.id, GradeLevel.name == grade_name
            )
        ).one()
        section = row(Section, academic_year_id=year.id, grade_level_id=grade.id, name=section_name)
        enrollments = {
            number: row(
                Enrollment,
                {"starts_on": starts_on, "status": "active"},
                academic_year_id=year.id,
                section_id=section.id,
                student_id=students_by_number[number].id,
            )
            for number in numbers
        }
        short = "9.° grado" if grade_name == NINTH_GRADE[0] else f"1.° {section_name}"
        for code, track, weekday, hour in subjects:
            subject = db.scalars(
                select(Subject).where(Subject.school_id == school.id, Subject.code == code)
            ).one()
            mapping = row(
                SubjectGradeLevel,
                academic_year_id=year.id,
                subject_id=subject.id,
                grade_level_id=grade.id,
            )
            course = row(
                Course,
                {
                    "name": f"{subject.name} · {short}",
                    "starts_on": starts_on,
                    "ends_on": ends_on,
                    "modality": "mixto",
                },
                section_id=section.id,
                academic_year_id=year.id,
                subject_grade_level_id=mapping.id,
            )
            row(CourseTeacher, course_id=course.id, teacher_user_id=teachers[track])
            row(
                CourseScheduleSlot,
                {"end_time": time(hour + 1), "location": "Aula 3"},
                course_id=course.id,
                weekday=weekday,
                start_time=time(hour),
            )
            for number, enrollment in enrollments.items():
                row(
                    CourseEnrollment,
                    {"enrollment_id": enrollment.id},
                    course_id=course.id,
                    student_id=students_by_number[number].id,
                    status="active",
                )
            courses.append(course)
            enrolled[course.id] = [students_by_number[number] for number in numbers]
            course_teachers[course.id] = teachers[track]
    db.flush()
    return courses, enrolled, course_teachers, periods


def courses_2027(db, school, students):
    year = db.scalars(
        select(AcademicYear).where(
            AcademicYear.school_id == school.id, AcademicYear.label == "2027"
        )
    ).one()
    periods = list(
        db.scalars(
            select(GradingPeriod)
            .where(GradingPeriod.academic_year_id == year.id)
            .order_by(GradingPeriod.starts_on)
        )
    )
    courses = list(
        db.scalars(
            select(Course)
            .where(Course.school_id == school.id, Course.academic_year_id == year.id)
            .order_by(Course.name)
        )
    )
    by_id = {s.id: s for s in students}
    enrolled = {
        course.id: [
            by_id[sid]
            for sid in db.scalars(
                select(CourseEnrollment.student_id).where(
                    CourseEnrollment.course_id == course.id, CourseEnrollment.status == "active"
                )
            )
            if sid in by_id
        ]
        for course in courses
    }
    teachers = {
        course.id: db.scalars(
            select(CourseTeacher.teacher_user_id).where(CourseTeacher.course_id == course.id)
        ).first()
        for course in courses
    }
    return courses, enrolled, teachers, periods


# --- Datos de actividad ----------------------------------------------------


def seed_attendance(db, school, courses, enrolled, teachers, start, end):
    """Una sesión de asistencia por cada clase del horario entre `start` y `end`."""
    created = 0
    for course in courses:
        weekdays = set(
            db.scalars(
                select(CourseScheduleSlot.weekday).where(CourseScheduleSlot.course_id == course.id)
            )
        )
        for day in days(start, end):
            if day.weekday() not in weekdays or not is_school_day(day):
                continue
            session, _ = get_or_create(
                db,
                AttendanceSession,
                defaults={"taken_by_user_id": teachers[course.id]},
                school_id=school.id,
                course_id=course.id,
                session_date=day,
            )
            existing = set(
                db.scalars(
                    select(AttendanceRecord.student_id).where(
                        AttendanceRecord.session_id == session.id
                    )
                )
            )
            for student in enrolled[course.id]:
                if student.id in existing:
                    continue
                r = rng(
                    "attendance", course.name, course.starts_on.year, day, student.student_number
                )
                status = r.choices(
                    ATTENDANCE_STATUSES, weights=PROFILES[student.student_number]["attendance"]
                )[0]
                db.add(
                    AttendanceRecord(
                        school_id=school.id,
                        session_id=session.id,
                        student_id=student.id,
                        status=status,
                        justification=r.choice(JUSTIFICATIONS) if status == "justified" else None,
                        recorded_by_user_id=teachers[course.id],
                    )
                )
                created += 1
    db.flush()
    return created


def seed_deliveries(db, school, courses, enrolled, periods, assignments):
    """Tareas publicadas y entregas a tiempo, tardías o faltantes según el perfil.
    Las faltantes cuya fecha ya pasó aparecen como vencidas en los reportes."""
    created = 0
    for course in courses:
        for title, due_on, period_index, allow_late in assignments:
            assignment, _ = get_or_create(
                db,
                Assignment,
                defaults={
                    "instructions": (
                        f"{title}: sigue la guía publicada en Recursos y entrega en PDF."
                    ),
                    "due_at": datetime.combine(due_on, time(17), TZ),
                    "status": "published",
                    "allow_late": allow_late,
                    "grading_period_id": periods[period_index].id,
                },
                school_id=school.id,
                course_id=course.id,
                title=title,
            )
            for student in enrolled[course.id]:
                if db.scalar(
                    select(Submission.id).where(
                        Submission.assignment_id == assignment.id,
                        Submission.student_id == student.id,
                    )
                ):
                    continue
                r = rng(
                    "delivery", course.name, course.starts_on.year, title, student.student_number
                )
                outcome = r.choices(
                    ("on_time", "late", "missing"),
                    weights=PROFILES[student.student_number]["delivery"],
                )[0]
                if outcome == "missing":
                    continue
                offset = timedelta(hours=r.randint(2, 72))
                submitted_at = (
                    assignment.due_at - offset
                    if outcome == "on_time"
                    else assignment.due_at + offset
                )
                submission = Submission(
                    school_id=school.id,
                    assignment_id=assignment.id,
                    student_id=student.id,
                    status="submitted",
                    submitted_at=submitted_at,
                    version=1,
                    created_at=submitted_at,
                    updated_at=submitted_at,
                )
                db.add(submission)
                db.flush()
                revision = SubmissionRevision(
                    submission_id=submission.id,
                    revision_number=1,
                    created_at=submitted_at,
                    body=(
                        f"Entrega de {title.lower()}: desarrollo completo con ejemplos"
                        " y la fuente consultada."
                    ),
                )
                db.add(revision)
                db.flush()
                submission.current_revision_id = revision.id
                created += 1
    db.flush()
    return created


def seed_activity(db, school, students, books, start, end):
    """Minutos diarios en el aula virtual según el perfil de cada alumno: casi
    todos los días de clase y, a veces, un rato el fin de semana. Una parte de
    las sesiones es lectura de los libros del colegio."""
    rows = []
    for student in students:
        low, high = PROFILES[student.student_number]["minutes"]
        for day in days(start, end):
            r = rng("activity-ext", student.student_number, day)
            if is_school_day(day):
                minutes = r.randint(low, high) if r.random() > 0.12 else 0
            elif day.weekday() >= 5 and r.random() < 0.3:
                minutes = r.randint(low, high) // 2
            else:
                minutes = 0
            if not minutes:
                continue
            begin = datetime.combine(day, time(r.randint(14, 20), r.choice((0, 15, 30, 45))), TZ)
            epoch = int(begin.astimezone(UTC).timestamp()) // SLOT_SECONDS * SLOT_SECONDS
            book = books[r.randrange(len(books))] if books and r.random() < 0.3 else None
            for slot in range(minutes * 60 // SLOT_SECONDS):
                rows.append(
                    {
                        "school_id": school.id,
                        "student_id": student.id,
                        "started_at_epoch": epoch + slot * SLOT_SECONDS,
                        "book_id": book.id if book else None,
                    }
                )
    count = (
        select(func.count())
        .select_from(StudentActivitySlot)
        .where(StudentActivitySlot.school_id == school.id)
    )
    before = db.scalar(count) or 0
    for chunk in range(0, len(rows), 5000):
        db.execute(
            insert(StudentActivitySlot).values(rows[chunk : chunk + 5000]).on_conflict_do_nothing()
        )
    return (db.scalar(count) or 0) - before


def seed_grades_2026(db, school, courses, enrolled, teachers, periods):
    """Rúbrica, evaluación y notas publicadas de los cuatro períodos de 2026,
    registradas unos días antes del cierre de cada período."""
    created = 0
    criteria_by_period = {}
    for course in courses:
        for period in periods:
            rubric, _ = get_or_create(
                db,
                Rubric,
                school_id=school.id,
                grading_period_id=period.id,
                subject_grade_level_id=course.subject_grade_level_id,
            )
            criteria = [
                get_or_create(
                    db,
                    RubricCriterion,
                    defaults={"max_points": points, "sort_order": order},
                    school_id=school.id,
                    rubric_id=rubric.id,
                    name=name,
                )[0]
                for order, (name, points) in enumerate(CRITERIA_2026)
            ]
            criteria_by_period[course.id, period.id] = criteria
            recorded = datetime.combine(period.ends_on - timedelta(days=4), time(16), TZ)
            exam_criterion = criteria[-1]
            evaluation, _ = get_or_create(
                db,
                Evaluation,
                defaults={
                    "title": f"Evaluación del {period.name.lower()}",
                    "event_date": period.ends_on - timedelta(days=7),
                    "status": "published",
                    "grading_period_id": period.id,
                    "created_by_user_id": teachers[course.id],
                },
                school_id=school.id,
                course_id=course.id,
                rubric_criterion_id=exam_criterion.id,
            )
            for student in enrolled[course.id]:
                low, high = PROFILES[student.student_number]["grade"]
                r = rng("grade-2026", course.name, period.name, student.student_number)
                stamps = {"created_at": recorded, "updated_at": recorded}
                exam_ratio = None
                for criterion in criteria:
                    ratio = Decimal(str(round(r.uniform(low, high), 2)))
                    exam_ratio = ratio
                    _, was_created = get_or_create(
                        db,
                        CriterionGrade,
                        defaults={
                            "score": (criterion.max_points * ratio).quantize(Decimal("0.01")),
                            "status": "published",
                            "recorded_by_user_id": teachers[course.id],
                            **stamps,
                        },
                        school_id=school.id,
                        course_id=course.id,
                        student_id=student.id,
                        rubric_criterion_id=criterion.id,
                    )
                    created += was_created
                # La nota de la evaluación es la misma que la del criterio ligado.
                get_or_create(
                    db,
                    EvaluationGrade,
                    defaults={
                        "course_id": course.id,
                        "score": (Decimal(10) * exam_ratio).quantize(Decimal("0.01")),
                        "status": "published",
                        "recorded_by_user_id": teachers[course.id],
                        **stamps,
                    },
                    school_id=school.id,
                    evaluation_id=evaluation.id,
                    student_id=student.id,
                )
    db.flush()
    return created


def seed_billing_2026(db, school, students, cashier):
    """Plan de colegiatura 2026 con sus cuotas y los cobros de caja de cada mes.
    Como 2026 ya terminó, lo que no se pagó queda en mora."""
    year = db.scalars(
        select(AcademicYear).where(
            AcademicYear.school_id == school.id, AcademicYear.label == YEAR_2026[0]
        )
    ).one()
    plan, _ = get_or_create(
        db,
        PaymentPlan,
        defaults={"total_amount": FEE_2026 * len(FEE_MONTHS_2026)},
        school_id=school.id,
        academic_year_id=year.id,
        name="Colegiatura 2026",
    )
    fees = [
        get_or_create(
            db,
            PaymentPlanInstallment,
            defaults={"amount": FEE_2026},
            school_id=school.id,
            payment_plan_id=plan.id,
            due_date=date(2026, month, 10),
        )[0]
        for month in FEE_MONTHS_2026
    ]
    paid = 0
    for student in students:
        enrollment = db.scalars(
            select(Enrollment).where(
                Enrollment.academic_year_id == year.id, Enrollment.student_id == student.id
            )
        ).one()
        student_plan, _ = get_or_create(
            db,
            StudentPaymentPlan,
            defaults={"enrollment_id": enrollment.id},
            school_id=school.id,
            student_id=student.id,
            academic_year_id=year.id,
            payment_plan_id=plan.id,
        )
        stop = STOPPED_PAYING_2026.get(student.student_number)
        for fee in fees:
            installment, _ = get_or_create(
                db,
                StudentInstallment,
                defaults={"amount": fee.amount},
                school_id=school.id,
                student_payment_plan_id=student_plan.id,
                due_date=fee.due_date,
            )
            if installment.status == "paid" or (stop and fee.due_date >= stop):
                continue
            r = rng("fee-2026", student.student_number, fee.due_date)
            if student.student_number in PAYS_LATE_2026:
                paid_at = fee.due_date + timedelta(days=r.randint(6, 20))
            else:
                paid_at = fee.due_date - timedelta(days=r.randint(0, 8))
            if r.random() < 0.35:
                payment = {"method": "card", "authorization_number": f"{r.randint(0, 999999):06}"}
            else:
                tendered = Decimal(r.choice((30, 40, 50)))
                payment = {
                    "method": "cash",
                    "amount_tendered": tendered,
                    "change_given": tendered - installment.amount,
                }
            transaction = PaymentTransaction(
                school_id=school.id,
                amount_total=installment.amount,
                paid_at=paid_at,
                recorded_by_user_id=cashier.id,
                **payment,
            )
            db.add(transaction)
            db.flush()
            db.add(
                Payment(
                    school_id=school.id,
                    payment_transaction_id=transaction.id,
                    student_installment_id=installment.id,
                )
            )
            installment.status = "paid"
            paid += 1
    db.flush()
    return paid


def main():
    settings = get_settings()
    if settings.app_env != "local" or not settings.local_auth_enabled:
        raise SystemExit("El demo requiere APP_ENV=local y LOCAL_AUTH_ENABLED=true.")
    from app.db.session import SessionLocal

    with SessionLocal.begin() as db:
        db.execute(text("SELECT pg_advisory_xact_lock(2027, 42703)"))
        school = db.scalars(select(School).where(School.name == SCHOOL_NAME)).first()
        if school is None:
            raise SystemExit(
                "Primero corre scripts/seed_demo_2027.py para crear el Colegio Demo 2027."
            )
        students = [
            s
            for s in db.scalars(
                select(StudentProfile)
                .where(StudentProfile.school_id == school.id)
                .order_by(StudentProfile.student_number)
            )
            if s.student_number in PROFILES
        ]
        books = list(
            db.scalars(
                select(Book)
                .where(Book.school_id == school.id, Book.status == "active")
                .order_by(Book.title)
            )
        )

        courses, enrolled, teachers, periods = courses_2027(db, school, students)
        summary = {
            "asistencia_2027": seed_attendance(
                db, school, courses, enrolled, teachers, FROM_2027, UNTIL_2027
            ),
            "entregas_2027": seed_deliveries(
                db, school, courses, enrolled, periods, ASSIGNMENTS_2027
            ),
            "bloques_de_actividad_2027": seed_activity(
                db, school, students, books, FROM_2027, UNTIL_2027
            ),
        }
        courses, enrolled, teachers, periods = ensure_year_2026(
            db, school, {s.student_number: s for s in students}
        )
        summary |= {
            "asistencia_2026": seed_attendance(
                db, school, courses, enrolled, teachers, FROM_2026, UNTIL_2026
            ),
            "entregas_2026": seed_deliveries(
                db, school, courses, enrolled, periods, ASSIGNMENTS_2026
            ),
            "bloques_de_actividad_2026": seed_activity(
                db, school, students, books, FROM_2026, UNTIL_2026
            ),
            "notas_2026": seed_grades_2026(db, school, courses, enrolled, teachers, periods),
            "cuotas_pagadas_2026": seed_billing_2026(
                db, school, students, user_by_alias(db, "caja.demo27")
            ),
        }
    print("Actividad extendida del demo 2027 lista:")
    for key, value in summary.items():
        print(f"  {key}: {value} nuevos")


if __name__ == "__main__":
    main()
