import json
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen
from uuid import UUID
from zoneinfo import ZoneInfo

import settings


class BillingServiceError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


ASAAS_ALLOWED_BASE_URLS = {
    "https://api-sandbox.asaas.com/v3",
    "https://api.asaas.com/v3",
}

ASAAS_WEBHOOK_EVENTS = [
    "CHECKOUT_CREATED",
    "CHECKOUT_PAID",
    "CHECKOUT_CANCELED",
    "CHECKOUT_EXPIRED",
    "SUBSCRIPTION_CREATED",
    "SUBSCRIPTION_UPDATED",
    "SUBSCRIPTION_INACTIVATED",
    "SUBSCRIPTION_DELETED",
    "PAYMENT_CONFIRMED",
    "PAYMENT_OVERDUE",
    "PAYMENT_CREDIT_CARD_CAPTURE_REFUSED",
    "PAYMENT_REFUNDED",
    "PAYMENT_PARTIALLY_REFUNDED",
    "PAYMENT_CHARGEBACK_REQUESTED",
    "PAYMENT_RECEIVED_IN_CASH_UNDONE",
]


def _require_asaas_config() -> tuple[str, str]:
    api_key = settings.ASAAS_API_KEY
    base_url = settings.ASAAS_API_BASE_URL.rstrip("/")

    if not api_key:
        raise BillingServiceError(503, "A integração Asaas não está configurada.")

    if base_url not in ASAAS_ALLOWED_BASE_URLS:
        raise BillingServiceError(503, "O endereço da API Asaas não é permitido.")

    return base_url, api_key


def _require_supabase_admin_config() -> tuple[str, str]:
    base_url = settings.SUPABASE_URL.rstrip("/")
    secret = settings.SUPABASE_SECRET_KEY

    if not base_url or not secret:
        raise BillingServiceError(
            503,
            "A integração segura com o banco da KAEL não está configurada.",
        )

    return base_url, secret


def _decode_json(raw: bytes):
    if not raw:
        return None
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise BillingServiceError(502, "Um serviço externo retornou uma resposta inválida.")


def _supabase_rpc(function_name: str, payload: dict):
    base_url, secret = _require_supabase_admin_config()
    headers = {
        "apikey": secret,
        "Accept": "application/json",
        "Content-Type": "application/json",
    }

    # sb_secret_* is an API key, not a JWT. Legacy service_role keys are JWTs.
    if not secret.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {secret}"

    request = Request(
        f"{base_url}/rest/v1/rpc/{function_name}",
        data=json.dumps(payload, separators=(",", ":")).encode("utf-8"),
        headers=headers,
        method="POST",
    )

    try:
        with urlopen(request, timeout=15) as response:
            return _decode_json(response.read(256 * 1024 + 1))
    except HTTPError as error:
        raw = error.read(8192)
        message = ""
        try:
            body = json.loads(raw.decode("utf-8"))
            message = str(body.get("message", ""))[:180]
        except (ValueError, AttributeError):
            pass

        if "KAEL_PLAN_ALREADY_ACTIVE" in message:
            raise BillingServiceError(409, "Sua conta já possui um plano ativo.") from error
        if "KAEL_ASAAS_EVENT_UNMATCHED" in message:
            raise BillingServiceError(503, "Evento de pagamento ainda não associado; o Asaas poderá reenviá-lo.") from error
        raise BillingServiceError(502, "Não foi possível atualizar o registro seguro de cobrança da KAEL.") from error
    except (URLError, TimeoutError, OSError):
        raise BillingServiceError(503, "O banco da KAEL está temporariamente indisponível.")


def _asaas_request(method: str, path: str, payload: dict | None = None):
    base_url, api_key = _require_asaas_config()
    body = None
    headers = {
        "access_token": api_key,
        "Accept": "application/json",
        "User-Agent": "KAEL/1.0",
    }
    if payload is not None:
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        headers["Content-Type"] = "application/json"

    request = Request(
        f"{base_url}/{path.lstrip('/')}",
        data=body,
        headers=headers,
        method=method,
    )

    try:
        with urlopen(request, timeout=20) as response:
            raw = response.read(512 * 1024 + 1)
        if len(raw) > 512 * 1024:
            raise BillingServiceError(502, "A resposta do Asaas ultrapassou o limite permitido.")
        result = _decode_json(raw)
        if not isinstance(result, dict):
            raise BillingServiceError(502, "O Asaas retornou uma resposta inesperada.")
        return result
    except HTTPError as error:
        # Do not return provider response bodies: they may include customer data.
        if error.code in (400, 422):
            raise BillingServiceError(422, "O Asaas recusou os dados do checkout. Revise a configuração da assinatura.") from error
        if error.code in (401, 403):
            raise BillingServiceError(503, "O Asaas recusou a chave de API configurada.") from error
        raise BillingServiceError(502, "Não foi possível criar a operação no Asaas.") from error
    except (URLError, TimeoutError, OSError):
        # The request may have reached Asaas before the connection failed.
        # Keep the local session pending so a later webhook can still reconcile it.
        raise BillingServiceError(504, "A resposta do Asaas não chegou. A sessão ficou pendente para conciliação.")


def _get_plan_details(plan_key: str) -> dict:
    result = _supabase_rpc(
        "get_kael_plan_checkout_details",
        {"p_plan_key": plan_key},
    )
    if isinstance(result, list) and result:
        item = result[0]
    elif isinstance(result, dict):
        item = result
    else:
        raise BillingServiceError(404, "Plano indisponível.")
    if (
        item.get("plan_key") != plan_key
        or not isinstance(item.get("display_name"), str)
        or not isinstance(item.get("price_brl_cents"), int)
        or item["price_brl_cents"] <= 0
    ):
        raise BillingServiceError(502, "O catálogo de planos da KAEL retornou dados inválidos.")
    return item


def _public_app_url() -> str:
    value = settings.KAEL_PUBLIC_APP_URL.strip().rstrip("/")
    parsed = urlparse(value)
    if (
        parsed.scheme != "https"
        or not parsed.netloc
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise BillingServiceError(
            503,
            "Configure KAEL_PUBLIC_APP_URL com o endereço HTTPS público da KAEL.",
        )
    return value


def create_recurring_checkout(account_id: str, plan_key: str) -> dict:
    try:
        account_id = str(UUID(account_id))
    except (ValueError, TypeError, AttributeError):
        raise BillingServiceError(401, "Sessão inválida.")

    app_url = _public_app_url()
    plan = _get_plan_details(plan_key)
    session_id = _supabase_rpc(
        "create_kael_asaas_checkout_session",
        {"p_account_id": account_id, "p_plan_key": plan_key},
    )
    try:
        session_id = str(UUID(str(session_id)))
    except (ValueError, TypeError, AttributeError):
        raise BillingServiceError(502, "Não foi possível abrir a sessão de cobrança da KAEL.")

    local_now = datetime.now(ZoneInfo("America/Sao_Paulo"))
    first_charge = (local_now + timedelta(days=1)).replace(
        hour=10, minute=0, second=0, microsecond=0
    )

    payload = {
        "billingTypes": ["CREDIT_CARD"],
        "chargeTypes": ["RECURRENT"],
        "minutesToExpire": 60,
        "externalReference": session_id,
        "callback": {
            "successUrl": f"{app_url}/?billing=success",
            "cancelUrl": f"{app_url}/?billing=canceled",
            "expiredUrl": f"{app_url}/?billing=expired",
        },
        "items": [
            {
                "name": f"KAEL - {plan['display_name']}",
                "description": f"Assinatura mensal KAEL - plano {plan['display_name']}",
                "quantity": 1,
                "value": plan["price_brl_cents"] / 100,
            }
        ],
        "subscription": {
            "cycle": "MONTHLY",
            "nextDueDate": first_charge.strftime("%Y-%m-%d %H:%M:%S"),
        },
    }

    checkout = _asaas_request("POST", "/checkouts", payload)
    checkout_id = checkout.get("id")

    if not isinstance(checkout_id, str) or not checkout_id:
        raise BillingServiceError(502, "O Asaas não retornou um identificador de checkout válido.")

    checkout_link = checkout.get("link")
    if not isinstance(checkout_link, str) or not checkout_link.strip():
        encoded_id = quote(checkout_id, safe="")
        if settings.ASAAS_API_BASE_URL.rstrip("/") == "https://api-sandbox.asaas.com/v3":
            checkout_link = f"https://sandbox.asaas.com/checkoutSession/show/{encoded_id}"
        else:
            checkout_link = f"https://asaas.com/checkoutSession/show?id={encoded_id}"

    parsed_link = urlparse(checkout_link)
    if (
        parsed_link.scheme != "https"
        or not parsed_link.hostname
        or parsed_link.username
        or parsed_link.password
        or parsed_link.query and "asaas.com" not in parsed_link.hostname
        or not (
            parsed_link.hostname == "asaas.com"
            or parsed_link.hostname.endswith(".asaas.com")
        )
    ):
        raise BillingServiceError(502, "O Asaas não retornou um link de checkout válido.")

    _supabase_rpc(
        "attach_kael_asaas_checkout",
        {
            "p_session_id": session_id,
            "p_asaas_checkout_id": checkout_id,
            "p_checkout_link": checkout_link,
        },
    )

    return {
        "session_id": session_id,
        "checkout_url": checkout_link,
        "plan_key": plan_key,
        "plan_name": plan["display_name"],
        "price_brl_cents": plan["price_brl_cents"],
        "billing_type": "CREDIT_CARD",
        "cycle": "MONTHLY",
    }


def parse_asaas_event_datetime(value: object) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None

    raw = value.strip()
    parsed = None
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        for pattern in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
            try:
                parsed = datetime.strptime(raw, pattern)
                break
            except ValueError:
                continue

    if parsed is None:
        return None

    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=ZoneInfo("America/Sao_Paulo"))

    return parsed.astimezone(timezone.utc).isoformat()


def _uuid_or_none(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    try:
        return str(UUID(value))
    except (ValueError, TypeError, AttributeError):
        return None


def process_asaas_event(event: dict) -> str:
    event_id = event.get("id")
    event_type = event.get("event")
    if not isinstance(event_id, str) or not event_id or len(event_id) > 255:
        raise BillingServiceError(400, "Identificador de evento inválido.")
    if not isinstance(event_type, str) or not event_type or len(event_type) > 100:
        raise BillingServiceError(400, "Tipo de evento inválido.")

    checkout = event.get("checkout")
    subscription = event.get("subscription")
    payment = event.get("payment")
    checkout = checkout if isinstance(checkout, dict) else {}
    subscription = subscription if isinstance(subscription, dict) else {}
    payment = payment if isinstance(payment, dict) else {}

    external_reference = (
        checkout.get("externalReference")
        or subscription.get("externalReference")
        or payment.get("externalReference")
    )

    result = _supabase_rpc(
        "process_kael_asaas_webhook_event",
        {
            "p_event_id": event_id,
            "p_event_type": event_type,
            "p_external_reference": _uuid_or_none(external_reference),
            "p_checkout_id": checkout.get("id") if isinstance(checkout.get("id"), str) else None,
            "p_subscription_id": (
                subscription.get("id")
                if isinstance(subscription.get("id"), str)
                else payment.get("subscription")
                if isinstance(payment.get("subscription"), str)
                else None
            ),
            "p_subscription_status": (
                subscription.get("status")
                if isinstance(subscription.get("status"), str)
                else None
            ),
            "p_customer_id": (
                checkout.get("customer")
                if isinstance(checkout.get("customer"), str)
                else subscription.get("customer")
                if isinstance(subscription.get("customer"), str)
                else payment.get("customer")
                if isinstance(payment.get("customer"), str)
                else None
            ),
            "p_event_created_at": parse_asaas_event_datetime(event.get("dateCreated")),
        },
    )
    return str(result or "recorded")


def register_asaas_webhook(notification_email: str) -> dict:
    webhook_url = settings.ASAAS_WEBHOOK_URL.strip()
    auth_token = settings.ASAAS_WEBHOOK_AUTH_TOKEN.strip()
    parsed = urlparse(webhook_url)

    if (
        parsed.scheme != "https"
        or not parsed.netloc
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or not webhook_url.endswith("/api/billing/asaas/webhook")
    ):
        raise BillingServiceError(
            503,
            "Configure ASAAS_WEBHOOK_URL com a URL HTTPS pública terminando em /api/billing/asaas/webhook.",
        )

    if len(auth_token) < 32 or len(auth_token) > 255:
        raise BillingServiceError(
            503,
            "Configure ASAAS_WEBHOOK_AUTH_TOKEN com um token aleatório de 32 a 255 caracteres.",
        )

    if not isinstance(notification_email, str) or "@" not in notification_email:
        raise BillingServiceError(
            422,
            "A conta administradora precisa ter um e-mail válido para notificações do Asaas.",
        )

    return _asaas_request(
        "POST",
        "/webhooks",
        {
            "name": "KAEL Billing - Sandbox",
            "url": webhook_url,
            "email": notification_email,
            "enabled": True,
            "interrupted": False,
            "apiVersion": 3,
            "authToken": auth_token,
            "sendType": "SEQUENTIALLY",
            "events": ASAAS_WEBHOOK_EVENTS,
        },
    )
