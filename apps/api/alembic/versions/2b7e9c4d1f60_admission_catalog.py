"""Matrícula: catálogo configurable de bachilleratos (tipos y opciones).

Crea admission_tracks y admission_programs, siembra en cada colegio existente los
tres tipos del formulario (General, General con Diplomado y Técnico Vocacional)
con las opciones que ya existían, y agrega `track` a las solicitudes:
- los códigos general_* (salvo general_no_diploma) pasan a general_diploma;
- technical_* pasa a technical;
- general_no_diploma pasa a general, sin opción (program NULL).
El mismo cambio se aplica dentro del JSON `form.academic` para que las fichas
viejas sigan validando.

Revision ID: 2b7e9c4d1f60
Revises: 8d4e2f6a1c3b
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "2b7e9c4d1f60"
down_revision = "8d4e2f6a1c3b"
branch_labels = None
depends_on = None

# Copia fija (no importar app/: la migración no debe cambiar si cambia el código).
CATALOG = [
    ("general", "Bachillerato General", None, []),
    (
        "general_diploma",
        "Bachillerato General con Diplomado",
        "Diplomado",
        [
            ("general_software", "Desarrollo de Software"),
            ("general_communications", "Comunicaciones"),
            ("general_graphic_design", "Diseño Gráfico y Marketing Digital"),
            ("general_applied_math", "Matemáticas Aplicadas a la Ingeniería"),
            ("general_tourism", "Gestión Turística y Gastronomía"),
            ("general_languages", "Idiomas"),
            ("general_power_bi", "Power BI y Análisis de Datos"),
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

TRACK_FOR_PROGRAM_SQL = """
    CASE
        WHEN program = 'general_no_diploma' THEN 'general'
        WHEN program LIKE 'technical\\_%' THEN 'technical'
        ELSE 'general_diploma'
    END
"""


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
        "admission_tracks",
        sa.Column("id", uuid, primary_key=True),
        sa.Column("school_id", uuid, sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("code", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("option_label", sa.String(), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        *_timestamps(),
        sa.UniqueConstraint("school_id", "code", name="uq_admission_tracks_code"),
    )
    op.create_index("ix_admission_tracks_school_id", "admission_tracks", ["school_id"])

    op.create_table(
        "admission_programs",
        sa.Column("id", uuid, primary_key=True),
        sa.Column("school_id", uuid, sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("track_id", uuid, sa.ForeignKey("admission_tracks.id"), nullable=False),
        sa.Column("code", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        *_timestamps(),
        sa.UniqueConstraint("school_id", "code", name="uq_admission_programs_code"),
    )
    op.create_index("ix_admission_programs_school_id", "admission_programs", ["school_id"])
    op.create_index("ix_admission_programs_track_id", "admission_programs", ["track_id"])

    bind = op.get_bind()
    school_ids = [row[0] for row in bind.execute(sa.text("SELECT id FROM schools"))]
    for school_id in school_ids:
        for track_order, (code, name, option_label, programs) in enumerate(CATALOG, start=1):
            track_id = bind.execute(
                sa.text(
                    "INSERT INTO admission_tracks "
                    "(id, school_id, code, name, option_label, sort_order, active) "
                    "VALUES (gen_random_uuid(), :school_id, :code, :name, :option_label, "
                    ":sort_order, true) RETURNING id"
                ),
                dict(
                    school_id=school_id,
                    code=code,
                    name=name,
                    option_label=option_label,
                    sort_order=track_order * 10,
                ),
            ).scalar_one()
            for program_order, (program_code, program_name) in enumerate(programs, start=1):
                bind.execute(
                    sa.text(
                        "INSERT INTO admission_programs "
                        "(id, school_id, track_id, code, name, sort_order, active) "
                        "VALUES (gen_random_uuid(), :school_id, :track_id, :code, :name, "
                        ":sort_order, true)"
                    ),
                    dict(
                        school_id=school_id,
                        track_id=track_id,
                        code=program_code,
                        name=program_name,
                        sort_order=program_order * 10,
                    ),
                )

    op.add_column("admission_applications", sa.Column("track", sa.String(), nullable=True))
    op.alter_column("admission_applications", "program", nullable=True)
    bind.execute(sa.text(f"UPDATE admission_applications SET track = {TRACK_FOR_PROGRAM_SQL}"))
    bind.execute(
        sa.text(
            "UPDATE admission_applications SET program = NULL "
            "WHERE program = 'general_no_diploma'"
        )
    )
    bind.execute(
        sa.text(
            "UPDATE admission_applications SET form = jsonb_set("
            "jsonb_set(form, '{academic,track}', to_jsonb(track)), "
            "'{academic,program}', COALESCE(to_jsonb(program), 'null'::jsonb))"
        )
    )
    op.alter_column("admission_applications", "track", nullable=False)


def downgrade() -> None:
    bind = op.get_bind()
    bind.execute(
        sa.text(
            "UPDATE admission_applications SET program = 'general_no_diploma' "
            "WHERE program IS NULL"
        )
    )
    bind.execute(
        sa.text(
            "UPDATE admission_applications SET form = jsonb_set("
            "form #- '{academic,track}', '{academic,program}', to_jsonb(program))"
        )
    )
    op.alter_column("admission_applications", "program", nullable=False)
    op.drop_column("admission_applications", "track")
    op.drop_table("admission_programs")
    op.drop_table("admission_tracks")
