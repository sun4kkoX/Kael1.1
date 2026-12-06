import unittest
from io import BytesIO

from fastapi.testclient import TestClient
from pypdf import PdfWriter
from pypdf.generic import (
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
)

from auth import require_authenticated_user
from main import app


def create_test_pdf(text=None):
    writer = PdfWriter()
    page = writer.add_blank_page(width=612, height=792)

    if text:
        font = DictionaryObject({
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        })

        font_ref = writer._add_object(font)

        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/Font"): DictionaryObject({
                NameObject("/F1"): font_ref,
            }),
        })

        stream = DecodedStreamObject()
        stream.set_data(
            f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode("ascii")
        )
        page[NameObject("/Contents")] = writer._add_object(stream)

    output = BytesIO()
    writer.write(output)
    return output.getvalue()


class PdfApiTests(unittest.TestCase):

    def setUp(self):
        app.dependency_overrides[require_authenticated_user] = lambda: {
            "id": "00000000-0000-0000-0000-000000000001",
            "email": "teste@kael.local",
        }
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()

    def test_analyze_pdf_returns_extraction_and_insights(self):
        content = create_test_pdf("KAEL PDF API")

        response = self.client.post(
            "/api/pdfs/analyze",
            files={
                "file": (
                    "relatorio.pdf",
                    content,
                    "application/pdf",
                )
            },
        )

        self.assertEqual(response.status_code, 200, response.text)

        result = response.json()

        self.assertEqual(result["page_count"], 1)
        self.assertIn("KAEL PDF API", result["pages"][0]["text"])
        self.assertEqual(result["insights"]["status"], "ready")
        self.assertEqual(
            result["insights"]["summary"]["pages_with_text"],
            1,
        )

    def test_analyze_scanned_pdf_marks_ocr_requirement(self):
        content = create_test_pdf()

        response = self.client.post(
            "/api/pdfs/analyze",
            files={
                "file": (
                    "digitalizado.pdf",
                    content,
                    "application/pdf",
                )
            },
        )

        self.assertEqual(response.status_code, 200, response.text)

        result = response.json()

        self.assertTrue(result["requires_ocr"])
        self.assertEqual(
            result["insights"]["status"],
            "requires_ocr",
        )
        self.assertEqual(
            result["insights"]["pages_needing_ocr"],
            [1],
        )

    def test_read_endpoint_keeps_extraction_response(self):
        content = create_test_pdf("LEITURA SIMPLES")

        response = self.client.post(
            "/api/pdfs/read",
            files={
                "file": (
                    "leitura.pdf",
                    content,
                    "application/pdf",
                )
            },
        )

        self.assertEqual(response.status_code, 200, response.text)

        result = response.json()

        self.assertIn("pages", result)
        self.assertNotIn("insights", result)

    def test_analysis_rejects_invalid_format(self):
        response = self.client.post(
            "/api/pdfs/analyze",
            files={
                "file": (
                    "arquivo.txt",
                    b"conteudo",
                    "text/plain",
                )
            },
        )

        self.assertEqual(response.status_code, 400)

    def test_backend_rejects_oversized_body_before_multipart_parsing(self):
        from main import MAX_UPLOAD_REQUEST_BYTES

        response = self.client.post(
            "/api/pdfs/read",
            content=b"x" * (MAX_UPLOAD_REQUEST_BYTES + 1),
            headers={"Content-Type": "application/octet-stream"},
        )

        self.assertEqual(response.status_code, 413)


if __name__ == "__main__":
    unittest.main()
