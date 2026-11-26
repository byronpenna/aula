"""Configuración de cobro en línea de libros por colegio."""

from datetime import date
from decimal import Decimal
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.deps import CurrentMembership, require_permission
from app.core.errors import ForbiddenError, UnprocessableError
from app.core.permissions import BOOKS_MANAGE, BOOKS_READ
from app.db.session import get_db
from app.modules.books import repository, service
from app.modules.books.models import BookPurchase
from app.modules.identity import repository as identity
from app.modules.identity.models import School, StudentProfile
from app.modules.identity.service import record_audit_event

router = APIRouter(tags=["payment-gateways"])
Provider = Literal["wompi", "paypal"]


class Selection(BaseModel):
    provider: Provider


class Capture(BaseModel):
    order_id: str


def school(db: Session, current: CurrentMembership) -> School:
    return db.execute(select(School).where(School.id == current.school_id)).scalar_one()


def availability(settings: Settings) -> dict[str, bool]:
    return {
        "wompi": bool(
            settings.wompi_public_key
            and settings.wompi_integrity_secret
            and settings.wompi_events_key
        ),
        "paypal": bool(
            settings.paypal_client_id
            and settings.paypal_client_secret
            and settings.payment_return_origin
        ),
    }


def require_wompi(db: Session, current: CurrentMembership) -> None:
    if school(db, current).payment_provider != "wompi":
        raise UnprocessableError("El proveedor activo ha cambiado. Recarga el libro.")


@router.get("/payment-gateway")
def active_gateway(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(BOOKS_READ)),
    settings: Settings = Depends(get_settings),
):
    provider = school(db, current).payment_provider
    return {"provider": provider, "available": availability(settings)[provider]}


@router.get("/admin/payment-gateways")
def gateway_settings(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(BOOKS_MANAGE)),
    settings: Settings = Depends(get_settings),
):
    return {"provider": school(db, current).payment_provider, "configured": availability(settings)}


@router.put("/admin/payment-gateways")
def select_gateway(
    selection: Selection,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(BOOKS_MANAGE)),
    settings: Settings = Depends(get_settings),
):
    configured = availability(settings)
    if not configured[selection.provider]:
        raise UnprocessableError("Configura las credenciales del proveedor en el servidor.")
    row = school(db, current)
    if row.payment_provider != selection.provider:
        row.payment_provider = selection.provider
        record_audit_event(
            db,
            school_id=current.school_id,
            actor_id=current.membership.user_id,
            action=f"payment_gateway.select_{selection.provider}",
            target_type="school",
            target_id=str(row.id),
            request_id=request.state.request_id,
        )
        db.commit()
    return {"provider": selection.provider, "configured": configured}


def paypal(settings: Settings, method: str, path: str, request_id: str, **kwargs) -> dict:
    host = "api-m.paypal.com" if settings.paypal_live else "api-m.sandbox.paypal.com"
    with httpx.Client(base_url=f"https://{host}", timeout=8) as client:
        try:
            token = client.post(
                "/v1/oauth2/token",
                auth=(settings.paypal_client_id or "", settings.paypal_client_secret or ""),
                data={"grant_type": "client_credentials"},
            )
            token.raise_for_status()
            response = client.request(
                method,
                path,
                headers={
                    "Authorization": f"Bearer {token.json()['access_token']}",
                    "PayPal-Request-Id": request_id,
                    "Prefer": "return=representation",
                },
                **kwargs,
            )
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            raise UnprocessableError(
                "No se pudo completar la operación con PayPal. Intenta de nuevo."
            ) from exc


def student(db: Session, current: CurrentMembership):
    profile = identity.get_student_profile_by_user(
        db, current.school_id, current.membership.user_id
    )
    if profile is None:
        raise ForbiddenError("Necesitas un perfil de alumno para comprar libros.")
    return profile


@router.post("/books/{book_id}/purchases/paypal")
def start_paypal(
    book_id: UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(BOOKS_READ)),
    settings: Settings = Depends(get_settings),
):
    if school(db, current).payment_provider != "paypal" or not availability(settings)["paypal"]:
        raise UnprocessableError("PayPal no está disponible para nuevas compras.")
    book = service._require_book(db, current.school_id, book_id)
    profile = student(db, current)
    if (
        book.status != "active"
        or book.price <= 0
        or repository.get_paid_purchase(db, current.school_id, book_id, profile.id)
    ):
        raise UnprocessableError("Este libro no está disponible para tu compra.")
    return_url = f"{(settings.payment_return_origin or '').rstrip('/')}/books/{book_id}"
    origin = urlsplit(return_url)
    if origin.scheme != "https" and not (
        not settings.paypal_live and origin.hostname in {"localhost", "127.0.0.1"}
    ):
        raise UnprocessableError("Configura la URL de retorno HTTPS de PayPal.")
    purchase_id = uuid4()
    order = paypal(
        settings,
        "POST",
        "/v2/checkout/orders",
        str(purchase_id),
        json={
            "intent": "CAPTURE",
            "purchase_units": [
                {
                    "reference_id": str(purchase_id),
                    "amount": {"currency_code": "USD", "value": str(book.price)},
                }
            ],
            "payment_source": {
                "paypal": {
                    "experience_context": {
                        "return_url": f"{return_url}?paypal=return",
                        "cancel_url": return_url,
                        "user_action": "PAY_NOW",
                        "shipping_preference": "NO_SHIPPING",
                    }
                }
            },
        },
    )
    for link in order.get("links", []):
        url = urlsplit(link["href"])
        if (
            link.get("rel") in {"payer-action", "approve"}
            and url.scheme == "https"
            and url.hostname in {"www.paypal.com", "www.sandbox.paypal.com"}
            and order.get("id")
        ):
            db.add(
                BookPurchase(
                    id=purchase_id,
                    school_id=current.school_id,
                    book_id=book_id,
                    student_id=profile.id,
                    method="paypal",
                    status="pending",
                    amount=book.price,
                    external_reference=order["id"],
                )
            )
            db.commit()
            return {"checkout_url": link["href"]}
    raise UnprocessableError("PayPal no devolvió un enlace de aprobación.")


@router.post("/books/{book_id}/purchases/paypal/capture")
def capture_paypal(
    book_id: UUID,
    payload: Capture,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(BOOKS_READ)),
    settings: Settings = Depends(get_settings),
):
    profile = student(db, current)
    db.execute(select(StudentProfile.id).where(StudentProfile.id == profile.id).with_for_update())
    purchase = db.execute(
        select(BookPurchase)
        .where(
            BookPurchase.school_id == current.school_id,
            BookPurchase.book_id == book_id,
            BookPurchase.student_id == profile.id,
            BookPurchase.method == "paypal",
            BookPurchase.external_reference == payload.order_id,
        )
        .with_for_update()
    ).scalar_one_or_none()
    if purchase is None:
        raise UnprocessableError("No se encontró esta orden para el alumno.")
    if purchase.status == "paid":
        return {"paid": True}
    if repository.get_paid_purchase(db, current.school_id, book_id, profile.id):
        raise UnprocessableError("Ya tienes acceso a este libro.")
    if not availability(settings)["paypal"] or not payload.order_id.isalnum():
        raise UnprocessableError("La captura de PayPal no está disponible.")
    path = f"/v2/checkout/orders/{payload.order_id}"
    order = paypal(settings, "GET", path, str(purchase.id))
    if order.get("status") == "APPROVED":
        order = paypal(settings, "POST", f"{path}/capture", f"capture-{purchase.id}", json={})
    units = order.get("purchase_units", [])
    captures = units[0].get("payments", {}).get("captures", []) if len(units) == 1 else []
    if (
        order.get("id") != payload.order_id
        or order.get("status") != "COMPLETED"
        or len(captures) != 1
    ):
        raise UnprocessableError("PayPal todavía no ha confirmado el cobro.")
    capture = captures[0]
    amount = capture.get("amount", {})
    if (
        capture.get("status") != "COMPLETED"
        or units[0].get("reference_id") != str(purchase.id)
        or amount.get("currency_code") != "USD"
        or Decimal(amount.get("value", "0")) != purchase.amount
    ):
        raise UnprocessableError("El cobro de PayPal no coincide con la orden.")
    purchase.status = "paid"
    purchase.paid_at = date.today()
    record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=current.membership.user_id,
        action="book_purchase.paypal_paid",
        target_type="book_purchase",
        target_id=str(purchase.id),
        request_id=request.state.request_id,
    )
    db.commit()
    return {"paid": True}
