#!/usr/bin/env python3
"""Migración de datos local y opcional: actividad del Colegio Demo 2027.

Se ejecuta DESPUÉS de `seed_demo_2027.py` y simula un año escolar en marcha
(18 de enero a fines de marzo de 2027, más notas del segundo período) para que
el demo muestre reportería, gráficas, seguimiento temprano, conducta,
contabilidad, mensajes y lectura con datos variados. También llena lo que el
demo base deja vacío: exámenes en línea con intentos en distintos estados,
encuestas y comentarios en las publicaciones, comentarios en recursos, entregas
corregidas (segunda versión) y un segundo tutor, el de Mateo. Cada alumno sigue un perfil
fijo (ver PROFILES) y los valores salen de un generador con semilla fija: correr
el script dos veces produce lo mismo y no duplica filas.
"""

from __future__ import annotations

import random
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from app.core.config import get_settings
from app.core.deps import CurrentMembership
from app.core.permissions import ALL_PERMISSIONS
from app.modules.academics.models import (
    AcademicYear,
    Course,
    CourseEnrollment,
    CourseScheduleSlot,
    CourseTeacher,
    GradingPeriod,
)
from app.modules.attendance.models import AttendanceRecord, AttendanceSession
from app.modules.billing.models import (
    Payment,
    PaymentTransaction,
    StudentInstallment,
    StudentPaymentPlan,
)
from app.modules.books.models import Book, BookPurchase
from app.modules.conduct import service as conduct_service
from app.modules.conduct.models import ConductCode, ConductMeasure, ConductReport
from app.modules.evaluations.models import (
    Evaluation,
    EvaluationAnswer,
    EvaluationAnswerOption,
    EvaluationAttempt,
    EvaluationGrade,
    EvaluationQuestion,
    EvaluationQuestionOption,
)
from app.modules.grading.models import CriterionGrade, Rubric, RubricCriterion
from app.modules.identity.models import (
    GuardianProfile,
    GuardianStudentLink,
    LocalAuthCredential,
    MembershipRole,
    Role,
    School,
    SchoolMembership,
    StudentProfile,
    User,
)
from app.modules.identity.service import hash_password
from app.modules.learning.models import (
    Assignment,
    CoursePost,
    CoursePostComment,
    CoursePostPoll,
    CoursePostPollOption,
    CoursePostPollVote,
    ResourceLink,
    ResourceLinkComment,
    ResourceSection,
    Submission,
    SubmissionRevision,
)
from app.modules.messaging.models import CourseMessage, DirectMessage
from app.modules.student_activity.models import StudentActivitySlot
from app.modules.student_activity.router import SLOT_SECONDS
from seed import get_or_create
from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert

SCHOOL_NAME = "Colegio Demo 2027"
TZ = ZoneInfo("America/El_Salvador")
START = date(2027, 1, 18)  # lunes, inicio de clases
WEEKS = 10  # hasta el 26 de marzo (fin del primer período)
SEED = "aula-demo-2027"
# Fechas en que se "registraron" las notas de cada período: el seguimiento
# temprano filtra las notas por esa fecha, así que deben caer dentro del año.
FIRST_PERIOD_RECORDED = datetime(2027, 3, 22, 16, tzinfo=TZ)
SECOND_PERIOD_RECORDED = datetime(2027, 6, 5, 16, tzinfo=TZ)

# Perfil por matrícula. attendance = pesos de (presente, tardanza, justificada,
# ausente); delivery = pesos de (a tiempo, tarde, sin entregar); grade = rango
# del rendimiento (0-1); minutes = rango de minutos diarios en el aula virtual.
PROFILES = {
    "2027-1COM-01": dict(
        attendance=(92, 5, 2, 1), delivery=(85, 12, 3), grade=(0.86, 0.97), minutes=(20, 45)
    ),
    "2027-1COM-02": dict(
        attendance=(62, 14, 4, 20), delivery=(30, 35, 35), grade=(0.45, 0.66), minutes=(0, 15)
    ),
    "2027-1TUR-01": dict(
        attendance=(96, 3, 1, 0), delivery=(95, 5, 0), grade=(0.90, 1.00), minutes=(25, 50)
    ),
    "2027-1TUR-02": dict(
        attendance=(85, 8, 3, 4), delivery=(55, 35, 10), grade=(0.68, 0.82), minutes=(10, 30)
    ),
    "2027-2COM-01": dict(
        attendance=(97, 2, 1, 0), delivery=(92, 8, 0), grade=(0.88, 0.99), minutes=(25, 55)
    ),
    "2027-2COM-02": dict(
        attendance=(80, 8, 2, 10), delivery=(50, 25, 25), grade=(0.55, 0.75), minutes=(5, 25)
    ),
    "2027-2TUR-01": dict(
        attendance=(90, 5, 3, 2), delivery=(80, 15, 5), grade=(0.78, 0.90), minutes=(15, 40)
    ),
    "2027-2TUR-02": dict(
        attendance=(75, 5, 15, 5), delivery=(70, 15, 15), grade=(0.62, 0.80), minutes=(10, 30)
    ),
}
UNPAID = {"2027-1COM-02", "2027-2COM-02"}

ATTENDANCE_STATUSES = ("present", "late", "justified", "absent")
JUSTIFICATIONS = ("Cita médica", "Trámite familiar", "Enfermedad con constancia")

# Tareas adicionales por curso: (título, fecha y hora de entrega, período 0-based, admite tardías).
EXTRA_ASSIGNMENTS = (
    ("Taller de práctica", datetime(2027, 2, 26, 17, tzinfo=TZ), 0, True),
    ("Proyecto de unidad", datetime(2027, 3, 12, 17, tzinfo=TZ), 0, True),
    ("Evaluación formativa escrita", datetime(2027, 3, 24, 17, tzinfo=TZ), 0, False),
    ("Investigación breve", datetime(2027, 4, 23, 17, tzinfo=TZ), 1, True),
)

# (matrícula, código, fecha, descripción, medida para resolver | None, motivo de anulación | None)
CONDUCT = (
    (
        "2027-1COM-01",
        "L-07",
        date(2027, 2, 3),
        "No presentó la guía de ejercicios.",
        "Llamado de atención verbal",
        None,
    ),
    (
        "2027-1COM-01",
        "G-03",
        date(2027, 2, 15),
        "Amenazó a un compañero durante el recreo.",
        None,
        None,
    ),
    (
        "2027-1COM-02",
        "L-01",
        date(2027, 1, 25),
        "Llegó 20 minutos tarde a la primera hora.",
        None,
        None,
    ),
    (
        "2027-1COM-02",
        "L-04",
        date(2027, 2, 1),
        "Usó el celular durante la explicación.",
        None,
        None,
    ),
    (
        "2027-1COM-02",
        "L-05",
        date(2027, 2, 8),
        "Interrumpió la clase en varias ocasiones.",
        None,
        None,
    ),
    ("2027-1COM-02", "L-01", date(2027, 2, 17), "Llegó tarde sin justificación.", None, None),
    ("2027-1COM-02", "L-07", date(2027, 2, 26), "No entregó el taller de práctica.", None, None),
    (
        "2027-1COM-02",
        "L-04",
        date(2027, 3, 4),
        "Usó el celular en la evaluación corta.",
        None,
        None,
    ),
    (
        "2027-1COM-02",
        "M-03",
        date(2027, 3, 10),
        "Copió respuestas de un compañero en la prueba.",
        None,
        None,
    ),
    (
        "2027-1TUR-02",
        "L-03",
        date(2027, 2, 2),
        "Se presentó sin el uniforme completo.",
        "Llamado de atención verbal",
        None,
    ),
    ("2027-1TUR-02", "L-01", date(2027, 3, 3), "Llegó tarde a clase.", None, None),
    (
        "2027-2COM-02",
        "M-06",
        date(2027, 2, 10),
        "Grabó a una compañera sin su consentimiento.",
        "Citación a padres o tutores",
        None,
    ),
    (
        "2027-2COM-02",
        "G-01",
        date(2027, 3, 5),
        "Empujó y golpeó a un compañero en el pasillo.",
        "Suspensión temporal",
        None,
    ),
    (
        "2027-2TUR-01",
        "L-05",
        date(2027, 2, 18),
        "Registro duplicado por error.",
        None,
        "Registro duplicado",
    ),
    (
        "2027-2TUR-02",
        "L-02",
        date(2027, 2, 22),
        "Se presentó sin el material de laboratorio.",
        None,
        None,
    ),
)

BOOKS = (
    ("Guía de lectura: Comunicación efectiva", "Departamento de Lenguaje", Decimal("12.00")),
    ("Cuaderno de rutas y patrimonio", "Departamento de Turismo", Decimal("10.00")),
)

MESSAGES = (  # (remitente, destinatario, texto)
    (
        "alumno1.com.demo27",
        "docente.com.demo27",
        "Profe, ¿la tarea de práctica se entrega en PDF o en Word?",
    ),
    (
        "docente.com.demo27",
        "alumno1.com.demo27",
        "En PDF, Ana. Recuerda incluir la fuente que consultaste.",
    ),
    (
        "docente.com.demo27",
        "alumno1.com.b.demo27",
        "Mateo, tienes dos tareas pendientes. ¿Necesitas apoyo para ponerte al día?",
    ),
    ("alumno1.com.b.demo27", "docente.com.demo27", "Sí, profe. ¿Puedo entregarlas el lunes?"),
    (
        "alumno2.tur.demo27",
        "docente.tur.demo27",
        "¿El itinerario puede incluir un museo de la capital?",
    ),
)
COURSE_MESSAGES = (  # (sufijo del nombre del curso, remitente, texto)
    (
        "Matemática · 1.° Comunicaciones",
        "docente.com.demo27",
        "Mañana repasamos fracciones antes de la evaluación. Traigan calculadora.",
    ),
    (
        "Matemática · 1.° Comunicaciones",
        "alumno1.com.demo27",
        "¿El repaso incluye los problemas de porcentajes?",
    ),
    (
        "Patrimonio Cultural · 1.° Turismo",
        "docente.tur.demo27",
        "Recuerden la visita al centro histórico del viernes.",
    ),
)

# Examen en línea de Matemática: (tipo, enunciado, puntos, opciones [(texto, correcta)]).
QUIZ_TITLE = "Quiz en línea: fracciones y porcentajes"
QUIZ_DATE = date(2027, 3, 5)
QUIZ_QUESTIONS = (
    (
        "single_choice",
        "¿Cuánto es 3/4 + 1/8?",
        Decimal(2),
        (("7/8", True), ("4/12", False), ("1", False), ("5/8", False)),
    ),
    (
        "single_choice",
        "Un artículo de USD 40 tiene 25 % de descuento. ¿Cuánto se paga?",
        Decimal(2),
        (("USD 30", True), ("USD 35", False), ("USD 10", False), ("USD 15", False)),
    ),
    (
        "true_false",
        "0.5 y 50 % representan la misma cantidad.",
        Decimal(1),
        (("Verdadero", True), ("Falso", False)),
    ),
    (
        "multiple_choice",
        "Marca las fracciones equivalentes a 1/2.",
        Decimal(2),
        (("2/4", True), ("3/6", True), ("2/3", False), ("5/10", True)),
    ),
    (
        "short_answer",
        "Explica con tus palabras cómo convertir una fracción a porcentaje.",
        Decimal(3),
        (),
    ),
)
# Estado del intento que no sigue el flujo normal (el resto queda calificado).
QUIZ_SPECIAL = {
    "2027-1COM-02": None,  # Mateo no lo presentó
    "2027-1TUR-02": "submitted",  # Diego espera que el docente califique su respuesta abierta
    "2027-2COM-02": "in_progress",  # Lucas lo empezó y no lo envió
}

POLL = (
    "¿Qué tema quieren repasar antes de la evaluación del período?",
    ("Repaso de la unidad 1", "Ejercicios tipo examen", "Dudas del proyecto"),
)
WELCOME_COMMENTS = (  # (índice del alumno en el curso, texto); el docente responde al primero
    (0, "¡Gracias, profe! Ya empecé con la actividad."),
    (1, "¿Podemos trabajar en parejas?"),
)
TEACHER_REPLY = "Sí, en parejas está bien. Cada uno entrega su propia versión."
LINK_COMMENTS = (
    "Esta página me ayudó con la investigación breve.",
    "Recuerden citar la fuente con la fecha de consulta.",
)
RESUBMIT_ASSIGNMENT = "Proyecto de unidad"

# Segundo tutor: el de Mateo, para ver desde la familia un caso en riesgo.
SECOND_GUARDIAN = ("tutor.vega.demo27", "Roberto Vega", "padre", "2027-1COM-02", "7012-4455")


def rng(*parts) -> random.Random:
    return random.Random("|".join(str(part) for part in (SEED, *parts)))


def user_by_alias(db, alias: str) -> User:
    return db.scalars(select(User).where(User.cognito_sub == f"local|{alias}")).one()


def seed_attendance(db, school, courses, enrolled, teachers):
    created = 0
    for course in courses:
        slot = db.scalars(
            select(CourseScheduleSlot).where(CourseScheduleSlot.course_id == course.id)
        ).first()
        weekday = slot.weekday if slot else 0
        for week in range(WEEKS):
            day = START + timedelta(days=7 * week + weekday)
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
                r = rng("attendance", course.name, day, student.student_number)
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


def seed_assignments(db, school, courses, enrolled, periods):
    created = 0
    for course in courses:
        for title, due_at, period_index, allow_late in EXTRA_ASSIGNMENTS:
            get_or_create(
                db,
                Assignment,
                defaults={
                    "instructions": (
                        f"{title}: sigue la guía publicada en Recursos y entrega en PDF."
                    ),
                    "due_at": due_at,
                    "status": "published",
                    "allow_late": allow_late,
                    "grading_period_id": periods[period_index].id,
                },
                school_id=school.id,
                course_id=course.id,
                title=title,
            )
        assignments = db.scalars(
            select(Assignment).where(
                Assignment.course_id == course.id, Assignment.status == "published"
            )
        )
        for assignment in assignments:
            for student in enrolled[course.id]:
                if db.scalar(
                    select(Submission.id).where(
                        Submission.assignment_id == assignment.id,
                        Submission.student_id == student.id,
                    )
                ):
                    continue
                r = rng("delivery", course.name, assignment.title, student.student_number)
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
                )
                db.add(submission)
                db.flush()
                revision = SubmissionRevision(
                    submission_id=submission.id,
                    revision_number=1,
                    body=(
                        f"Entrega de {assignment.title.lower()}: desarrollo de la actividad"
                        " con un ejemplo y la fuente consultada."
                    ),
                    created_at=submitted_at,
                )
                db.add(revision)
                db.flush()
                submission.current_revision_id = revision.id
                created += 1
    db.flush()
    return created


def realistic_first_period_grades(db, school, courses, enrolled, periods):
    """El demo base carga las notas del primer período iguales para todos (90 % y
    80 %) y con fecha de hoy. Se ajustan al perfil de cada alumno y a la fecha en
    que se habrían registrado. Solo se tocan las notas que nadie editó a mano
    (created_at == updated_at); los valores son deterministas, así que repetir
    el script deja lo mismo."""
    period = periods[0]
    criteria = list(
        db.scalars(
            select(RubricCriterion)
            .join(Rubric, Rubric.id == RubricCriterion.rubric_id)
            .where(Rubric.grading_period_id == period.id)
        )
    )
    criterion_by_id = {c.id: c for c in criteria}
    updated = 0
    for course in courses:
        for student in enrolled[course.id]:
            low, high = PROFILES[student.student_number]["grade"]
            r = rng("grade-1", course.name, student.student_number)
            for grade in db.scalars(
                select(CriterionGrade)
                .where(
                    CriterionGrade.course_id == course.id,
                    CriterionGrade.student_id == student.id,
                    CriterionGrade.rubric_criterion_id.in_(criterion_by_id),
                    CriterionGrade.created_at == CriterionGrade.updated_at,
                )
                .order_by(CriterionGrade.rubric_criterion_id)
            ):
                ratio = Decimal(str(round(r.uniform(low, high), 2)))
                score = (criterion_by_id[grade.rubric_criterion_id].max_points * ratio).quantize(
                    Decimal("0.01")
                )
                if grade.score != score or grade.updated_at != FIRST_PERIOD_RECORDED:
                    grade.score = score
                    grade.created_at = grade.updated_at = FIRST_PERIOD_RECORDED
                    updated += 1
            for grade in db.scalars(
                select(EvaluationGrade)
                .join(Evaluation, Evaluation.id == EvaluationGrade.evaluation_id)
                .where(
                    EvaluationGrade.course_id == course.id,
                    EvaluationGrade.student_id == student.id,
                    Evaluation.grading_period_id == period.id,
                    EvaluationGrade.created_at == EvaluationGrade.updated_at,
                )
            ):
                ratio = Decimal(str(round(r.uniform(low, high), 2)))
                score = (Decimal(10) * ratio).quantize(Decimal("0.01"))
                if grade.score != score or grade.updated_at != FIRST_PERIOD_RECORDED:
                    grade.score = score
                    grade.created_at = grade.updated_at = FIRST_PERIOD_RECORDED
                    updated += 1
    db.flush()
    return updated


def seed_second_period_grades(db, school, courses, enrolled, periods, teachers):
    created = 0
    period = periods[1]
    for course in courses:
        rubric = db.scalars(
            select(Rubric).where(
                Rubric.grading_period_id == period.id,
                Rubric.subject_grade_level_id == course.subject_grade_level_id,
            )
        ).first()
        if rubric is None:
            continue
        criteria = {
            c.name: c
            for c in db.scalars(
                select(RubricCriterion).where(RubricCriterion.rubric_id == rubric.id)
            )
        }
        exam = criteria.get("Evaluación")
        evaluation = None
        if exam is not None:
            evaluation, _ = get_or_create(
                db,
                Evaluation,
                defaults={
                    "title": "Evaluación del segundo período",
                    "event_date": date(2027, 6, 4),
                    "status": "published",
                    "grading_period_id": period.id,
                    "created_by_user_id": teachers[course.id],
                },
                school_id=school.id,
                course_id=course.id,
                rubric_criterion_id=exam.id,
            )
        for student in enrolled[course.id]:
            low, high = PROFILES[student.student_number]["grade"]
            r = rng("grade", course.name, student.student_number)
            for criterion in criteria.values():
                ratio = Decimal(str(round(r.uniform(low, high), 2)))
                _, was_created = get_or_create(
                    db,
                    CriterionGrade,
                    defaults={
                        "score": (criterion.max_points * ratio).quantize(Decimal("0.01")),
                        "status": "published",
                        "recorded_by_user_id": teachers[course.id],
                        "created_at": SECOND_PERIOD_RECORDED,
                        "updated_at": SECOND_PERIOD_RECORDED,
                    },
                    school_id=school.id,
                    course_id=course.id,
                    student_id=student.id,
                    rubric_criterion_id=criterion.id,
                )
                created += was_created
            if evaluation is not None:
                ratio = Decimal(str(round(r.uniform(low, high), 2)))
                get_or_create(
                    db,
                    EvaluationGrade,
                    defaults={
                        "course_id": course.id,
                        "score": (Decimal(10) * ratio).quantize(Decimal("0.01")),
                        "status": "published",
                        "recorded_by_user_id": teachers[course.id],
                        "created_at": SECOND_PERIOD_RECORDED,
                        "updated_at": SECOND_PERIOD_RECORDED,
                    },
                    school_id=school.id,
                    evaluation_id=evaluation.id,
                    student_id=student.id,
                )
    db.flush()
    return created


def seed_activity(db, school, students, books):
    """Minutos diarios en el aula virtual (bloques de SLOT_SECONDS) en días de
    clase; una parte de las sesiones es lectura de uno de los libros del demo."""
    rows = []
    for student in students:
        low, high = PROFILES[student.student_number]["minutes"]
        for day_index in range(WEEKS * 7):
            day = START + timedelta(days=day_index)
            if day.weekday() >= 5:
                continue
            r = rng("activity", student.student_number, day)
            minutes = r.randint(low, high) if r.random() > 0.15 else 0
            if not minutes:
                continue
            start = datetime.combine(day, time(r.randint(14, 19), r.choice((0, 15, 30, 45))), TZ)
            epoch = int(start.astimezone(UTC).timestamp()) // SLOT_SECONDS * SLOT_SECONDS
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


def seed_books(db, school, students, cashier):
    books = []
    for title, author, price in BOOKS:
        book, _ = get_or_create(
            db,
            Book,
            defaults={
                "author": author,
                "price": price,
                "status": "active",
                "description": "Material de lectura complementaria del demo 2027.",
            },
            school_id=school.id,
            title=title,
        )
        books.append(book)
    for index, student in enumerate(students):
        if index % 2:
            continue
        book = books[index // 2 % len(books)]
        get_or_create(
            db,
            BookPurchase,
            defaults={
                "method": "colecturia",
                "status": "paid",
                "amount": book.price,
                "recorded_by_user_id": cashier.id,
                "paid_at": date(2027, 1, 22),
            },
            school_id=school.id,
            book_id=book.id,
            student_id=student.id,
        )
    db.flush()
    return books


def seed_payments(db, school, students, cashier):
    paid = 0
    for student in students:
        if student.student_number in UNPAID:
            continue
        plan = db.scalars(
            select(StudentPaymentPlan).where(StudentPaymentPlan.student_id == student.id)
        ).first()
        if plan is None:
            continue
        installments = [
            i
            for i in db.scalars(
                select(StudentInstallment)
                .where(StudentInstallment.student_payment_plan_id == plan.id)
                .order_by(StudentInstallment.due_date)
            )
            if i.due_date <= date(2027, 3, 31) and i.status != "paid"
        ]
        if not installments:
            continue
        total = sum((i.amount for i in installments), Decimal("0"))
        tendered = Decimal(int(total // 20 + 1) * 20)
        transaction = PaymentTransaction(
            school_id=school.id,
            method="cash",
            amount_tendered=tendered,
            amount_total=total,
            change_given=tendered - total,
            paid_at=date(2027, 2, 5),
            recorded_by_user_id=cashier.id,
        )
        db.add(transaction)
        db.flush()
        for installment in installments:
            db.add(
                Payment(
                    school_id=school.id,
                    payment_transaction_id=transaction.id,
                    student_installment_id=installment.id,
                )
            )
            installment.status = "paid"
        paid += len(installments)
    db.flush()
    return paid


def seed_conduct(db, school, students_by_number, student_courses, admin, teacher_for_student):
    conduct_service.ensure_default_catalog(db, school.id)
    membership = db.scalars(
        select(SchoolMembership).where(
            SchoolMembership.school_id == school.id, SchoolMembership.user_id == admin.id
        )
    ).one()
    current = CurrentMembership(
        membership=membership,
        school_id=school.id,
        role_codes=frozenset({"school_admin"}),
        permission_codes=frozenset(ALL_PERMISSIONS),
    )
    codes = {
        c.code: c for c in db.scalars(select(ConductCode).where(ConductCode.school_id == school.id))
    }
    measures = {
        m.name: m
        for m in db.scalars(select(ConductMeasure).where(ConductMeasure.school_id == school.id))
    }
    created = 0
    for number, code_value, occurred_on, description, measure_name, void_reason in CONDUCT:
        student = students_by_number[number]
        code = codes[code_value]
        exists = db.scalar(
            select(ConductReport.id).where(
                ConductReport.student_id == student.id,
                ConductReport.code_id == code.id,
                ConductReport.occurred_on == occurred_on,
                ConductReport.source == "manual",
            )
        )
        if exists:
            continue
        report = ConductReport(
            school_id=school.id,
            student_id=student.id,
            code_id=code.id,
            course_id=student_courses[student.id],
            occurred_on=occurred_on,
            severity=code.severity,
            code_label=f"{code.code} · {code.title}",
            description=description,
            source="manual",
            status="open",
            reported_by_user_id=teacher_for_student[student.id],
        )
        db.add(report)
        db.flush()
        conduct_service._apply_escalations(db, current, admin.id, student.id, occurred_on, None)
        if measure_name:
            report.status = "resolved"
            report.measure_id = measures[measure_name].id
            report.resolution_notes = "Medida acordada con coordinación."
            report.resolved_by_user_id = admin.id
            report.resolved_at = datetime.combine(occurred_on + timedelta(days=2), time(10), TZ)
        if void_reason:
            conduct_service._void(db, current, admin.id, report, void_reason, None)
            conduct_service._apply_escalations(db, current, admin.id, student.id, occurred_on, None)
        created += 1
    db.flush()
    return created


def seed_messages(db, school, courses_by_name):
    created = 0
    for sender_alias, recipient_alias, body in MESSAGES:
        sender, recipient = user_by_alias(db, sender_alias), user_by_alias(db, recipient_alias)
        _, was_created = get_or_create(
            db,
            DirectMessage,
            school_id=school.id,
            sender_id=sender.id,
            recipient_id=recipient.id,
            body=body,
        )
        created += was_created
    for course_name, sender_alias, body in COURSE_MESSAGES:
        course = courses_by_name.get(course_name)
        if course is None:
            continue
        sender = user_by_alias(db, sender_alias)
        _, was_created = get_or_create(
            db,
            CourseMessage,
            school_id=school.id,
            course_id=course.id,
            sender_id=sender.id,
            body=body,
        )
        created += was_created
    return created


def at(day: date, hour: int = 10, minute: int = 0) -> datetime:
    return datetime.combine(day, time(hour, minute), TZ)


def seed_online_quiz(db, school, courses, enrolled, periods, teachers):
    """Examen en línea en cada Matemática: la nota sale de las respuestas (puntos
    obtenidos / posibles * 10), igual que evaluations/service.py; la respuesta
    abierta la califica el docente salvo en el intento que queda pendiente."""
    created = 0
    for course in courses:
        if not (course.name or "").startswith("Matemática"):
            continue
        teacher = teachers[course.id]
        evaluation, _ = get_or_create(
            db,
            Evaluation,
            defaults={
                "description": (
                    "Diez minutos, un solo intento. La pregunta abierta la califica el docente."
                ),
                "event_date": QUIZ_DATE,
                "is_graded": True,
                "status": "published",
                "grading_period_id": periods[0].id,
                "created_by_user_id": teacher,
            },
            school_id=school.id,
            course_id=course.id,
            title=QUIZ_TITLE,
        )
        questions = []
        for order, (kind, prompt, points, options) in enumerate(QUIZ_QUESTIONS):
            question, _ = get_or_create(
                db,
                EvaluationQuestion,
                defaults={"kind": kind, "prompt": prompt, "points": points},
                school_id=school.id,
                evaluation_id=evaluation.id,
                sort_order=order,
            )
            opts = [
                get_or_create(
                    db,
                    EvaluationQuestionOption,
                    defaults={"label": label, "is_correct": correct},
                    school_id=school.id,
                    question_id=question.id,
                    sort_order=i,
                )[0]
                for i, (label, correct) in enumerate(options)
            ]
            questions.append((question, opts))
        total = sum((q.points for q, _ in questions), Decimal(0))

        for student in enrolled[course.id]:
            number = student.student_number
            if number in QUIZ_SPECIAL and QUIZ_SPECIAL[number] is None:
                continue
            if db.scalar(
                select(EvaluationAttempt.id).where(
                    EvaluationAttempt.evaluation_id == evaluation.id,
                    EvaluationAttempt.student_id == student.id,
                )
            ):
                continue
            state = QUIZ_SPECIAL.get(number, "graded")
            r = rng("quiz", course.name, number)
            low, high = PROFILES[number]["grade"]
            started = at(QUIZ_DATE, 9, r.randint(0, 5))
            submitted = started + timedelta(minutes=r.randint(6, 10))
            attempt = EvaluationAttempt(
                school_id=school.id,
                evaluation_id=evaluation.id,
                student_id=student.id,
                status=state,
                submitted_at=submitted if state != "in_progress" else None,
                created_at=started,
                updated_at=submitted,
            )
            db.add(attempt)
            db.flush()
            awarded = Decimal(0)
            answered = questions if state != "in_progress" else questions[:2]
            for question, opts in answered:
                correct_ids = {o.id for o in opts if o.is_correct}
                if question.kind == "short_answer":
                    text_answer = (
                        "Divido el numerador entre el denominador y multiplico por 100."
                        if r.random() < high
                        else "Se multiplica por cien."
                    )
                    points = (
                        None
                        if state != "graded"
                        else (
                            question.points * Decimal(str(round(r.uniform(low, high), 1)))
                        ).quantize(Decimal("0.01"))
                    )
                    answer = EvaluationAnswer(
                        school_id=school.id,
                        attempt_id=attempt.id,
                        question_id=question.id,
                        answer_text=text_answer,
                        points_awarded=points,
                    )
                    db.add(answer)
                else:
                    right = r.random() < (low + high) / 2
                    if right:
                        chosen = correct_ids
                    else:
                        wrong = [o.id for o in opts if not o.is_correct]
                        chosen = {r.choice(wrong)}
                    points = (
                        None
                        if state == "in_progress"
                        else (question.points if chosen == correct_ids else Decimal(0))
                    )
                    answer = EvaluationAnswer(
                        school_id=school.id,
                        attempt_id=attempt.id,
                        question_id=question.id,
                        points_awarded=points,
                    )
                    db.add(answer)
                    db.flush()
                    for option_id in chosen:
                        db.add(
                            EvaluationAnswerOption(
                                school_id=school.id, answer_id=answer.id, option_id=option_id
                            )
                        )
                db.flush()
                awarded += points or Decimal(0)
            if state == "graded":
                score = (awarded / total * 10).quantize(Decimal("0.01"))
                graded_at = at(QUIZ_DATE + timedelta(days=3), 15)
                attempt.score, attempt.graded_at, attempt.updated_at = score, graded_at, graded_at
                get_or_create(
                    db,
                    EvaluationGrade,
                    defaults={
                        "course_id": course.id,
                        "score": score,
                        "status": "published",
                        "recorded_by_user_id": teacher,
                        "created_at": graded_at,
                        "updated_at": graded_at,
                    },
                    school_id=school.id,
                    evaluation_id=evaluation.id,
                    student_id=student.id,
                )
            created += 1
    db.flush()
    return created


def seed_course_conversation(db, school, courses, enrolled, teachers):
    """Encuesta y comentarios en las publicaciones de cada curso, y comentarios
    en el enlace de consulta de sus recursos."""
    created = 0
    question, labels = POLL
    for course in courses:
        teacher = teachers[course.id]
        students = enrolled[course.id]
        post, was_created = get_or_create(
            db,
            CoursePost,
            defaults={"created_at": at(date(2027, 3, 8), 7), "updated_at": at(date(2027, 3, 8), 7)},
            school_id=school.id,
            course_id=course.id,
            author_user_id=teacher,
            body="La evaluación del período se acerca. Voten para organizar la clase de repaso.",
        )
        created += was_created
        poll, _ = get_or_create(
            db,
            CoursePostPoll,
            defaults={"question": question, "allow_multiple": False},
            school_id=school.id,
            post_id=post.id,
        )
        options = [
            get_or_create(
                db,
                CoursePostPollOption,
                defaults={"label": label},
                school_id=school.id,
                poll_id=poll.id,
                position=i,
            )[0]
            for i, label in enumerate(labels)
        ]
        option_ids = [o.id for o in options]
        for student in students:
            already = db.scalar(
                select(CoursePostPollVote.id).where(
                    CoursePostPollVote.voter_user_id == student.user_id,
                    CoursePostPollVote.poll_option_id.in_(option_ids),
                )
            )
            if already:
                continue
            r = rng("poll", course.name, student.student_number)
            choice = r.choices(options, weights=(2, 5, 3))[0]
            when = at(date(2027, 3, 8), r.randint(12, 20))
            db.add(
                CoursePostPollVote(
                    school_id=school.id,
                    poll_option_id=choice.id,
                    voter_user_id=student.user_id,
                    created_at=when,
                    updated_at=when,
                )
            )
            created += 1

        welcome = db.scalars(
            select(CoursePost).where(
                CoursePost.course_id == course.id, CoursePost.body.startswith("Bienvenida")
            )
        ).first()
        if welcome is not None:
            thread = [
                (students[i].user_id, body) for i, body in WELCOME_COMMENTS if i < len(students)
            ]
            thread.append((teacher, TEACHER_REPLY))
            for offset, (author, body) in enumerate(thread):
                when = at(START + timedelta(days=1 + offset), 16)
                _, was_created = get_or_create(
                    db,
                    CoursePostComment,
                    defaults={"created_at": when, "updated_at": when},
                    school_id=school.id,
                    post_id=welcome.id,
                    author_user_id=author,
                    body=body,
                )
                created += was_created

        link = db.scalars(
            select(ResourceLink)
            .join(ResourceSection, ResourceSection.id == ResourceLink.resource_section_id)
            .where(ResourceSection.course_id == course.id)
        ).first()
        if link is not None:
            for offset, (author, body) in enumerate(
                zip((students[0].user_id, teacher), LINK_COMMENTS, strict=True)
            ):
                when = at(date(2027, 4, 19) + timedelta(days=offset), 18)
                _, was_created = get_or_create(
                    db,
                    ResourceLinkComment,
                    defaults={"created_at": when, "updated_at": when},
                    school_id=school.id,
                    resource_link_id=link.id,
                    author_user_id=author,
                    body=body,
                )
                created += was_created
    db.flush()
    return created


def seed_resubmissions(db, school, courses):
    """Segunda versión del proyecto de unidad para parte de los alumnos que lo
    entregaron a tiempo: el docente ve el historial de revisiones."""
    created = 0
    for course in courses:
        assignment = db.scalars(
            select(Assignment).where(
                Assignment.course_id == course.id, Assignment.title == RESUBMIT_ASSIGNMENT
            )
        ).first()
        if assignment is None:
            continue
        for submission in db.scalars(
            select(Submission).where(
                Submission.assignment_id == assignment.id,
                Submission.version == 1,
                Submission.submitted_at <= assignment.due_at,
            )
        ):
            if rng("resubmit", course.name, submission.student_id).random() > 0.4:
                continue
            when = min(
                submission.submitted_at + timedelta(hours=6),
                assignment.due_at - timedelta(minutes=30),
            )
            revision = SubmissionRevision(
                submission_id=submission.id,
                revision_number=2,
                created_at=when,
                body=(
                    "Versión corregida: agregué la conclusión y ordené la bibliografía"
                    " según la guía."
                ),
            )
            db.add(revision)
            db.flush()
            submission.current_revision_id = revision.id
            submission.version = 2
            submission.submitted_at = when
            created += 1
    db.flush()
    return created


def seed_second_guardian(db, school, students_by_number):
    username, name, relationship, number, phone = SECOND_GUARDIAN
    user, _ = get_or_create(
        db,
        User,
        defaults={"display_name": name, "status": "active"},
        cognito_sub=f"local|{username}",
    )
    if (
        db.scalar(select(LocalAuthCredential.id).where(LocalAuthCredential.username == username))
        is None
    ):
        db.add(
            LocalAuthCredential(
                username=username, user_id=user.id, password_hash=hash_password("AulaDemo2027!")
            )
        )
    membership, _ = get_or_create(
        db, SchoolMembership, defaults={"status": "active"}, school_id=school.id, user_id=user.id
    )
    role = db.scalars(select(Role).where(Role.code == "guardian")).one()
    get_or_create(db, MembershipRole, membership_id=membership.id, role_id=role.id)
    profile, _ = get_or_create(
        db,
        GuardianProfile,
        defaults={"full_name": name, "phone": phone, "profession": "Técnico electricista"},
        school_id=school.id,
        user_id=user.id,
    )
    _, was_created = get_or_create(
        db,
        GuardianStudentLink,
        defaults={"valid_from": START, "relationship_label": relationship},
        school_id=school.id,
        guardian_id=profile.id,
        student_id=students_by_number[number].id,
    )
    db.flush()
    return int(was_created)


def main():
    settings = get_settings()
    if settings.app_env != "local" or not settings.local_auth_enabled:
        raise SystemExit("El demo requiere APP_ENV=local y LOCAL_AUTH_ENABLED=true.")
    from app.db.session import SessionLocal

    with SessionLocal.begin() as db:
        db.execute(text("SELECT pg_advisory_xact_lock(2027, 42702)"))
        school = db.scalars(select(School).where(School.name == SCHOOL_NAME)).first()
        if school is None:
            raise SystemExit(
                "Primero corre scripts/seed_demo_2027.py para crear el Colegio Demo 2027."
            )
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
        students = list(
            db.scalars(
                select(StudentProfile)
                .where(StudentProfile.school_id == school.id)
                .order_by(StudentProfile.student_number)
            )
        )
        students = [s for s in students if s.student_number in PROFILES]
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
        # Curso de referencia para la conducta de cada alumno: su Matemática.
        student_courses, teacher_for_student = {}, {}
        for course in courses:
            for student in enrolled[course.id]:
                if (course.name or "").startswith(
                    "Matemática"
                ) or student.id not in student_courses:
                    student_courses[student.id] = course.id
                    teacher_for_student[student.id] = teachers[course.id]

        admin = user_by_alias(db, "admin.demo27")
        cashier = user_by_alias(db, "caja.demo27")
        summary = {
            "asistencia": seed_attendance(db, school, courses, enrolled, teachers),
            "entregas": seed_assignments(db, school, courses, enrolled, periods),
            "notas_1er_periodo_ajustadas": realistic_first_period_grades(
                db, school, courses, enrolled, periods
            ),
            "notas_2do_periodo": seed_second_period_grades(
                db, school, courses, enrolled, periods, teachers
            ),
        }
        books = seed_books(db, school, students, cashier)
        summary["bloques_de_actividad"] = seed_activity(db, school, students, books)
        summary["cuotas_pagadas"] = seed_payments(db, school, students, cashier)
        summary["casos_de_conducta"] = seed_conduct(
            db,
            school,
            {s.student_number: s for s in students},
            student_courses,
            admin,
            teacher_for_student,
        )
        summary["mensajes"] = seed_messages(db, school, {c.name: c for c in courses})
        summary["intentos_de_examen_en_linea"] = seed_online_quiz(
            db, school, courses, enrolled, periods, teachers
        )
        summary["votos_y_comentarios"] = seed_course_conversation(
            db, school, courses, enrolled, teachers
        )
        summary["entregas_corregidas"] = seed_resubmissions(db, school, courses)
        summary["tutores_vinculados"] = seed_second_guardian(
            db, school, {s.student_number: s for s in students}
        )
    print("Actividad del demo 2027 lista:")
    for key, value in summary.items():
        print(f"  {key}: {value} nuevos")


if __name__ == "__main__":
    main()
