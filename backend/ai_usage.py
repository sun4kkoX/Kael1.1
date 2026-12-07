"""Trusted-server Supabase RPC client for KAEL AI usage metering.

The end-user access token is verified by FastAPI first. This module uses the
server-only Supabase secret solely for the restricted usage/circuit RPCs.
Never import this module into the Next.js browser bundle.
"""
from __future__ import annotations

import json
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import settings


class AIUsageError(RuntimeError):
    def __init__(
        self,
        message: str,
        *,
        code: str | None = None,
        status_code: int = 503,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.status_code = status_code


def _rpc(function_name: str, payload: dict[str, Any]) -> Any:
    if not settings.SUPABASE_URL or not settings.SUPABASE_SECRET_KEY:
        raise AIUsageError(
            "A integração segura de quota da KAEL não está configurada.",
            code="KAEL_AI_USAGE_NOT_CONFIGURED",
            status_code=503,
        )

    url = (
        settings.SUPABASE_URL.rstrip("/")
        + "/rest/v1/rpc/"
        + function_name
    )
    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    headers = {
        "apikey": settings.SUPABASE_SECRET_KEY,
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
    }

    # New Supabase secret API keys (sb_secret_...) are opaque API keys,
    # not JWTs. Sending one as Authorization: Bearer makes PostgREST try
    # to parse it as a JWT and reject it. Legacy service_role keys remain
    # JWTs and must still be sent as the Bearer role token.
    if not settings.SUPABASE_SECRET_KEY.startswith("sb_secret_"):
        headers["Authorization"] = (
            f"Bearer {settings.SUPABASE_SECRET_KEY}"
        )

    request = Request(
        url,
        data=body,
        headers=headers,
        method="POST",
    )

    try:
        with urlopen(request, timeout=8) as response:
            raw = response.read(65537)
        if len(raw) > 65536:
            raise AIUsageError(
                "A resposta do serviço de quota ultrapassou o limite permitido.",
                code="KAEL_AI_USAGE_RESPONSE_TOO_LARGE",
                status_code=503,
            )
        if not raw:
            return None
        return json.loads(raw.decode("utf-8"))

    except HTTPError as error:
        try:
            raw_error = error.read(16385)
            parsed = json.loads(raw_error.decode("utf-8")) if raw_error else {}
        except (OSError, UnicodeDecodeError, ValueError):
            parsed = {}

        message = parsed.get("message") or parsed.get("details") or "Falha na operação de quota."
        code = parsed.get("code")
        raise AIUsageError(
            str(message)[:500],
            code=str(code) if code is not None else None,
            status_code=error.code if 400 <= error.code <= 599 else 503,
        ) from error

    except AIUsageError:
        raise

    except (URLError, TimeoutError, OSError, ValueError) as error:
        raise AIUsageError(
            "Não foi possível confirmar a operação de quota no banco.",
            code="KAEL_AI_USAGE_DATABASE_UNAVAILABLE",
            status_code=503,
        ) from error


def _single_row(value: Any, operation: str) -> dict[str, Any]:
    if isinstance(value, list) and len(value) == 1 and isinstance(value[0], dict):
        return value[0]
    if isinstance(value, dict):
        return value
    raise AIUsageError(
        f"A resposta de {operation} possui formato inválido.",
        code="KAEL_AI_USAGE_RESPONSE_INVALID",
        status_code=503,
    )


def reserve_usage(
    *,
    organization_id: str,
    actor_user_id: str,
    request_id: str,
    operation_key: str,
    request_fingerprint: str,
) -> dict[str, Any]:
    result = _rpc(
        "reserve_kael_ai_usage",
        {
            "p_organization_id": organization_id,
            "p_actor_user_id": actor_user_id,
            "p_request_id": request_id,
            "p_operation_key": operation_key,
            "p_request_fingerprint": request_fingerprint,
        },
    )
    return _single_row(result, "reserve_kael_ai_usage")


def start_attempt(
    *,
    event_id: str,
    actor_user_id: str,
    provider_key: str,
    model_key: str,
) -> int:
    result = _rpc(
        "start_kael_ai_usage_attempt",
        {
            "p_event_id": event_id,
            "p_actor_user_id": actor_user_id,
            "p_provider_key": provider_key,
            "p_model_key": model_key,
        },
    )
    try:
        return int(result)
    except (TypeError, ValueError) as error:
        raise AIUsageError(
            "Não foi possível confirmar a tentativa do provedor.",
            code="KAEL_AI_ATTEMPT_RESPONSE_INVALID",
        ) from error


def finish_attempt(
    *,
    event_id: str,
    actor_user_id: str,
    attempt_number: int,
    succeeded: bool,
    failure_reason: str | None = None,
    http_status: int | None = None,
) -> str:
    result = _rpc(
        "finish_kael_ai_usage_attempt",
        {
            "p_event_id": event_id,
            "p_actor_user_id": actor_user_id,
            "p_attempt_number": attempt_number,
            "p_succeeded": succeeded,
            "p_failure_reason": failure_reason,
            "p_http_status": http_status,
        },
    )
    if isinstance(result, str):
        return result
    raise AIUsageError(
        "Não foi possível finalizar a tentativa do provedor.",
        code="KAEL_AI_ATTEMPT_RESPONSE_INVALID",
    )


def commit_usage(*, event_id: str, actor_user_id: str) -> str:
    result = _rpc(
        "commit_kael_ai_usage",
        {
            "p_event_id": event_id,
            "p_actor_user_id": actor_user_id,
        },
    )
    if result in {"committed", "refunded"}:
        return str(result)
    raise AIUsageError(
        "Não foi possível confirmar o consumo da quota.",
        code="KAEL_AI_COMMIT_RESPONSE_INVALID",
    )


def refund_usage(*, event_id: str, actor_user_id: str, reason: str) -> str:
    result = _rpc(
        "refund_kael_ai_usage",
        {
            "p_event_id": event_id,
            "p_actor_user_id": actor_user_id,
            "p_reason": reason,
        },
    )
    if result in {"refunded", "committed"}:
        return str(result)
    raise AIUsageError(
        "Não foi possível estornar a reserva de quota.",
        code="KAEL_AI_REFUND_RESPONSE_INVALID",
    )


def get_provider_circuit(provider_key: str) -> dict[str, Any]:
    result = _rpc(
        "get_kael_ai_provider_circuit",
        {"p_provider_key": provider_key},
    )
    return _single_row(result, "get_kael_ai_provider_circuit")


def record_provider_result(provider_key: str, succeeded: bool) -> dict[str, Any]:
    result = _rpc(
        "record_kael_ai_provider_result",
        {
            "p_provider_key": provider_key,
            "p_succeeded": succeeded,
        },
    )
    return _single_row(result, "record_kael_ai_provider_result")


def persist_document_version(
    *,
    organization_id: str,
    actor_user_id: str,
    document_id: str | None,
    save_request_id: str,
    title: str,
    document_kind: str,
    snapshot: dict[str, Any],
    ai_usage_event_id: str | None,
) -> dict[str, Any]:
    result = _rpc(
        "save_kael_document_version",
        {
            "p_organization_id": organization_id,
            "p_actor_user_id": actor_user_id,
            "p_document_id": document_id,
            "p_save_request_id": save_request_id,
            "p_title": title,
            "p_document_kind": document_kind,
            "p_snapshot": snapshot,
            "p_ai_usage_event_id": ai_usage_event_id,
        },
    )
    return _single_row(result, "save_kael_document_version")


def get_saved_document_version_by_ai_event(
    *,
    event_id: str,
    actor_user_id: str,
    organization_id: str,
) -> dict[str, Any] | None:
    result = _rpc(
        "get_kael_document_version_by_ai_usage_event",
        {
            "p_event_id": event_id,
            "p_actor_user_id": actor_user_id,
            "p_organization_id": organization_id,
        },
    )
    if result == [] or result is None:
        return None
    return _single_row(result, "get_kael_document_version_by_ai_usage_event")
