import unittest
from io import BytesIO

import pandas as pd

from spreadsheet_service import (
    read_spreadsheet,
    read_spreadsheet_for_analysis,
)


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
        buffer = BytesIO()

        with pd.ExcelWriter(buffer, engine="openpyxl") as writer:
            pd.DataFrame({
                "Produto": ["Notebook", "Mouse", "Teclado"],
                "Quantidade": [2, 5, 3],
            }).to_excel(writer, index=False, sheet_name="Estoque")

        result = read_spreadsheet_for_analysis(
            "estoque.xlsx",
            buffer.getvalue(),
        )

        sheet = result["sheets"][0]

        self.assertEqual(sheet["name"], "Estoque")
        self.assertEqual(sheet["row_count"], 3)
        self.assertEqual(sheet["rows"][0], ["Notebook", 2])

    def test_unsupported_format_is_rejected(self):
        with self.assertRaises(ValueError):
            read_spreadsheet("arquivo.txt", b"conteudo")


if __name__ == "__main__":
    unittest.main()
