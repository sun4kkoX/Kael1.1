from io import BytesIO
from pathlib import Path
from datetime import date, datetime

import pandas as pd

MAX_FILE_SIZE = 10 * 1024 * 1024
MAX_ROWS = 5000
MAX_COLUMNS = 100
MAX_PREVIEW_ROWS = 100
MAX_SHEETS = 10


def _json_value(value):
    if pd.isna(value):
        return None

    if isinstance(value, (pd.Timestamp, datetime, date)):
        return value.isoformat()

    if hasattr(value, "item"):
        value = value.item()

    if isinstance(value, float) and not pd.notna(value):
        return None

    return value if isinstance(
        value, (str, int, float, bool, type(None))
    ) else str(value)


def _clean_columns(frame):
    return [
        str(column).strip() if str(column).strip()
        else f"Coluna {index + 1}"
        for index, column in enumerate(frame.columns)
    ]


def _validate_frame(name, frame):
    if frame.shape[0] > MAX_ROWS:
        raise ValueError(
            f"A aba '{name}' ultrapassa o limite de {MAX_ROWS} linhas."
        )

    if frame.shape[1] == 0:
        raise ValueError(f"A aba '{name}' não possui cabeçalhos.")

    if frame.shape[1] > MAX_COLUMNS:
        raise ValueError(
            f"A aba '{name}' ultrapassa o limite de {MAX_COLUMNS} colunas."
        )


def _load_frames(filename, content):
    if not content:
        raise ValueError("O arquivo está vazio.")

    if len(content) > MAX_FILE_SIZE:
        raise ValueError("O arquivo ultrapassa o limite de 10 MB.")

    extension = Path(filename).suffix.lower()

    if extension not in {".xlsx", ".csv"}:
        raise ValueError(
            "Formato não suportado. Envie um arquivo XLSX ou CSV."
        )

    frames = []

    try:
        if extension == ".csv":
            decode_error = None

            for encoding in ("utf-8-sig", "cp1252"):
                try:
                    frame = pd.read_csv(
                        BytesIO(content),
                        sep=None,
                        engine="python",
                        encoding=encoding,
                        dtype=object,
                        nrows=MAX_ROWS + 1,
                    )
                    frames.append(("Dados", frame))
                    break
                except UnicodeDecodeError as error:
                    decode_error = error

            if not frames:
                raise ValueError(
                    "Não foi possível decodificar o CSV."
                ) from decode_error

        else:
            workbook = pd.ExcelFile(
                BytesIO(content),
                engine="openpyxl",
            )

            if len(workbook.sheet_names) > MAX_SHEETS:
                raise ValueError(
                    f"O arquivo ultrapassa o limite de {MAX_SHEETS} abas."
                )

            for sheet_name in workbook.sheet_names:
                frame = pd.read_excel(
                    workbook,
                    sheet_name=sheet_name,
                    dtype=object,
                    nrows=MAX_ROWS + 1,
                )
                frames.append((sheet_name, frame))

    except ValueError:
        raise
    except Exception as error:
        raise ValueError(
            "Não foi possível interpretar a planilha. "
            "Verifique se o arquivo está íntegro."
        ) from error

    if not frames:
        raise ValueError("Nenhuma aba foi encontrada no arquivo.")

    for name, frame in frames:
        _validate_frame(name, frame)

    return Path(filename).name, extension.lstrip("."), frames


def read_spreadsheet(filename, content):
    safe_name, file_format, frames = _load_frames(filename, content)
    sheets = []

    for name, frame in frames:
        columns = _clean_columns(frame)

        preview = [
            [_json_value(value) for value in row]
            for row in frame.head(MAX_PREVIEW_ROWS).itertuples(
                index=False, name=None
            )
        ]

        sheets.append({
            "name": name,
            "columns": columns,
            "row_count": int(len(frame)),
            "column_count": len(columns),
            "preview": preview,
            "preview_truncated": len(frame) > MAX_PREVIEW_ROWS,
        })

    return {
        "filename": safe_name,
        "format": file_format,
        "sheet_count": len(sheets),
        "sheets": sheets,
    }


def read_spreadsheet_for_analysis(filename, content):
    safe_name, file_format, frames = _load_frames(filename, content)
    sheets = []

    for name, frame in frames:
        columns = _clean_columns(frame)

        rows = [
            [_json_value(value) for value in row]
            for row in frame.itertuples(index=False, name=None)
        ]

        sheets.append({
            "name": name,
            "columns": columns,
            "rows": rows,
            "row_count": len(rows),
        })

    return {
        "filename": safe_name,
        "format": file_format,
        "sheets": sheets,
    }
