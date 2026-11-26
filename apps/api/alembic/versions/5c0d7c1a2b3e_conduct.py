"""Conducta: catálogo de faltas y medidas por colegio y casos por alumno.

Siembra el catálogo base (faltas leves, medias y graves más las dos faltas de
acumulación automática, y las medidas disciplinarias) en cada colegio existente,
y los permisos conduct:report / conduct:manage con su asignación a roles. Los
datos están copiados aquí a propósito (no se importan de app/modules/conduct/
catalog.py) para que esta migración no cambie si el catálogo cambia después.

Revision ID: 5c0d7c1a2b3e
Revises: 73af604e3b1a
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "5c0d7c1a2b3e"
down_revision = "73af604e3b1a"
branch_labels = None
depends_on = None

# (código, gravedad, título, descripción, clave de sistema)
CODES = [
    (
        "L-01",
        "minor",
        "Llegada tarde a clase sin justificación",
        "Ingresa al aula después de iniciada la clase sin una razón válida.",
        None,
    ),
    (
        "L-02",
        "minor",
        "No traer el material de trabajo",
        "Se presenta sin cuadernos, libros u otros materiales solicitados.",
        None,
    ),
    (
        "L-03",
        "minor",
        "Uniforme o presentación personal incompleta",
        "No porta el uniforme completo o no cumple las normas de presentación.",
        None,
    ),
    (
        "L-04",
        "minor",
        "Uso del celular sin autorización",
        "Usa el teléfono u otro dispositivo en clase sin permiso del docente.",
        None,
    ),
    (
        "L-05",
        "minor",
        "Interrumpir la clase",
        "Conversa en exceso, hace ruido o distrae a sus compañeros.",
        None,
    ),
    (
        "L-06",
        "minor",
        "Comer o beber en clase sin permiso",
        "Consume alimentos o bebidas durante la clase sin autorización.",
        None,
    ),
    (
        "L-07",
        "minor",
        "No cumplir con las tareas asignadas",
        "No presenta las actividades encomendadas en el plazo indicado.",
        None,
    ),
    (
        "L-08",
        "minor",
        "Desorden o mal uso del espacio del aula",
        "Deja basura, mueve el mobiliario sin permiso o descuida el aula.",
        None,
    ),
    (
        "L-09",
        "minor",
        "Lenguaje inapropiado",
        "Usa palabras soeces o vulgares sin dirigirlas a otra persona.",
        None,
    ),
    (
        "M-01",
        "moderate",
        "Irrespeto hacia docentes o compañeros",
        "Se dirige a otra persona con burlas, gritos o lenguaje ofensivo.",
        None,
    ),
    (
        "M-02",
        "moderate",
        "Desobediencia reiterada",
        "Se niega de forma repetida a seguir las indicaciones del docente.",
        None,
    ),
    (
        "M-03",
        "moderate",
        "Copia o plagio",
        "Copia en evaluaciones o presenta como propio el trabajo de otra persona.",
        None,
    ),
    (
        "M-04",
        "moderate",
        "Salir del aula o del colegio sin permiso",
        "Abandona el aula o las instalaciones sin autorización.",
        None,
    ),
    (
        "M-05",
        "moderate",
        "Daño menor a bienes",
        "Daña mobiliario, materiales o pertenencias ajenas sin gravedad mayor.",
        None,
    ),
    (
        "M-06",
        "moderate",
        "Uso indebido de dispositivos",
        "Toma fotos, graba o publica contenido de otras personas sin su consentimiento.",
        None,
    ),
    (
        "M-07",
        "moderate",
        "Discriminación o burla",
        "Se burla de otra persona por su origen, apariencia, creencias o condición.",
        None,
    ),
    (
        "M-08",
        "moderate",
        "Evadirse de clase",
        "Se ausenta de una clase estando dentro del colegio.",
        None,
    ),
    (
        "M-AC",
        "moderate",
        "Acumulación de tres faltas leves",
        "Generada automáticamente al acumular tres faltas leves.",
        "escalation_to_moderate",
    ),
    (
        "G-01",
        "severe",
        "Agresión física",
        "Golpea o agrede físicamente a un compañero o a personal del colegio.",
        None,
    ),
    (
        "G-02",
        "severe",
        "Acoso escolar",
        "Hostiga de forma repetida a otra persona, en el colegio o en línea.",
        None,
    ),
    (
        "G-03",
        "severe",
        "Amenazas o intimidación",
        "Amenaza o intimida a otra persona de palabra, por escrito o en línea.",
        None,
    ),
    (
        "G-04",
        "severe",
        "Alcohol, tabaco o drogas",
        "Porta, consume o distribuye alcohol, tabaco, vapeadores o drogas.",
        None,
    ),
    (
        "G-05",
        "severe",
        "Porte de armas u objetos peligrosos",
        "Ingresa al colegio con armas u objetos que ponen en riesgo a otras personas.",
        None,
    ),
    (
        "G-06",
        "severe",
        "Hurto o robo",
        "Toma pertenencias ajenas o del colegio sin autorización.",
        None,
    ),
    (
        "G-07",
        "severe",
        "Vandalismo",
        "Causa daños graves o intencionales a las instalaciones.",
        None,
    ),
    (
        "G-08",
        "severe",
        "Falsificación de documentos",
        "Falsifica firmas, notas, permisos u otros documentos.",
        None,
    ),
    (
        "G-09",
        "severe",
        "Difusión de contenido íntimo u ofensivo",
        "Comparte imágenes o mensajes que dañan la dignidad de otra persona.",
        None,
    ),
    (
        "G-10",
        "severe",
        "Conducta sexual inapropiada",
        "Realiza actos o comentarios de naturaleza sexual hacia otra persona.",
        None,
    ),
    (
        "G-AC",
        "severe",
        "Acumulación de tres faltas medias",
        "Generada automáticamente al acumular tres faltas medias.",
        "escalation_to_severe",
    ),
]

# (nombre, descripción)
MEASURES = [
    ("Llamado de atención verbal", "Conversación con el alumno sobre la falta cometida."),
    ("Amonestación escrita", "Registro escrito de la falta, firmado por el alumno."),
    ("Compromiso de conducta", "Acuerdo firmado por el alumno y su tutor."),
    ("Citación a padres o tutores", "Reunión con la familia para tratar la situación."),
    ("Trabajo formativo o reparación", "Actividad formativa o reparación del daño causado."),
    ("Remisión a orientación", "Acompañamiento del área de orientación o psicología."),
    ("Suspensión temporal", "Suspensión de clases presenciales por tiempo definido."),
    ("Remisión a dirección o consejo de disciplina", "Caso trasladado a dirección."),
]

PERMISSIONS = {
    "conduct:report": "Registrar faltas de conducta de alumnos",
    "conduct:manage": "Administrar el catálogo de conducta y resolver o anular casos",
}
ROLE_PERMISSIONS = {
    "school_admin": ["conduct:report", "conduct:manage"],
    "coordinator": ["conduct:report", "conduct:manage"],
    "teacher": ["conduct:report"],
}


def _timestamps():
    return [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def upgrade() -> None:
    uuid = postgresql.UUID(as_uuid=True)
    op.create_table(
        "conduct_codes",
        sa.Column("id", uuid, primary_key=True),
        sa.Column("school_id", uuid, sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("code", sa.String(), nullable=False),
        sa.Column("severity", sa.String(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("description", sa.String(), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("system_key", sa.String(), nullable=True),
        *_timestamps(),
        sa.UniqueConstraint("school_id", "code", name="uq_conduct_code_school_code"),
    )
    op.create_index("ix_conduct_codes_school_id", "conduct_codes", ["school_id"])
    op.create_index(
        "uq_conduct_code_school_system_key",
        "conduct_codes",
        ["school_id", "system_key"],
        unique=True,
        postgresql_where=sa.text("system_key IS NOT NULL"),
    )

    op.create_table(
        "conduct_measures",
        sa.Column("id", uuid, primary_key=True),
        sa.Column("school_id", uuid, sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("description", sa.String(), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        *_timestamps(),
        sa.UniqueConstraint("school_id", "name", name="uq_conduct_measure_school_name"),
    )
    op.create_index("ix_conduct_measures_school_id", "conduct_measures", ["school_id"])

    op.create_table(
        "conduct_reports",
        sa.Column("id", uuid, primary_key=True),
        sa.Column("school_id", uuid, sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("student_id", uuid, sa.ForeignKey("student_profiles.id"), nullable=False),
        sa.Column("code_id", uuid, sa.ForeignKey("conduct_codes.id"), nullable=False),
        sa.Column("course_id", uuid, sa.ForeignKey("courses.id"), nullable=True),
        sa.Column("occurred_on", sa.Date(), nullable=False),
        sa.Column("severity", sa.String(), nullable=False),
        sa.Column("code_label", sa.String(), nullable=False),
        sa.Column("description", sa.String(), nullable=True),
        sa.Column("source", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("reported_by_user_id", uuid, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("escalated_into_id", uuid, sa.ForeignKey("conduct_reports.id"), nullable=True),
        sa.Column("measure_id", uuid, sa.ForeignKey("conduct_measures.id"), nullable=True),
        sa.Column("resolution_notes", sa.String(), nullable=True),
        sa.Column("resolved_by_user_id", uuid, sa.ForeignKey("users.id"), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("void_reason", sa.String(), nullable=True),
        sa.Column("voided_by_user_id", uuid, sa.ForeignKey("users.id"), nullable=True),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        *_timestamps(),
    )
    op.create_index("ix_conduct_reports_school_id", "conduct_reports", ["school_id"])
    op.create_index(
        "ix_conduct_reports_school_student", "conduct_reports", ["school_id", "student_id"]
    )
    op.create_index("ix_conduct_reports_course_id", "conduct_reports", ["course_id"])
    op.create_index(
        "ix_conduct_reports_escalated_into_id", "conduct_reports", ["escalated_into_id"]
    )

    bind = op.get_bind()
    insert_code = sa.text(
        "INSERT INTO conduct_codes (id, school_id, code, severity, title, description, "
        "sort_order, status, system_key) SELECT gen_random_uuid(), s.id, :code, :severity, "
        ":title, :description, :sort_order, 'active', :system_key FROM schools s"
    )
    for order, (code, severity, title, description, key) in enumerate(CODES):
        bind.execute(
            insert_code,
            dict(
                code=code,
                severity=severity,
                title=title,
                description=description,
                sort_order=order * 10,
                system_key=key,
            ),
        )
    insert_measure = sa.text(
        "INSERT INTO conduct_measures (id, school_id, name, description, sort_order, status) "
        "SELECT gen_random_uuid(), s.id, :name, :description, :sort_order, 'active' FROM schools s"
    )
    for order, (name, description) in enumerate(MEASURES):
        bind.execute(
            insert_measure, dict(name=name, description=description, sort_order=order * 10)
        )

    for code, description in PERMISSIONS.items():
        bind.execute(
            sa.text(
                "INSERT INTO permissions (id, code, description) "
                "SELECT gen_random_uuid(), CAST(:code AS VARCHAR), :description "
                "WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE code = CAST(:code AS VARCHAR))"
            ),
            dict(code=code, description=description),
        )
    for role, codes in ROLE_PERMISSIONS.items():
        for code in codes:
            bind.execute(
                sa.text(
                    "INSERT INTO role_permissions (id, role_id, permission_id) "
                    "SELECT gen_random_uuid(), r.id, p.id FROM roles r, permissions p "
                    "WHERE r.code = :role AND p.code = :code AND NOT EXISTS ("
                    "SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id "
                    "AND rp.permission_id = p.id)"
                ),
                dict(role=role, code=code),
            )


def downgrade() -> None:
    bind = op.get_bind()
    codes = list(PERMISSIONS)
    bind.execute(
        sa.text(
            "DELETE FROM role_permissions WHERE permission_id IN "
            "(SELECT id FROM permissions WHERE code = ANY(:codes))"
        ),
        dict(codes=codes),
    )
    bind.execute(sa.text("DELETE FROM permissions WHERE code = ANY(:codes)"), dict(codes=codes))
    op.drop_table("conduct_reports")
    op.drop_table("conduct_measures")
    op.drop_table("conduct_codes")
