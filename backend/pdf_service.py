from io import BytesIO
from pathlib import Path

from pypdf import PdfReader

MAX_FILE_SIZE = 10 * 1024 * 1024


MAX_PDF_PAGES = 100
MAX_TOTAL_TEXT_CHARS = 1_000_000
MAX_PDF_OBJECTS = 25_000


def read_pdf(filename: str, content: bytes) -> dict:
    if not content:
        raise ValueError("O arquivo PDF está vazio.")

    if len(content) > MAX_FILE_SIZE:
        raise ValueError("O PDF ultrapassa o limite de 10 MB.")

    if Path(filename).suffix.lower() != ".pdf":
        raise ValueError("Formato não suportado. Envie um arquivo PDF.")

    if not content.startswith(b"%PDF-"):
        raise ValueError("O arquivo não possui uma assinatura PDF válida.")

    try:
        # Strict parsing rejects malformed cross-reference structures rather than
        # attempting permissive recovery on untrusted uploads.
        reader = PdfReader(BytesIO(content), strict=True)

        object_count = sum(len(objects) for objects in reader.xref.values())
        if object_count > MAX_PDF_OBJECTS:
            raise ValueError("O PDF contém objetos demais para processamento seguro.")

        if reader.is_encrypted:
            try:
                decrypted = reader.decrypt("")
            except Exception:
                decrypted = False

            if not decrypted:
                raise ValueError(
                    "Este PDF está protegido por senha."
                )

        page_count = len(reader.pages)

        if page_count == 0:
            raise ValueError("O PDF não possui páginas.")

        if page_count > MAX_PDF_PAGES:
            raise ValueError(
                f"O PDF ultrapassa o limite de {MAX_PDF_PAGES} páginas."
            )

        pages = []
        pages_without_text = []
        total_chars = 0

        for index, page in enumerate(reader.pages, start=1):
            try:
                extracted = page.extract_text() or ""
            except Exception as error:
                raise ValueError(
                    f"Não foi possível extrair o texto da página {index}."
                ) from error

            extracted = extracted.strip()
            total_chars += len(extracted)

            if total_chars > MAX_TOTAL_TEXT_CHARS:
                raise ValueError(
                    "O texto extraído ultrapassa o limite de processamento."
                )

            if not extracted:
                pages_without_text.append(index)

            pages.append({
                "page": index,
                "text": extracted,
                "character_count": len(extracted),
            })

        text_page_count = page_count - len(pages_without_text)

        return {
            "filename": Path(filename).name,
            "format": "pdf",
            "page_count": page_count,
            "text_page_count": text_page_count,
            "pages_without_extractable_text": pages_without_text,
            "requires_ocr": text_page_count == 0,
            "total_characters": total_chars,
            "pages": pages,
        }

    except ValueError:
        raise
    except Exception as error:
        raise ValueError(
            "Não foi possível interpretar o PDF. "
            "Verifique se o arquivo está íntegro."
        ) from error
