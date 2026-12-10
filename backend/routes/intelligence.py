from decimal import Decimal
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from auth import require_authenticated_user
from business_intelligence_service import (
    build_financial_model,
    build_pareto,
    build_ranking,
    build_time_intelligence,
    generate_dax_measures,
    generate_excel_formula,
)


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
