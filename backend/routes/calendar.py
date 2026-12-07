from datetime import datetime, timedelta, timezone
import json
import logging
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Query, Request as FastAPIRequest, status
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

import settings
from auth import require_authenticated_user

logger = logging.getLogger("kael.calendar")

router = APIRouter(prefix="/api/calendar", tags=["calendar"])
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
MAX_WINDOW_DAYS = 93


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CalendarEventCreate(StrictModel):
    organization_id: UUID
    title: str = Field(min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=4000)
    event_type: str = "task"
    starts_at: datetime
    ends_at: datetime | None = None
    timezone: str = "America/Sao_Paulo"
    priority: str = "normal"
    assigned_to: UUID | None = None

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        value = value.strip()
        if not 2 <= len(value) <= 160:
            raise ValueError("O título deve ter entre 2 e 160 caracteres.")
        return value

    @field_validator("description")
    @classmethod
    def clean_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        return value or None

    @field_validator("event_type")
    @classmethod
    def valid_event_type(cls, value: str) -> str:
        if value not in {"task", "deadline", "meeting", "reminder"}:
            raise ValueError("Tipo de evento inválido.")
        return value

    @field_validator("priority")
    @classmethod
    def valid_priority(cls, value: str) -> str:
        if value not in {"low", "normal", "high", "urgent"}:
            raise ValueError("Prioridade inválida.")
        return value

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("Fuso horário IANA inválido.")
        return value

    @field_validator("starts_at", "ends_at")
    @classmethod
    def aware_datetime(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.utcoffset() is None:
            raise ValueError("Use data e hora com fuso horário explícito.")
        return value

    @model_validator(mode="after")
    def end_after_start(self):
        if self.ends_at is not None and self.ends_at < self.starts_at:
            raise ValueError("O término não pode ser anterior ao início.")
        return self


class CalendarEventUpdate(StrictModel):
    title: str | None = Field(default=None, min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=4000)
    event_type: str | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    timezone: str | None = None
    priority: str | None = None
    status: str | None = None
    assigned_to: UUID | None = None

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str | None) -> str | None:
        if value is None:
            return value
        value = value.strip()
        if not 2 <= len(value) <= 160:
            raise ValueError("O título deve ter entre 2 e 160 caracteres.")
        return value

    @field_validator("event_type")
    @classmethod
    def valid_event_type(cls, value: str | None) -> str | None:
        if value is not None and value not in {"task", "deadline", "meeting", "reminder"}:
            raise ValueError("Tipo de evento inválido.")
        return value

    @field_validator("priority")
    @classmethod
    def valid_priority(cls, value: str | None) -> str | None:
        if value is not None and value not in {"low", "normal", "high", "urgent"}:
            raise ValueError("Prioridade inválida.")
        return value

    @field_validator("status")
    @classmethod
    def valid_status(cls, value: str | None) -> str | None:
        if value is not None and value not in {"scheduled", "completed", "cancelled"}:
            raise ValueError("Status de evento inválido.")
        return value

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value: str | None) -> str | None:
        if value is not None:
            try:
                ZoneInfo(value)
            except (ZoneInfoNotFoundError, ValueError):
                raise ValueError("Fuso horário IANA inválido.")
        return value

    @field_validator("starts_at", "ends_at")
    @classmethod
    def aware_datetime(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.utcoffset() is None:
            raise ValueError("Use data e hora com fuso horário explícito.")
        return value


class CalendarReminderCreate(StrictModel):
    event_id: UUID
    remind_at: datetime

    @field_validator("remind_at")
    @classmethod
    def aware_reminder_time(cls, value: datetime) -> datetime:
        if value.utcoffset() is None:
            raise ValueError("Use data e hora com fuso horário explícito.")
        return value


def _access_token(request: FastAPIRequest) -> str:
    authorization = request.headers.get("authorization", "")
    scheme, separator, token = authorization.partition(" ")
    if not separator or scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(status_code=401, detail="Autenticação necessária.")
    return token.strip()


def _supabase_request(
    token: str,
    resource: str,
    method: str = "GET",
    params: list[tuple[str, str]] | None = None,
    payload: dict | None = None,
) -> object:
    if not settings.SUPABASE_URL or not settings.SUPABASE_PUBLISHABLE_KEY:
        raise HTTPException(status_code=503, detail="Calendário temporariamente indisponível.")

    url = settings.SUPABASE_URL + "/rest/v1/" + resource.lstrip("/")
    if params:
        url += "?" + urlencode(params)

    headers = {
        "apikey": settings.SUPABASE_PUBLISHABLE_KEY,
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
    }
    body = None
    if method in {"POST", "PATCH", "DELETE"}:
        headers["Prefer"] = "return=representation"
    if payload is not None:
        body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"

    request = Request(url, data=body, headers=headers, method=method)

    try:
        with urlopen(request, timeout=10) as response:
            raw = response.read(MAX_RESPONSE_BYTES + 1)
        if len(raw) > MAX_RESPONSE_BYTES:
            raise HTTPException(status_code=502, detail="Resposta do calendário excede o limite.")
        if not raw:
            return []
        return json.loads(raw.decode("utf-8"))
    except HTTPError as exc:
        raw_error = exc.read(16384)
        try:
            provider_error = json.loads(raw_error.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            provider_error = {}
        provider_code = provider_error.get("code") if isinstance(provider_error, dict) else None

        if exc.code in (401, 403) or provider_code == "42501":
            raise HTTPException(status_code=403, detail="Acesso não permitido a este recurso.")
        if provider_code == "23505":
            raise HTTPException(status_code=409, detail="Este lembrete já existe.")
        if provider_code in {"23503", "23514", "22023"} or exc.code in (400, 422):
            raise HTTPException(status_code=422, detail="Os dados enviados não são válidos.")
        if exc.code == 404:
            raise HTTPException(status_code=404, detail="Registro não encontrado.")
        logger.warning("Calendar Supabase request failed with status %s.", exc.code)
        raise HTTPException(status_code=503, detail="Não foi possível acessar o calendário.")
    except (URLError, TimeoutError, OSError):
        raise HTTPException(status_code=503, detail="Serviço de calendário indisponível.")
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise HTTPException(status_code=502, detail="Resposta inválida do serviço de calendário.")


def _require_rows(result: object, message: str = "Registro não encontrado.") -> list[dict]:
    if not isinstance(result, list):
        raise HTTPException(status_code=502, detail="Resposta inválida do serviço de calendário.")
    if not result:
        raise HTTPException(status_code=404, detail=message)
    return result


@router.get("/events")
def list_calendar_events(
    request: FastAPIRequest,
    organization_id: UUID,
    from_at: datetime,
    to_at: datetime,
    current_user: dict = Depends(require_authenticated_user),
):
    if from_at.utcoffset() is None or to_at.utcoffset() is None or to_at <= from_at:
        raise HTTPException(status_code=422, detail="Informe um intervalo com fuso horário válido.")
    if to_at - from_at > timedelta(days=MAX_WINDOW_DAYS):
        raise HTTPException(status_code=422, detail="Consulte no máximo 93 dias por vez.")

    token = _access_token(request)
    result = _supabase_request(
        token,
        "calendar_events",
        params=[
            ("select", "*"),
            ("organization_id", f"eq.{organization_id}"),
            ("or", f"(and(starts_at.gte.{from_at.isoformat()},starts_at.lt.{to_at.isoformat()}),and(starts_at.lt.{from_at.isoformat()},ends_at.gte.{from_at.isoformat()}))"),
            ("order", "starts_at.asc"),
            ("limit", "500"),
        ],
    )
    if not isinstance(result, list):
        raise HTTPException(status_code=502, detail="Resposta inválida do serviço de calendário.")
    return {"events": result}


@router.post("/events", status_code=status.HTTP_201_CREATED)
def create_calendar_event(
    payload: CalendarEventCreate,
    request: FastAPIRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    token = _access_token(request)
    result = _supabase_request(
        token,
        "calendar_events",
        method="POST",
        params=[("select", "*")],
        payload=payload.model_dump(mode="json"),
    )
    rows = _require_rows(result, "Não foi possível confirmar a criação do evento.")
    return {"event": rows[0]}


@router.patch("/events/{event_id}")
def update_calendar_event(
    event_id: UUID,
    organization_id: UUID,
    payload: CalendarEventUpdate,
    request: FastAPIRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    changes = payload.model_dump(mode="json", exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=422, detail="Informe ao menos um campo para atualizar.")
    token = _access_token(request)
    result = _supabase_request(
        token,
        "calendar_events",
        method="PATCH",
        params=[
            ("id", f"eq.{event_id}"),
            ("organization_id", f"eq.{organization_id}"),
            ("select", "*"),
        ],
        payload=changes,
    )
    rows = _require_rows(result)
    return {"event": rows[0]}


@router.delete("/events/{event_id}")
def delete_calendar_event(
    event_id: UUID,
    organization_id: UUID,
    request: FastAPIRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    token = _access_token(request)
    result = _supabase_request(
        token,
        "calendar_events",
        method="DELETE",
        params=[
            ("id", f"eq.{event_id}"),
            ("organization_id", f"eq.{organization_id}"),
            ("select", "id"),
        ],
    )
    rows = _require_rows(result)
    return {"deleted": True, "event_id": rows[0].get("id")}


@router.get("/reminders")
def list_calendar_reminders(
    request: FastAPIRequest,
    organization_id: UUID,
    current_user: dict = Depends(require_authenticated_user),
):
    token = _access_token(request)
    result = _supabase_request(
        token,
        "calendar_reminders",
        params=[
            ("select", "id,event_id,remind_at,status,created_at,delivered_at"),
            ("organization_id", f"eq.{organization_id}"),
            ("order", "remind_at.asc"),
            ("limit", "500"),
        ],
    )
    if not isinstance(result, list):
        raise HTTPException(status_code=502, detail="Resposta inválida do serviço de calendário.")
    return {"reminders": result}


@router.post("/reminders", status_code=status.HTTP_201_CREATED)
def create_calendar_reminder(
    payload: CalendarReminderCreate,
    request: FastAPIRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    token = _access_token(request)
    result = _supabase_request(
        token,
        "rpc/create_calendar_reminder",
        method="POST",
        payload={
            "p_event_id": str(payload.event_id),
            "p_remind_at": payload.remind_at.astimezone(timezone.utc).isoformat(),
        },
    )
    if not isinstance(result, str):
        raise HTTPException(status_code=502, detail="Não foi possível confirmar o lembrete.")
    return {"reminder_id": result, "status": "pending"}


@router.delete("/reminders/{reminder_id}")
def cancel_calendar_reminder(
    reminder_id: UUID,
    request: FastAPIRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    token = _access_token(request)
    result = _supabase_request(
        token,
        "rpc/cancel_calendar_reminder",
        method="POST",
        payload={"p_reminder_id": str(reminder_id)},
    )
    if result is not True:
        raise HTTPException(status_code=404, detail="Lembrete pendente não encontrado.")
    return {"cancelled": True, "reminder_id": str(reminder_id)}


@router.get("/notifications")
def list_calendar_notifications(
    request: FastAPIRequest,
    organization_id: UUID,
    unread_only: bool = False,
    current_user: dict = Depends(require_authenticated_user),
):
    filters = [
        ("select", "id,event_id,notification_type,title,body,read_at,created_at"),
        ("organization_id", f"eq.{organization_id}"),
        ("order", "created_at.desc"),
        ("limit", "200"),
    ]
    if unread_only:
        filters.append(("read_at", "is.null"))

    token = _access_token(request)
    result = _supabase_request(
        token,
        "calendar_notifications",
        params=filters,
    )
    if not isinstance(result, list):
        raise HTTPException(status_code=502, detail="Resposta inválida do serviço de calendário.")
    return {"notifications": result}


@router.post("/notifications/{notification_id}/read")
def mark_calendar_notification_read(
    notification_id: UUID,
    organization_id: UUID,
    request: FastAPIRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    token = _access_token(request)
    result = _supabase_request(
        token,
        "calendar_notifications",
        method="PATCH",
        params=[
            ("id", f"eq.{notification_id}"),
            ("organization_id", f"eq.{organization_id}"),
            ("select", "id,read_at"),
        ],
        payload={"read_at": datetime.now(timezone.utc).isoformat()},
    )
    rows = _require_rows(result)
    return {"notification": rows[0]}
