import unittest

from pdf_insights_service import generate_pdf_insights


class PdfInsightsServiceTests(unittest.TestCase):

    def test_all_pages_with_text(self):
        document = {
            "page_count": 2,
            "pages": [
                {"page": 1, "text": "Relatório financeiro"},
                {"page": 2, "text": "Receita total: 5000"},
            ],
        }

        result = generate_pdf_insights(document)

        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["summary"]["pages_with_text"], 2)
        self.assertEqual(result["summary"]["pages_without_text"], 0)

    def test_some_pages_need_ocr(self):
        document = {
            "page_count": 3,
            "pages": [
                {"page": 1, "text": "Página com texto"},
                {"page": 2, "text": ""},
                {"page": 3, "text": "Outra página com texto"},
            ],
        }

        result = generate_pdf_insights(document)

        self.assertEqual(result["status"], "partial_text")
        self.assertEqual(result["pages_needing_ocr"], [2])

    def test_all_pages_need_ocr(self):
        document = {
            "page_count": 2,
            "pages": [
                {"page": 1, "text": ""},
                {"page": 2, "text": "   "},
            ],
        }

        result = generate_pdf_insights(document)

        self.assertEqual(result["status"], "requires_ocr")
        self.assertEqual(result["summary"]["total_characters"], 0)

    def test_inconsistent_page_count_is_rejected(self):
        document = {
            "page_count": 2,
            "pages": [
                {"page": 1, "text": "Conteúdo"},
            ],
        }

        with self.assertRaises(ValueError):
            generate_pdf_insights(document)

    def test_invalid_page_text_is_rejected(self):
        document = {
            "page_count": 1,
            "pages": [
                {"page": 1, "text": 123},
            ],
        }

        with self.assertRaises(ValueError):
            generate_pdf_insights(document)


if __name__ == "__main__":
    unittest.main()
