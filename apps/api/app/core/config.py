"""Configuración de la aplicación.

Todos los valores tienen un default seguro para desarrollo local; en dev/staging/prod
se espera que las variables reales vengan de Secrets Manager / variables de entorno de
Lambda, nunca de este archivo. Ver `.env.example` para la lista completa de variables.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

AppEnv = Literal["local", "dev", "staging", "prod"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: AppEnv = "local"
    log_level: str = "INFO"

    # Base de datos: en local se arma desde piezas sueltas (DATABASE_URL directo).
    # En cloud, la Lambda recibe DB_PROXY_ENDPOINT + DB_SECRET_ARN (no una URL
    # completa); `get_settings()` resuelve el secreto una sola vez por contenedor
    # frío y construye `database_url` a partir de ellos (ver `_resolve_cloud_database_url`).
    database_url: str = "postgresql+psycopg://aula:aula@localhost:5432/aula"
    db_proxy_endpoint: str | None = None
    db_secret_arn: str | None = None
    db_pool_size: int = 1
    db_max_overflow: int = 0
    db_statement_timeout_ms: int = 5000

    # Identidad / auth
    school_timezone: str = "America/El_Salvador"
    api_scope: str = "school-api/access"

    # Cognito (fase cloud). `cognito_user_pool_id` es distinto del *issuer* (una URL):
    # lo piden las APIs de administración (`AdminCreateUser`, sección 6/Fase 3) que
    # `cognito_issuer`/JWKS no cubren, ya que esas solo validan tokens.
    cognito_issuer: str | None = None
    cognito_client_id: str | None = None
    cognito_user_pool_id: str | None = None
    cognito_jwks_cache_seconds: int = 3600

    # Invitaciones por correo (sección 6, "próximos pasos" de docs/STATUS_FASE3.md):
    # sin `mail_from_address` configurado (el caso hoy en local y en cloud mientras
    # no se verifique una identidad en SES) `identity/mailer.py` queda inactivo y
    # `create_user` vuelve al comportamiento anterior — la contraseña se muestra en
    # el formulario y el administrador la comparte él mismo. `app_base_url` es el
    # link de login que se incluye en el cuerpo del correo.
    mail_from_address: str | None = None
    mail_from_name: str = "Aula Virtual"
    app_base_url: str = "http://localhost:5173"

    # Auth local (solo dev): adaptador de tokens firmados propios, JAMÁS en prod.
    local_auth_enabled: bool = True
    local_jwt_secret: str = "local-only-dev-secret-do-not-use-in-cloud"
    local_jwt_issuer: str = "aula-local-dev"
    local_jwt_ttl_seconds: int = 3600

    files_bucket: str = "aula-files-local"

    # Wompi (pasarela de pago, módulo "libros"): sin credenciales todavía, por eso
    # todo queda `None`/apagado por defecto. Con estos campos vacíos,
    # books/service.py::start_wompi_purchase rechaza la compra online con un
    # mensaje claro, pero la colecturía manual funciona igual sin ellos.
    paypal_client_id: str | None = None
    paypal_client_secret: str | None = None
    paypal_live: bool = False
    payment_return_origin: str | None = None
    wompi_public_key: str | None = None
    wompi_private_key: str | None = None
    wompi_integrity_secret: str | None = None
    wompi_events_key: str | None = None
    wompi_base_url: str = "https://sandbox.wompi.co/v1"
    wompi_checkout_base_url: str = "https://checkout.wompi.co/p/"
    # En cloud, igual que DB_SECRET_ARN: infra/lib/api-stack.ts crea un secreto
    # (hoy con valores vacíos/placeholder) y pasa su ARN; `get_settings()` lo
    # resuelve una sola vez por contenedor frío (`_resolve_wompi_secrets`).
    wompi_secret_arn: str | None = None

    # Google Calendar (sincronizar el calendario de un curso, sección nueva). Sin
    # credenciales, `calendar_sync/service.py::_require_google_configured` rechaza
    # conectar con un mensaje claro — mismo criterio que Wompi. `google_client_id`
    # no es sensible (viaja igual en la URL de autorización que arma el backend),
    # pero `google_client_secret` sí; en cloud ambos campos sensibles (secret +
    # llave de cifrado de tokens) se resuelven desde Secrets Manager vía
    # GOOGLE_SECRET_ARN, igual patrón que Wompi.
    google_client_id: str | None = None
    google_client_secret: str | None = None
    google_redirect_uri: str = "http://localhost:8000/oauth/google/callback"
    # Llave Fernet (32 bytes url-safe base64) para cifrar access/refresh tokens en
    # `google_calendar_connections`. Valor de desarrollo fijo para que local/tests
    # funcionen sin configurar nada; en cloud SIEMPRE viene de Secrets Manager.
    google_token_encryption_key: str = "3-ZJSyfEJFHc9NQE56-vhAxpy6f8O9O59R_ElQq10So="
    google_secret_arn: str | None = None

    # Asistente de IA de la reportería (reports/assistant.py). Sin llave, el
    # endpoint responde 503 con un mensaje claro y el resto de la reportería
    # funciona igual. En local va en ANTHROPIC_API_KEY (.env); en cloud SIEMPRE
    # viene de Secrets Manager vía ANTHROPIC_SECRET_ARN (campo `api_key`), igual
    # patrón que Wompi/Google.
    anthropic_api_key: str | None = None
    anthropic_secret_arn: str | None = None
    report_assistant_model: str = "claude-opus-5-5"
    # Lectura de fichas escaneadas (admissions/ocr.py); usa la misma llave.
    admission_ocr_model: str = "claude-opus-5-5"

    # :5173 es apps/web (Vite) en dev; :3000 es apps/public_web (Next.js) en dev,
    # cuyo área admin llama a esta API (sección 7).
    allowed_origins: list[str] = ["http://localhost:5173", "http://localhost:3000"]

    @model_validator(mode="after")
    def _guard_local_auth(self) -> Settings:
        if self.local_auth_enabled and self.app_env != "local":
            raise RuntimeError(
                "local_auth_enabled=true requiere APP_ENV=local. "
                "No se permite el adaptador de auth local fuera de desarrollo local."
            )
        if self.app_env != "local" and not self.cognito_issuer:
            raise RuntimeError(
                f"APP_ENV={self.app_env} requiere COGNITO_ISSUER configurado; "
                "no hay adaptador de auth alternativo fuera de local."
            )
        return self


def _resolve_cloud_database_url(settings: Settings) -> Settings:
    """Construye `database_url` desde Secrets Manager + RDS Proxy (sección 4).

    Se llama una sola vez por contenedor cálido (memoizado vía `get_settings`),
    no en cada request. `sslmode=require` porque el proxy exige TLS
    (`requireTLS: true` en infra/lib/data-stack.ts); no valida el certificado
    completo todavía (pendiente de endurecer con el bundle de CA de RDS).
    """
    import json

    import boto3

    client = boto3.client("secretsmanager")
    secret = json.loads(
        client.get_secret_value(SecretId=settings.db_secret_arn)["SecretString"]
    )
    username = secret["username"]
    password = secret["password"]
    dbname = secret.get("dbname", "aula")
    url = (
        f"postgresql+psycopg://{username}:{password}"
        f"@{settings.db_proxy_endpoint}:5432/{dbname}?sslmode=require"
    )
    return settings.model_copy(update={"database_url": url})


def _resolve_wompi_secrets(settings: Settings) -> Settings:
    """Resuelve las llaves sensibles de Wompi desde Secrets Manager (sección
    nueva, libros), igual patrón que `_resolve_cloud_database_url`. Con el
    secreto todavía en placeholder (sin credenciales reales), esto deja los tres
    campos en `None` y `books/service.py::start_wompi_purchase` rechaza la
    compra online con un mensaje claro — la colecturía manual no depende de
    esto."""
    import json

    import boto3

    client = boto3.client("secretsmanager")
    secret = json.loads(
        client.get_secret_value(SecretId=settings.wompi_secret_arn)["SecretString"]
    )
    return settings.model_copy(
        update={
            "wompi_private_key": secret.get("private_key") or None,
            "wompi_integrity_secret": secret.get("integrity_secret") or None,
            "wompi_events_key": secret.get("events_key") or None,
        }
    )


def _resolve_google_secrets(settings: Settings) -> Settings:
    """Resuelve `google_client_secret`/`google_token_encryption_key` desde Secrets
    Manager (sección nueva, Google Calendar), igual patrón que
    `_resolve_wompi_secrets`."""
    import json

    import boto3

    client = boto3.client("secretsmanager")
    secret = json.loads(
        client.get_secret_value(SecretId=settings.google_secret_arn)["SecretString"]
    )
    return settings.model_copy(
        update={
            "google_client_secret": secret.get("client_secret") or None,
            "google_token_encryption_key": secret.get("token_encryption_key")
            or settings.google_token_encryption_key,
        }
    )


_ANTHROPIC_SECRET_FIELDS = ("api_key", "ANTHROPIC_API_KEY", "anthropic_api_key", "apiKey", "key")


def _resolve_anthropic_secret(settings: Settings) -> Settings:
    """Resuelve la llave de la API de Anthropic (asistente de reportería y
    lectura de fichas) desde Secrets Manager, igual patrón que
    `_resolve_wompi_secrets`. Acepta `{"api_key": "..."}` (el formato previsto),
    el nombre de la variable de entorno como campo, o la llave en texto plano.
    Con el secreto en placeholder ("{}") la llave queda en None y los endpoints
    responden 503."""
    import json
    import logging

    import boto3

    client = boto3.client("secretsmanager")
    response = client.get_secret_value(SecretId=settings.anthropic_secret_arn)
    raw = (response.get("SecretString") or "").strip()
    try:
        secret = json.loads(raw)
    except ValueError:
        secret = raw
    if isinstance(secret, dict):
        key = next(
            (str(secret[f]).strip() for f in _ANTHROPIC_SECRET_FIELDS if secret.get(f)), None
        )
        if not key:
            # Solo los nombres de los campos, nunca los valores.
            logging.getLogger("aula.api.config").warning(
                "Secreto de Anthropic sin llave; campos presentes: %s", sorted(secret)
            )
    else:
        key = str(secret).strip() or None
    return settings.model_copy(update={"anthropic_api_key": key})


_ANTHROPIC_RETRY_SECONDS = 60.0
_anthropic_checked_at = 0.0
_anthropic_key: str | None = None


def anthropic_api_key(settings: Settings) -> str | None:
    """Llave de Anthropic vigente. `get_settings` se resuelve una vez por
    instancia de Lambda: si el secreto estaba vacío al arrancar y luego se carga,
    sin esto la instancia seguiría sin llave hasta reciclarse. Mientras falte,
    vuelve a leer el secreto como mucho una vez por minuto."""
    global _anthropic_checked_at, _anthropic_key
    if settings.anthropic_api_key or not settings.anthropic_secret_arn:
        return settings.anthropic_api_key
    if _anthropic_key:
        return _anthropic_key
    import time

    now = time.monotonic()
    if now - _anthropic_checked_at < _ANTHROPIC_RETRY_SECONDS:
        return None
    _anthropic_checked_at = now
    _anthropic_key = _resolve_anthropic_secret(settings).anthropic_api_key
    return _anthropic_key


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    if settings.db_secret_arn and settings.db_proxy_endpoint:
        settings = _resolve_cloud_database_url(settings)
    if settings.wompi_secret_arn:
        settings = _resolve_wompi_secrets(settings)
    if settings.google_secret_arn:
        settings = _resolve_google_secrets(settings)
    if settings.anthropic_secret_arn:
        settings = _resolve_anthropic_secret(settings)
    return settings
