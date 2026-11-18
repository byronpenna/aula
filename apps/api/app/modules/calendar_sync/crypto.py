"""Cifrado de los tokens OAuth de Google guardados en `google_calendar_connections`.

`google_token_encryption_key` (ver `core/config.py`) es una llave Fernet (32 bytes
url-safe base64): en local trae un valor de desarrollo fijo; en cloud se resuelve
desde Secrets Manager (`google_secret_arn`), igual criterio que `wompi_private_key`.
Nunca se guardan `access_token`/`refresh_token` en texto plano en la DB.
"""

from __future__ import annotations

from cryptography.fernet import Fernet, InvalidToken

from app.core.errors import UnprocessableError


def encrypt_token(value: str, key: str) -> str:
    return Fernet(key.encode("utf-8")).encrypt(value.encode("utf-8")).decode("utf-8")


def decrypt_token(value: str, key: str) -> str:
    try:
        return Fernet(key.encode("utf-8")).decrypt(value.encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        # Pasa si `google_token_encryption_key` cambió (rotación) después de guardar
        # el token: no hay forma de recuperarlo, el usuario debe reconectar su cuenta.
        raise UnprocessableError(
            "No se pudo leer la conexión con Google; vuelve a conectar tu cuenta."
        ) from exc
