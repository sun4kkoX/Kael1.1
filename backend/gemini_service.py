import re
import unicodedata
from functools import lru_cache
from typing import Literal

from google import genai
from pydantic import BaseModel, Field

from settings import GEMINI_API_KEY, GEMINI_MODEL, KAEL_AI_MODE


MAX_PLAN_SHEETS = 10
MAX_PLAN_COLUMNS = 100
MAX_PLAN_ROWS = 5000
MAX_PLAN_CELL_LENGTH = 10_000
MAX_PLAN_LABEL_LENGTH = 120

# Keep the provider-facing schema deliberately small. The complete Pydantic
# models below enforce all length and row-count limits after the response is
# parsed; sending those large maxItems/maxLength bounds to Gemini can make the
# Interactions API reject an otherwise valid response schema.
GEMINI_RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {
        "status": {"type": "string", "enum": ["ready", "needs_clarification"]},
        "title": {"type": "string"},
        "sheets": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "columns": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "name": {"type": "string"},
                                "data_type": {
                                    "type": "string",
                                    "enum": [
                                        "text", "number", "date",
                                        "currency", "percentage", "formula",
                                    ],
                                },
                            },
                            "required": ["name", "data_type"],
                        },
                    },
                    "rows": {
                        "type": "array",
                        "items": {
                            "type": "array",
                            "items": {"type": "string", "nullable": True},
                        },
                    },
                },
                "required": ["name", "columns", "rows"],
            },
        },
    },
    "required": ["status", "title", "sheets"],
}


class ColumnDraft(BaseModel):
    name: str = Field(min_length=1, max_length=MAX_PLAN_LABEL_LENGTH)
    data_type: Literal[
        "text", "number", "date",
        "currency", "percentage", "formula"
    ]


class SheetDraft(BaseModel):
    name: str = Field(min_length=1, max_length=MAX_PLAN_LABEL_LENGTH)
    columns: list[ColumnDraft] = Field(min_length=1, max_length=MAX_PLAN_COLUMNS)
    rows: list[list[str | None]] = Field(default_factory=list, max_length=MAX_PLAN_ROWS)


class SpreadsheetPlan(BaseModel):
    status: Literal["ready", "needs_clarification"]
    title: str = Field(default="Documento KAEL", max_length=MAX_PLAN_LABEL_LENGTH)
    sheets: list[SheetDraft] = Field(default_factory=list, max_length=MAX_PLAN_SHEETS)
    questions: list[str] = Field(default_factory=list, max_length=10)
    notes: list[str] = Field(default_factory=list, max_length=10)


SYSTEM_INSTRUCTION = """
Você é o planejador de documentos da KAEL.

Transforme o pedido do usuário em uma estrutura de planilha.

REGRAS OBRIGATÓRIAS:
1. Nunca invente empresas, números, datas ou valores.
2. Nunca acrescente colunas não solicitadas.
3. Utilize somente informações fornecidas pelo usuário.
4. Valores ausentes devem permanecer null.
5. Não estime nem invente resultados.
6. Se faltar informação essencial, faça perguntas.
7. Não invente fórmulas.
8. Preserve os nomes e instruções do usuário.
9. A estrutura é um rascunho para validação.
10. Nunca afirme que verificou dados não recebidos.
"""


def _normalize_grounding_text(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value).casefold()
    without_marks = "".join(
        character
        for character in normalized
        if not unicodedata.combining(character)
    )
    return re.sub(r"\s+", " ", without_marks).strip()


def _is_explicitly_grounded(candidate: str, instruction: str) -> bool:
    candidate = _normalize_grounding_text(candidate)
    source = _normalize_grounding_text(instruction)

    if not candidate:
        return False

    # Word boundaries prevent a short hallucinated label such as "lucro"
    # from being accepted merely because it appears inside another word.
    return re.search(
        rf"(?<![\w]){re.escape(candidate)}(?![\w])",
        source,
        flags=re.UNICODE,
    ) is not None


def _contains_explicit_formula(instruction: str) -> bool:
    # A formula must be expressed with an explicit formula string in the
    # original request. Natural-language intent alone is not enough.
    return re.search(r"=\s*[A-Za-z0-9_(]", instruction) is not None


def _has_explicit_column_value_pair(
    column_name: str,
    value: str,
    instruction: str,
) -> bool:
    """Require typed values to be stated next to their exact column label."""
    column = _normalize_grounding_text(column_name)
    candidate = _normalize_grounding_text(value)
    source = _normalize_grounding_text(instruction)

    if not column or not candidate:
        return False

    label = rf"(?<![\w]){re.escape(column)}(?![\w])"
    literal = rf"(?<![\w]){re.escape(candidate)}(?![\w])"

    patterns = (
        rf"{label}\s*[:=]\s*{literal}",
        rf"{literal}\s+(?:em|para|na|no|de)\s+{label}",
    )
    return any(re.search(pattern, source, flags=re.UNICODE) for pattern in patterns)


def _needs_clarification(question: str) -> SpreadsheetPlan:
    return SpreadsheetPlan(
        status="needs_clarification",
        title="Documento KAEL",
        sheets=[],
        questions=[question],
        notes=[
            "Nenhum nome, coluna, fórmula ou valor sem confirmação foi incluído."
        ],
    )


def validate_plan_against_instruction(
    instruction: str,
    plan: SpreadsheetPlan,
) -> SpreadsheetPlan:
    """Reject model output that introduces facts not explicitly in the prompt."""
    source = instruction.strip()

    if not source:
        raise ValueError("A instrução não pode estar vazia.")

    if plan.status == "needs_clarification":
        # Never display free-form model questions as trusted facts or guidance.
        return _needs_clarification(
            "Quais informações essenciais ainda faltam para definir a estrutura da planilha?"
        )

    if not plan.sheets or len(plan.sheets) > MAX_PLAN_SHEETS:
        return _needs_clarification(
            "Confirme os nomes das abas e a estrutura que deseja criar."
        )

    safe_sheets: list[SheetDraft] = []
    explicit_formula = _contains_explicit_formula(source)

    for sheet_index, sheet in enumerate(plan.sheets, start=1):
        if not sheet.columns or len(sheet.columns) > MAX_PLAN_COLUMNS:
            return _needs_clarification(
                "Informe os nomes exatos das colunas que devem existir na planilha."
            )

        sheet_name = sheet.name.strip()
        if not _is_explicitly_grounded(sheet_name, source):
            # A neutral tab label is UI structure, not an invented business fact.
            sheet_name = f"Planilha {sheet_index}"

        seen_columns: set[str] = set()
        safe_columns: list[ColumnDraft] = []

        for column in sheet.columns:
            column_name = column.name.strip()
            normalized_column = _normalize_grounding_text(column_name)

            if (
                not column_name
                or len(column_name) > MAX_PLAN_LABEL_LENGTH
                or not _is_explicitly_grounded(column_name, source)
            ):
                return _needs_clarification(
                    "Uma coluna sugerida não aparece explicitamente no pedido. Informe os títulos exatos das colunas."
                )

            if normalized_column in seen_columns:
                return _needs_clarification(
                    "Há títulos de coluna repetidos. Confirme os nomes distintos das colunas."
                )
            seen_columns.add(normalized_column)

            if column.data_type == "formula" and not explicit_formula:
                return _needs_clarification(
                    "Informe a fórmula exata que deseja usar. A KAEL não cria fórmulas por suposição."
                )

            safe_columns.append(column.model_copy(update={"name": column_name}))

        safe_rows: list[list[str | None]] = []
        for row in sheet.rows:
            if len(row) != len(safe_columns):
                return _needs_clarification(
                    "A estrutura das linhas não corresponde às colunas. Confirme a tabela desejada."
                )

            safe_row: list[str | None] = []
            for column, value in zip(safe_columns, row):
                if value is None or not value.strip():
                    safe_row.append(None)
                    continue

                if len(value) > MAX_PLAN_CELL_LENGTH:
                    return _needs_clarification(
                        "Um valor sugerido ultrapassa o limite de tamanho. Revise os dados informados."
                    )

                if not _is_explicitly_grounded(value, source):
                    return _needs_clarification(
                        "A resposta contém nomes ou valores que não aparecem no pedido. Informe os dados exatos ou deixe essas células vazias."
                    )

                if column.data_type in {"number", "currency", "percentage", "date"}:
                    if not _has_explicit_column_value_pair(
                        column.name,
                        value,
                        source,
                    ):
                        return _needs_clarification(
                            "Associe cada valor numérico, moeda, percentual ou data ao título da coluna, por exemplo: 'Vendas: R$ 100,00'."
                        )

                if column.data_type == "formula":
                    if not value.startswith("="):
                        return _needs_clarification(
                            "Uma célula marcada como fórmula não contém a fórmula explícita esperada."
                        )
                    if not _has_explicit_column_value_pair(
                        column.name,
                        value,
                        source,
                    ):
                        return _needs_clarification(
                            "Associe a fórmula explicitamente à coluna correspondente, por exemplo: 'Total: =B2*C2'."
                        )

                safe_row.append(value)

            safe_rows.append(safe_row)

        safe_sheets.append(
            SheetDraft(
                name=sheet_name,
                columns=safe_columns,
                rows=safe_rows,
            )
        )

    safe_title = plan.title.strip()
    if not safe_title or not _is_explicitly_grounded(safe_title, source):
        safe_title = "Documento KAEL"

    # Notes from the model are deliberately discarded: they are not source data.
    return SpreadsheetPlan(
        status="ready",
        title=safe_title,
        sheets=safe_sheets,
        questions=[],
        notes=["Campos sem dados explícitos permanecem vazios."],
    )


def _split_offline_column_list(raw_columns: str) -> list[str] | None:
    """Split comma/semicolon/final-conjunction lists without splitting quoted labels."""
    items: list[str] = []
    current: list[str] = []
    quote: str | None = None
    index = 0

    while index < len(raw_columns):
        character = raw_columns[index]

        if character in {"'", '"'}:
            if quote is None:
                quote = character
            elif quote == character:
                quote = None
            current.append(character)
            index += 1
            continue

        if quote is None and character in {",", ";"}:
            item = "".join(current).strip()
            if item:
                items.append(item)
            current = []
            index += 1
            continue

        if quote is None and raw_columns[index:index + 3].casefold() == " e ":
            item = "".join(current).strip()
            if item:
                items.append(item)
            current = []
            index += 3
            continue

        current.append(character)
        index += 1

    if quote is not None:
        return None

    final_item = "".join(current).strip()
    if final_item:
        items.append(final_item)

    return items


def _infer_explicit_data_type(column_name: str, value: str) -> Literal[
    "text", "number", "date", "currency", "percentage", "formula"
]:
    """Infer a spreadsheet cell type from its explicit header and literal value."""
    column = _normalize_grounding_text(column_name)
    clean_value = value.strip()

    if clean_value.startswith("="):
        return "formula"
    if "%" in clean_value or re.search(r"\b(?:percentual|porcentagem|taxa)\b", column):
        return "percentage"
    if (
        re.search(r"\b(?:data|date)\b", column)
        or re.fullmatch(r"\d{1,2}[/-]\d{1,2}[/-]\d{2,4}", clean_value)
    ):
        return "date"
    if (
        re.search(r"\b(?:valor|preco|custo|faturamento|receita|saldo|total)\b", column)
        or re.match(r"^(?:R\$|US\$|\$|€|£)\s*", clean_value, flags=re.IGNORECASE)
    ):
        return "currency"
    if (
        re.search(r"\b(?:quantidade|qtd|unidades|estoque|numero|número)\b", column)
        or re.fullmatch(r"[-+]?\d+(?:[.,]\d+)?", clean_value)
    ):
        return "number"
    return "text"


def _create_explicit_records_plan(instruction: str) -> SpreadsheetPlan | None:
    """Build rows locally only when columns and every record value are explicit."""
    columns_header = re.search(
        r"\bcolunas?\s*:?\s*\r?\n(?=\s*(?:\d+[.)]|[-*•]))",
        instruction,
        flags=re.IGNORECASE,
    )
    if columns_header is None:
        return None

    column_names: list[str] = []
    for line in instruction[columns_header.end():].splitlines():
        if not line.strip():
            if column_names:
                break
            continue
        item = re.match(r"^\s*(?:\d+[.)]|[-*•])\s*(.+?)\s*$", line)
        if not item:
            if column_names:
                break
            continue
        name = item.group(1).strip().rstrip(" ,;")
        if name.endswith("."):
            name = name[:-1].rstrip()
        if name:
            column_names.append(name)

    if (
        not column_names
        or len(column_names) > MAX_PLAN_COLUMNS
        or any(len(name) > MAX_PLAN_LABEL_LENGTH for name in column_names)
        or len({_normalize_grounding_text(name) for name in column_names}) != len(column_names)
    ):
        return None

    column_lookup = {
        _normalize_grounding_text(name): name for name in column_names
    }
    labels = sorted(column_names, key=len, reverse=True)
    label_group = "|".join(re.escape(label) for label in labels)
    field_pattern = re.compile(
        rf"(?<![\w])({label_group})\s*:\s*(.*?)"
        rf"(?=(?:,\s*(?:{label_group})\s*:)|$)",
        flags=re.IGNORECASE,
    )
    record_pattern = re.compile(
        r"(?im)^\s*\*{0,2}registro\s+\d+\*{0,2}\s*:?\s*(.*?)\s*$"
    )
    record_headers = list(record_pattern.finditer(instruction))
    if not record_headers:
        return None
    if len(record_headers) > MAX_PLAN_ROWS:
        return None

    rows: list[list[str | None]] = []
    row_types: list[list[Literal[
        "text", "number", "date", "currency", "percentage", "formula"
    ]]] = []

    for index, header in enumerate(record_headers):
        next_start = (
            record_headers[index + 1].start()
            if index + 1 < len(record_headers)
            else len(instruction)
        )
        record_text = header.group(1) + "\n" + instruction[header.end():next_start]
        # Stop at a separate instruction section after the final data record.
        trailing_rules = re.search(
            r"(?im)^\s*(?:regras(?:\s+obrigat[oó]rias)?|observa[cç][oõ]es)\s*:\s*$",
            record_text,
        )
        if trailing_rules:
            record_text = record_text[:trailing_rules.start()]
        values: dict[str, str] = {}

        for line in record_text.splitlines():
            clean_line = re.sub(r"^\s*[-*•]\s*", "", line).strip()
            clean_line = clean_line.replace("**", "").replace("__", "")
            if not clean_line:
                continue

            matches = list(field_pattern.finditer(clean_line))
            if not matches:
                if ":" in clean_line:
                    return None
                continue

            for field in matches:
                source_label = field.group(1).strip()
                normalized_label = _normalize_grounding_text(source_label)
                canonical_label = column_lookup.get(normalized_label)
                if canonical_label is None:
                    return None

                value = field.group(2).strip()
                if value.endswith(".") and not re.search(r"\d\.\d$", value):
                    value = value[:-1].rstrip()
                if not value or normalized_label in values:
                    return None
                values[normalized_label] = value

        if not values:
            return None

        row: list[str | None] = []
        types: list[Literal[
            "text", "number", "date", "currency", "percentage", "formula"
        ]] = []
        for column_name in column_names:
            normalized = _normalize_grounding_text(column_name)
            value = values.get(normalized)
            row.append(value)
            types.append(
                _infer_explicit_data_type(column_name, value)
                if value is not None
                else "text"
            )
        rows.append(row)
        row_types.append(types)

    columns = []
    for column_index, column_name in enumerate(column_names):
        observed_types = [
            types[column_index]
            for row, types in zip(rows, row_types)
            if row[column_index] is not None
        ]
        data_type = observed_types[0] if observed_types else "text"
        if any(value_type != data_type for value_type in observed_types):
            return None
        columns.append(ColumnDraft(name=column_name, data_type=data_type))

    title_match = re.search(
        r"\b(?:planilha|documento)\s+(?:chamada|intitulada)\s+([^,\n.]+)",
        instruction,
        flags=re.IGNORECASE,
    )
    title = title_match.group(1).strip().strip("* '“”") if title_match else "Documento KAEL"

    draft = SpreadsheetPlan(
        status="ready",
        title=title,
        sheets=[
            SheetDraft(name="Planilha 1", columns=columns, rows=rows),
        ],
        notes=[],
    )
    validated = validate_plan_against_instruction(instruction, draft)
    if validated.status == "ready":
        validated.notes = [
            "Registros estruturados a partir dos valores explícitos do pedido.",
            "Nenhum registro ou valor adicional foi criado.",
        ]
    return validated


def _create_offline_spreadsheet_plan(instruction: str) -> SpreadsheetPlan:
    """Build only an explicitly named column structure without external AI."""
    if "=" in instruction:
        return _needs_clarification(
            "No modo gratuito local, informe primeiro os nomes das colunas. "
            "Fórmulas precisam ser revisadas e adicionadas separadamente."
        )

    # Recognize only explicit column/field lists. A separately stated
    # blank-cell instruction is removed before parsing the list.
    parse_source = instruction
    blank_suffix_match = re.search(
        r"(?:[.!?]\s*|\s+)(?:"
        r"deixe\s+(?:todas\s+)?as\s+c[eé]lulas\s+vazias"
        r"|mantenha\s+(?:todas\s+)?as\s+c[eé]lulas\s+vazias"
        r"|n[aã]o\s+preencha\s+(?:as\s+c[eé]lulas|os\s+dados)"
        r"|sem\s+preencher\s+as\s+c[eé]lulas"
        r")\s*[.!?]?$",
        instruction,
        flags=re.IGNORECASE,
    )
    if blank_suffix_match:
        parse_source = instruction[:blank_suffix_match.start()].rstrip(" .;")

    # Numbered and bulleted lists are explicit column definitions too.
    # Parse them locally so structured prompts do not wait for a remote model.
    numbered_match = re.search(
        r"\bcolunas?\s*:?\s*\r?\n(?=\s*(?:\d+[.)]|[-*•]))",
        parse_source,
        flags=re.IGNORECASE,
    )
    numbered_columns: list[str] = []
    numbered_trailing_text = ""
    if numbered_match:
        numbered_lines = parse_source[numbered_match.end():].splitlines()
        started = False
        for line_index, line in enumerate(numbered_lines):
            if not line.strip():
                continue
            item_match = re.match(
                r"^\s*(?:\d+[.)]|[-*•])\s*(.+?)\s*$",
                line,
            )
            if not item_match:
                if started:
                    numbered_trailing_text = "\n".join(
                        numbered_lines[line_index:]
                    ).strip()
                    break
                continue
            item = item_match.group(1).strip().rstrip(" ,;")
            if item.endswith("."):
                item = item[:-1].rstrip()
            if item:
                numbered_columns.append(item)
                started = True

    if numbered_columns:
        raw_columns = ", ".join(numbered_columns)
        trailing_text = numbered_trailing_text
    else:
        match = re.search(
            r"\b(?:colunas?|registrar|registre)\s*:?\s*(.+?)(?:[.\r\n]|$)",
            parse_source,
            flags=re.IGNORECASE,
        )
        if match is None:
            return _needs_clarification(
                "O modo gratuito local não interpreta pedidos abertos. "
                "Informe os títulos exatos, por exemplo: "
                "'Crie uma planilha com as colunas Empresa, Vendas e Data.'"
            )

        raw_columns = match.group(1).strip()
        trailing_text = parse_source[match.end():].strip(" .;\t\r\n")
    safe_blank_suffixes = {
        "deixe as celulas vazias",
        "deixe todas as celulas vazias",
        "mantenha as celulas vazias",
        "mantenha todas as celulas vazias",
        "nao preencha as celulas",
        "nao preencha os dados",
        "sem preencher as celulas",
    }
    normalized_suffix = _normalize_grounding_text(trailing_text).strip(" .!?")
    if (
        (trailing_text and normalized_suffix not in safe_blank_suffixes)
        or ":" in raw_columns
    ):
        return _needs_clarification(
            "O modo local só cria estruturas com colunas explícitas e instruções "
            "simples para manter as células vazias. Valores e outras ações precisam "
            "ser informados separadamente."
        )

    candidates = _split_offline_column_list(raw_columns)
    if not candidates:
        return _needs_clarification(
            "Separe os títulos por vírgulas ou ponto e vírgula. "
            "Use aspas em nomes que contenham conjunções, como \"Receita e Lucro\"."
        )

    names = []
    for item in candidates:
        candidate = item.strip()
        quoted = (
            len(candidate) >= 2
            and candidate[0] == candidate[-1]
            and candidate[0] in {"'", '"'}
        )
        name = candidate[1:-1].strip() if quoted else candidate

        # Commas/semicolons and the final conjunction define list boundaries,
        # so multi-word labels are safe without requiring quotes. A label that
        # itself contains " e " must still be quoted to avoid an ambiguous split.
        if not quoted and re.match(
            r"^(?:organize|organizar|prepare|preparar|preencha|preencher|"
            r"inclua|incluir|adicione|adicionar|insira|inserir|acompanhe|"
            r"acompanhar|calcule|calcular|analise|analisar|compare|comparar|"
            r"gere|gerar|crie|criar|mostre|mostrar|exiba|exibir|deixe|"
            r"deixar|mantenha|manter|registre|registrar|exporte|exportar)\b",
            name,
            flags=re.IGNORECASE,
        ):
            return _needs_clarification(
                "O pedido contém instruções além dos títulos das colunas. "
                "Confirme a lista de campos antes de continuar."
            )

        names.append(name)

    if (
        not names
        or any(not name or len(name) > MAX_PLAN_LABEL_LENGTH for name in names)
        or len(names) > MAX_PLAN_COLUMNS
        or len({name.casefold() for name in names}) != len(names)
    ):
        return _needs_clarification(
            "Revise os nomes das colunas. Use títulos distintos, separados por vírgula."
        )

    if re.search(
        r"\b(?:preencha|inclua|adicione|insira|insira os dados|para acompanhar|com os dados|com valores)\b",
        raw_columns,
        flags=re.IGNORECASE,
    ):
        return _needs_clarification(
            "O pedido parece incluir dados ou ações além da estrutura. "
            "No modo gratuito local, informe apenas os nomes das colunas; "
            "os valores não serão inventados."
        )

    draft = SpreadsheetPlan(
        status="ready",
        title="Documento KAEL",
        sheets=[
            SheetDraft(
                name="Planilha 1",
                columns=[
                    ColumnDraft(name=name, data_type="text")
                    for name in names
                ],
                rows=[],
            )
        ],
        notes=[],
    )
    validated = validate_plan_against_instruction(instruction, draft)
    if validated.status == "ready":
        validated.notes = [
            "Estrutura explícita: nenhuma IA externa foi chamada.",
            "Colunas sem tipo explícito foram criadas como texto; nenhum valor foi inventado.",
        ]
    return validated


@lru_cache(maxsize=1)
def get_client():
    if not GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY não configurada.")

    if not GEMINI_MODEL:
        raise RuntimeError("GEMINI_MODEL não configurado.")

    return genai.Client(api_key=GEMINI_API_KEY)


def create_spreadsheet_plan(instruction: str) -> SpreadsheetPlan:
    instruction = instruction.strip()

    if not instruction:
        raise ValueError("A instrução não pode estar vazia.")

    if len(instruction) > 5000:
        raise ValueError("A instrução ultrapassa 5000 caracteres.")

    if KAEL_AI_MODE != "gemini":
        return _create_offline_spreadsheet_plan(instruction)

    # Structured records with exact headers and explicit label/value pairs can
    # be assembled locally, without a slow model round-trip or invented data.
    records_plan = _create_explicit_records_plan(instruction)
    if records_plan is not None:
        return records_plan

    # Skip the remote model for unambiguous, explicitly listed blank layouts.
    # This keeps simple requests fast and avoids consuming the user's free quota.
    explicit_plan = _create_offline_spreadsheet_plan(instruction)
    if explicit_plan.status == "ready":
        return explicit_plan

    if not GEMINI_API_KEY or not GEMINI_MODEL:
        raise RuntimeError("O modo Gemini exige chave e modelo configurados.")

    interaction = get_client().interactions.create(
        model=GEMINI_MODEL,
        input=instruction,
        system_instruction=SYSTEM_INSTRUCTION,
        store=False,
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": GEMINI_RESPONSE_SCHEMA,
        },
    )

    if not interaction.output_text:
        raise RuntimeError("Gemini não retornou uma resposta.")

    plan = SpreadsheetPlan.model_validate_json(interaction.output_text)
    return validate_plan_against_instruction(instruction, plan)
