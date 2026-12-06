from logging import getLogger

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

import settings
from auth import require_authenticated_user, require_platform_admin
from gemini_service import SpreadsheetPlan, create_spreadsheet_plan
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
