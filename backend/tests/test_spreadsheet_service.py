import unittest
import zipfile
from io import BytesIO

import pandas as pd

from spreadsheet_service import (
    read_spreadsheet,
    read_spreadsheet_for_analysis,
)


def make_xlsx():
    buffer = BytesIO()
    with pd.ExcelWriter(buffer, engine="openpyxl") as writer:
        pd.DataFrame({
            "Produto": ["Notebook", "Mouse", "Teclado"],
            "Quantidade": [2, 5, 3],
        }).to_excel(writer, index=False, sheet_name="Estoque")
    return buffer.getvalue()


def rewrite_xlsx(content, extra_entries=None):
    output = BytesIO()
    with zipfile.ZipFile(BytesIO(content), "r") as source:
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as target:
            for info in source.infolist():
                target.writestr(info.filename, source.read(info.filename))
            for name, data in extra_entries or []:
                target.writestr(name, data)
    return output.getvalue()


class SpreadsheetServiceTests(unittest.TestCase):

    def test_csv_preview_and_full_analysis_are_separated(self):
        content = (
            "Empresa,Vendas\n" +
            "".join(f"Empresa {i},{i * 10}\n" for i in range(120))
        ).encode("utf-8")

        preview = read_spreadsheet("teste.csv", content)
        analysis = read_spreadsheet_for_analysis("teste.csv", content)

        self.assertEqual(len(preview["sheets"][0]["preview"]), 100)
        self.assertTrue(preview["sheets"][0]["preview_truncated"])

        self.assertEqual(len(analysis["sheets"][0]["rows"]), 120)
        self.assertEqual(analysis["sheets"][0]["row_count"], 120)

    def test_excel_analysis_reads_all_rows(self):
        result = read_spreadsheet_for_analysis(
            "estoque.xlsx",
            make_xlsx(),
        )

        sheet = result["sheets"][0]

        self.assertEqual(sheet["name"], "Estoque")
        self.assertEqual(sheet["row_count"], 3)
        self.assertEqual(sheet["rows"][0], ["Notebook", 2])

    def test_xlsx_macro_or_external_link_parts_are_rejected(self):
        content = make_xlsx()
        with_external_link = rewrite_xlsx(
            content,
            [("xl/externalLinks/externalLink1.xml", b"<externalLink/>")],
        )
        with_macro = rewrite_xlsx(
            content,
            [("xl/vbaProject.bin", b"not-a-real-macro")],
        )

        for candidate in (with_external_link, with_macro):
            with self.subTest(candidate=len(candidate)):
                with self.assertRaisesRegex(ValueError, "macros, links externos"):
                    read_spreadsheet("arquivo.xlsx", candidate)

    def test_xlsx_with_suspicious_compression_ratio_is_rejected(self):
        content = make_xlsx()
        bomb_like = rewrite_xlsx(
            content,
            [("xl/worksheets/repetitive.xml", b"A" * (2 * 1024 * 1024))],
        )

        with self.assertRaisesRegex(ValueError, "compressão suspeita"):
            read_spreadsheet("arquivo.xlsx", bomb_like)

    def test_invalid_zip_disguised_as_xlsx_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "estrutura inválida"):
            read_spreadsheet("arquivo.xlsx", b"PK-not-a-valid-zip-container")

    def test_csv_with_too_many_columns_is_rejected_before_dataframe_creation(self):
        header = ",".join(f"Coluna {index}" for index in range(101))
        content = (header + "\n" + ",".join("x" for _ in range(101))).encode()

        with self.assertRaisesRegex(ValueError, "limite de 100 colunas"):
            read_spreadsheet("amplo.csv", content)

    def test_csv_rejects_xlsx_content_with_csv_extension(self):
        with self.assertRaisesRegex(ValueError, "não corresponde a um CSV"):
            read_spreadsheet("arquivo.csv", make_xlsx())

    def test_csv_rejects_embedded_null_bytes(self):
        content = b"Empresa,Vendas\\nLoja A,10\\x00\\n"

        with self.assertRaisesRegex(ValueError, "bytes nulos"):
            read_spreadsheet("arquivo.csv", content)

    def test_csv_rejects_html_document_with_csv_extension(self):
        content = (
            b"<!DOCTYPE html><html><body>Relatorio</body></html>"
        )

        with self.assertRaisesRegex(ValueError, "HTML, XML"):
            read_spreadsheet("arquivo.csv", content)

    def test_unsupported_format_is_rejected(self):
        with self.assertRaises(ValueError):
            read_spreadsheet("arquivo.txt", b"conteudo")


if __name__ == "__main__":
    unittest.main()
