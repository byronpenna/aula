"""Matrícula: enlaces públicos para familias y solicitudes de matrícula.

Agrega el permiso admissions:manage y lo asigna a school_admin y coordinator.

Revision ID: 8d4e2f6a1c3b
Revises: 5c0d7c1a2b3e
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "8d4e2f6a1c3b"
down_revision = "5c0d7c1a2b3e"
branch_labels = None
depends_on = None

PERMISSIONS = {
    "admissions:manage": (
        "Registrar matrículas, generar enlaces para familias y aprobar solicitudes"
    ),
}
ROLE_PERMISSIONS = {
    "school_admin": ["admissions:manage"],
    "coordinator": ["admissions:manage"],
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
        "admission_links",
        sa.Column("id", uuid, primary_key=True),
        sa.Column("school_id", uuid, sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("token", sa.String(), nullable=False),
        sa.Column("label", sa.String(), nullable=False),
        sa.Column("school_year", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("created_by_user_id", uuid, sa.ForeignKey("users.id"), nullable=False),
        *_timestamps(),
        sa.UniqueConstraint("token", name="uq_admission_links_token"),
    )
    op.create_index("ix_admission_links_school_id", "admission_links", ["school_id"])

    op.create_table(
        "admission_applications",
        sa.Column("id", uuid, primary_key=True),
        sa.Column("school_id", uuid, sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("school_year", sa.Integer(), nullable=False),
        sa.Column("folio", sa.Integer(), nullable=False),
        sa.Column("source", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("link_id", uuid, sa.ForeignKey("admission_links.id"), nullable=True),
        sa.Column("student_first_names", sa.String(), nullable=False),
        sa.Column("student_last_names", sa.String(), nullable=False),
        sa.Column("entry_type", sa.String(), nullable=False),
        sa.Column("grade", sa.String(), nullable=False),
        sa.Column("program", sa.String(), nullable=False),
        sa.Column("guardian_name", sa.String(), nullable=False),
        sa.Column("guardian_phone", sa.String(), nullable=False),
        sa.Column("form", postgresql.JSONB(), nullable=False),
        sa.Column("school_use", postgresql.JSONB(), nullable=False),
        sa.Column("created_by_user_id", uuid, sa.ForeignKey("users.id"), nullable=True),
        sa.Column("reviewed_by_user_id", uuid, sa.ForeignKey("users.id"), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("review_notes", sa.String(), nullable=True),
        *_timestamps(),
        sa.UniqueConstraint(
            "school_id", "school_year", "folio", name="uq_admission_school_year_folio"
        ),
    )
    op.create_index(
        "ix_admission_applications_school_id", "admission_applications", ["school_id"]
    )
    op.create_index("ix_admission_applications_status", "admission_applications", ["status"])

    bind = op.get_bind()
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
    op.drop_table("admission_applications")
    op.drop_table("admission_links")
