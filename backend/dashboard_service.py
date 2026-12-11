import re
from collections import Counter
from datetime import date, datetime
from typing import Any, Sequence

from analysis_service import (
    MAX_COLUMNS,
    MAX_ROWS,
    is_missing,
    normalize_column_name,
    parse_number,
    json_number,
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
MIN_DATE_PARSE_RATIO = 0.8
MAX_TEMPORAL_METRIC_SERIES = 12


def _category_label(value: Any) -> str:
    if is_missing(value):
        return "Sem preenchimento"

    label = str(value).strip()

    if len(label) > MAX_CATEGORY_LABEL_LENGTH:
        label = label[:MAX_CATEGORY_LABEL_LENGTH - 1] + "…"

    return label


def _parse_date_value(value: Any) -> date | None:
    if isinstance(value, datetime):
        return value.date()

    if isinstance(value, date):
        return value

    if not isinstance(value, str):
        return None

    raw = value.strip()
    if not raw:
        return None

    iso_value = raw[:-1] + "+00:00" if raw.endswith(("Z", "z")) else raw

    try:
        return datetime.fromisoformat(iso_value).date()
    except ValueError:
        pass

    try:
        return date.fromisoformat(raw)
    except ValueError:
        pass

    for date_format in (
        "%d/%m/%Y",
        "%d-%m-%Y",
        "%Y-%m-%d",
        "%d/%m/%Y %H:%M:%S",
        "%d-%m-%Y %H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
    ):
        try:
            return datetime.strptime(raw, date_format).date()
        except ValueError:
            continue

    return None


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
            1 for value in populated_values if _parse_date_value(value) is not None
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


def _build_time_series(
    column_name: str,
    column_type: str,
    values: Sequence[Any],
) -> dict | None:
    if column_type == "identifier":
        return None

    populated_values = [value for value in values if not is_missing(value)]
    if not populated_values:
        return None

    normalized_name = normalize_column_name(column_name)
    name_words = set(re.findall(r"[a-z0-9]+", normalized_name))
    is_date_named = bool(name_words & DATE_COLUMN_WORDS)

    # Generic column names need at least three populated values before they
    # can be treated as dates. Explicit date columns may contain two values.
    if not is_date_named and len(populated_values) < 3:
        return None

    parsed_dates = [
        parsed for value in populated_values
        if (parsed := _parse_date_value(value)) is not None
    ]
    if len(parsed_dates) / len(populated_values) < MIN_DATE_PARSE_RATIO:
        return None

    distinct_dates = sorted(set(parsed_dates))
    if len(distinct_dates) < 2:
        return None

    span_days = (distinct_dates[-1] - distinct_dates[0]).days
    if span_days <= 45:
        granularity = "day"
    elif span_days <= 1095:
        granularity = "month"
    else:
        granularity = "year"

    buckets: dict[str, dict] = {}
    for parsed_date in parsed_dates:
        if granularity == "day":
            key = parsed_date.isoformat()
            label = parsed_date.strftime("%d/%m/%Y")
        elif granularity == "month":
            key = parsed_date.strftime("%Y-%m")
            label = parsed_date.strftime("%m/%Y")
        else:
            key = parsed_date.strftime("%Y")
            label = key

        if key not in buckets:
            buckets[key] = {"period": label, "count": 0}
        buckets[key]["count"] += 1

    return {
        "title": f"Registros por período — {column_name}",
        "source_column": column_name,
        "granularity": granularity,
        "total_records": len(parsed_dates),
        "undated_records": len(values) - len(parsed_dates),
        "data": [buckets[key] for key in sorted(buckets)],
    }



def _period_key_label(value: date, granularity: str) -> tuple[str, str]:
    if granularity == "day":
        return value.isoformat(), value.strftime("%d/%m/%Y")
    if granularity == "month":
        return value.strftime("%Y-%m"), value.strftime("%m/%Y")
    key = value.strftime("%Y")
    return key, key


def _build_temporal_metric_series(
    date_column_name: str,
    date_values: Sequence[Any],
    granularity: str,
    metric_column_name: str,
    metric_unit: str,
    metric_values: Sequence[Any],
) -> dict | None:
    aggregation = "average" if metric_unit == "percent" else "sum"
    buckets: dict[str, dict] = {}
    dated_records = 0
    undated_records = 0

    for date_value, metric_value in zip(date_values, metric_values):
        parsed_date = _parse_date_value(date_value)
        if parsed_date is None:
            undated_records += 1
            continue

        dated_records += 1
        key, label = _period_key_label(parsed_date, granularity)
        if key not in buckets:
            buckets[key] = {
                "period": label,
                "sum": 0,
                "records": 0,
                "missing_values": 0,
            }

        parsed_metric = parse_number(metric_value)
        if parsed_metric is None or parsed_metric[1] != metric_unit:
            buckets[key]["missing_values"] += 1
            continue

        buckets[key]["sum"] += parsed_metric[0]
        buckets[key]["records"] += 1

    if len(buckets) < 2:
        return None

    data = []
    aggregated_records = 0
    missing_metric_values = 0

    for key in sorted(buckets):
        bucket = buckets[key]
        records = bucket["records"]
        missing_metric_values += bucket["missing_values"]
        aggregated_records += records

        value = None
        if records:
            aggregate = (
                bucket["sum"] / records
                if aggregation == "average"
                else bucket["sum"]
            )
            value = json_number(aggregate)

        data.append({
            "period": bucket["period"],
            "value": value,
            "records": records,
            "missing_values": bucket["missing_values"],
        })

    if aggregated_records == 0:
        return None

    aggregation_label = "Média" if aggregation == "average" else "Soma"
    return {
        "title": (
            f"{aggregation_label} de {metric_column_name} por período "
            f"({date_column_name})"
        ),
        "date_column": date_column_name,
        "metric_column": metric_column_name,
        "unit": metric_unit,
        "aggregation": aggregation,
        "granularity": granularity,
        "dated_records": dated_records,
        "undated_records": undated_records,
        "aggregated_records": aggregated_records,
        "missing_metric_values": missing_metric_values,
        "data": data,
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
    time_series = []
    chart_exclusions = []

    for index, column in enumerate(columns):
        column_name = str(column.get("name") or f"Coluna {index + 1}")
        column_type = str(column.get("type") or "unknown")
        values = [row[index] for row in rows]

        temporal_chart = _build_time_series(
            column_name,
            column_type,
            values,
        )
        if temporal_chart is not None:
            time_series.append(temporal_chart)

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

    numeric_units = {
        metric["column"]: metric["unit"]
        for metric in summaries
    }
    temporal_columns = [
        (index, series)
        for index, column in enumerate(columns)
        for series in time_series
        if str(column.get("name") or f"Coluna {index + 1}") == series["source_column"]
    ]
    numeric_columns = [
        (index, str(column.get("name") or f"Coluna {index + 1}"), numeric_units.get(str(column.get("name") or f"Coluna {index + 1}")))
        for index, column in enumerate(columns)
        if column.get("type") == "numeric"
    ]

    temporal_metric_series = []
    temporal_pairs = [
        (date_index, date_series, metric_index, metric_name, metric_unit)
        for date_index, date_series in temporal_columns
        for metric_index, metric_name, metric_unit in numeric_columns
        if metric_unit is not None
    ]
    for date_index, date_series, metric_index, metric_name, metric_unit in temporal_pairs[:MAX_TEMPORAL_METRIC_SERIES]:
        metric_series = _build_temporal_metric_series(
            date_series["source_column"],
            [row[date_index] for row in rows],
            date_series["granularity"],
            metric_name,
            metric_unit,
            [row[metric_index] for row in rows],
        )
        if metric_series is not None:
            temporal_metric_series.append(metric_series)

    temporal_metric_series_truncated = (
        len(temporal_pairs) > MAX_TEMPORAL_METRIC_SERIES
    )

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
        "time_series": time_series,
        "temporal_metric_series": temporal_metric_series,
        "temporal_metric_series_truncated": temporal_metric_series_truncated,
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
            "Métricas numéricas são agregadas por período apenas quando a coluna é reconhecida como numérica; percentuais usam média e outras unidades usam soma.",
            "Valores fora do intervalo IQR exigem revisão contextual e não são automaticamente erros.",
            "Gráficos categóricos usam contagens dos registros.",
        ],
    }
