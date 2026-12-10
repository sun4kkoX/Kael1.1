import hmac
import json

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from typing import Literal

import settings
from auth import require_authenticated_user, require_platform_admin
from billing_service import (
    BillingServiceError,
    create_recurring_checkout,
    process_asaas_event,
    register_asaas_webhook,
    ASAAS_WEBHOOK_EVENTS,
)

router = APIRouter(
    prefix="/api/billing",
    tags=["Cobrança e assinaturas"],
)


class CheckoutRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan_key: Literal["essential", "professional", "enterprise"]


class WebhookRegistrationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    notification_email: str | None = Field(default=None, max_length=254)


def _http_error(error: BillingServiceError) -> HTTPException:
    return HTTPException(
        status_code=error.status_code,
        detail=error.detail,
    )


@router.post("/checkout", status_code=201)
def create_checkout(
    payload: CheckoutRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return create_recurring_checkout(
            current_user["id"],
            payload.plan_key,
        )
    except BillingServiceError as error:
        raise _http_error(error) from error


async def _read_bounded_body(request: Request, limit: int = 256 * 1024) -> bytes:
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > limit:
            raise HTTPException(
                status_code=413,
                detail="Notificação ultrapassa o limite permitido.",
            )
    return bytes(body)


@router.post("/asaas/webhook")
async def receive_asaas_webhook(
    request: Request,
    asaas_access_token: str | None = Header(default=None, alias="asaas-access-token"),
):
    expected = settings.ASAAS_WEBHOOK_AUTH_TOKEN
    if not expected:
        raise HTTPException(
            status_code=503,
            detail="Autenticação do webhook Asaas não configurada.",
        )

    if (
        not isinstance(asaas_access_token, str)
        or not hmac.compare_digest(asaas_access_token, expected)
    ):
        raise HTTPException(status_code=401, detail="Notificação não autorizada.")

    raw = await _read_bounded_body(request)

    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise HTTPException(status_code=400, detail="Notificação JSON inválida.")

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Estrutura da notificação inválida.")

    try:
        result = process_asaas_event(payload)
    except BillingServiceError as error:
        raise _http_error(error) from error

    return {"received": True, "result": result}


@router.post("/webhook/register", status_code=201)
def create_asaas_webhook_registration(
    payload: WebhookRegistrationRequest,
    current_admin: dict = Depends(require_platform_admin),
):
    email = payload.notification_email or current_admin.get("email")
    try:
        result = register_asaas_webhook(email)
    except BillingServiceError as error:
        raise _http_error(error) from error

    # Never return the webhook auth token or provider payload to the browser.
    return {
        "registered": True,
        "webhook_id": result.get("id"),
        "events_configured": len(ASAAS_WEBHOOK_EVENTS),
        "delivery_order": "SEQUENTIALLY",
    }
