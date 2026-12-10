"""Deterministic business-intelligence calculations for KAEL.

All calculations use only user-supplied records and assumptions. This module
does not call paid AI services and never fills missing periods with guessed data.
"""
import calendar
import re
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Sequence

from analysis_service import is_missing, parse_number


MAX_ROWS = 5000
MAX_COLUMNS = 100
MAX_SCENARIOS = 12

FINANCIAL_FIELDS = (
    "gross_revenue",
    "sales_deductions",
    "variable_costs",
    "fixed_costs",
    "depreciation",
    "financial_expenses",
    "income_taxes",
    "change_in_receivables",
    "change_in_payables",
    "capex",
    "financing_inflows",
    "debt_amortization",
    "dividends",
)

NON_NEGATIVE_FINANCIAL_FIELDS = {
    "gross_revenue",
    "sales_deductions",
    "variable_costs",
    "fixed_costs",
    "depreciation",
    "financial_expenses",
    "income_taxes",
    "capex",
    "financing_inflows",
    "debt_amortization",
    "dividends",
}

EXCEL_REFERENCE = re.compile(
    r"^(?:\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?"
    r"|[A-Za-z_][\w.]*\[(?:#[\w .-]+|[\w .-]+)\])$"
)
DAX_LABEL = re.compile(r"^[A-Za-zÀ-ÿ0-9 _.-]{1,120}$")


def _table(columns: Sequence[str], rows: Sequence[Sequence[Any]]):
    if not isinstance(columns, (list, tuple)) or not columns:
        raise ValueError("Informe as colunas da tabela.")
    if len(columns) > MAX_COLUMNS:
        raise ValueError(f"A tabela ultrapassa {MAX_COLUMNS} colunas.")
    if not isinstance(rows, (list, tuple)) or len(rows) > MAX_ROWS:
        raise ValueError(f"A tabela ultrapassa {MAX_ROWS} linhas.")

    names = []
    for column in columns:
        if not isinstance(column, str) or not column.strip():
            raise ValueError("Os nomes das colunas precisam ser textos não vazios.")
        names.append(column.strip())
    if len(set(names)) != len(names):
        raise ValueError("A tabela possui nomes de colunas duplicados.")

    normalized_rows = []
    for index, row in enumerate(rows, start=1):
        if not isinstance(row, (list, tuple)) or len(row) != len(names):
            raise ValueError(f"A linha {index} não corresponde às colunas informadas.")
        normalized_rows.append(list(row))
    return names, normalized_rows


def _index(columns: Sequence[str], name: str) -> int:
    if not isinstance(name, str) or name not in columns:
        raise ValueError(f"A coluna '{name}' não existe na tabela enviada.")
    return columns.index(name)


def _decimal(value: Any, label: str, allow_negative: bool = True) -> tuple[Decimal, str]:
    parsed = parse_number(value)
    if parsed is None:
        raise ValueError(f"O campo '{label}' contém um valor ausente ou não numérico.")
    amount, unit = parsed
    if not amount.is_finite():
        raise ValueError(f"O campo '{label}' precisa ser finito.")
    if not allow_negative and amount < 0:
        raise ValueError(f"O campo '{label}' não pode ser negativo.")
    return amount, unit


def _money(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), "f")


def _percentage(value: Decimal | None) -> str | None:
    if value is None:
        return None
    return format((value * Decimal("100")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    ), "f")


def _parse_iso_date(value: Any, column_name: str) -> date:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(
            f"A coluna de data '{column_name}' contém uma data vazia ou inválida."
        )
    raw = value.strip()
    try:
        if "T" in raw or " " in raw:
            return datetime.fromisoformat(raw.replace("Z", "+00:00")).date()
        return date.fromisoformat(raw)
    except ValueError as error:
        raise ValueError(
            f"Use datas ISO (AAAA-MM-DD) na coluna '{column_name}'."
        ) from error


def _month_key(value: date) -> str:
    return f"{value.year:04d}-{value.month:02d}"


def _shift_month(year: int, month: int, delta: int) -> tuple[int, int]:
    absolute = year * 12 + month - 1 + delta
    return absolute // 12, absolute % 12 + 1


def build_time_intelligence(
    columns: Sequence[str],
    rows: Sequence[Sequence[Any]],
    date_column: str,
    value_column: str,
) -> dict:
    names, records = _table(columns, rows)
    date_index = _index(names, date_column)
    value_index = _index(names, value_column)

    totals: dict[str, Decimal] = defaultdict(Decimal)
    unit = None
    for row_number, row in enumerate(records, start=1):
        period_date = _parse_iso_date(row[date_index], date_column)
        amount, row_unit = _decimal(row[value_index], value_column)
        if unit is None:
            unit = row_unit
        elif row_unit != unit:
            raise ValueError(
                f"A coluna '{value_column}' mistura unidades diferentes."
            )
        totals[_month_key(period_date)] += amount

    if not totals:
        raise ValueError("Não há registros para calcular inteligência de tempo.")

    output = []
    ytd_by_year: dict[int, Decimal] = defaultdict(Decimal)
    months_by_year: dict[int, set[int]] = defaultdict(set)

    for month_key in sorted(totals):
        year = int(month_key[:4])
        month = int(month_key[5:7])
        value = totals[month_key]

        previous_year, previous_month = _shift_month(year, month, -1)
        previous_month_key = f"{previous_year:04d}-{previous_month:02d}"
        previous_year_key = f"{year - 1:04d}-{month:02d}"

        mom_previous = totals.get(previous_month_key)
        yoy_previous = totals.get(previous_year_key)
        mom_change = value - mom_previous if mom_previous is not None else None
        yoy_change = value - yoy_previous if yoy_previous is not None else None
        mom_rate = (
            mom_change / mom_previous
            if mom_previous not in (None, Decimal("0"))
            else None
        )
        yoy_rate = (
            yoy_change / yoy_previous
            if yoy_previous not in (None, Decimal("0"))
            else None
        )

        ytd_by_year[year] += value
        months_by_year[year].add(month)
        missing_months = sorted(set(range(1, month + 1)) - months_by_year[year])

        output.append({
            "period": month_key,
            "value": _money(value),
            "mom_previous_period": previous_month_key,
            "mom_previous_value": _money(mom_previous) if mom_previous is not None else None,
            "mom_change": _money(mom_change) if mom_change is not None else None,
            "mom_change_percent": _percentage(mom_rate),
            "yoy_previous_period": previous_year_key,
            "yoy_previous_value": _money(yoy_previous) if yoy_previous is not None else None,
            "yoy_change": _money(yoy_change) if yoy_change is not None else None,
            "yoy_change_percent": _percentage(yoy_rate),
            "ytd": _money(ytd_by_year[year]),
            "ytd_missing_months": missing_months,
            "ytd_is_partial": bool(missing_months),
        })

    return {
        "metric_column": value_column,
        "date_column": date_column,
        "unit": unit,
        "grain": "month",
        "periods": output,
        "notes": [
            "Meses ausentes não foram preenchidos com zero.",
            "YoY e MoM só são calculados quando o período comparável existe.",
            "YTD soma somente os meses presentes nos dados; consulte ytd_is_partial.",
        ],
    }


def _category(value: Any) -> str:
    if is_missing(value):
        return "Sem preenchimento"
    return str(value).strip()[:120] or "Sem preenchimento"


def build_pareto(
    columns: Sequence[str],
    rows: Sequence[Sequence[Any]],
    category_column: str,
    value_column: str,
) -> dict:
    names, records = _table(columns, rows)
    category_index = _index(names, category_column)
    value_index = _index(names, value_column)

    grouped: dict[str, Decimal] = defaultdict(Decimal)
    unit = None
    for row in records:
        amount, row_unit = _decimal(row[value_index], value_column, allow_negative=False)
        if unit is None:
            unit = row_unit
        elif unit != row_unit:
            raise ValueError(f"A coluna '{value_column}' mistura unidades diferentes.")
        grouped[_category(row[category_index])] += amount

    total = sum(grouped.values(), Decimal("0"))
    if total <= 0:
        raise ValueError("O Pareto exige um total positivo.")

    ordered = sorted(grouped.items(), key=lambda item: (-item[1], item[0].casefold()))
    cumulative = Decimal("0")
    data = []
    for position, (category, amount) in enumerate(ordered, start=1):
        previous_cumulative = cumulative
        cumulative += amount
        data.append({
            "rank": position,
            "category": category,
            "value": _money(amount),
            "share_percent": _percentage(amount / total),
            "cumulative_value": _money(cumulative),
            "cumulative_percent": _percentage(cumulative / total),
            "within_80_percent": previous_cumulative / total < Decimal("0.8"),
        })

    first_80 = next(
        (item["rank"] for item in data if Decimal(item["cumulative_percent"]) >= Decimal("80")),
        len(data),
    )
    return {
        "category_column": category_column,
        "value_column": value_column,
        "unit": unit,
        "total": _money(total),
        "category_count": len(data),
        "categories_to_reach_80_percent": first_80,
        "data": data,
        "notes": ["Valores negativos não são aceitos no Pareto.", "Categorias vazias aparecem como 'Sem preenchimento'."],
    }


def build_ranking(
    columns: Sequence[str],
    rows: Sequence[Sequence[Any]],
    category_column: str,
    value_column: str,
    limit: int = 10,
    direction: str = "desc",
) -> dict:
    names, records = _table(columns, rows)
    category_index = _index(names, category_column)
    value_index = _index(names, value_column)
    if direction not in {"asc", "desc"}:
        raise ValueError("A direção precisa ser 'asc' ou 'desc'.")
    if not isinstance(limit, int) or limit < 1 or limit > 100:
        raise ValueError("O limite do ranking deve ficar entre 1 e 100.")

    grouped: dict[str, Decimal] = defaultdict(Decimal)
    unit = None
    for row in records:
        amount, row_unit = _decimal(row[value_index], value_column)
        if unit is None:
            unit = row_unit
        elif unit != row_unit:
            raise ValueError(f"A coluna '{value_column}' mistura unidades diferentes.")
        grouped[_category(row[category_index])] += amount

    ordered = sorted(
        grouped.items(),
        key=lambda item: (
            -item[1] if direction == "desc" else item[1],
            item[0].casefold(),
        ),
    )
    data = []
    previous_value = None
    current_rank = 0
    for index, (category, amount) in enumerate(ordered[:limit], start=1):
        if previous_value is None or amount != previous_value:
            current_rank = index
        previous_value = amount
        data.append({
            "rank": current_rank,
            "category": category,
            "value": _money(amount),
        })

    return {
        "category_column": category_column,
        "value_column": value_column,
        "direction": direction,
        "unit": unit,
        "data": data,
        "notes": ["Empates compartilham a mesma posição; a ordenação por nome é determinística."],
    }


def _financial_decimal(period: dict, field: str) -> Decimal:
    value = period.get(field)
    if value is None:
        raise ValueError(
            f"O período {period.get('period')} precisa informar '{field}'. "
            "Use zero somente quando esse valor for realmente zero."
        )
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError) as error:
        raise ValueError(f"O campo '{field}' contém um número inválido.") from error
    if not amount.is_finite():
        raise ValueError(f"O campo '{field}' precisa ser finito.")
    if field in NON_NEGATIVE_FINANCIAL_FIELDS and amount < 0:
        raise ValueError(f"O campo '{field}' não pode ser negativo.")
    return amount


def _calculate_financial_period(period: dict, opening_cash: Decimal, multipliers=None) -> dict:
    amounts = {field: _financial_decimal(period, field) for field in FINANCIAL_FIELDS}
    if multipliers:
        amounts["gross_revenue"] *= multipliers["revenue"]
        amounts["variable_costs"] *= multipliers["variable_costs"]
        amounts["fixed_costs"] *= multipliers["fixed_costs"]

    net_revenue = amounts["gross_revenue"] - amounts["sales_deductions"]
    if net_revenue < 0:
        raise ValueError(
            f"As deduções excedem a receita bruta em {period['period']}."
        )
    gross_profit = net_revenue - amounts["variable_costs"]
    ebitda = gross_profit - amounts["fixed_costs"]
    ebit = ebitda - amounts["depreciation"]
    net_income = ebit - amounts["financial_expenses"] - amounts["income_taxes"]

    operating_cash = (
        net_income
        + amounts["depreciation"]
        - amounts["change_in_receivables"]
        + amounts["change_in_payables"]
    )
    investing_cash = -amounts["capex"]
    financing_cash = (
        amounts["financing_inflows"]
        - amounts["debt_amortization"]
        - amounts["dividends"]
    )
    net_cash_change = operating_cash + investing_cash + financing_cash
    closing_cash = opening_cash + net_cash_change

    return {
        "period": period["period"],
        "opening_cash": _money(opening_cash),
        "gross_revenue": _money(amounts["gross_revenue"]),
        "sales_deductions": _money(amounts["sales_deductions"]),
        "net_revenue": _money(net_revenue),
        "variable_costs": _money(amounts["variable_costs"]),
        "gross_profit": _money(gross_profit),
        "fixed_costs": _money(amounts["fixed_costs"]),
        "ebitda": _money(ebitda),
        "depreciation": _money(amounts["depreciation"]),
        "ebit": _money(ebit),
        "financial_expenses": _money(amounts["financial_expenses"]),
        "income_taxes": _money(amounts["income_taxes"]),
        "net_income": _money(net_income),
        "operating_cash_flow": _money(operating_cash),
        "investing_cash_flow": _money(investing_cash),
        "financing_cash_flow": _money(financing_cash),
        "net_cash_change": _money(net_cash_change),
        "ending_cash": _money(closing_cash),
    }


def _sum_money(rows: Sequence[dict], key: str) -> Decimal:
    return sum((Decimal(row[key]) for row in rows), Decimal("0"))


def build_financial_model(
    starting_cash: Any,
    periods: Sequence[dict],
    scenarios: Sequence[dict] | None = None,
    currency: str | None = None,
) -> dict:
    if not isinstance(currency, str) or not re.fullmatch(r"[A-Z]{3}", currency):
        raise ValueError("Informe o código de moeda com três letras, por exemplo BRL ou USD.")
    try:
        opening_cash = Decimal(str(starting_cash))
    except (InvalidOperation, ValueError, TypeError) as error:
        raise ValueError("Informe o caixa inicial explicitamente.") from error
    if not opening_cash.is_finite() or opening_cash < 0:
        raise ValueError("O caixa inicial precisa ser um número finito e não negativo.")
    if not isinstance(periods, (list, tuple)) or not periods or len(periods) > 500:
        raise ValueError("Informe entre 1 e 500 períodos financeiros.")
    ordered = sorted(periods, key=lambda item: item["period"])
    labels = [item["period"] for item in ordered]
    for label in labels:
        try:
            datetime.strptime(label, "%Y-%m")
        except (TypeError, ValueError) as error:
            raise ValueError("Os períodos financeiros devem usar o formato AAAA-MM.") from error
    if len(set(labels)) != len(labels):
        raise ValueError("Há períodos financeiros duplicados.")
    for previous, current in zip(labels, labels[1:]):
        previous_year, previous_month = map(int, previous.split("-"))
        expected_year, expected_month = _shift_month(previous_year, previous_month, 1)
        expected = f"{expected_year:04d}-{expected_month:02d}"
        if current != expected:
            raise ValueError(
                f"Há um intervalo sem dados entre {previous} e {current}. "
                f"Informe o período ausente; a KAEL não o preencherá automaticamente."
            )

    base_rows = []
    cash = opening_cash
    for period in ordered:
        result = _calculate_financial_period(period, cash)
        base_rows.append(result)
        cash = Decimal(result["ending_cash"])

    total_keys = (
        "gross_revenue", "sales_deductions", "net_revenue", "variable_costs",
        "gross_profit", "fixed_costs", "ebitda", "depreciation", "ebit",
        "financial_expenses", "income_taxes", "net_income",
        "operating_cash_flow", "investing_cash_flow", "financing_cash_flow",
        "net_cash_change",
    )
    totals = {key: _money(_sum_money(base_rows, key)) for key in total_keys}
    totals["starting_cash"] = _money(opening_cash)
    totals["ending_cash"] = base_rows[-1]["ending_cash"]

    scenario_results = []
    scenarios = scenarios or []
    if len(scenarios) > MAX_SCENARIOS:
        raise ValueError(f"Informe no máximo {MAX_SCENARIOS} cenários.")
    seen_scenarios = set()
    for scenario in scenarios:
        name = str(scenario.get("name", "")).strip()
        if not name or len(name) > 80 or name in seen_scenarios:
            raise ValueError("Cada cenário precisa ter um nome único de até 80 caracteres.")
        seen_scenarios.add(name)
        rates = {}
        for field in (
            "revenue_change_percent",
            "variable_cost_change_percent",
            "fixed_cost_change_percent",
        ):
            if field not in scenario:
                raise ValueError(f"O cenário '{name}' precisa informar '{field}'.")
            rate = Decimal(str(scenario[field]))
            if not rate.is_finite() or rate < -100 or rate > 1000:
                raise ValueError(f"A taxa '{field}' do cenário '{name}' deve ficar entre -100% e 1000%.")
            rates[field] = rate / Decimal("100")

        multipliers = {
            "revenue": Decimal("1") + rates["revenue_change_percent"],
            "variable_costs": Decimal("1") + rates["variable_cost_change_percent"],
            "fixed_costs": Decimal("1") + rates["fixed_cost_change_percent"],
        }
        scenario_rows = []
        scenario_cash = opening_cash
        for period in ordered:
            result = _calculate_financial_period(period, scenario_cash, multipliers)
            scenario_rows.append(result)
            scenario_cash = Decimal(result["ending_cash"])

        scenario_results.append({
            "name": name,
            "assumptions_percent": {
                key: _percentage(value)
                for key, value in rates.items()
            },
            "net_income_total": _money(_sum_money(scenario_rows, "net_income")),
            "net_cash_change_total": _money(_sum_money(scenario_rows, "net_cash_change")),
            "ending_cash": scenario_rows[-1]["ending_cash"],
            "periods": [
                {
                    "period": row["period"],
                    "net_income": row["net_income"],
                    "net_cash_change": row["net_cash_change"],
                    "ending_cash": row["ending_cash"],
                }
                for row in scenario_rows
            ],
        })

    return {
        "currency": currency,
        "starting_cash": _money(opening_cash),
        "totals": totals,
        "periods": base_rows,
        "scenarios": scenario_results,
        "methodology": {
            "dre": "Receita líquida = receita bruta - deduções; lucro bruto = receita líquida - custos variáveis; EBITDA = lucro bruto - custos fixos; EBIT = EBITDA - depreciação; resultado líquido = EBIT - despesas financeiras - tributos informados.",
            "cash_flow": "Fluxo operacional = resultado líquido + depreciação - aumento de contas a receber + aumento de contas a pagar; fluxo de investimento = -CAPEX; fluxo de financiamento = entradas de financiamento - amortizações - dividendos.",
            "scenario_limits": "Cenários alteram somente receita bruta, custos variáveis e custos fixos. Capital de giro, depreciação, tributos, despesas financeiras, CAPEX e financiamento permanecem conforme os dados-base.",
        },
        "notes": [
            "Todos os valores monetários e premissas foram fornecidos na solicitação.",
            "Valores não informados não são presumidos como zero.",
            "O modelo é gerencial; políticas contábeis, regime tributário e classificação devem ser validados pelo responsável financeiro.",
        ],
    }


def _dax_table(name: str) -> str:
    if not isinstance(name, str) or not name.strip() or len(name) > 120:
        raise ValueError("Informe um nome de tabela DAX válido.")
    return "'" + name.strip().replace("'", "''") + "'"


def _dax_column(name: str) -> str:
    if not isinstance(name, str) or not name.strip() or len(name) > 120:
        raise ValueError("Informe um nome de coluna DAX válido.")
    return "[" + name.strip().replace("]", "]]") + "]"


def generate_dax_measures(
    table_name: str,
    value_column: str,
    measure_name: str,
    date_table: str | None = None,
    date_column: str | None = None,
    category_column: str | None = None,
) -> dict:
    if not DAX_LABEL.fullmatch(measure_name.strip() if isinstance(measure_name, str) else ""):
        raise ValueError("O nome da medida deve conter apenas letras, números, espaços, ponto, hífen ou sublinhado.")
    table = _dax_table(table_name)
    value = _dax_column(value_column)
    measure = measure_name.strip()
    base = f"Total {measure}"
    formulas = [{
        "name": base,
        "formula": f"{base} = SUM({table}{value})",
        "purpose": "Medida base agregada.",
    }]

    if bool(date_table) != bool(date_column):
        raise ValueError("Informe a tabela e a coluna de calendário juntas.")
    if date_table and date_column:
        dates = f"{_dax_table(date_table)}{_dax_column(date_column)}"
        formulas.extend([
            {
                "name": f"{base} LY",
                "formula": f"{base} LY = CALCULATE([{base}], SAMEPERIODLASTYEAR({dates}))",
                "purpose": "Mesmo período do ano anterior.",
            },
            {
                "name": "YoY %",
                "formula": f"YoY % = DIVIDE([{base}] - [{base} LY], [{base} LY])",
                "purpose": "Variação percentual anual.",
            },
            {
                "name": f"{base} LM",
                "formula": f"{base} LM = CALCULATE([{base}], DATEADD({dates}, -1, MONTH))",
                "purpose": "Período imediatamente anterior.",
            },
            {
                "name": "MoM %",
                "formula": f"MoM % = DIVIDE([{base}] - [{base} LM], [{base} LM])",
                "purpose": "Variação percentual mensal.",
            },
            {
                "name": f"{base} YTD",
                "formula": f"{base} YTD = TOTALYTD([{base}], {dates})",
                "purpose": "Acumulado no ano.",
            },
        ])

    if category_column:
        category = _dax_column(category_column)
        formulas.extend([
            {
                "name": f"Ranking {measure}",
                "formula": f"Ranking {measure} = RANKX(ALLSELECTED({table}{category}), [{base}], , DESC, DENSE)",
                "purpose": "Ranking dinâmico respeitando os filtros selecionados.",
            },
            {
                "name": f"Acumulado Pareto {measure}",
                "formula": (
                    f"Acumulado Pareto {measure} = "
                    f"VAR RankingAtual = [Ranking {measure}] "
                    f"RETURN CALCULATE([{base}], FILTER(ALLSELECTED({table}{category}), "
                    f"[Ranking {measure}] <= RankingAtual))"
                ),
                "purpose": "Acumulado ordenado por ranking para análise Pareto.",
            },
            {
                "name": f"Percentual Pareto {measure}",
                "formula": (
                    f"Percentual Pareto {measure} = "
                    f"DIVIDE([Acumulado Pareto {measure}], "
                    f"CALCULATE([{base}], ALLSELECTED({table}{category})))"
                ),
                "purpose": "Participação acumulada no total selecionado.",
            },
        ])

    prerequisites = [
        "Crie e relacione o modelo de dados antes de usar as medidas.",
        "Para YoY, MoM e YTD, use uma tabela calendário contínua, marcada como tabela de datas e relacionada à tabela de fatos.",
        "As fórmulas são geradas como texto DAX; a KAEL ainda não executa nem valida o modelo dentro do Power BI.",
    ]
    return {
        "language": "DAX",
        "measure_count": len(formulas),
        "measures": formulas,
        "prerequisites": prerequisites,
    }


def _excel_ref(value: str, field: str) -> str:
    if not isinstance(value, str) or not EXCEL_REFERENCE.fullmatch(value.strip()):
        raise ValueError(
            f"'{field}' precisa ser uma referência de célula ou coluna estruturada válida."
        )
    return value.strip()


def generate_excel_formula(
    formula_type: str,
    lookup_value: str | None = None,
    lookup_array: str | None = None,
    return_array: str | None = None,
    not_found: str = "Não encontrado",
    current_value: str | None = None,
    previous_value: str | None = None,
    array_reference: str | None = None,
    include_reference: str | None = None,
    criteria_value: Any = None,
    criteria_operator: str = "=",
    sort_index: int = 1,
    sort_order: int = 1,
    sequence_rows: int = 1,
    sequence_columns: int = 1,
    sequence_start: int = 1,
    sequence_step: int = 1,
) -> dict:
    if formula_type == "procx":
        lookup = _excel_ref(lookup_value, "lookup_value")
        search = _excel_ref(lookup_array, "lookup_array")
        result = _excel_ref(return_array, "return_array")
        fallback = str(not_found).replace('"', '""').replace("\r", " ").replace("\n", " ")[:100]
        formula = f'=PROCX({lookup};{search};{result};"{fallback}";0)'
        note = "Correspondência exata; requer uma versão do Excel compatível com PROCX."
        name = "PROCX"
    elif formula_type in {"let_variation", "lambda_variation"}:
        current = _excel_ref(current_value, "current_value")
        previous = _excel_ref(previous_value, "previous_value")
        if formula_type == "let_variation":
            formula = (
                f"=LET(valorAtual;{current};valorAnterior;{previous};"
                "SE(valorAnterior=0;NÃO.DISP();valorAtual/valorAnterior-1))"
            )
            name = "LET"
            note = "Calcula a variação percentual e retorna #N/D quando o valor anterior é zero."
        else:
            formula = (
                "=LAMBDA(valorAtual;valorAnterior;"
                "SE(valorAnterior=0;NÃO.DISP();valorAtual/valorAnterior-1))"
            )
            name = "LAMBDA"
            note = "Definição reutilizável; salve-a no Gerenciador de Nomes do Excel para chamá-la."
    elif formula_type == "unique":
        array = _excel_ref(array_reference, "array_reference")
        formula = f"=ÚNICO({array})"
        name = "ÚNICO"
        note = "Retorna os valores ou linhas distintos; a matriz resultante é despejada em células adjacentes."
    elif formula_type == "sort":
        array = _excel_ref(array_reference, "array_reference")
        if not isinstance(sort_index, int) or sort_index < 1 or sort_index > 100:
            raise ValueError("O índice de classificação deve ficar entre 1 e 100.")
        if sort_order not in {-1, 1}:
            raise ValueError("A ordem deve ser 1 (crescente) ou -1 (decrescente).")
        formula = f"=CLASSIFICAR({array};{sort_index};{sort_order})"
        name = "CLASSIFICAR"
        note = "Classifica a matriz de origem e despeja os resultados; confirme o índice da coluna."
    elif formula_type == "sequence":
        if not 1 <= sequence_rows <= 5000 or not 1 <= sequence_columns <= 100:
            raise ValueError("A matriz SEQUÊNCIA aceita de 1 a 5.000 linhas e de 1 a 100 colunas.")
        for value in (sequence_start, sequence_step):
            if not isinstance(value, int) or abs(value) > 10**12:
                raise ValueError("Início e etapa precisam ser inteiros dentro do limite permitido.")
        formula = f"=SEQUÊNCIA({sequence_rows};{sequence_columns};{sequence_start};{sequence_step})"
        name = "SEQUÊNCIA"
        note = "Gera uma matriz sequencial. O tamanho solicitado não deve sobrepor dados existentes."
    elif formula_type == "filter":
        array = _excel_ref(array_reference, "array_reference")
        include = _excel_ref(include_reference, "include_reference")
        if criteria_operator not in {"=", "<>", ">", ">=", "<", "<="}:
            raise ValueError("Operador de filtro não permitido.")
        if isinstance(criteria_value, bool) or criteria_value is None:
            raise ValueError("Informe um critério de filtro textual ou numérico.")
        if isinstance(criteria_value, (int, float, Decimal)):
            criterion = str(criteria_value)
            if not Decimal(criterion).is_finite():
                raise ValueError("O critério numérico precisa ser finito.")
        elif isinstance(criteria_value, str):
            criterion = '"' + criteria_value.replace('"', '""').replace("\r", " ").replace("\n", " ")[:100] + '"'
        else:
            raise ValueError("O critério deve ser um texto ou número.")
        formula = f'=FILTRO({array};{include}{criteria_operator}{criterion};"Sem resultados")'
        name = "FILTRO"
        note = "Filtra linhas pela condição indicada; os intervalos de origem e condição devem ter alturas compatíveis."
    else:
        raise ValueError(
            "Tipo de fórmula não suportado. Use procx, let_variation, "
            "lambda_variation, unique, sort, filter ou sequence."
        )

    return {
        "language": "Excel PT-BR",
        "function": name,
        "formula": formula,
        "note": note,
        "execution": "A KAEL entrega a fórmula; o cálculo ocorre no Excel compatível. Deixe as células de saída livres para a matriz dinâmica.",
    }
