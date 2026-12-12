import csv
import io
import posixpath
import zipfile
from datetime import date, datetime
from io import BytesIO
from pathlib import Path

import pandas as pd

from spreadsheet_profile_service import build_spreadsheet_profiles

MAX_FILE_SIZE = 10 * 1024 * 1024
MAX_ROWS = 5000
MAX_COLUMNS = 100
MAX_PREVIEW_ROWS = 100
MAX_SHEETS = 10

# XLSX is a ZIP/XML container. These limits are checked before openpyxl parses
# any workbook XML, reducing ZIP-bomb, XML-bomb and pathological archive risk.
MAX_XLSX_MEMBERS = 2000
MAX_XLSX_MEMBER_SIZE = 32 * 1024 * 1024
MAX_XLSX_UNCOMPRESSED_SIZE = 64 * 1024 * 1024
MAX_XLSX_COMPRESSION_RATIO = 200
MAX_CSV_FIELD_SIZE = 1 * 1024 * 1024
LEGACY_XLS_SIGNATURE = bytes.fromhex("d0cf11e0a1b11ae1")

NON_CSV_BINARY_SIGNATURES = (
    b"PK\x03\x04",
    b"%PDF-",
    b"\x7fELF",
    b"MZ",
    b"\x89PNG\r\n\x1a\n",
    b"\xff\xd8\xff",
    b"GIF87a",
    b"GIF89a",
    b"\x1f\x8b",
    b"Rar!\x1a\x07",
    b"7z\xbc\xaf\x27\x1c",
)

NON_CSV_TEXT_PREFIXES = (
    "<!doctype html",
    "<html",
    "<?xml",
    "<svg",
)

FORBIDDEN_XLSX_PATHS = (
    "xl/externallinks/",
    "xl/embeddings/",
    "xl/activex/",
    "xl/macrosheets/",
    "xl/dialogsheets/",
)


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
    used = set()
    columns = []
    for index, column in enumerate(frame.columns):
        base = str(column).strip() if str(column).strip() else f"Coluna {index + 1}"
        candidate = base
        suffix = 1
        while candidate in used:
            candidate = f"{base}.{suffix}"
            suffix += 1
        used.add(candidate)
        columns.append(candidate)
    return columns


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


def _validate_csv_header(content: bytes) -> None:
    """Validate that a .csv upload is text before parsing its header."""
    if any(content.startswith(signature) for signature in NON_CSV_BINARY_SIGNATURES):
        raise ValueError(
            "O conteúdo do arquivo não corresponde a um CSV de texto."
        )

    if b"\x00" in content:
        raise ValueError(
            "O arquivo contém bytes nulos e não pode ser interpretado como CSV."
        )

    decoded = None
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            decoded = content.decode(encoding)
            break
        except UnicodeDecodeError:
            continue

    if decoded is None:
        raise ValueError("Não foi possível decodificar o CSV.")

    normalized_prefix = decoded.lstrip("\ufeff \t\r\n").casefold()
    if normalized_prefix.startswith(NON_CSV_TEXT_PREFIXES):
        raise ValueError(
            "O conteúdo parece ser HTML, XML ou outro documento, não um CSV."
        )

    sample = decoded[:8192]
    control_characters = sum(
        (ord(character) < 32 and character not in "\r\n\t")
        or 127 <= ord(character) <= 159
        for character in sample
    )
    if control_characters > max(2, len(sample) // 100):
        raise ValueError(
            "O arquivo contém caracteres de controle incompatíveis com CSV."
        )

    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;|\t")
        delimiter = dialect.delimiter
    except csv.Error:
        delimiter = ","

    try:
        csv.field_size_limit(MAX_CSV_FIELD_SIZE)
        reader = csv.reader(io.StringIO(decoded), delimiter=delimiter, strict=True)
        header = next(
            (row for row in reader if any(field.strip() for field in row)),
            None,
        )
    except (csv.Error, StopIteration) as error:
        raise ValueError("O cabeçalho do CSV é inválido.") from error

    if not header:
        raise ValueError("O CSV não possui cabeçalhos.")

    if len(header) > MAX_COLUMNS:
        raise ValueError(
            f"O CSV ultrapassa o limite de {MAX_COLUMNS} colunas."
        )

    if any(len(field) > MAX_CSV_FIELD_SIZE for field in header):
        raise ValueError("O cabeçalho do CSV ultrapassa o limite permitido.")


def _validate_xlsx_archive(content: bytes, extension: str) -> str:
    """Validate XLSX/XLSM ZIP metadata before pandas/openpyxl parses the workbook."""
    if content.startswith(bytes.fromhex("d0cf11e0a1b11ae1")):
        raise ValueError(
            "Este arquivo está no formato binário antigo do Excel (.xls). "
            "Selecione-o com a extensão .xls ou salve uma cópia como .xlsx ou .xlsm."
        )
    if not content.startswith(b"PK"):
        normalized_prefix = content[:512].lstrip().lower()
        if normalized_prefix.startswith((b"<!doctype html", b"<html", b"<?xml")):
            raise ValueError(
                "O arquivo recebido parece ser uma página da web ou prévia de download, "
                "não a planilha original. Baixe o arquivo Excel e envie-o novamente."
            )
        raise ValueError(
            "O conteúdo não corresponde a uma planilha Excel moderna íntegra (.xlsx ou .xlsm). "
            "Confirme se selecionou o arquivo original e se o download terminou."
        )

    try:
        with zipfile.ZipFile(BytesIO(content), "r") as archive:
            members = archive.infolist()
            if not members or len(members) > MAX_XLSX_MEMBERS:
                raise ValueError("O XLSX possui uma quantidade inválida de componentes.")

            names = set()
            total_uncompressed = 0

            for member in members:
                name = member.filename
                normalized = posixpath.normpath(name)

                if (
                    not name
                    or name.startswith("/")
                    or "\\" in name
                    or normalized in {".", ".."}
                    or normalized.startswith("../")
                ):
                    raise ValueError("O XLSX contém caminhos internos inválidos.")

                if normalized in names:
                    raise ValueError("O XLSX contém componentes internos duplicados.")
                names.add(normalized)

                lowered = normalized.lower()
                if any(lowered.startswith(prefix.lower()) for prefix in FORBIDDEN_XLSX_PATHS):
                    raise ValueError(
                        "O XLSX contém macros, links externos ou objetos incorporados não permitidos."
                    )

                if member.is_dir():
                    continue

                if member.flag_bits & 0x1:
                    raise ValueError("Arquivos XLSX protegidos por criptografia não são aceitos.")

                if member.compress_type not in {
                    zipfile.ZIP_STORED,
                    zipfile.ZIP_DEFLATED,
                }:
                    raise ValueError("O XLSX utiliza um método de compressão não permitido.")

                if member.file_size > MAX_XLSX_MEMBER_SIZE:
                    raise ValueError("Um componente interno do XLSX é grande demais.")

                total_uncompressed += member.file_size
                if total_uncompressed > MAX_XLSX_UNCOMPRESSED_SIZE:
                    raise ValueError("O XLSX excede o limite de dados descompactados.")

                if member.file_size > 1024 * 1024:
                    if member.compress_size == 0:
                        raise ValueError("O XLSX contém um componente com compressão inválida.")
                    ratio = member.file_size / member.compress_size
                    if ratio > MAX_XLSX_COMPRESSION_RATIO:
                        raise ValueError("O XLSX possui uma taxa de compressão suspeita.")

            required = {
                "[Content_Types].xml",
                "_rels/.rels",
                "xl/workbook.xml",
            }
            if not required.issubset(names):
                raise ValueError("O arquivo não possui uma estrutura XLSX válida.")

            content_types = archive.read("[Content_Types].xml").lower()
            has_vba_project = any(
                name.casefold().endswith("/vbaproject.bin")
                for name in names
            )
            has_macro_metadata = (
                b"macroenabled" in content_types
                or b"vbaproject" in content_types
            )

            # A workbook containing VBA metadata is an XLSM regardless of the
            # filename chosen by the user. Normalize its extension at the API
            # boundary; archive and analysis flows use this canonical filename.
            # VBA remains inert: openpyxl uses keep_vba=False and data_only=True.
            detected_extension = (
                ".xlsm"
                if has_vba_project or has_macro_metadata
                else extension
            )

            corrupt_member = archive.testzip()
            if corrupt_member is not None:
                raise ValueError("O XLSX possui um componente corrompido.")

            return detected_extension

    except ValueError:
        raise
    except (zipfile.BadZipFile, OSError, RuntimeError, EOFError) as error:
        raise ValueError(
            "O arquivo XLSX está corrompido ou possui uma estrutura inválida."
        ) from error


def _validate_legacy_xls(content: bytes) -> None:
    """Reject files that merely use .xls as a filename but are not BIFF/OLE workbooks."""
    if not content.startswith(LEGACY_XLS_SIGNATURE):
        raise ValueError(
            "O conteúdo não corresponde a uma planilha Excel antiga válida (.xls)."
        )


HEADER_SCAN_ROWS = 30


def _find_table_header_row(raw_frame):
    """Find a likely table header after title/blank rows without guessing on one-cell titles."""
    best_index = 0
    best_score = float("-inf")
    scan_limit = min(len(raw_frame), HEADER_SCAN_ROWS)
    header_terms = (
        "data", "date", "valor", "total", "descricao", "categoria",
        "produto", "cliente", "fornecedor", "quantidade", "receita",
        "despesa", "preco", "venda", "gasto", "codigo",
    )

    for row_index in range(scan_limit):
        row = raw_frame.iloc[row_index].tolist()
        filled = [
            value for value in row
            if value is not None and not (
                isinstance(value, str) and not value.strip()
            ) and not pd.isna(value)
        ]
        if len(filled) < 2:
            continue

        text_values = [value for value in filled if isinstance(value, str)]
        numeric_values = [
            value for value in filled
            if isinstance(value, (int, float)) and not isinstance(value, bool)
        ]
        text_ratio = len(text_values) / len(filled)
        if text_ratio < 0.5 or len(numeric_values) > len(filled) * 0.4:
            continue

        normalized = [str(value).strip().casefold() for value in filled]
        unique_ratio = len(set(normalized)) / len(normalized)
        if unique_ratio < 0.7:
            continue

        following = raw_frame.iloc[row_index + 1:row_index + 5]
        body_rows = []
        for _, next_row in following.iterrows():
            present = [
                value for value in next_row.tolist()
                if value is not None and not (
                    isinstance(value, str) and not value.strip()
                ) and not pd.isna(value)
            ]
            if present:
                body_rows.append(present)
        if not body_rows:
            continue

        body_density = sum(min(1.0, len(item) / len(filled)) for item in body_rows) / len(body_rows)
        label_text = " ".join(_normal_header(value) for value in text_values)
        keyword_bonus = 1.5 if any(term in label_text for term in header_terms) else 0
        early_row_penalty = min(row_index, 20) * 0.04
        score = (
            len(filled) * 2
            + text_ratio * 2
            + unique_ratio * 2
            + body_density * 2
            + keyword_bonus
            - early_row_penalty
        )
        if score > best_score:
            best_score = score
            best_index = row_index

    return best_index


def _normal_header(value):
    import unicodedata

    normalized = unicodedata.normalize("NFKD", str(value or ""))
    return "".join(char for char in normalized if not unicodedata.combining(char)).lower()


def _frame_from_raw(raw_frame):
    if raw_frame.empty:
        raise ValueError("A aba não possui uma tabela.")
    header_index = _find_table_header_row(raw_frame)
    header_values = raw_frame.iloc[header_index].tolist()
    columns = [
        str(value).strip() if value is not None and not pd.isna(value) and str(value).strip()
        else f"Coluna {index + 1}"
        for index, value in enumerate(header_values)
    ]
    source_row_numbers = list(range(header_index + 2, len(raw_frame) + 1))
    frame = raw_frame.iloc[header_index + 1:].copy()
    frame.columns = columns
    original_rows = len(frame)
    blank_mask = frame.apply(
        lambda row: all(
            value is None or pd.isna(value) or (isinstance(value, str) and not value.strip())
            for value in row.tolist()
        ),
        axis=1,
    )
    blank_rows = int(blank_mask.sum())
    frame = frame.loc[~blank_mask].reset_index(drop=True)
    frame.attrs["source_row_numbers"] = [
        row_number
        for row_number, is_blank in zip(source_row_numbers, blank_mask.tolist())
        if not is_blank
    ]
    frame.attrs["header_row"] = header_index + 1
    frame.attrs["preamble_rows"] = header_index
    frame.attrs["blank_rows"] = blank_rows
    frame.attrs["original_data_rows"] = original_rows
    return frame


def _load_frames(filename, content):
    if not content:
        raise ValueError("O arquivo está vazio.")

    if len(content) > MAX_FILE_SIZE:
        raise ValueError("O arquivo ultrapassa o limite de 10 MB.")

    extension = Path(filename).suffix.lower()

    if extension not in {".xls", ".xlsx", ".xlsm", ".csv"}:
        raise ValueError(
            "Formato não suportado. Envie um arquivo XLS, XLSX, XLSM ou CSV."
        )

    frames = []

    try:
        if extension == ".csv":
            _validate_csv_header(content)
            decode_error = None

            for encoding in ("utf-8-sig", "cp1252"):
                try:
                    raw_frame = pd.read_csv(
                        BytesIO(content),
                        sep=None,
                        engine="python",
                        encoding=encoding,
                        dtype=object,
                        header=None,
                        nrows=MAX_ROWS + HEADER_SCAN_ROWS + 2,
                        skip_blank_lines=False,
                        on_bad_lines="error",
                    )
                    frame = _frame_from_raw(raw_frame)
                    frames.append(("Dados", frame))
                    break
                except UnicodeDecodeError as error:
                    decode_error = error

            if not frames:
                raise ValueError(
                    "Não foi possível decodificar o CSV."
                ) from decode_error

        else:
            if extension == ".xls":
                _validate_legacy_xls(content)
                workbook = pd.ExcelFile(
                    BytesIO(content),
                    engine="calamine",
                )
            else:
                detected_extension = _validate_xlsx_archive(content, extension)
                if detected_extension != extension:
                    filename = str(Path(filename).with_suffix(detected_extension))
                    extension = detected_extension
                workbook = pd.ExcelFile(
                    BytesIO(content),
                    engine="openpyxl",
                    engine_kwargs={
                        "read_only": True,
                        "data_only": True,
                    },
                )

            if len(workbook.sheet_names) > MAX_SHEETS:
                raise ValueError(
                    f"O arquivo ultrapassa o limite de {MAX_SHEETS} abas."
                )

            for sheet_name in workbook.sheet_names:
                raw_frame = pd.read_excel(
                    workbook,
                    sheet_name=sheet_name,
                    dtype=object,
                    header=None,
                    nrows=MAX_ROWS + HEADER_SCAN_ROWS + 1,
                )
                frame = _frame_from_raw(raw_frame)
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


def _profile_input_sheets(frames):
    items = []
    for name, frame in frames:
        columns = _clean_columns(frame)
        rows = [
            [_json_value(value) for value in row]
            for row in frame.itertuples(index=False, name=None)
        ]
        items.append({
            "name": name,
            "columns": columns,
            "rows": rows,
            "header_row": int(frame.attrs.get("header_row", 1)),
            "blank_rows": int(frame.attrs.get("blank_rows", 0)),
            "preamble_rows": int(frame.attrs.get("preamble_rows", 0)),
            "source_row_numbers": list(frame.attrs.get("source_row_numbers", [])),
        })
    return items


def read_spreadsheet(filename, content):
    safe_name, file_format, frames = _load_frames(filename, content)
    profile_inputs = _profile_input_sheets(frames)
    profiles = build_spreadsheet_profiles(safe_name, content, profile_inputs)
    sheets = []

    for (name, frame), profile_input in zip(frames, profile_inputs):
        columns = profile_input["columns"]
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
            "intelligence": profiles.get(name, {}),
        })

    return {
        "filename": safe_name,
        "format": file_format,
        "sheet_count": len(sheets),
        "sheets": sheets,
    }


def read_spreadsheet_for_analysis(filename, content):
    safe_name, file_format, frames = _load_frames(filename, content)
    profile_inputs = _profile_input_sheets(frames)
    profiles = build_spreadsheet_profiles(safe_name, content, profile_inputs)
    sheets = []

    for profile_input in profile_inputs:
        name = profile_input["name"]
        rows = profile_input["rows"]
        sheets.append({
            "name": name,
            "columns": profile_input["columns"],
            "rows": rows,
            "row_count": len(rows),
            "intelligence": profiles.get(name, {}),
        })

    return {
        "filename": safe_name,
        "format": file_format,
        "sheets": sheets,
    }
