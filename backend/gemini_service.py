from functools import lru_cache
from typing import Literal

from google import genai
from pydantic import BaseModel, Field

from settings import GEMINI_API_KEY, GEMINI_MODEL


class ColumnDraft(BaseModel):
    name: str
    data_type: Literal[
        "text", "number", "date",
        "currency", "percentage", "formula"
    ]


class SheetDraft(BaseModel):
    name: str
    columns: list[ColumnDraft]
    rows: list[list[str | None]] = Field(default_factory=list)


class SpreadsheetPlan(BaseModel):
    status: Literal["ready", "needs_clarification"]
    title: str
    sheets: list[SheetDraft]
    questions: list[str] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)


SYSTEM_INSTRUCTION = """
Você é o planejador de documentos da KAEL.

Transforme o pedido do usuário em uma estrutura de planilha.

REGRAS OBRIGATÓRIAS:
1. Nunca invente empresas, números, datas ou valores.
2. Nunca acrescente colunas não solicitadas.
3. Utilize somente informações fornecidas pelo usuário.
4. Valores ausentes devem permanecer null.
5. Não estime nem invente resultados.
6. Se faltar informação essencial, faça perguntas.
7. Não invente fórmulas.
8. Preserve os nomes e instruções do usuário.
9. A estrutura é um rascunho para validação.
10. Nunca afirme que verificou dados não recebidos.
"""


@lru_cache(maxsize=1)
def get_client():
    if not GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY não configurada.")

    if not GEMINI_MODEL:
        raise RuntimeError("GEMINI_MODEL não configurado.")

    return genai.Client(api_key=GEMINI_API_KEY)


def create_spreadsheet_plan(instruction: str) -> SpreadsheetPlan:
    instruction = instruction.strip()

    if not instruction:
        raise ValueError("A instrução não pode estar vazia.")

    if len(instruction) > 5000:
        raise ValueError("A instrução ultrapassa 5000 caracteres.")

    interaction = get_client().interactions.create(
        model=GEMINI_MODEL,
        input=instruction,
        system_instruction=SYSTEM_INSTRUCTION,
        store=False,
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": SpreadsheetPlan.model_json_schema(),
        },
    )

    if not interaction.output_text:
        raise RuntimeError("Gemini não retornou uma resposta.")

    return SpreadsheetPlan.model_validate_json(
        interaction.output_text
    )
