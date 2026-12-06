from __future__ import annotations

import os
import sys
from logging.config import fileConfig
from pathlib import Path

from sqlalchemy import engine_from_config, pool

from alembic import context

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

# Importa todos los modelos para poblar Base.metadata antes de autogenerate.
from app.db.base import Base  # noqa: E402
from app.modules.academics import models as academics_models  # noqa: E402,F401
from app.modules.admissions import models as admissions_models  # noqa: E402,F401
from app.modules.attendance import models as attendance_models  # noqa: E402,F401
from app.modules.billing import models as billing_models  # noqa: E402,F401
from app.modules.books import models as books_models  # noqa: E402,F401
from app.modules.calendar_sync import models as calendar_sync_models  # noqa: E402,F401
from app.modules.conduct import models as conduct_models  # noqa: E402,F401
from app.modules.evaluations import models as evaluations_models  # noqa: E402,F401
from app.modules.files import models as files_models  # noqa: E402,F401
from app.modules.grading import models as grading_models  # noqa: E402,F401
from app.modules.identity import models as identity_models  # noqa: E402,F401
from app.modules.learning import models as learning_models  # noqa: E402,F401
from app.modules.messaging import models as messaging_models  # noqa: E402,F401
from app.modules.notifications import models as notification_models  # noqa: E402,F401
from app.modules.public_site import models as public_site_models  # noqa: E402,F401
from app.modules.student_activity import models as activity_models  # noqa: E402,F401

config = context.config

database_url = os.environ.get("DATABASE_URL")
if database_url:
    config.set_main_option("sqlalchemy.url", database_url)
elif not config.get_main_option("sqlalchemy.url"):
    from app.core.config import get_settings

    config.set_main_option("sqlalchemy.url", get_settings().database_url)

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata

# Esquemas que maneja la app: `public` (None) y los declarados en los modelos
# (p. ej. `content` para noticias). Sin `include_schemas`, autogenerate/check
# no inspecciona `content` y reporta sus tablas como faltantes.
_MANAGED_SCHEMAS = {None, *(t.schema for t in target_metadata.tables.values())}


def include_name(name, type_, parent_names):  # type: ignore[no-untyped-def]
    if type_ == "schema":
        return name in _MANAGED_SCHEMAS
    return True


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            include_schemas=True,
            include_name=include_name,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
