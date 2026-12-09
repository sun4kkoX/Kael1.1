from collections import Counter
from typing import Any, Sequence

from analysis_service import (
    MAX_COLUMNS,
    MAX_ROWS,
    is_missing,
)


MAX_CHART_CATEGORIES = 10
MAX_CATEGORY_LABEL_LENGTH = 120


def _category_label(value: Any) -> str:
    if is_missing(value):
        return "Sem preenchimento"

    label = str(value).strip()

    if len(label) > MAX_CATEGORY_LABEL_LENGTH:
        label = label[:MAX_CATEGORY_LABEL_LENGTH - 1] + "…"

    return label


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

    for index, column in enumerate(columns):
        if column.get("type") != "text":
            continue

        values = [row[index] for row in rows]

        chart = _build_category_chart(
            column["name"],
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
