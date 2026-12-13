import gzip
import unittest
import zipfile
from io import BytesIO
from pathlib import Path

import pandas as pd
from openpyxl import Workbook
from openpyxl.worksheet.table import Table
from datetime import date
from io import BytesIO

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


def make_multi_sheet_xlsx():
    workbook = Workbook()
    vendas = workbook.active
    vendas.title = "Vendas"
    vendas.append(["Data", "Produto", "Receita (R$)"])
    vendas.append([date(2026, 3, 2), "Café", 1500])

    custos = workbook.create_sheet("Custos")
    custos.append(["Data", "Categoria", "Valor (R$)"])
    custos.append([date(2026, 3, 3), "Aluguel", 800])

    observacoes = workbook.create_sheet("Observacoes")
    observacoes.append(["Tipo", "Detalhe"])
    observacoes.append(["Aviso", "Conferir os lançamentos"])

    output = BytesIO()
    workbook.save(output)
    return output.getvalue()

def rewrite_xlsx(content, extra_entries=None):
    output = BytesIO()
    with zipfile.ZipFile(BytesIO(content), "r") as source:
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as target:
            for info in source.infolist():
                target.writestr(info.filename, source.read(info.filename))
            for name, data in extra_entries or []:
                target.writestr(name, data)
    return output.getvalue()


def make_xlsm():
    content = make_xlsx()
    output = BytesIO()
    with zipfile.ZipFile(BytesIO(content), "r") as source:
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as target:
            for info in source.infolist():
                data = source.read(info.filename)
                if info.filename == "[Content_Types].xml":
                    xml = data.decode("utf-8")
                    xml = xml.replace(
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
                        "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
                    )
                    xml = xml.replace(
                        "</Types>",
                        '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>',
                    )
                    data = xml.encode("utf-8")
                elif info.filename == "xl/_rels/workbook.xml.rels":
                    xml = data.decode("utf-8").replace(
                        "</Relationships>",
                        '<Relationship Id="rIdVba" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>',
                    )
                    data = xml.encode("utf-8")
                target.writestr(info.filename, data)
            # Test payload only: confirms the importer treats VBA as inert data.
            target.writestr("xl/vbaProject.bin", b"not-a-real-macro")
    return output.getvalue()


def make_structured_xlsx():
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Financeiro"
    sheet["A1"] = "Relatório financeiro"
    sheet.merge_cells("A1:C1")
    sheet["A3"] = "Data"
    sheet["B3"] = "Coluna 20"
    sheet["C3"] = "Categoria"
    sheet["A4"] = date(2026, 3, 1)
    sheet["B4"] = 1200
    sheet["B4"].number_format = '"R$" #,##0.00'
    sheet["C4"] = "Moradia"
    sheet["A5"] = date(2026, 4, 1)
    sheet["B5"] = "=B4*2"
    sheet["B5"].number_format = '"R$" #,##0.00'
    sheet["C5"] = "Moradia"
    sheet.auto_filter.ref = "A3:C5"
    sheet.row_dimensions[5].hidden = True
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def make_complex_workbook():
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Base complexa"
    sheet["A1"] = "Relatório operacional e financeiro"
    sheet.merge_cells("A1:E1")
    sheet["A3"] = "Base de teste com lacunas, duplicidade e fórmula"
    headers = ["Data", "Categoria", "Valor", "Margem %", "Valor calculado"]
    for column, value in enumerate(headers, start=1):
        sheet.cell(row=4, column=column, value=value)

    rows = [
        [date(2026, 3, 1), "Aluguel", 100, 0.10, "=C5*1.1"],
        [None, None, None, None, None],
        [date(2026, 3, 2), "Internet", 200, 0.20, "=C7*1.1"],
        [date(2026, 3, 2), "Internet", 200, 0.20, "=C8*1.1"],
        [date(2026, 4, 1), None, 50, 0.05, "=C9*1.1"],
        ["03/04/2026", "Ambíguo", 75, 0.15, "=C10*1.1"],
        ["Total geral", None, "=SUM(C5:C10)", None, None],
        ["Observação: valor de referência 999", None, 999, None, None],
    ]
    for row_index, values in enumerate(rows, start=5):
        for column, value in enumerate(values, start=1):
            sheet.cell(row=row_index, column=column, value=value)
    for row in range(5, 12):
        sheet.cell(row=row, column=3).number_format = '"R$" #,##0.00'
    for row in [5, 7, 8, 9, 10]:
        sheet.cell(row=row, column=5).number_format = '"R$" #,##0.00'
    sheet["D5"].number_format = "0.0%"
    sheet["D7"].number_format = "0.0%"
    sheet["D8"].number_format = "0.0%"
    sheet["D9"].number_format = "0.0%"
    sheet["D10"].number_format = "0.0%"
    sheet.auto_filter.ref = "A4:E12"
    sheet.add_table(Table(displayName="StressTable", ref="A4:E10"))
    sheet.row_dimensions[8].hidden = True

    output = BytesIO()
    workbook.save(output)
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

    def test_detects_real_table_header_after_title_and_merged_cells(self):
        result = read_spreadsheet("relatorio.xlsx", make_structured_xlsx())
        sheet = result["sheets"][0]
        self.assertEqual(sheet["columns"], ["Data", "Coluna 20", "Categoria"])
        self.assertEqual(sheet["intelligence"]["header_row"], 3)
        self.assertEqual(sheet["intelligence"]["preamble_rows"], 2)
        self.assertIn("A1:C1", sheet["intelligence"]["merged_ranges"])
        self.assertEqual(sheet["intelligence"]["auto_filter_range"], "A3:C5")

    def test_formula_audit_detects_currency_format_and_uncalculated_formula(self):
        result = read_spreadsheet("relatorio.xlsx", make_structured_xlsx())
        profile = result["sheets"][0]["intelligence"]
        value_column = next(item for item in profile["columns"] if item["name"] == "Coluna 20")
        self.assertEqual(value_column["unit"], "BRL (R$)")
        self.assertEqual(value_column["formula_count"], 1)
        self.assertEqual(profile["uncalculated_formula_count"], 1)
        self.assertGreaterEqual(profile["hidden_rows"], 1)
        self.assertTrue(any("fórmula" in warning.lower() for warning in profile["warnings"]))

    def test_complex_workbook_profiles_structure_formulas_and_data_quality(self):
        result = read_spreadsheet("base_complexa.xlsx", make_complex_workbook())
        sheet = result["sheets"][0]
        profile = sheet["intelligence"]
        self.assertEqual(profile["header_row"], 4)
        self.assertEqual(sheet["columns"], [
            "Data", "Categoria", "Valor", "Margem %", "Valor calculado",
        ])
        self.assertIn("A1:E1", profile["merged_ranges"])
        self.assertEqual(profile["auto_filter_range"], "A4:E12")
        self.assertIn("A4:E10", profile["table_filter_ranges"])
        self.assertGreaterEqual(profile["hidden_rows"], 1)
        self.assertEqual(profile["possible_summary_rows"], 1)
        self.assertEqual(profile["summary_row_indexes"], [5])
        self.assertEqual(profile["observation_row_indexes"], [6])
        self.assertGreaterEqual(profile["exact_duplicate_rows"], 1)
        self.assertGreaterEqual(profile["blank_rows"], 1)
        self.assertEqual(profile["ambiguous_date_count"], 1)
        self.assertGreaterEqual(profile["formula_count"], 5)
        self.assertEqual(len(profile["formula_details"]), profile["formula_count"])
        self.assertFalse(profile["formula_details_truncated"])
        self.assertEqual(
            {item["cell"] for item in profile["formula_details"]},
            {"E5", "E7", "E8", "E9", "E10", "C11"},
        )
        self.assertEqual(profile["tables"][0]["name"], "StressTable")
        self.assertEqual(profile["tables"][0]["ref"], "A4:E10")
        self.assertTrue(profile["tables"][0]["has_filter"])
        value_column = next(item for item in profile["columns"] if item["name"] == "Valor")
        self.assertEqual(value_column["unit"], "BRL (R$)")
        # A blank on the total/observation rows is not a missing transaction value.
        self.assertEqual(value_column["missing_values"], 0)
        self.assertEqual(value_column["non_empty_values"], 5)
        self.assertEqual(value_column["manual_value_count_estimate"], 5)
        self.assertEqual(value_column["formula_count"], 1)
        self.assertEqual(value_column["formula_data_count"], 0)
        self.assertEqual(value_column["formula_summary_count"], 1)
        self.assertEqual(value_column["formula_examples"][0]["cell"], "C11")
        self.assertEqual(value_column["formula_examples"][0]["row_kind"], "summary")

        category_column = next(item for item in profile["columns"] if item["name"] == "Categoria")
        self.assertEqual(category_column["missing_values"], 1)

        formula_column = next(item for item in profile["columns"] if item["name"] == "Valor calculado")
        formula_cells = {item["cell"] for item in formula_column["formula_examples"]}
        self.assertIn("E7", formula_cells)
        self.assertIn("E8", formula_cells)
        self.assertEqual(formula_column["formula_data_count"], 5)
        self.assertEqual(formula_column["formula_summary_count"], 0)
        self.assertEqual(formula_column["manual_value_count_estimate"], 0)
        self.assertTrue(any("ambígua" in warning.lower() for warning in profile["warnings"]))

    def test_date_order_is_inferred_from_unambiguous_values_in_same_column(self):
        content = chr(10).join([
            "Data,Valor",
            "15/04/2026,100",
            "03/04/2026,200",
        ]).encode("utf-8")
        result = read_spreadsheet("datas.csv", content)
        profile = result["sheets"][0]["intelligence"]
        date_column = next(item for item in profile["columns"] if item["name"] == "Data")
        self.assertEqual(date_column["date_format"], "DMY")
        self.assertEqual(date_column["ambiguous_date_count"], 0)
        self.assertEqual(date_column["date_min"], "2026-04-03")
        self.assertEqual(date_column["date_max"], "2026-04-15")

    def test_import_preserves_all_named_worksheets_in_original_order(self):
        content = make_multi_sheet_xlsx()

        preview = read_spreadsheet("multi_abas.xlsx", content)
        analysis = read_spreadsheet_for_analysis("multi_abas.xlsx", content)
        expected_names = ["Vendas", "Custos", "Observacoes"]

        self.assertEqual(preview["sheet_count"], 3)
        self.assertEqual([sheet["name"] for sheet in preview["sheets"]], expected_names)
        self.assertEqual([sheet["name"] for sheet in analysis["sheets"]], expected_names)
        self.assertEqual(preview["sheets"][1]["columns"], ["Data", "Categoria", "Valor (R$)"])
        self.assertEqual(preview["sheets"][1]["preview"][0][1], "Aluguel")
        self.assertEqual(analysis["sheets"][2]["rows"][0], ["Aviso", "Conferir os lançamentos"])

    def test_excel_analysis_reads_all_rows(self):
        result = read_spreadsheet_for_analysis(
            "estoque.xlsx",
            make_xlsx(),
        )

        sheet = result["sheets"][0]

        self.assertEqual(sheet["name"], "Estoque")
        self.assertEqual(sheet["row_count"], 3)
        self.assertEqual(sheet["rows"][0], ["Notebook", 2])

    def test_legacy_xls_is_read_with_calamine(self):
        fixture = Path(__file__).parent / "fixtures" / "legacy_sample.xls.gz"
        content = gzip.decompress(fixture.read_bytes())

        result = read_spreadsheet("estoque.xls", content)
        sheet = result["sheets"][0]

        self.assertEqual(result["format"], "xls")
        self.assertEqual(sheet["name"], "Estoque")
        self.assertEqual(sheet["columns"], ["Produto", "Quantidade"])
        self.assertEqual(sheet["preview"][0], ["Notebook", 2])

    def test_legacy_xls_content_with_xlsx_extension_gets_clear_feedback(self):
        fixture = Path(__file__).parent / "fixtures" / "legacy_sample.xls.gz"
        content = gzip.decompress(fixture.read_bytes())

        with self.assertRaisesRegex(ValueError, "formato binário antigo.*xls"):
            read_spreadsheet("estoque.xlsx", content)

    def test_external_workbook_links_are_rejected(self):
        with_external_link = rewrite_xlsx(
            make_xlsx(),
            [("xl/externalLinks/externalLink1.xml", b"<externalLink/>")],
        )
        with self.assertRaisesRegex(ValueError, "macros, links externos"):
            read_spreadsheet("arquivo.xlsx", with_external_link)

    def test_vba_workbook_with_xlsx_extension_is_detected_and_normalized(self):
        result = read_spreadsheet("arquivo.xlsx", make_xlsm())

        self.assertEqual(result["filename"], "arquivo.xlsm")
        self.assertEqual(result["format"], "xlsm")
        self.assertEqual(result["sheets"][0]["name"], "Estoque")
        self.assertEqual(result["sheets"][0]["preview"][0], ["Notebook", 2])

    def test_macro_enabled_xlsm_is_read_without_executing_vba(self):
        result = read_spreadsheet("arquivo.xlsm", make_xlsm())
        self.assertEqual(result["format"], "xlsm")
        self.assertEqual(result["sheets"][0]["name"], "Estoque")
        self.assertEqual(result["sheets"][0]["preview"][0], ["Notebook", 2])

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
        content = b"Empresa,Vendas\nLoja A,10\x00\n"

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
