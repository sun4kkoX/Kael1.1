from decimal import Decimal
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, ConfigDict, Field, model_validator

from auth import bearer, require_authenticated_user
from archive_service import ArchiveError, find_imported_document, save_analysis
from business_intelligence_service import (
    build_financial_model,
    build_pareto,
    build_ranking,
    build_time_intelligence,
    generate_dax_measures,
    generate_excel_formula,
)
from spreadsheet_service import MAX_FILE_SIZE, read_spreadsheet, read_spreadsheet_for_analysis
from spreadsheet_chat_service import chat_with_spreadsheet


router = APIRouter(
    prefix="/api/intelligence",
    tags=["Inteligência empresarial"],
)


class StrictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TableRequest(StrictRequest):
    columns: list[str] = Field(min_length=1, max_length=100)
    rows: list[list[Any]] = Field(max_length=5000)

    @model_validator(mode="after")
    def validate_rows(self):
        if any(len(row) != len(self.columns) for row in self.rows):
            raise ValueError("Todas as linhas precisam ter a mesma quantidade de colunas.")
        return self


class SpreadsheetChatRequest(StrictRequest):
    question: str = Field(min_length=1, max_length=2000)
    sheet_name: str = Field(min_length=1, max_length=120)
    columns: list[str] = Field(min_length=1, max_length=100)
    rows: list[list[Any]] = Field(max_length=5000)
    question_history: list[str] = Field(default_factory=list, max_length=8)
    metadata: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_chat_table(self):
        self.question = self.question.strip()
        if not self.question:
            raise ValueError("Digite uma pergunta para a KAEL.")
        if any(not isinstance(column, str) or not column.strip() for column in self.columns):
            raise ValueError("Os nomes das colunas precisam ser textos não vazios.")
        if len(set(self.columns)) != len(self.columns):
            raise ValueError("A planilha contém cabeçalhos duplicados.")
        if any(len(row) != len(self.columns) for row in self.rows):
            raise ValueError("Todas as linhas precisam corresponder às colunas da aba.")
        if any(
            isinstance(value, str) and len(value) > 10000
            for row in self.rows for value in row
        ):
            raise ValueError("Uma célula ultrapassa o limite de tamanho permitido.")
        if any(not isinstance(item, str) or len(item) > 2000 for item in self.question_history):
            raise ValueError("O histórico da conversa contém uma pergunta inválida.")
        if len(str(self.metadata)) > 60000:
            raise ValueError("O perfil da planilha excede o limite permitido.")
        return self


class TimeIntelligenceRequest(TableRequest):
    date_column: str = Field(min_length=1, max_length=120)
    value_column: str = Field(min_length=1, max_length=120)


class ParetoRequest(TableRequest):
    category_column: str = Field(min_length=1, max_length=120)
    value_column: str = Field(min_length=1, max_length=120)


class RankingRequest(ParetoRequest):
    limit: int = Field(default=10, ge=1, le=100)
    direction: Literal["asc", "desc"] = "desc"


class FinancialPeriodRequest(StrictRequest):
    period: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    gross_revenue: Decimal = Field(ge=0)
    sales_deductions: Decimal = Field(ge=0)
    variable_costs: Decimal = Field(ge=0)
    fixed_costs: Decimal = Field(ge=0)
    depreciation: Decimal = Field(ge=0)
    financial_expenses: Decimal = Field(ge=0)
    income_taxes: Decimal = Field(ge=0)
    change_in_receivables: Decimal
    change_in_payables: Decimal
    capex: Decimal = Field(ge=0)
    financing_inflows: Decimal = Field(ge=0)
    debt_amortization: Decimal = Field(ge=0)
    dividends: Decimal = Field(ge=0)


class FinancialScenarioRequest(StrictRequest):
    name: str = Field(min_length=1, max_length=80)
    revenue_change_percent: Decimal = Field(ge=-100, le=1000)
    variable_cost_change_percent: Decimal = Field(ge=-100, le=1000)
    fixed_cost_change_percent: Decimal = Field(ge=-100, le=1000)


class FinancialModelRequest(StrictRequest):
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    starting_cash: Decimal = Field(ge=0)
    periods: list[FinancialPeriodRequest] = Field(min_length=1, max_length=500)
    scenarios: list[FinancialScenarioRequest] = Field(default_factory=list, max_length=12)


class DaxRequest(StrictRequest):
    table_name: str = Field(min_length=1, max_length=120)
    value_column: str = Field(min_length=1, max_length=120)
    measure_name: str = Field(min_length=1, max_length=120)
    date_table: str | None = Field(default=None, max_length=120)
    date_column: str | None = Field(default=None, max_length=120)
    category_column: str | None = Field(default=None, max_length=120)


class ExcelFormulaRequest(StrictRequest):
    formula_type: Literal[
        "procx", "let_variation", "lambda_variation",
        "unique", "sort", "filter", "sequence",
    ]
    lookup_value: str | None = Field(default=None, max_length=120)
    lookup_array: str | None = Field(default=None, max_length=120)
    return_array: str | None = Field(default=None, max_length=120)
    not_found: str = Field(default="Não encontrado", max_length=100)
    current_value: str | None = Field(default=None, max_length=120)
    previous_value: str | None = Field(default=None, max_length=120)
    array_reference: str | None = Field(default=None, max_length=120)
    include_reference: str | None = Field(default=None, max_length=120)
    criteria_value: str | int | float | None = None
    criteria_operator: Literal["=", "<>", ">", ">=", "<", "<="] = "="
    sort_index: int = Field(default=1, ge=1, le=100)
    sort_order: Literal[-1, 1] = 1
    sequence_rows: int = Field(default=1, ge=1, le=5000)
    sequence_columns: int = Field(default=1, ge=1, le=100)
    sequence_start: int = Field(default=1, ge=-1000000000000, le=1000000000000)
    sequence_step: int = Field(default=1, ge=-1000000000000, le=1000000000000)


def _run_calculation(function, *args, **kwargs):
    try:
        return function(*args, **kwargs)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.post(
    "/chat",
    summary="Chat inteligente com planilha",
    description=(
        "Interpreta perguntas em linguagem natural com Gemini e calcula os resultados "
        "deterministicamente sobre os dados da aba. As linhas da planilha não são "
        "enviadas ao modelo."
    ),
)
def spreadsheet_chat(
    payload: SpreadsheetChatRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return chat_with_spreadsheet(
            payload.question,
            payload.sheet_name,
            payload.columns,
            payload.rows,
            payload.question_history,
            payload.metadata,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(
            status_code=502,
            detail="Não foi possível interpretar sua pergunta com o Gemini. Tente novamente.",
        ) from error


@router.post("/time", summary="Inteligência de tempo", description="Agrega valores por mês e calcula MoM, YoY e YTD sem preencher períodos ausentes.")
def time_intelligence(
    payload: TimeIntelligenceRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    return _run_calculation(
        build_time_intelligence,
        payload.columns,
        payload.rows,
        payload.date_column,
        payload.value_column,
    )


@router.post("/pareto", summary="Análise de Pareto", description="Agrupa categorias, ordena contribuições e calcula participações acumuladas.")
def pareto_analysis(
    payload: ParetoRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    return _run_calculation(
        build_pareto,
        payload.columns,
        payload.rows,
        payload.category_column,
        payload.value_column,
    )


@router.post("/ranking", summary="Ranking dinâmico", description="Agrupa categorias, calcula posições com desempate denso e ordenação determinística.")
def dynamic_ranking(
    payload: RankingRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    return _run_calculation(
        build_ranking,
        payload.columns,
        payload.rows,
        payload.category_column,
        payload.value_column,
        payload.limit,
        payload.direction,
    )


@router.post("/financial/model", summary="Modelo financeiro", description="Calcula uma DRE gerencial, fluxo de caixa e cenários com premissas explicitamente fornecidas.")
def financial_model(
    payload: FinancialModelRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    scenarios = [scenario.model_dump() for scenario in payload.scenarios]
    periods = [period.model_dump() for period in payload.periods]
    return _run_calculation(
        build_financial_model,
        payload.starting_cash,
        periods,
        scenarios,
        payload.currency,
    )


@router.post("/powerbi/dax", summary="Gerador de medidas DAX", description="Gera texto DAX para medidas base, YoY, MoM, YTD, ranking e Pareto. Não executa o modelo no Power BI.")
def powerbi_dax(
    payload: DaxRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    return _run_calculation(
        generate_dax_measures,
        payload.table_name,
        payload.value_column,
        payload.measure_name,
        payload.date_table,
        payload.date_column,
        payload.category_column,
    )


@router.post("/excel/formula", summary="Gerador de fórmulas Excel", description="Gera fórmulas PT-BR verificadas estruturalmente; o cálculo é realizado em uma versão compatível do Excel.")
def excel_formula(
    payload: ExcelFormulaRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    return _run_calculation(
        generate_excel_formula,
        payload.formula_type,
        payload.lookup_value,
        payload.lookup_array,
        payload.return_array,
        payload.not_found,
        payload.current_value,
        payload.previous_value,
        payload.array_reference,
        payload.include_reference,
        payload.criteria_value,
        payload.criteria_operator,
        payload.sort_index,
        payload.sort_order,
        payload.sequence_rows,
        payload.sequence_columns,
        payload.sequence_start,
        payload.sequence_step,
    )


def _require_access_token(
    credentials: HTTPAuthorizationCredentials | None,
) -> str:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=401,
            detail="Autenticação necessária.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return credentials.credentials


@router.post(
    "/file/analyze",
    summary="Analisar arquivo importado",
    description=(
        "Executa análises de inteligência empresarial em uma aba de um XLSX/CSV "
        "já arquivado pela conta autenticada. Os dados originais não são alterados."
    ),
)
async def analyze_imported_file(
    file: UploadFile = File(...),
    analysis_type: Literal["time", "pareto", "ranking"] = Form(...),
    sheet_name: str = Form(..., min_length=1, max_length=120),
    date_column: str | None = Form(default=None, max_length=120),
    value_column: str | None = Form(default=None, max_length=120),
    category_column: str | None = Form(default=None, max_length=120),
    ranking_limit: int = Form(default=10, ge=1, le=100),
    ranking_direction: Literal["asc", "desc"] = Form(default="desc"),
    organization_id: str | None = Form(default=None, max_length=64),
    current_user: dict = Depends(require_authenticated_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    try:
        access_token = _require_access_token(credentials)
        if not file.filename:
            raise HTTPException(status_code=400, detail="Selecione um arquivo.")

        filename = file.filename
        content = await file.read(MAX_FILE_SIZE + 1)
        if not content:
            raise HTTPException(status_code=400, detail="O arquivo está vazio.")
        if len(content) > MAX_FILE_SIZE:
            raise HTTPException(
                status_code=413,
                detail="O arquivo ultrapassa o limite de 10 MB.",
            )

        validated_spreadsheet = read_spreadsheet(filename, content)
        document, resolved_org = find_imported_document(
            validated_spreadsheet["filename"],
            content,
            current_user["id"],
            access_token,
            organization_id,
        )
        spreadsheet = read_spreadsheet_for_analysis(
            validated_spreadsheet["filename"],
            content,
        )
        sheet = next(
            (item for item in spreadsheet["sheets"] if item["name"] == sheet_name),
            None,
        )
        if sheet is None:
            raise HTTPException(
                status_code=422,
                detail="A aba selecionada não existe no arquivo importado.",
            )

        if analysis_type == "time":
            if not date_column or not value_column:
                raise HTTPException(
                    status_code=422,
                    detail="Selecione a coluna de data e a coluna numérica.",
                )
            result = build_time_intelligence(
                sheet["columns"],
                sheet["rows"],
                date_column,
                value_column,
            )
        elif analysis_type == "pareto":
            if not category_column or not value_column:
                raise HTTPException(
                    status_code=422,
                    detail="Selecione a coluna de categoria e a coluna numérica.",
                )
            result = build_pareto(
                sheet["columns"],
                sheet["rows"],
                category_column,
                value_column,
            )
        else:
            if not category_column or not value_column:
                raise HTTPException(
                    status_code=422,
                    detail="Selecione a coluna de categoria e a coluna numérica.",
                )
            result = build_ranking(
                sheet["columns"],
                sheet["rows"],
                category_column,
                value_column,
                ranking_limit,
                ranking_direction,
            )

        saved_result = {
            "engine": "kael_business_intelligence_v1",
            "analysis_type": analysis_type,
            "filename": spreadsheet["filename"],
            "sheet_name": sheet["name"],
            "row_count": sheet["row_count"],
            "columns": sheet["columns"],
            "result": result,
        }
        saved_analysis = save_analysis(
            document["id"],
            resolved_org,
            current_user["id"],
            saved_result,
            access_token,
        )
        return {
            **saved_result,
            "document_id": document["id"],
            "analysis_id": saved_analysis["id"],
            "analysis_saved": True,
        }

    except ArchiveError as error:
        raise HTTPException(
            status_code=error.status_code,
            detail=error.detail,
        ) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    finally:
        await file.close()
