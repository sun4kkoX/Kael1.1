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

    if isinstance(value, float):
        if not pd.notna(value):
            return None

    return value if isinstance(
        value, (str, int, float, bool, type(None))
    ) else str(value)


def _build_sheet(name: str, frame: pd.DataFrame) -> dict:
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

    columns = [
        str(column).strip() if str(column).strip()
        else f"Coluna {index + 1}"
        for index, column in enumerate(frame.columns)
    ]

    preview = [
        [_json_value(value) for value in row]
        for row in frame.head(MAX_PREVIEW_ROWS).itertuples(
            index=False, name=None
        )
    ]

    return {
        "name": name,
        "columns": columns,
        "row_count": int(len(frame)),
        "column_count": int(len(columns)),
        "preview": preview,
        "preview_truncated": len(frame) > MAX_PREVIEW_ROWS,
    }


def read_spreadsheet(filename: str, content: bytes) -> dict:
    if not content:
        raise ValueError("O arquivo está vazio.")

    if len(content) > MAX_FILE_SIZE:
        raise ValueError("O arquivo ultrapassa o limite de 10 MB.")

    extension = Path(filename).suffix.lower()

    if extension not in {".xlsx", ".csv"}:
        raise ValueError(
            "Formato não suportado. Envie um arquivo XLSX ou CSV."
        )

    sheets = []

    try:
        if extension == ".csv":
            frame = None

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
                    break
                except UnicodeDecodeError:
                    continue

            if frame is None:
                raise ValueError("Não foi possível decodificar o CSV.")

            sheets.append(_build_sheet("Dados", frame))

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
                sheets.append(_build_sheet(sheet_name, frame))

    except ValueError:
        raise
    except Exception as error:
        raise ValueError(
            "Não foi possível interpretar a planilha. "
            "Verifique se o arquivo está íntegro."
        ) from error

    if not sheets:
        raise ValueError("Nenhuma aba foi encontrada no arquivo.")

    return {
        "filename": Path(filename).name,
        "format": extension.lstrip("."),
        "sheet_count": len(sheets),
        "sheets": sheets,
    }
