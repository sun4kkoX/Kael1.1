import unittest
from io import BytesIO

from pypdf import PdfWriter
from pypdf.generic import (
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
)

from pdf_service import read_pdf


def create_pdf(text=None, encrypted=False):
    writer = PdfWriter()
    page = writer.add_blank_page(width=612, height=792)

    if text:
        font = DictionaryObject({
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        })

        font_ref = writer._add_object(font)

        resources = DictionaryObject({
            NameObject("/Font"): DictionaryObject({
                NameObject("/F1"): font_ref,
            }),
        })

        page[NameObject("/Resources")] = resources

        stream = DecodedStreamObject()
        stream.set_data(
            f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode("ascii")
        )
        page[NameObject("/Contents")] = writer._add_object(stream)

    if encrypted:
        writer.encrypt("senha-teste")

    output = BytesIO()
    writer.write(output)
    return output.getvalue()


class PdfServiceTests(unittest.TestCase):

    def test_extracts_selectable_text(self):
        content = create_pdf("KAEL PDF TESTE")
        result = read_pdf("relatorio.pdf", content)

        self.assertEqual(result["page_count"], 1)
        self.assertEqual(result["text_page_count"], 1)
        self.assertIn("KAEL PDF TESTE", result["pages"][0]["text"])
        self.assertFalse(result["requires_ocr"])

    def test_identifies_scanned_or_image_only_pdf(self):
        content = create_pdf()
        result = read_pdf("digitalizado.pdf", content)

        self.assertEqual(result["page_count"], 1)
        self.assertEqual(result["text_page_count"], 0)
        self.assertTrue(result["requires_ocr"])
        self.assertEqual(
            result["pages_without_extractable_text"],
            [1],
        )

    def test_rejects_invalid_pdf_signature(self):
        with self.assertRaises(ValueError):
            read_pdf("invalido.pdf", b"nao e um pdf")

    def test_rejects_unsupported_format(self):
        with self.assertRaises(ValueError):
            read_pdf("arquivo.txt", b"conteudo")

    def test_detects_password_protected_pdf(self):
        content = create_pdf(encrypted=True)

        with self.assertRaisesRegex(ValueError, "protegido por senha"):
            read_pdf("protegido.pdf", content)


if __name__ == "__main__":
    unittest.main()
