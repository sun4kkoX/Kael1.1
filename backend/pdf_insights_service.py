def generate_pdf_insights(document: dict) -> dict:
    if not isinstance(document, dict):
        raise ValueError("Documento PDF inválido.")

    pages = document.get("pages")
    page_count = document.get("page_count")

    if type(page_count) is not int or page_count < 1:
        raise ValueError("Quantidade de páginas inválida.")

    if not isinstance(pages, list) or len(pages) != page_count:
        raise ValueError("Estrutura de páginas inconsistente.")

    page_results = []
    pages_without_text = []
    total_characters = 0

    for index, page in enumerate(pages, start=1):
        if not isinstance(page, dict):
            raise ValueError("Estrutura de página inválida.")

        if page.get("page") != index:
            raise ValueError("Numeração de páginas inconsistente.")

        text = page.get("text")

        if not isinstance(text, str):
            raise ValueError("Texto de página inválido.")

        characters = len(text.strip())
        total_characters += characters

        has_text = characters > 0

        if not has_text:
            pages_without_text.append(index)

        page_results.append({
            "page": index,
            "has_extractable_text": has_text,
            "character_count": characters,
        })

    pages_with_text = page_count - len(pages_without_text)

    if pages_with_text == 0:
        status = "requires_ocr"
        headline = "Nenhuma página apresentou texto extraível."
    elif pages_without_text:
        status = "partial_text"
        headline = "Algumas páginas precisam de OCR."
    else:
        status = "ready"
        headline = "Texto extraído de todas as páginas."

    average_characters = (
        round(total_characters / pages_with_text, 2)
        if pages_with_text else 0
    )

    return {
        "status": status,
        "headline": headline,
        "summary": {
            "total_pages": page_count,
            "pages_with_text": pages_with_text,
            "pages_without_text": len(pages_without_text),
            "total_characters": total_characters,
            "average_characters_per_text_page": average_characters,
        },
        "pages": page_results,
        "pages_needing_ocr": pages_without_text,
        "limitations": [
            "Esta etapa verifica a extração de texto, não o significado do documento.",
            "Páginas escaneadas precisam de OCR.",
            "Tabelas e colunas podem perder sua estrutura durante a extração.",
            "Nenhuma informação ausente é completada ou inventada.",
        ],
    }
