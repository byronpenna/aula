"""Colegio de admin.demo: año lectivo 2027, colegiatura y bachilleratos.

En cada colegio donde la cuenta admin.demo (correo admin@example.local, el mismo
en Cognito y en local) tiene membresía activa:
- crea el año lectivo "2027" (18/01/2027 – 12/11/2027) con sus cuatro períodos,
  si el colegio todavía no tiene un año "2027";
- crea el plan "Matrícula y mensualidades 2027": matrícula de $65 (vence el
  05/01/2027) y 11 mensualidades de $50 (de enero a noviembre, el día 10);
  total $615;
- deja los diplomados y especialidades de la matrícula con los nombres y el
  orden acordados ("Comunicaciones" pasa a "Comunicaciones, Redes Sociales y
  Contenido Audiovisual").

Es idempotente: lo que ya existe no se duplica ni se cambia de fecha. Si la cuenta
no existe en la base (otro ambiente), no hace nada. El downgrade no borra datos:
para entonces el año o el plan pueden tener secciones, alumnos o pagos.

Revision ID: 7c3f1a9e5b24
Revises: 2b7e9c4d1f60
"""

from datetime import date

import sqlalchemy as sa

from alembic import op

revision = "7c3f1a9e5b24"
down_revision = "2b7e9c4d1f60"
branch_labels = None
depends_on = None

ADMIN_EMAIL = "admin@example.local"

YEAR_LABEL = "2027"
YEAR_START = date(2027, 1, 18)
YEAR_END = date(2027, 11, 12)
PERIODS = [
    ("Primer período", YEAR_START, date(2027, 3, 26)),
    ("Segundo período", date(2027, 3, 27), date(2027, 6, 11)),
    ("Tercer período", date(2027, 6, 12), date(2027, 8, 27)),
    ("Cuarto período", date(2027, 8, 28), YEAR_END),
]

PLAN_NAME = "Matrícula y mensualidades 2027"
ENROLLMENT_FEE = (date(2027, 1, 5), 65)
MONTHLY_FEES = [(date(2027, month, 10), 50) for month in range(1, 12)]

# (código del tipo, nombre del tipo, cómo se llaman sus opciones, [(código, nombre)])
CATALOG = [
    (
        "general_diploma",
        "Bachillerato General con Diplomado",
        "Diplomado",
        [
            ("general_graphic_design", "Diseño Gráfico y Marketing Digital"),
            ("general_communications", "Comunicaciones, Redes Sociales y Contenido Audiovisual"),
            ("general_tourism", "Gestión Turística y Gastronomía"),
            ("general_software", "Desarrollo de Software"),
            ("general_power_bi", "Power BI y Análisis de Datos"),
            ("general_applied_math", "Matemáticas Aplicadas a la Ingeniería"),
            ("general_languages", "Idiomas"),
        ],
    ),
    (
        "technical",
        "Bachillerato Técnico Vocacional",
        "Especialidad",
        [
            ("technical_autotronics", "Autotrónica"),
            ("technical_health", "Salud y Bienestar Social"),
            ("technical_agroindustrial", "Procesos Agroindustriales"),
            ("technical_management", "Gestión Organizacional"),
        ],
    ),
]


def _admin_school_ids(bind) -> list:
    return [
        row[0]
        for row in bind.execute(
            sa.text(
                "SELECT DISTINCT m.school_id FROM school_memberships m "
                "JOIN users u ON u.id = m.user_id "
                "WHERE lower(u.email) = :email AND m.status = 'active'"
            ),
            dict(email=ADMIN_EMAIL),
        )
    ]


def _ensure_year(bind, school_id):
    year_id = bind.execute(
        sa.text("SELECT id FROM academic_years WHERE school_id = :s AND label = :label LIMIT 1"),
        dict(s=school_id, label=YEAR_LABEL),
    ).scalar()
    if year_id is None:
        year_id = bind.execute(
            sa.text(
                "INSERT INTO academic_years (id, school_id, label, starts_on, ends_on, status) "
                "VALUES (gen_random_uuid(), :s, :label, :start, :end, 'active') RETURNING id"
            ),
            dict(s=school_id, label=YEAR_LABEL, start=YEAR_START, end=YEAR_END),
        ).scalar_one()

    has_periods = bind.execute(
        sa.text("SELECT 1 FROM grading_periods WHERE academic_year_id = :y LIMIT 1"),
        dict(y=year_id),
    ).scalar()
    if not has_periods:
        for name, start, end in PERIODS:
            bind.execute(
                sa.text(
                    "INSERT INTO grading_periods "
                    "(id, school_id, academic_year_id, name, starts_on, ends_on, status) "
                    "VALUES (gen_random_uuid(), :s, :y, :name, :start, :end, 'active')"
                ),
                dict(s=school_id, y=year_id, name=name, start=start, end=end),
            )
    return year_id


def _ensure_plan(bind, school_id, year_id) -> None:
    exists = bind.execute(
        sa.text(
            "SELECT 1 FROM payment_plans WHERE academic_year_id = :y AND name = :name LIMIT 1"
        ),
        dict(y=year_id, name=PLAN_NAME),
    ).scalar()
    if exists:
        return
    fees = [ENROLLMENT_FEE, *MONTHLY_FEES]
    plan_id = bind.execute(
        sa.text(
            "INSERT INTO payment_plans "
            "(id, school_id, academic_year_id, name, total_amount, status) "
            "VALUES (gen_random_uuid(), :s, :y, :name, :total, 'active') RETURNING id"
        ),
        dict(s=school_id, y=year_id, name=PLAN_NAME, total=sum(amount for _, amount in fees)),
    ).scalar_one()
    for due_date, amount in fees:
        bind.execute(
            sa.text(
                "INSERT INTO payment_plan_installments "
                "(id, school_id, payment_plan_id, due_date, amount) "
                "VALUES (gen_random_uuid(), :s, :p, :due, :amount)"
            ),
            dict(s=school_id, p=plan_id, due=due_date, amount=amount),
        )


def _ensure_catalog(bind, school_id) -> None:
    for track_order, (track_code, track_name, option_label, programs) in enumerate(
        CATALOG, start=2
    ):
        track_id = bind.execute(
            sa.text("SELECT id FROM admission_tracks WHERE school_id = :s AND code = :code"),
            dict(s=school_id, code=track_code),
        ).scalar()
        if track_id is None:
            track_id = bind.execute(
                sa.text(
                    "INSERT INTO admission_tracks "
                    "(id, school_id, code, name, option_label, sort_order, active) "
                    "VALUES (gen_random_uuid(), :s, :code, :name, :label, :order, true) "
                    "RETURNING id"
                ),
                dict(
                    s=school_id,
                    code=track_code,
                    name=track_name,
                    label=option_label,
                    order=track_order * 10,
                ),
            ).scalar_one()
        for program_order, (code, name) in enumerate(programs, start=1):
            updated = bind.execute(
                sa.text(
                    "UPDATE admission_programs SET name = :name, sort_order = :order, "
                    "track_id = :t, active = true, updated_at = now() "
                    "WHERE school_id = :s AND code = :code"
                ),
                dict(s=school_id, t=track_id, code=code, name=name, order=program_order * 10),
            ).rowcount
            if not updated:
                bind.execute(
                    sa.text(
                        "INSERT INTO admission_programs "
                        "(id, school_id, track_id, code, name, sort_order, active) "
                        "VALUES (gen_random_uuid(), :s, :t, :code, :name, :order, true)"
                    ),
                    dict(s=school_id, t=track_id, code=code, name=name, order=program_order * 10),
                )


def upgrade() -> None:
    bind = op.get_bind()
    for school_id in _admin_school_ids(bind):
        year_id = _ensure_year(bind, school_id)
        _ensure_plan(bind, school_id, year_id)
        _ensure_catalog(bind, school_id)


def downgrade() -> None:
    # Sin cambios: ver el docstring.
    pass
