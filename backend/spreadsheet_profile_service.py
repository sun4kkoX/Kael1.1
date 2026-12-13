"""Structural and semantic profiling for spreadsheet workbooks.

The profiler never changes cell values or fills missing data. It reports inferred
column roles and units with explicit confidence, and audits formulas and layout.
"""
import json
import re
import unicodedata
from collections import Counter
from datetime import date, datetime
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from typing import Any, Sequence


def _normal(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or ""))
    return "".join(ch for ch in text if not unicodedata.combining(ch)).lower().strip()


def _is_empty(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _is_ambiguous_date_text(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    match = re.fullmatch(r"\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4})\s*", value)
    if not match:
        return False
    first, second = int(match.group(1)), int(match.group(2))
    return 1 <= first <= 12 and 1 <= second <= 12 and first != second


def _infer_date_format_values(values: Sequence[Any]) -> str:
    observed = set()
    for value in values:
        if not isinstance(value, str):
            continue
        match = re.fullmatch(r"\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4})\s*", value)
        if not match:
            continue
        first, second = int(match.group(1)), int(match.group(2))
        if first > 12 and 1 <= second <= 12:
            observed.add("DMY")
        elif second > 12 and 1 <= first <= 12:
            observed.add("MDY")
    if len(observed) > 1:
        return "MIXED"
    return next(iter(observed), "")


def _as_date(value: Any, date_format: str = ""):
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if not isinstance(value, str):
        return None
    raw = value.strip()
    if _is_ambiguous_date_text(raw):
        separator = "/" if "/" in raw else "-"
        if date_format == "DMY":
            return datetime.strptime(raw, f"%d{separator}%m{separator}%Y").date()
        if date_format == "MDY":
            return datetime.strptime(raw, f"%m{separator}%d{separator}%Y").date()
        return None
    slash_match = re.fullmatch(r"(\d{1,2})[/-](\d{1,2})[/-](\d{4})", raw)
    if slash_match:
        first, second = int(slash_match.group(1)), int(slash_match.group(2))
        separator = "/" if "/" in raw else "-"
        if second > 12:
            return datetime.strptime(raw, f"%m{separator}%d{separator}%Y").date()
        if first > 12:
            return datetime.strptime(raw, f"%d{separator}%m{separator}%Y").date()
    for pattern in (
        "%Y-%m-%d", "%Y/%m/%d", "%d/%m/%Y", "%d-%m-%Y",
        "%d.%m.%Y", "%Y-%m", "%m/%Y",
    ):
        try:
            parsed = datetime.strptime(raw[:10], pattern)
            return parsed.date()
        except ValueError:
            continue
    return None


def _format_unit(number_format: str, values: Sequence[Any], header: str) -> str:
    fmt = (number_format or "").upper()
    joined = " ".join(str(value) for value in values if not _is_empty(value))
    sample = joined.upper()
    name = _normal(header)

    if "%" in fmt or any(isinstance(value, str) and value.strip().endswith("%") for value in values):
        return "percentual"
    if "R$" in fmt or "R$" in sample or "BRL" in fmt:
        return "BRL (R$)"
    if "US$" in fmt or "US$" in sample:
        return "USD (US$)"
    if "€" in fmt or "€" in sample:
        return "EUR (€)"
    if "$" in fmt or "$" in sample:
        return "moeda não identificada ($)"
    if any(term in name for term in ("hora", "horas", "duracao", "tempo")):
        return "horas/tempo (unidade inferida pelo cabeçalho)"
    if any(term in name for term in ("quantidade", "qtd", "unidades", "estoque", "pecas")):
        return "unidades (inferido pelo cabeçalho)"
    if any(term in name for term in ("data", "date", "mes", "periodo")):
        return "data/período"
    return "não identificada"


def _meaning(header: str) -> tuple[str, str]:
    name = _normal(header)
    rules = [
        (("receita liquida", "faturamento liquido"), "receita_líquida", "Receita após deduções; confirmar quais deduções a empresa considera."),
        (("receita bruta", "faturamento bruto"), "receita_bruta", "Receita antes de deduções, conforme o cabeçalho."),
        (("margem", "margin"), "margem", "Indicador de margem; a fórmula e a base percentual precisam ser confirmadas."),
        (("churn", "cancelamento", "clientes perdidos"), "churn", "Indicador de perda/cancelamento; período e denominador precisam ser confirmados."),
        (("ticket medio", "ticket médio"), "ticket_médio", "Valor médio por venda/pedido; verificar a definição e o denominador."),
        (("despesa", "gasto", "custo", "pagamento", "compra"), "despesa", "Valor relacionado a despesa/gasto, inferido pelo cabeçalho."),
        (("receita", "venda", "faturamento", "faturado"), "receita", "Valor relacionado a receita/venda, inferido pelo cabeçalho."),
        (("quantidade", "qtd", "unidades", "estoque", "pecas"), "quantidade", "Contagem de itens/unidades, inferida pelo cabeçalho."),
        (("data", "date", "periodo", "mês", "mes"), "data/período", "Campo temporal, inferido pelo cabeçalho."),
        (("categoria", "tipo", "classificacao", "fornecedor", "cliente", "produto", "estabelecimento"), "categoria/grupo", "Campo descritivo que pode agrupar registros."),
        (("id", "codigo", "cpf", "cnpj", "sku"), "identificador", "Código identificador; não deve ser somado."),
    ]
    for terms, role, description in rules:
        if any(term in name for term in terms):
            return role, description
    return "não identificado", "O significado não pode ser determinado apenas pelo nome."


def _value_type(value: Any, number_format: str = "") -> str:
    if _is_empty(value):
        return "vazio"
    if isinstance(value, bool):
        return "booleano"
    if isinstance(value, (datetime, date)):
        return "data"
    fmt = (number_format or "").upper()
    if "%" in fmt or (isinstance(value, str) and value.strip().endswith("%")):
        return "porcentagem"
    if any(symbol in fmt for symbol in ("R$", "US$", "€", "$")) or (
        isinstance(value, str) and value.strip().startswith(("R$", "US$", "€", "$"))
    ):
        return "moeda"
    if isinstance(value, (int, float, Decimal)):
        if "Y" in fmt and any(token in fmt for token in ("D", "M")):
            return "data"
        return "número"
    if isinstance(value, str):
        if _as_date(value):
            return "data"
        return "texto"
    return "texto"


def _formula_signature(formula: str) -> str:
    normalized = formula.upper()
    return re.sub(r"(?<![A-Z0-9_])\$?[A-Z]{1,3}\$?\d+", "CELL", normalized)


def _classify_non_data_row(row: Sequence[Any]) -> str | None:
    labels = [
        _normal(value)
        for value in row[: min(3, len(row))]
        if isinstance(value, str) and value.strip()
    ]
    if not labels:
        return None
    label = labels[0].rstrip(":").strip()
    if re.fullmatch(
        r"(total|total geral|subtotal|sub total|total do periodo|saldo final|media geral|grand total)",
        label,
    ):
        return "summary"
    if re.match(r"^(observacao|obs\.?|nota|comentario|comentarios)(\b|:)", label):
        return "observation"
    return None


def _profile_sheet(
    sheet_name: str,
    columns: Sequence[str],
    rows: Sequence[Sequence[Any]],
    worksheet=None,
    cached_worksheet=None,
    header_row: int = 1,
    blank_rows_before_cleanup: int = 0,
    preamble_rows: int = 0,
    source_row_numbers: Sequence[int] = (),
) -> dict:
    non_data_kinds = {
        row_index: kind
        for row_index, row in enumerate(rows)
        if (kind := _classify_non_data_row(row)) is not None
    }
    data_row_indexes = [
        row_index for row_index in range(len(rows))
        if row_index not in non_data_kinds
    ]
    data_rows = [rows[row_index] for row_index in data_row_indexes]
    actual_source_rows = (
        list(source_row_numbers)
        if len(source_row_numbers) == len(rows)
        else list(range(header_row + 1, header_row + len(rows) + 1))
    )

    column_profiles = []
    date_values = []
    formula_cell_count = 0
    formula_error_count = 0
    uncalculated_formula_count = 0
    # Keep a bounded, workbook-wide list for precise structural questions.
    formula_details = []
    max_formula_details = 100

    for index, name in enumerate(columns):
        values = [row[index] if index < len(row) else None for row in data_rows]
        cells = []
        formulas = []
        cached_results = []
        formula_errors = []
        formats = []
        column_uncalculated_formulas = 0
        formula_data_count = 0
        formula_summary_count = 0
        if worksheet is not None:
            for data_index, row_number in enumerate(actual_source_rows):
                row_kind = non_data_kinds.get(data_index)
                cell = worksheet.cell(row=row_number, column=index + 1)
                raw = cell.value
                formats.append(cell.number_format or "")
                if isinstance(raw, str) and raw.startswith("="):
                    formula_cell_count += 1
                    cached_cell = (
                        cached_worksheet.cell(row=row_number, column=index + 1)
                        if cached_worksheet is not None else None
                    )
                    cached = cached_cell.value if cached_cell is not None else None
                    cached_results.append(cached)
                    formulas.append({
                        "cell": cell.coordinate,
                        "formula": raw[:240],
                        "cached_result": str(cached)[:120] if cached is not None else None,
                        "row_kind": row_kind or "data",
                    })
                    if len(formula_details) < max_formula_details:
                        formula_details.append({
                            "cell": cell.coordinate,
                            "column": str(name),
                            "formula": raw[:160],
                            "cached_result": str(cached)[:80] if cached is not None else None,
                            "row_kind": row_kind or "data",
                        })
                    if row_kind is None:
                        formula_data_count += 1
                    elif row_kind == "summary":
                        formula_summary_count += 1
                    if cached is None:
                        uncalculated_formula_count += 1
                        column_uncalculated_formulas += 1
                    if "#REF!" in raw.upper():
                        formula_errors.append(cell.coordinate)
                    if cached_cell is not None and cached_cell.data_type == "e":
                        formula_errors.append(cell.coordinate)
                        formula_error_count += 1
                if cell.data_type == "e":
                    formula_errors.append(cell.coordinate)
                    formula_error_count += 1
        sample_format = Counter(fmt for fmt in formats if fmt).most_common(1)
        number_format = sample_format[0][0] if sample_format else ""
        if worksheet is not None and len(actual_source_rows) == len(rows):
            types = Counter(
                _value_type(
                    values[data_index],
                    worksheet.cell(
                        row=actual_source_rows[row_index],
                        column=index + 1,
                    ).number_format or "",
                )
                for data_index, row_index in enumerate(data_row_indexes)
                if not _is_empty(values[data_index])
            )
        else:
            types = Counter(
                _value_type(value, number_format)
                for value in values
                if not _is_empty(value)
            )
        non_empty_values = [value for value in values if not _is_empty(value)]
        missing = len(values) - len(non_empty_values)
        unique_values = len({str(value).strip().casefold() for value in non_empty_values})
        date_format = _infer_date_format_values(non_empty_values)
        dates = [
            parsed for value in non_empty_values
            if (parsed := _as_date(value, date_format))
        ]
        ambiguous_dates = sum(
            _is_ambiguous_date_text(value)
            for value in non_empty_values
            if date_format not in {"DMY", "MDY"}
        )
        date_values.extend(dates)

        role, meaning = _meaning(name)
        unit = _format_unit(number_format, non_empty_values[:100], name)
        formulas_count = len(formulas)
        manual_count = max(0, len(non_empty_values) - formula_data_count)
        signatures = {_formula_signature(item["formula"]) for item in formulas}
        formula_state = "sem fórmulas detectadas"
        if formulas_count:
            formula_state = "fórmulas presentes; resultado em cache disponível"
            if column_uncalculated_formulas:
                formula_state = "há fórmulas sem resultado calculado em cache"
            if len(signatures) > 1:
                formula_state = "padrões de fórmula diferentes; revisar consistência"
            if formula_errors:
                formula_state = "possíveis referências/fórmulas com erro"
        if role in {"margem", "churn", "ticket_médio", "receita_líquida"} and not formulas_count:
            definition_status = "definição empresarial não comprovada; não calcular por suposição"
        else:
            definition_status = "inferido pelo cabeçalho e/ou fórmula; confirmar com o responsável pelos dados"

        column_profiles.append({
            "name": str(name),
            "meaning": role,
            "meaning_note": meaning,
            "unit": unit,
            "number_format": number_format[:120],
            "detected_types": dict(types),
            "non_empty_values": len(non_empty_values),
            "missing_values": missing,
            "distinct_values": unique_values,
            "formula_count": formulas_count,
            "formula_data_count": formula_data_count,
            "formula_summary_count": formula_summary_count,
            "data_row_count": len(data_rows),
            "manual_value_count_estimate": manual_count,
            "formula_examples": formulas[:3],
            "formula_error_cells": sorted(set(formula_errors))[:10],
            "formula_state": formula_state,
            "uncalculated_formula_count": column_uncalculated_formulas,
            "business_definition": definition_status,
                "date_min": min(dates).isoformat() if dates else None,
            "date_max": max(dates).isoformat() if dates else None,
            "date_format": date_format or "not_inferred",
            "ambiguous_date_count": ambiguous_dates,
        })

    non_empty_rows = [row for row in rows if any(not _is_empty(value) for value in row)]
    blank_rows = len(rows) - len(non_empty_rows) + blank_rows_before_cleanup
    signatures = Counter(
        json.dumps(list(row), ensure_ascii=False, sort_keys=True, default=str)
        for row in non_empty_rows
    )
    duplicate_excess = sum(count - 1 for count in signatures.values() if count > 1)
    non_data_rows = [
        {
            "data_row_index": index,
            "sheet_row_number": int(actual_source_rows[index]),
            "kind": kind,
        }
        for index, kind in non_data_kinds.items()
    ]
    summary_row_indexes = [
        item["data_row_index"] for item in non_data_rows
        if item["kind"] == "summary"
    ]
    observation_row_indexes = [
        item["data_row_index"] for item in non_data_rows
        if item["kind"] == "observation"
    ]
    summary_row_count = len(summary_row_indexes)

    merged_ranges = []
    auto_filter_range = None
    table_filter_ranges = []
    table_details = []
    active_filter_columns = []
    hidden_rows = 0
    if worksheet is not None:
        merged_ranges = [str(item) for item in list(worksheet.merged_cells.ranges)[:30]]
        auto_filter_range = worksheet.auto_filter.ref
        if auto_filter_range:
            for item in getattr(worksheet.auto_filter, "filterColumn", []) or []:
                active_filter_columns.append({
                    "range": auto_filter_range,
                    "column_index": getattr(item, "colId", None),
                })
        for table in worksheet.tables.values():
            table_filter_ranges.append(str(table.ref))
            table_filter = getattr(table, "autoFilter", None)
            table_filter_columns = getattr(table_filter, "filterColumn", []) or []
            table_details.append({
                "name": str(getattr(table, "displayName", "")),
                "ref": str(table.ref),
                "has_filter": table_filter is not None or bool(table.ref),
                "active_filter_count": len(table_filter_columns),
            })
            if table_filter is not None:
                for item in table_filter_columns:
                    active_filter_columns.append({
                        "range": str(table.ref),
                        "column_index": getattr(item, "colId", None),
                    })
        hidden_rows = sum(
            1 for _, dimension in worksheet.row_dimensions.items()
            if dimension.hidden
        )
    if auto_filter_range is None and table_filter_ranges:
        auto_filter_range = ", ".join(table_filter_ranges[:10])
    formula_pattern_summary = []

    for profile in column_profiles:
        if profile["formula_count"] or profile["formula_state"] != "sem fórmulas detectadas":
            formula_pattern_summary.append({
                "column": profile["name"],
                "state": profile["formula_state"],
                "count": profile["formula_count"],
            })

    warnings = []
    if merged_ranges:
        warnings.append("Há células mescladas; os valores mesclados não foram preenchidos automaticamente.")
    if auto_filter_range:
        if active_filter_columns:
            filter_description = ", ".join(
                f"{item['range']} (coluna {item['column_index'] + 1})"
                if item.get("column_index") is not None else str(item["range"])
                for item in active_filter_columns[:8]
            )
            warnings.append(
                f"Há critério(s) de filtro ativo(s): {filter_description}. "
                "A análise considera todos os registros carregados, não apenas os visíveis na tela."
            )
        else:
            warnings.append(
                f"Há filtro de tabela configurado ({auto_filter_range}); "
                "a análise considera todos os registros carregados."
            )
    if hidden_rows:
        warnings.append(
            f"Foram detectadas {hidden_rows} linhas ocultas; elas não são removidas automaticamente da análise."
        )
    if duplicate_excess:
        warnings.append(
            f"Foram detectadas {duplicate_excess} repetição(ões) exata(s) de linha; foram mantidas, pois podem ser transações legítimas."
        )
    if summary_row_count:
        warnings.append(
            f"Foram identificadas {summary_row_count} linha(s) com rótulo de total/subtotal; confira para evitar dupla contagem."
        )
    if uncalculated_formula_count:
        warnings.append(
            f"{uncalculated_formula_count} fórmula(s) não possuem resultado salvo em cache; a KAEL não inventa o resultado."
        )
    if formula_error_count or any(p["formula_error_cells"] for p in column_profiles):
        warnings.append("Há células com erro ou referência quebrada em fórmulas.")
    if date_values:
        warnings.append(
            f"Período de datas não ambíguas identificado: {min(date_values).isoformat()} a {max(date_values).isoformat()}."
        )
    ambiguous_date_total = sum(
        profile["ambiguous_date_count"] for profile in column_profiles
    )
    if ambiguous_date_total:
        warnings.append(
            f"Foram encontradas {ambiguous_date_total} data(s) ambígua(s) que podem ser dia/mês ou mês/dia; a KAEL não escolheu uma interpretação."
        )

    return {
        "sheet_name": sheet_name,
        "header_row": header_row,
        "data_start_row": header_row + 1,
        "preamble_rows": preamble_rows,
        "row_count": len(rows),
        "data_row_count": len(data_rows),
        "column_count": len(columns),
        "blank_rows": blank_rows,
        "exact_duplicate_rows": duplicate_excess,
        "possible_summary_rows": summary_row_count,
        "summary_row_indexes": summary_row_indexes,
        "observation_row_indexes": observation_row_indexes,
        "non_data_rows": non_data_rows[:100],
        "ambiguous_date_count": ambiguous_date_total,
        "merged_ranges": merged_ranges,
        "auto_filter_range": auto_filter_range,
        "table_filter_ranges": table_filter_ranges[:10],
        "tables": table_details[:20],
        "active_filter_columns": active_filter_columns[:20],
        "active_filter_count": len(active_filter_columns),
        "formula_details": formula_details,
        "formula_details_truncated": formula_cell_count > len(formula_details),
        "hidden_rows": hidden_rows,
        "formula_count": formula_cell_count,
        "formula_error_count": formula_error_count,
        "uncalculated_formula_count": uncalculated_formula_count,
        "date_period_start": min(date_values).isoformat() if date_values else None,
        "date_period_end": max(date_values).isoformat() if date_values else None,
        "columns": column_profiles,
        "formula_audit": formula_pattern_summary,
        "warnings": warnings,
        "limits": {
            "rows_analyzed": len(rows),
            "row_limit": 5000,
            "columns_analyzed": len(columns),
            "column_limit": 100,
        },
    }


def build_spreadsheet_profiles(
    filename: str,
    content: bytes,
    sheets: Sequence[dict],
) -> dict[str, dict]:
    """Build safe metadata for each parsed sheet; never returns raw cell data."""
    extension = Path(filename).suffix.lower()
    formula_book = None
    cached_book = None
    if extension in {".xlsx", ".xlsm"}:
        try:
            from openpyxl import load_workbook

            formula_book = load_workbook(
                BytesIO(content), read_only=False, data_only=False,
                keep_links=False,
            )
            cached_book = load_workbook(
                BytesIO(content), read_only=False, data_only=True,
                keep_links=False,
            )
        except Exception:
            formula_book = None
            cached_book = None

    profiles = {}
    try:
        for sheet in sheets:
            name = sheet["name"]
            worksheet = formula_book[name] if formula_book and name in formula_book.sheetnames else None
            cached = cached_book[name] if cached_book and name in cached_book.sheetnames else None
            profiles[name] = _profile_sheet(
                name,
                sheet["columns"],
                sheet["rows"],
                worksheet,
                cached,
                int(sheet.get("header_row", 1)),
                int(sheet.get("blank_rows", 0)),
                int(sheet.get("preamble_rows", 0)),
                sheet.get("source_row_numbers", []),
            )
    finally:
        if formula_book is not None:
            formula_book.close()
        if cached_book is not None:
            cached_book.close()
    return profiles
