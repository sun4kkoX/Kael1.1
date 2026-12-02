import math
import re
import unicodedata
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from numbers import Number
from typing import Any, Sequence


MAX_ROWS = 5000
MAX_COLUMNS = 100

IDENTIFIER_WORDS = {
    "id", "codigo", "cpf", "cnpj", "cep",
    "telefone", "celular", "matricula",
    "sku", "serial", "documento",
}


def is_missing(value: Any) -> bool:
    if value is None:
        return True

    if isinstance(value, str):
        return not value.strip()

    try:
        result = value != value
        return bool(result)
    except (TypeError, ValueError):
        return False


def normalize_column_name(name: str) -> str:
    normalized = unicodedata.normalize("NFKD", name)
    normalized = "".join(
        char for char in normalized
        if not unicodedata.combining(char)
    )
    return normalized.lower()


def is_identifier_column(name: str) -> bool:
    words = set(re.findall(
        r"[a-z0-9]+",
        normalize_column_name(name),
    ))
    return bool(words & IDENTIFIER_WORDS)


def parse_number(value: Any):
    if is_missing(value) or isinstance(value, bool):
        return None

    unit = "number"

    if isinstance(value, Number) or isinstance(value, Decimal):
        try:
            number = Decimal(str(value))
            return (number, unit) if number.is_finite() else None
        except (InvalidOperation, ValueError):
            return None

    if not isinstance(value, str):
        return None

    raw = value.strip().replace("\u00a0", "").replace(" ", "")

    if raw.startswith("R$"):
        unit = "BRL"
        raw = raw[2:]
    elif raw.startswith("US$"):
        unit = "USD"
        raw = raw[3:]
    elif raw.startswith("$"):
        unit = "currency"
        raw = raw[1:]
    elif raw.startswith("€"):
        unit = "EUR"
        raw = raw[1:]

    if raw.endswith("%"):
        unit = "percent"
        raw = raw[:-1]

    if "," in raw and "." in raw:
        if raw.rfind(",") > raw.rfind("."):
            raw = raw.replace(".", "").replace(",", ".")
        else:
            raw = raw.replace(",", "")
    elif "," in raw:
        raw = raw.replace(",", ".")

    if not re.fullmatch(
        r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?",
        raw,
    ):
        return None

    try:
        number = Decimal(raw)
        return (number, unit) if number.is_finite() else None
    except InvalidOperation:
        return None


def json_number(value: Decimal):
    if value == value.to_integral_value():
        return int(value)

    return float(value)


def duplicate_key(value: Any):
    if is_missing(value):
        return ("missing",)

    if isinstance(value, (datetime, date)):
        return ("date", value.isoformat())

    return (type(value).__name__, str(value).strip())


def analyze_table(
    columns: Sequence[str],
    rows: Sequence[Sequence[Any]],
) -> dict:
    if not columns:
        raise ValueError("A tabela precisa ter pelo menos uma coluna.")

    if len(columns) > MAX_COLUMNS:
        raise ValueError(
            f"A tabela ultrapassa o limite de {MAX_COLUMNS} colunas."
        )

    if len(rows) > MAX_ROWS:
        raise ValueError(
            f"A tabela ultrapassa o limite de {MAX_ROWS} linhas."
        )

    names = [
        str(name).strip() or f"Coluna {index + 1}"
        for index, name in enumerate(columns)
    ]

    if len(set(names)) != len(names):
        raise ValueError("A tabela possui nomes de colunas duplicados.")

    normalized_rows = []

    for row in rows:
        if isinstance(row, (str, bytes)):
            raise ValueError("Uma linha possui formato inválido.")

        if len(row) > len(names):
            raise ValueError("Uma linha possui mais valores que colunas.")

        normalized_rows.append(
            list(row) + [None] * (len(names) - len(row))
        )

    row_count = len(normalized_rows)
    column_count = len(names)
    total_cells = row_count * column_count

    missing_by_column = []
    column_analysis = []
    numeric_summaries = []

    for index, name in enumerate(names):
        values = [row[index] for row in normalized_rows]
        filled_values = [
            value for value in values
            if not is_missing(value)
        ]

        missing_count = row_count - len(filled_values)

        missing_by_column.append({
            "column": name,
            "count": missing_count,
        })

        column_result = {
            "name": name,
            "filled": len(filled_values),
            "missing": missing_count,
        }

        if not filled_values:
            column_result["type"] = "empty"
            column_analysis.append(column_result)
            continue

        if is_identifier_column(name):
            column_result["type"] = "identifier"
            column_analysis.append(column_result)
            continue

        parsed = [parse_number(value) for value in filled_values]

        if all(item is not None for item in parsed):
            units = {item[1] for item in parsed}

            if len(units) == 1:
                unit = units.pop()
                numbers = sorted(item[0] for item in parsed)

                total = sum(numbers, Decimal("0"))
                count = len(numbers)
                average = total / count

                middle = count // 2

                if count % 2:
                    median = numbers[middle]
                else:
                    median = (
                        numbers[middle - 1] + numbers[middle]
                    ) / Decimal("2")

                summary = {
                    "column": name,
                    "count": count,
                    "unit": unit,
                    "sum": (
                        None if unit == "percent"
                        else json_number(total)
                    ),
                    "average": json_number(average),
                    "median": json_number(median),
                    "minimum": json_number(numbers[0]),
                    "maximum": json_number(numbers[-1]),
                }

                numeric_summaries.append(summary)
                column_result["type"] = "numeric"
                column_result["summary"] = summary
            else:
                column_result["type"] = "mixed"
        else:
            column_result["type"] = "text"

        column_analysis.append(column_result)

    seen_rows = set()
    duplicate_count = 0

    for row in normalized_rows:
        key = tuple(duplicate_key(value) for value in row)

        if key in seen_rows:
            duplicate_count += 1
        else:
            seen_rows.add(key)

    missing_cells = sum(
        item["count"] for item in missing_by_column
    )

    completeness = (
        round((total_cells - missing_cells) / total_cells * 100, 2)
        if total_cells else None
    )

    return {
        "row_count": row_count,
        "column_count": column_count,
        "total_cells": total_cells,
        "missing_cells": missing_cells,
        "completeness_percent": completeness,
        "duplicate_rows": duplicate_count,
        "columns": column_analysis,
        "missing_by_column": missing_by_column,
        "numeric_summaries": numeric_summaries,
    }
