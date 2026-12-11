import re
from collections import Counter
from datetime import date, datetime
from typing import Any, Sequence

from analysis_service import (
    MAX_COLUMNS,
    MAX_ROWS,
    is_missing,
    normalize_column_name,
)


MAX_CHART_CATEGORIES = 10
MAX_CATEGORY_LABEL_LENGTH = 120
MIN_ROWS_FOR_HIGH_CARDINALITY_FILTER = 20
HIGH_CARDINALITY_RATIO = 0.8
DATE_COLUMN_WORDS = {
    "data", "date", "dt", "datetime", "timestamp",
    "created", "updated", "criado", "criada",
    "atualizado", "atualizada",
}
SUMMARY_ROW_MARKERS = {
    "total", "total geral", "total de vendas", "total de pedidos",
    "subtotal", "resumo", "grand total", "soma total",
}
MAX_ROW_AUDIT_EXAMPLES = 30


def _category_label(value: Any) -> str:
    if is_missing(value):
        return "Sem preenchimento"

    label = str(value).strip()

    if len(label) > MAX_CATEGORY_LABEL_LENGTH:
        label = label[:MAX_CATEGORY_LABEL_LENGTH - 1] + "…"

    return label


def _is_date_value(value: Any) -> bool:
    if isinstance(value, (date, datetime)):
        return True

    if not isinstance(value, str):
        return False

    raw = value.strip()
    if not raw:
        return False

    for pattern, date_format in (
        (r"^\d{4}-\d{1,2}-\d{1,2}$", "%Y-%m-%d"),
        (r"^\d{1,2}/\d{1,2}/\d{2,4}$", "%d/%m/%Y"),
        (r"^\d{1,2}-\d{1,2}-\d{2,4}$", "%d-%m-%Y"),
    ):
        if re.fullmatch(pattern, raw):
            try:
                datetime.strptime(raw, date_format)
                return True
            except ValueError:
                return False

    for date_format in ("%Y-%m-%d %H:%M:%S", "%d/%m/%Y %H:%M:%S"):
        try:
            datetime.strptime(raw, date_format)
            return True
        except ValueError:
            continue

    return False


def _chart_exclusion_reason(
    column_name: str,
    column_type: str,
    values: Sequence[Any],
    row_count: int,
) -> dict | None:
    normalized_name = normalize_column_name(column_name)
    name_words = set(re.findall(r"[a-z0-9]+", normalized_name))
    populated_values = [value for value in values if not is_missing(value)]

    if column_type == "identifier":
        return {
            "column": column_name,
            "reason": "Campo identificado como código ou identificador; não representa uma categoria de negócio.",
        }

    if name_words & DATE_COLUMN_WORDS:
        return {
            "column": column_name,
            "reason": "Campo temporal; use uma análise por período em vez de uma distribuição categórica.",
        }

    if len(populated_values) >= 3:
        date_like_count = sum(
            1 for value in populated_values if _is_date_value(value)
        )
        if date_like_count / len(populated_values) >= 0.8:
            return {
                "column": column_name,
                "reason": "Os valores têm formato de data; o campo foi reservado para análise temporal.",
            }

    distinct_count = len({
        _category_label(value) for value in populated_values
    })
    if (
        row_count >= MIN_ROWS_FOR_HIGH_CARDINALITY_FILTER
        and len(populated_values) >= MIN_ROWS_FOR_HIGH_CARDINALITY_FILTER
        and distinct_count >= MAX_CHART_CATEGORIES
        and distinct_count / len(populated_values) >= HIGH_CARDINALITY_RATIO
    ):
        return {
            "column": column_name,
            "reason": (
                "Muitos valores são únicos "
                f"({distinct_count} categorias em {len(populated_values)} registros); "
                "o campo pode identificar linhas e não gera uma distribuição útil."
            ),
            "distinct_values": distinct_count,
            "populated_values": len(populated_values),
        }

    return None


def _build_row_audit(
    columns: Sequence[dict],
    rows: Sequence[Sequence[Any]],
) -> dict:
    headers = tuple(
        normalize_column_name(str(column.get("name") or "").strip())
        for column in columns
    )

    counts = {
        "empty_rows": 0,
        "repeated_header_rows": 0,
        "possible_summary_rows": 0,
    }
    examples = []

    for row_number, row in enumerate(rows, start=1):
        kind = None
        reason = None

        if all(is_missing(value) for value in row):
            kind = "empty"
            reason = "Linha completamente vazia."
            counts["empty_rows"] += 1
        else:
            normalized_values = tuple(
                normalize_column_name(str(value).strip())
                if not is_missing(value) else ""
                for value in row
            )

            if normalized_values == headers:
                kind = "repeated_header"
                reason = "Linha igual ao cabeçalho da aba."
                counts["repeated_header_rows"] += 1
            elif any(
                value in SUMMARY_ROW_MARKERS
                for value in normalized_values
                if value
            ):
                kind = "possible_summary"
                reason = "Contém um rótulo comum de total ou resumo; precisa de validação."
                counts["possible_summary_rows"] += 1

        if kind and len(examples) < MAX_ROW_AUDIT_EXAMPLES:
            examples.append({
                "row_number": row_number,
                "kind": kind,
                "reason": reason,
            })

    flagged_rows = sum(counts.values())
    return {
        "source_rows": len(rows),
        **counts,
        "rows_flagged_for_review": flagged_rows,
        "examples": examples,
        "examples_truncated": flagged_rows > len(examples),
        "policy": (
            "As linhas sinalizadas permanecem na análise. "
            "A KAEL não exclui registros automaticamente."
        ),
    }


def _build_category_chart(
    column_name: str,
    values: Sequence[Any],
) -> dict | None:
    counts = Counter(_category_label(value) for value in values)

    if len(counts) < 2:
        return None

    ordered = sorted(
        counts.items(),
        key=lambda item: (-item[1], item[0].casefold()),
    )

    has_other = len(ordered) > MAX_CHART_CATEGORIES

    if has_other:
        visible = ordered[:MAX_CHART_CATEGORIES - 1]
        other_count = sum(
            count for _, count in ordered[MAX_CHART_CATEGORIES - 1:]
        )
        visible.append(("Outras categorias", other_count))
    else:
        visible = ordered

    data = [
        {"category": label, "count": count}
        for label, count in visible
    ]

    return {
        "type": "bar",
        "title": f"Distribuição por {column_name}",
        "source_column": column_name,
        "x_key": "category",
        "y_key": "count",
        "total_records": sum(counts.values()),
        "category_count": len(counts),
        "includes_other": has_other,
        "data": data,
    }


def build_dashboard(
    analysis: dict,
    rows: Sequence[Sequence[Any]],
) -> dict:
    if not isinstance(analysis, dict):
        raise ValueError("Resultado da análise inválido.")

    if not isinstance(rows, (list, tuple)):
        raise ValueError("Linhas da planilha em formato inválido.")

    columns = analysis.get("columns", [])
    summaries = analysis.get("numeric_summaries", [])
    outlier_analysis = analysis.get("outlier_analysis", [])

    if not isinstance(columns, list) or not columns:
        raise ValueError("Colunas da análise não encontradas.")

    if len(columns) > MAX_COLUMNS:
        raise ValueError("Quantidade de colunas acima do limite.")

    if len(rows) > MAX_ROWS:
        raise ValueError("Quantidade de linhas acima do limite.")

    row_count = len(rows)
    column_count = len(columns)

    if analysis.get("row_count") != row_count:
        raise ValueError(
            "A quantidade de linhas não corresponde à análise."
        )

    if analysis.get("column_count") != column_count:
        raise ValueError(
            "A quantidade de colunas não corresponde à análise."
        )

    for row in rows:
        if isinstance(row, (str, bytes)):
            raise ValueError("Uma linha possui formato inválido.")

        if len(row) != column_count:
            raise ValueError(
                "Uma linha possui quantidade incorreta de valores."
            )

    categorical_charts = []
    chart_exclusions = []

    for index, column in enumerate(columns):
        column_name = str(column.get("name") or f"Coluna {index + 1}")
        column_type = str(column.get("type") or "unknown")
        values = [row[index] for row in rows]

        exclusion = _chart_exclusion_reason(
            column_name,
            column_type,
            values,
            row_count,
        )
        if exclusion is not None:
            chart_exclusions.append(exclusion)
            continue

        if column_type != "text":
            continue

        chart = _build_category_chart(
            column_name,
            values,
        )

        if chart is not None:
            categorical_charts.append(chart)

    outlier_metrics = [
        {
            "column": metric["column"],
            "unit": metric["unit"],
            "method": metric["method"],
            "sample_size": metric["sample_size"],
            "count": metric["count"],
            "lower_fence": metric["lower_fence"],
            "upper_fence": metric["upper_fence"],
            "outliers": metric["outliers"],
            "examples_truncated": metric["examples_truncated"],
        }
        for metric in outlier_analysis
    ]
    outlier_values = sum(metric["count"] for metric in outlier_metrics)

    numeric_metrics = [
        {
            "column": metric["column"],
            "unit": metric["unit"],
            "count": metric["count"],
            "sum": metric["sum"],
            "average": metric["average"],
            "median": metric["median"],
            "minimum": metric["minimum"],
            "maximum": metric["maximum"],
        }
        for metric in summaries
    ]

    return {
        "version": "1.0",
        "kpis": {
            "total_records": row_count,
            "total_columns": column_count,
            "total_cells": analysis["total_cells"],
            "missing_cells": analysis["missing_cells"],
            "completeness_percent": analysis["completeness_percent"],
            "duplicate_rows": analysis["duplicate_rows"],
            "numeric_columns": len(numeric_metrics),
            "possible_outliers": outlier_values,
        },
        "numeric_metrics": numeric_metrics,
        "outlier_metrics": outlier_metrics,
        "charts": categorical_charts,
        "chart_exclusions": chart_exclusions,
        "row_audit": _build_row_audit(columns, rows),
        "data_quality": {
            "missing_by_column": analysis["missing_by_column"],
            "duplicate_rows": analysis["duplicate_rows"],
            "completeness_percent": analysis["completeness_percent"],
            "possible_outliers": outlier_values,
        },
        "limitations": [
            "Os indicadores representam somente os dados importados.",
            "Valores de unidades diferentes não são misturados.",
            "Tendências temporais ainda não são calculadas.",
            "Valores fora do intervalo IQR exigem revisão contextual e não são automaticamente erros.",
            "Gráficos categóricos usam contagens dos registros.",
        ],
    }
