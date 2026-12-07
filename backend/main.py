from hashlib import sha256
from logging import getLogger
import json
import random
import time
from uuid import UUID
from typing import Any, Literal

from fastapi import Depends, FastAPI, HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, ValidationError, field_validator

import settings
from document_store import manage_document_folder
from ai_usage import (
    AIUsageError,
    finish_attempt,
    get_provider_circuit,
    record_provider_result,
    refund_usage,
    reserve_usage,
    start_attempt,
    persist_document_version,
    get_saved_document_version_by_ai_event,
)
from auth import require_authenticated_user, require_platform_admin
from gemini_service import (
    GroundingRejectedError,
    InvalidProviderOutputError,
    SpreadsheetPlan,
    create_spreadsheet_plan,
)
from routes.spreadsheets import router as spreadsheets_router
from routes.pdfs import router as pdfs_router

logger = getLogger("kael.api")

app = FastAPI(
    title="KAEL API",
    description="Backend inteligente da plataforma KAEL",
    version="0.1.0",
)

app.include_router(spreadsheets_router)
app.include_router(pdfs_router)


app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_origin_regex=r"https://[a-zA-Z0-9-]+-3000\.app\.github\.dev",
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "Authorization"],
)


MAX_UPLOAD_REQUEST_BYTES = 10 * 1024 * 1024 + 64 * 1024
MAX_PLAN_REQUEST_BYTES = 32 * 1024
MAX_DOCUMENT_SAVE_REQUEST_BYTES = 5 * 1024 * 1024 + 64 * 1024
MAX_DOCUMENT_FOLDER_REQUEST_BYTES = 16 * 1024


class RequestBodyLimitMiddleware:
    """Bound upload and AI-plan request bytes before multipart/JSON parsing."""

    def __init__(self, app: ASGIApp):
        self.app = app
        self.limits = {
            "/api/spreadsheets/import": MAX_UPLOAD_REQUEST_BYTES,
            "/api/spreadsheets/analyze": MAX_UPLOAD_REQUEST_BYTES,
            "/api/pdfs/read": MAX_UPLOAD_REQUEST_BYTES,
            "/api/pdfs/analyze": MAX_UPLOAD_REQUEST_BYTES,
            "/api/spreadsheets/plan": MAX_PLAN_REQUEST_BYTES,
            "/api/documents/save-version": MAX_DOCUMENT_SAVE_REQUEST_BYTES,
            "/api/documents/folders": MAX_DOCUMENT_FOLDER_REQUEST_BYTES,
        }

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope.get("method") != "POST":
            await self.app(scope, receive, send)
            return

        limit = self.limits.get(scope.get("path", ""))
        if limit is None:
            await self.app(scope, receive, send)
            return

        headers = {
            key.lower(): value
            for key, value in scope.get("headers", [])
        }
        raw_length = headers.get(b"content-length")
        if raw_length is not None:
            try:
                declared_length = int(raw_length)
            except (TypeError, ValueError):
                await self._reject(send, 400, "Tamanho da solicitação inválido.")
                return

            if declared_length < 0:
                await self._reject(send, 400, "Tamanho da solicitação inválido.")
                return
            if declared_length > limit:
                await self._reject(send, 413, "A solicitação ultrapassa o limite permitido.")
                return

        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            if message["type"] != "http.request":
                continue

            body.extend(message.get("body", b""))
            if len(body) > limit:
                await self._reject(send, 413, "A solicitação ultrapassa o limite permitido.")
                return
            if not message.get("more_body", False):
                break

        body_bytes = bytes(body)
        delivered = False

        async def replay_receive() -> Message:
            nonlocal delivered
            if not delivered:
                delivered = True
                return {
                    "type": "http.request",
                    "body": body_bytes,
                    "more_body": False,
                }
            return {"type": "http.disconnect"}

        await self.app(scope, replay_receive, send)

    @staticmethod
    async def _reject(send: Send, status: int, detail: str) -> None:
        body = json.dumps({"detail": detail}).encode("utf-8")
        await send({
            "type": "http.response.start",
            "status": status,
            "headers": [
                (b"content-type", b"application/json; charset=utf-8"),
                (b"cache-control", b"no-store"),
                (b"content-length", str(len(body)).encode("ascii")),
            ],
        })
        await send({"type": "http.response.body", "body": body})


app.add_middleware(RequestBodyLimitMiddleware)


class PlanResponse(SpreadsheetPlan):
    organization_id: UUID | None = None
    document_id: UUID | None = None
    version_id: UUID | None = None
    version_number: int | None = None


class SaveDocumentVersionRequest(BaseModel):
    organization_id: UUID
    save_request_id: UUID
    document_id: UUID | None = None
    title: str = Field(min_length=1, max_length=120)
    document_kind: Literal["spreadsheet", "pdf", "presentation"]
    snapshot: dict[str, Any]
    ai_usage_event_id: UUID | None = None

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("O título não pode estar vazio.")
        return value

    @field_validator("snapshot")
    @classmethod
    def validate_snapshot_size(cls, value: dict[str, Any]) -> dict[str, Any]:
        try:
            encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        except (TypeError, ValueError) as error:
            raise ValueError("O conteúdo do documento é inválido.") from error
        if len(encoded) > 5_000_000:
            raise ValueError("O documento ultrapassa o limite de 5 MB.")
        return value


class DocumentFolderRequest(BaseModel):
    action: Literal["create", "rename", "delete", "move"]
    organization_id: UUID
    folder_id: UUID | None = None
    document_id: UUID | None = None
    name: str | None = Field(default=None, max_length=64)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value or len(value) > 64 or "/" in value or "\\" in value:
            raise ValueError("O nome da pasta deve ter entre 1 e 64 caracteres e não conter barras.")
        return value


class PlanRequest(BaseModel):
    organization_id: UUID
    request_id: UUID
    instruction: str = Field(min_length=1, max_length=5000)

    @field_validator("instruction")
    @classmethod
    def validate_instruction(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("A instrução não pode estar vazia.")
        return value


@app.get("/health")
@app.get("/health/live")
def health():
    """Liveness probe: confirms the ASGI process is responsive, not its dependencies."""
    return {
        "status": "ok",
        "service": "KAEL Backend",
        "version": "0.1.0",
    }


@app.get("/health/ready")
def readiness():
    """Readiness probe for configuration and the server-only usage-ledger RPC."""
    checks = {
        "supabase_auth_config": "configured" if (
            settings.SUPABASE_URL and settings.SUPABASE_PUBLISHABLE_KEY
        ) else "missing_configuration",
        "supabase_usage_ledger": "not_checked",
        "gemini_config": "configured" if (
            settings.GEMINI_API_KEY and settings.GEMINI_MODEL
        ) else "missing_configuration",
    }

    if (
        checks["supabase_auth_config"] == "configured"
        and settings.SUPABASE_SECRET_KEY
    ):
        try:
            circuit = get_provider_circuit("google_gemini")
            checks["supabase_usage_ledger"] = (
                "ready" if circuit.get("enabled", False)
                else "provider_disabled"
            )
            if circuit.get("is_open"):
                # A temporarily open breaker is a degraded provider state,
                # not a dead API process; the AI route returns a controlled 503.
                checks["gemini_circuit"] = "open"
            else:
                checks["gemini_circuit"] = "closed"
        except AIUsageError:
            logger.exception("Readiness check could not reach the AI usage ledger.")
            checks["supabase_usage_ledger"] = "unavailable"
    else:
        checks["supabase_usage_ledger"] = "missing_configuration"

    ready = (
        checks["supabase_auth_config"] == "configured"
        and checks["supabase_usage_ledger"] == "ready"
        and checks["gemini_config"] == "configured"
    )
    if not ready:
        raise HTTPException(
            status_code=503,
            detail={"status": "not_ready", "checks": checks},
        )

    return {"status": "ready", "checks": checks}


@app.get("/api/admin/verify")
def verify_platform_admin(
    current_admin: dict = Depends(require_platform_admin),
):
    return {"is_platform_admin": True}


def _usage_http_error(error: AIUsageError) -> HTTPException:
    message = str(error)
    if "KAEL_ACTIVE_PLAN_REQUIRED" in message:
        return HTTPException(
            status_code=402,
            detail={"code": "ACTIVE_PLAN_REQUIRED", "message": "A conta não possui uma assinatura ativa."},
        )
    if "KAEL_AI_QUOTA_REACHED" in message:
        return HTTPException(
            status_code=429,
            detail={"code": "AI_QUOTA_REACHED", "message": "O limite de operações de IA do ciclo foi atingido."},
        )
    if "KAEL_AI_ORGANIZATION_ACCESS_DENIED" in message or "KAEL_AI_USAGE_ACTOR_INVALID" in message:
        return HTTPException(
            status_code=403,
            detail={"code": "ORGANIZATION_ACCESS_DENIED", "message": "O usuário não possui acesso ativo a esta organização."},
        )
    if "KAEL_AI_IDEMPOTENCY_CONFLICT" in message:
        return HTTPException(
            status_code=409,
            detail={"code": "IDEMPOTENCY_CONFLICT", "message": "O request_id já foi usado com dados diferentes."},
        )
    return HTTPException(
        status_code=503,
        detail={"code": error.code or "AI_USAGE_UNAVAILABLE", "message": "O controle seguro de quota está temporariamente indisponível."},
    )


def _provider_failure(error: Exception) -> tuple[str, bool, int | None]:
    status = getattr(error, "code", None)
    if not isinstance(status, int):
        status = getattr(error, "status_code", None)
    if not isinstance(status, int):
        status = None

    class_name = type(error).__name__.lower()
    if status == 408 or "timeout" in class_name:
        return "provider_timeout", True, status
    if status == 429:
        return "provider_rate_limited", True, status
    if status in {500, 502, 503, 504, 529}:
        return "provider_error", True, status
    if isinstance(error, (TimeoutError, ConnectionError, OSError)):
        return "provider_timeout", True, status
    return "provider_error", False, status


@app.post("/api/spreadsheets/plan", response_model=PlanResponse)
def plan_spreadsheet(
    payload: PlanRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    if not settings.GEMINI_API_KEY or not settings.GEMINI_MODEL:
        raise HTTPException(
            status_code=503,
            detail="Integração Gemini ainda não configurada.",
        )

    if not settings.SUPABASE_SECRET_KEY:
        raise HTTPException(
            status_code=503,
            detail="O serviço seguro de quota da KAEL não está configurado.",
        )

    actor_user_id = current_user["id"]
    organization_id = str(payload.organization_id)
    request_id = str(payload.request_id)
    provider_key = "google_gemini"
    operation_key = "spreadsheet_plan"

    canonical_request = json.dumps(
        {
            "organization_id": organization_id,
            "operation_key": operation_key,
            "instruction": payload.instruction,
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    request_fingerprint = sha256(canonical_request).hexdigest()

    # Check the persistent breaker before taking a quota reservation.
    try:
        circuit = get_provider_circuit(provider_key)
    except AIUsageError as error:
        raise _usage_http_error(error) from error

    if not circuit.get("enabled", False):
        raise HTTPException(
            status_code=503,
            detail={"code": "AI_PROVIDER_DISABLED", "message": "O provedor de IA está desativado."},
        )
    if circuit.get("is_open"):
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AI_PROVIDER_CIRCUIT_OPEN",
                "message": "O provedor está temporariamente pausado após falhas consecutivas.",
                "retry_after": circuit.get("open_until"),
            },
        )

    # The reservation is committed to the account's purchase-anchored cycle
    # before any request is sent to Gemini.
    try:
        reservation = reserve_usage(
            organization_id=organization_id,
            actor_user_id=actor_user_id,
            request_id=request_id,
            operation_key=operation_key,
            request_fingerprint=request_fingerprint,
        )
    except AIUsageError as error:
        raise _usage_http_error(error) from error

    event_id = str(reservation["event_id"])

    if not reservation.get("is_new"):
        if reservation.get("usage_status") == "committed":
            try:
                saved = get_saved_document_version_by_ai_event(
                    event_id=event_id,
                    actor_user_id=actor_user_id,
                    organization_id=organization_id,
                )
                if saved:
                    saved_plan = SpreadsheetPlan.model_validate(saved["snapshot"])
                    return PlanResponse(
                        **saved_plan.model_dump(),
                        organization_id=UUID(organization_id),
                        document_id=UUID(str(saved["document_id"])),
                        version_id=UUID(str(saved["version_id"])),
                        version_number=int(saved["version_number"]),
                    )
            except (AIUsageError, ValidationError, KeyError, TypeError, ValueError):
                logger.exception("Falha ao recuperar a versão persistida de uma solicitação repetida.")

        raise HTTPException(
            status_code=409,
            detail={
                "code": "AI_REQUEST_ALREADY_SEEN",
                "message": "Este request_id já foi reservado ou finalizado. Nenhuma nova chamada ao provedor foi feita.",
                "request_id": request_id,
                "usage_status": reservation.get("usage_status"),
                "reservation_refunded": reservation.get("usage_status") == "refunded",
            },
        )

    max_attempts = min(max(int(circuit.get("max_attempts", 2)), 1), 2)

    for attempt_index in range(max_attempts):
        # Recheck before every provider attempt; another request may have
        # opened the circuit while this request was waiting.
        try:
            circuit = get_provider_circuit(provider_key)
            if circuit.get("is_open"):
                refund_usage(
                    event_id=event_id,
                    actor_user_id=actor_user_id,
                    reason="provider_circuit_open",
                )
                raise HTTPException(
                    status_code=503,
                    detail={
                        "code": "AI_PROVIDER_CIRCUIT_OPEN",
                        "message": "O provedor foi pausado após falhas consecutivas.",
                        "retry_after": circuit.get("open_until"),
                        "reservation_refunded": True,
                    },
                )

            attempt_number = start_attempt(
                event_id=event_id,
                actor_user_id=actor_user_id,
                provider_key=provider_key,
                model_key=settings.GEMINI_MODEL,
            )
        except HTTPException:
            raise
        except AIUsageError as error:
            refunded = False
            try:
                refund_usage(
                    event_id=event_id,
                    actor_user_id=actor_user_id,
                    reason="internal_error",
                )
                refunded = True
            except AIUsageError:
                logger.exception("Falha ao estornar reserva após erro ao iniciar tentativa.")

            if refunded:
                raise HTTPException(
                    status_code=503,
                    detail={
                        "code": error.code or "AI_USAGE_UNAVAILABLE",
                        "message": "A operação foi interrompida antes do provedor e a reserva foi estornada.",
                        "reservation_refunded": True,
                    },
                ) from error
            raise _usage_http_error(error) from error

        try:
            plan = create_spreadsheet_plan(payload.instruction)

        except GroundingRejectedError as error:
            try:
                finish_attempt(
                    event_id=event_id,
                    actor_user_id=actor_user_id,
                    attempt_number=attempt_number,
                    succeeded=False,
                    failure_reason="grounding_rejected",
                )
                refund_usage(
                    event_id=event_id,
                    actor_user_id=actor_user_id,
                    reason="grounding_rejected",
                )
            except AIUsageError:
                logger.exception("Falha ao finalizar grounding rejection no ledger.")
                raise HTTPException(
                    status_code=503,
                    detail="Não foi possível finalizar a auditoria da operação de IA.",
                )

            # The provider returned a parseable response; grounding is a
            # business validation result, not a provider availability failure.
            try:
                record_provider_result(provider_key, True)
            except AIUsageError:
                logger.exception("Falha ao atualizar a telemetria do provedor após grounding rejection.")
            return PlanResponse(**error.safe_plan.model_dump(), organization_id=UUID(organization_id))

        except (ValidationError, InvalidProviderOutputError) as error:
            logger.warning("Saída do Gemini não passou pela validação de schema: %s", error.__class__.__name__)
            try:
                finish_attempt(
                    event_id=event_id,
                    actor_user_id=actor_user_id,
                    attempt_number=attempt_number,
                    succeeded=False,
                    failure_reason="invalid_output",
                )
                refund_usage(
                    event_id=event_id,
                    actor_user_id=actor_user_id,
                    reason="invalid_output",
                )
            except AIUsageError:
                logger.exception("Falha ao estornar saída inválida do Gemini.")
                raise HTTPException(
                    status_code=503,
                    detail="Não foi possível finalizar a auditoria da operação de IA.",
                )

            # Invalid structured output is a provider quality failure. It is
            # not retried automatically, but it contributes to the breaker.
            try:
                record_provider_result(provider_key, False)
            except AIUsageError:
                logger.exception("Falha ao atualizar a telemetria após saída inválida do Gemini.")
            raise HTTPException(
                status_code=502,
                detail={
                    "code": "AI_INVALID_OUTPUT",
                    "message": "O provedor retornou uma estrutura inválida. A operação foi estornada.",
                    "reservation_refunded": True,
                },
            ) from error

        except Exception as error:
            failure_reason, retryable, provider_status = _provider_failure(error)
            try:
                finish_attempt(
                    event_id=event_id,
                    actor_user_id=actor_user_id,
                    attempt_number=attempt_number,
                    succeeded=False,
                    failure_reason=failure_reason,
                    http_status=provider_status,
                )
                circuit_after_failure = record_provider_result(provider_key, False)
            except AIUsageError as usage_error:
                logger.exception("Falha ao registrar a falha do provedor.")
                try:
                    refund_usage(
                        event_id=event_id,
                        actor_user_id=actor_user_id,
                        reason="internal_error",
                    )
                except AIUsageError:
                    logger.exception("Falha ao estornar reserva após falha de auditoria.")
                raise HTTPException(
                    status_code=503,
                    detail="Não foi possível registrar a falha do provedor com segurança.",
                ) from usage_error

            circuit_is_open = bool(circuit_after_failure.get("is_open"))
            if retryable and attempt_index + 1 < max_attempts and not circuit_is_open:
                base_delay = 0.5 * (2 ** attempt_index)
                time.sleep(random.uniform(base_delay, base_delay * 2))
                continue

            final_reason = "provider_circuit_open" if circuit_is_open else failure_reason
            try:
                refund_usage(
                    event_id=event_id,
                    actor_user_id=actor_user_id,
                    reason=final_reason,
                )
            except AIUsageError as usage_error:
                logger.exception("Falha ao estornar reserva após erro do provedor.")
                raise HTTPException(
                    status_code=503,
                    detail="A operação falhou e o estorno está aguardando a limpeza automática.",
                ) from usage_error

            raise HTTPException(
                status_code=503,
                detail={
                    "code": "AI_PROVIDER_UNAVAILABLE",
                    "message": "O provedor de IA não concluiu a operação. A reserva foi estornada.",
                    "request_id": request_id,
                    "reservation_refunded": True,
                },
            ) from error

        # The provider response is audited now, but quota is not committed
        # until save_kael_document_version persists the generated first version.
        try:
            finish_attempt(
                event_id=event_id,
                actor_user_id=actor_user_id,
                attempt_number=attempt_number,
                succeeded=True,
                http_status=200,
            )
        except AIUsageError as error:
            logger.exception("Falha ao finalizar a tentativa do provedor.")
            raise HTTPException(
                status_code=503,
                detail="Não foi possível finalizar a auditoria da operação de IA.",
            ) from error

        try:
            record_provider_result(provider_key, True)
        except AIUsageError:
            logger.exception("Falha ao atualizar a telemetria do provedor.")

        if plan.status == "needs_clarification":
            try:
                refund_usage(
                    event_id=event_id,
                    actor_user_id=actor_user_id,
                    reason="needs_clarification",
                )
            except AIUsageError as error:
                logger.exception("Falha ao estornar operação que requer esclarecimentos.")
                raise HTTPException(
                    status_code=503,
                    detail="Não foi possível finalizar a operação sem cobrança.",
                ) from error
            return PlanResponse(**plan.model_dump(), organization_id=UUID(organization_id))

        try:
            saved = persist_document_version(
                organization_id=organization_id,
                actor_user_id=actor_user_id,
                document_id=None,
                save_request_id=request_id,
                title=plan.title,
                document_kind="spreadsheet",
                snapshot=plan.model_dump(mode="json"),
                ai_usage_event_id=event_id,
            )
        except AIUsageError as error:
            logger.exception("Falha ao persistir a versão inicial gerada pela IA.")
            refunded = False
            try:
                refunded = refund_usage(
                    event_id=event_id,
                    actor_user_id=actor_user_id,
                    reason="internal_error",
                ) == "refunded"
            except AIUsageError:
                # A transaction may have committed even if the network response
                # was lost. A later retry safely replays the immutable version.
                logger.exception("Não foi possível confirmar o estorno após falha de persistência.")
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "DOCUMENT_PERSISTENCE_FAILED",
                    "message": "A KAEL não conseguiu confirmar o salvamento da primeira versão.",
                    "reservation_refunded": refunded,
                },
            ) from error

        return PlanResponse(
            **plan.model_dump(),
            organization_id=UUID(organization_id),
            document_id=UUID(str(saved["document_id"])),
            version_id=UUID(str(saved["version_id"])),
            version_number=int(saved["version_number"]),
        )

    # Defensive guard; max_attempts is constrained to a value between 1 and 2.
    raise HTTPException(
        status_code=503,
        detail="O provedor não concluiu a operação.",
    )


def _document_save_http_error(error: AIUsageError) -> HTTPException:
    message = str(error)
    if "KAEL_DOCUMENT_ORGANIZATION_ACCESS_DENIED" in message or "KAEL_DOCUMENT_ACTOR_INVALID" in message or "KAEL_AI_USAGE_EVENT_ACCESS_DENIED" in message:
        return HTTPException(
            status_code=403,
            detail={"code": "DOCUMENT_ACCESS_DENIED", "message": "Você não possui acesso ativo a este documento."},
        )
    if "KAEL_DOCUMENT_NOT_FOUND" in message:
        return HTTPException(
            status_code=404,
            detail={"code": "DOCUMENT_NOT_FOUND", "message": "O documento solicitado não existe nesta organização."},
        )
    if "KAEL_DOCUMENT_IDEMPOTENCY_CONFLICT" in message:
        return HTTPException(
            status_code=409,
            detail={"code": "DOCUMENT_SAVE_CONFLICT", "message": "Este identificador de salvamento já foi usado com outro conteúdo."},
        )
    if "KAEL_AI_USAGE_RESERVATION_NOT_ACTIVE" in message:
        return HTTPException(
            status_code=409,
            detail={"code": "AI_RESERVATION_EXPIRED", "message": "A reserva de IA expirou. Gere uma nova prévia antes de salvar."},
        )
    if "KAEL_AI_SUCCESSFUL_ATTEMPT_REQUIRED" in message:
        return HTTPException(
            status_code=409,
            detail={"code": "AI_PLAN_NOT_COMPLETED", "message": "A operação de IA ainda não foi concluída com sucesso."},
        )
    if "KAEL_DOCUMENT_INPUT_INVALID" in message:
        return HTTPException(
            status_code=422,
            detail={"code": "DOCUMENT_INPUT_INVALID", "message": "Os dados do documento são inválidos."},
        )
    return HTTPException(
        status_code=503,
        detail={"code": error.code or "DOCUMENT_SAVE_UNAVAILABLE", "message": "Não foi possível salvar o documento com segurança."},
    )


@app.post("/api/documents/save-version")
def save_document_version_endpoint(
    payload: SaveDocumentVersionRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    if not settings.SUPABASE_SECRET_KEY:
        raise HTTPException(
            status_code=503,
            detail="O serviço seguro de documentos da KAEL não está configurado.",
        )

    try:
        saved = persist_document_version(
            organization_id=str(payload.organization_id),
            actor_user_id=current_user["id"],
            document_id=str(payload.document_id) if payload.document_id else None,
            save_request_id=str(payload.save_request_id),
            title=payload.title,
            document_kind=payload.document_kind,
            snapshot=payload.snapshot,
            ai_usage_event_id=(
                str(payload.ai_usage_event_id)
                if payload.ai_usage_event_id
                else None
            ),
        )
    except AIUsageError as error:
        raise _document_save_http_error(error) from error

    return {
        "document_id": str(saved["document_id"]),
        "version_id": str(saved["version_id"]),
        "version_number": int(saved["version_number"]),
        "is_idempotent": bool(saved["is_idempotent"]),
        "ai_usage_status": str(saved["ai_usage_status"]),
    }


def _document_folder_http_error(error: AIUsageError) -> HTTPException:
    message = str(error)
    if (
        "KAEL_DOCUMENT_ORGANIZATION_ACCESS_DENIED" in message
        or "KAEL_DOCUMENT_ACTOR_INVALID" in message
        or "KAEL_DOCUMENT_FOLDER_ORGANIZATION_MISMATCH" in message
    ):
        return HTTPException(
            status_code=403,
            detail={"code": "DOCUMENT_FOLDER_ACCESS_DENIED", "message": "Você não possui acesso a esta organização ou pasta."},
        )
    if "KAEL_DOCUMENT_FOLDER_NOT_FOUND" in message or "KAEL_DOCUMENT_NOT_FOUND" in message:
        return HTTPException(
            status_code=404,
            detail={"code": "DOCUMENT_OR_FOLDER_NOT_FOUND", "message": "O documento ou a pasta não foi encontrado."},
        )
    if "KAEL_DOCUMENT_FOLDER_INPUT_INVALID" in message:
        return HTTPException(
            status_code=422,
            detail={"code": "DOCUMENT_FOLDER_INPUT_INVALID", "message": "Os dados da pasta são inválidos."},
        )
    if error.code == "23505":
        return HTTPException(
            status_code=409,
            detail={"code": "DOCUMENT_FOLDER_NAME_EXISTS", "message": "Já existe uma pasta com esse nome nesta organização."},
        )
    return HTTPException(
        status_code=503,
        detail={"code": error.code or "DOCUMENT_FOLDER_UNAVAILABLE", "message": "Não foi possível concluir a operação da pasta."},
    )


@app.post("/api/documents/folders")
def manage_document_folder_endpoint(
    payload: DocumentFolderRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    if not settings.SUPABASE_SECRET_KEY:
        raise HTTPException(
            status_code=503,
            detail="O serviço seguro de documentos da KAEL não está configurado.",
        )

    if payload.action in {"rename", "delete"} and payload.folder_id is None:
        raise HTTPException(status_code=422, detail="Informe a pasta.")
    if payload.action == "move" and payload.document_id is None:
        raise HTTPException(status_code=422, detail="Informe o documento.")
    if payload.action in {"create", "rename"} and not payload.name:
        raise HTTPException(status_code=422, detail="Informe o nome da pasta.")

    try:
        result = manage_document_folder(
            action=payload.action,
            organization_id=str(payload.organization_id),
            actor_user_id=current_user["id"],
            folder_id=str(payload.folder_id) if payload.folder_id else None,
            document_id=str(payload.document_id) if payload.document_id else None,
            folder_name=payload.name,
        )
    except AIUsageError as error:
        raise _document_folder_http_error(error) from error

    if payload.action in {"create", "rename"}:
        return {
            "folder_id": str(result["folder_id"]),
            "name": str(result["name"]),
        }
    if payload.action == "move":
        return {
            "document_id": str(result["document_id"]),
            "folder_id": str(result["folder_id"]) if result.get("folder_id") else None,
        }
    return {"deleted": True}
