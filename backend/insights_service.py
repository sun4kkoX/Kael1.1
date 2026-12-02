from decimal import Decimal, InvalidOperation


def format_number(value):
    if value is None:
        return "não disponível"

    try:
        number = Decimal(str(value))
        if not number.is_finite():
            return "não disponível"
    except (InvalidOperation, ValueError):
        return "não disponível"

    raw = format(number.normalize(), "f")
    sign = ""

    if raw.startswith("-"):
        sign = "-"
        raw = raw[1:]

    whole, separator, fraction = raw.partition(".")
    groups = []

    while whole:
        groups.insert(0, whole[-3:])
        whole = whole[:-3]

    formatted = sign + ".".join(groups)

    if separator and fraction:
        formatted += "," + fraction

    return formatted


def format_value(value, unit):
    number = format_number(value)

    if unit == "BRL":
        return f"R$ {number}"
    if unit == "USD":
        return f"US$ {number}"
    if unit == "EUR":
        return f"€ {number}"
    if unit == "percent":
        return f"{number}%"
    if unit == "currency":
        return f"$ {number}"

    return number


def generate_insights(analysis: dict) -> dict:
    if not isinstance(analysis, dict):
        raise ValueError("Resultado de análise inválido.")

    row_count = int(analysis.get("row_count", 0))
    column_count = int(analysis.get("column_count", 0))
    missing_cells = int(analysis.get("missing_cells", 0))
    duplicate_rows = int(analysis.get("duplicate_rows", 0))
    completeness = analysis.get("completeness_percent")

    columns = analysis.get("columns", [])
    numeric_summaries = analysis.get("numeric_summaries", [])

    mixed_columns = [
        column["name"]
        for column in columns
        if column.get("type") == "mixed"
    ]

    findings = []

    if row_count == 0:
        findings.append({
            "code": "no_data",
            "severity": "warning",
            "title": "Nenhum registro encontrado",
            "description": (
                "A aba não contém linhas de dados para análise."
            ),
            "evidence": {"row_count": 0},
        })

        status = "no_data"
        headline = "Não há registros suficientes para analisar."

    else:
        if missing_cells > 0:
            affected_columns = [
                item["column"]
                for item in analysis.get("missing_by_column", [])
                if item.get("count", 0) > 0
            ]

            findings.append({
                "code": "missing_values",
                "severity": "warning",
                "title": "Células vazias encontradas",
                "description": (
                    f"Foram encontradas {missing_cells} células vazias. "
                    f"A completude dos dados é de "
                    f"{format_number(completeness)}%."
                ),
                "evidence": {
                    "missing_cells": missing_cells,
                    "completeness_percent": completeness,
                    "affected_columns": affected_columns,
                },
            })

        if duplicate_rows > 0:
            findings.append({
                "code": "duplicate_rows",
                "severity": "warning",
                "title": "Linhas repetidas encontradas",
                "description": (
                    f"Foram identificadas {duplicate_rows} linhas "
                    "repetidas integralmente."
                ),
                "evidence": {
                    "duplicate_rows": duplicate_rows,
                },
            })

        if mixed_columns:
            findings.append({
                "code": "mixed_numeric_units",
                "severity": "warning",
                "title": "Unidades numéricas diferentes",
                "description": (
                    "Não foram calculados indicadores agregados para "
                    "estas colunas porque os valores apresentam "
                    "unidades ou formatos numéricos diferentes."
                ),
                "evidence": {
                    "columns": mixed_columns,
                },
            })

        for metric in numeric_summaries:
            name = metric["column"]
            unit = metric.get("unit", "number")
            count = metric.get("count", 0)

            average = format_value(metric.get("average"), unit)
            median = format_value(metric.get("median"), unit)
            minimum = format_value(metric.get("minimum"), unit)
            maximum = format_value(metric.get("maximum"), unit)

            description = (
                f"Foram analisados {count} valores válidos na coluna "
                f"'{name}'. Média: {average}; mediana: {median}; "
                f"menor valor: {minimum}; maior valor: {maximum}."
            )

            evidence = {
                "column": name,
                "count": count,
                "unit": unit,
                "average": metric.get("average"),
                "median": metric.get("median"),
                "minimum": metric.get("minimum"),
                "maximum": metric.get("maximum"),
                "sum": metric.get("sum"),
            }

            findings.append({
                "code": "numeric_summary",
                "severity": "info",
                "title": f"Resumo de {name}",
                "description": description,
                "evidence": evidence,
            })

        has_warnings = (
            missing_cells > 0
            or duplicate_rows > 0
            or bool(mixed_columns)
        )

        if has_warnings:
            status = "attention"
            headline = (
                "A análise encontrou pontos que merecem revisão."
            )
        else:
            status = "ok"
            headline = (
                "Análise concluída sem alertas de qualidade "
                "detectados nesta verificação."
            )

    return {
        "status": status,
        "headline": headline,
        "summary": {
            "rows": row_count,
            "columns": column_count,
            "missing_cells": missing_cells,
            "completeness_percent": completeness,
            "duplicate_rows": duplicate_rows,
            "numeric_columns": len(numeric_summaries),
        },
        "findings": findings,
        "limitations": [
            "A análise é descritiva e não estabelece causalidade.",
            "Previsões e tendências temporais ainda não são calculadas.",
            "As conclusões dependem da qualidade dos dados recebidos.",
        ],
    }
