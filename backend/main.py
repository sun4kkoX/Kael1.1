from logging import getLogger
import json

from fastapi import Depends, FastAPI, HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

import settings
from auth import require_authenticated_user, require_platform_admin
from gemini_service import SpreadsheetPlan, create_spreadsheet_plan
from routes.spreadsheets import router as spreadsheets_router
from routes.pdfs import router as pdfs_router
from routes.calendar import router as calendar_router

logger = getLogger("kael.api")

app = FastAPI(
    title="KAEL API",
    description="Backend inteligente da plataforma KAEL",
    version="0.1.0",
)

app.include_router(spreadsheets_router)
app.include_router(pdfs_router)
app.include_router(calendar_router)


app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_origin_regex=r"https://[a-zA-Z0-9-]+-3000\.app\.github\.dev",
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)


MAX_UPLOAD_REQUEST_BYTES = 10 * 1024 * 1024 + 64 * 1024
MAX_PLAN_REQUEST_BYTES = 32 * 1024
MAX_CALENDAR_EVENT_REQUEST_BYTES = 16 * 1024
MAX_CALENDAR_REMINDER_REQUEST_BYTES = 4 * 1024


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
            "/api/calendar/events": MAX_CALENDAR_EVENT_REQUEST_BYTES,
            "/api/calendar/reminders": MAX_CALENDAR_REMINDER_REQUEST_BYTES,
        }

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        method = scope.get("method")
        if scope["type"] != "http" or method not in {"POST", "PATCH"}:
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        limit = self.limits.get(path)
        if limit is None and path.startswith("/api/calendar/events/") and method == "PATCH":
            limit = MAX_CALENDAR_EVENT_REQUEST_BYTES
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


class PlanRequest(BaseModel):
    instruction: str = Field(min_length=1, max_length=5000)

    @field_validator("instruction")
    @classmethod
    def validate_instruction(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("A instrução não pode estar vazia.")
        return value


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "KAEL Backend",
        "version": "0.1.0",
    }


@app.get("/api/admin/verify")
def verify_platform_admin(
    current_admin: dict = Depends(require_platform_admin),
):
    return {"is_platform_admin": True}


@app.post("/api/spreadsheets/plan", response_model=SpreadsheetPlan)
def plan_spreadsheet(
    payload: PlanRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    if not settings.GEMINI_API_KEY or not settings.GEMINI_MODEL:
        raise HTTPException(
            status_code=503,
            detail="Integração Gemini ainda não configurada.",
        )

    try:
        return create_spreadsheet_plan(payload.instruction)
    except Exception:
        logger.exception("Falha ao gerar rascunho da planilha.")
        raise HTTPException(
            status_code=502,
            detail="Não foi possível gerar o rascunho. Verifique a integração Gemini.",
        )
