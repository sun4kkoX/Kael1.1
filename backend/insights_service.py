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
    outlier_analysis = analysis.get("outlier_analysis", [])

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

        outlier_columns = []
        for metric in outlier_analysis:
            outlier_count = int(metric.get("count", 0))
            if outlier_count <= 0:
                continue

            name = metric["column"]
            unit = metric.get("unit", "number")
            lower = format_value(metric.get("lower_fence"), unit)
            upper = format_value(metric.get("upper_fence"), unit)
            outlier_columns.append(name)

            outliers = metric.get("outliers", [])
            examples = outliers[:20]
            example_text = ", ".join(
                f"registro {item['record_index']} ({format_value(item['value'], unit)})"
                for item in examples
            )
            remaining_count = outlier_count - len(examples)
            if remaining_count > 0:
                example_text += f" e mais {remaining_count} registro(s)"
            if metric.get("examples_truncated"):
                example_text += " (amostra limitada a 100 registros)"

            findings.append({
                "code": "possible_outliers",
                "severity": "warning",
                "title": f"Valores fora do intervalo IQR em {name}",
                "description": (
                    f"Foram sinalizados {outlier_count} valor(es) na coluna "
                    f"'{name}' pelo critério IQR (1,5 × IQR). "
                    f"Intervalo calculado: {lower} a {upper}. "
                    f"Registros: {example_text}."
                ),
                "evidence": {
                    "column": name,
                    "unit": unit,
                    "method": metric.get("method"),
                    "sample_size": metric.get("sample_size"),
                    "q1": metric.get("q1"),
                    "q3": metric.get("q3"),
                    "lower_fence": metric.get("lower_fence"),
                    "upper_fence": metric.get("upper_fence"),
                    "outliers": outliers,
                    "examples_truncated": bool(metric.get("examples_truncated")),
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
            or bool(outlier_columns)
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
            "possible_outliers": sum(
                int(item.get("count", 0))
                for item in outlier_analysis
            ),
        },
        "findings": findings,
        "limitations": [
            "A análise é descritiva e não estabelece causalidade.",
            "Previsões e tendências temporais ainda não são calculadas.",
            "Valores fora do intervalo IQR são sinalizações estatísticas, não necessariamente erros.",
            "Os índices de registro contam as linhas de dados após o cabeçalho, na ordem importada.",
            "As conclusões dependem da qualidade dos dados recebidos.",
        ],
    }
