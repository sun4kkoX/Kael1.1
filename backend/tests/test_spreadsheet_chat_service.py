import unittest

from spreadsheet_chat_service import (
    SpreadsheetChatIntent,
    execute_spreadsheet_chat_intent,
)


class SpreadsheetChatCalculationTests(unittest.TestCase):
    def test_monthly_total_uses_only_requested_months_and_year(self):
        intent = SpreadsheetChatIntent(
            status="ready",
            operation="sum_by_month",
            value_column="Valor",
            date_column="Data",
            group_column="",
            months=[1, 3, 4],
            year=2026,
            clarification="",
        )
        result = execute_spreadsheet_chat_intent(
            intent,
            "Despesas",
            ["Data", "Valor", "Categoria"],
            [
                ["15/01/2026", "R$ 100,00", "Aluguel"],
                ["21/03/2026", "R$ 200,00", "Energia"],
                ["06/04/2026", "R$ 50,00", "Internet"],
                ["12/12/2025", "R$ 500,00", "Equipamentos"],
            ],
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("janeiro", result["answer"])
        self.assertIn("março", result["answer"])
        self.assertIn("abril", result["answer"])
        self.assertIn("R$ 350,00", result["answer"])
        self.assertNotIn("R$ 500,00", result["answer"])
        self.assertEqual(result["used_rows"], 3)

    def test_asks_for_year_when_sheet_contains_multiple_years(self):
        intent = SpreadsheetChatIntent(
            status="ready",
            operation="sum_by_month",
            value_column="Valor",
            date_column="Data",
            months=[1, 3],
            year=0,
        )
        result = execute_spreadsheet_chat_intent(
            intent,
            "Vendas",
            ["Data", "Valor"],
            [["2025-01-01", 100], ["2026-03-01", 200]],
        )
        self.assertEqual(result["status"], "needs_clarification")
        self.assertIn("mais de um ano", result["answer"])

    def test_does_not_add_missing_months_as_zero(self):
        intent = SpreadsheetChatIntent(
            status="ready",
            operation="sum_by_month",
            value_column="Valor",
            date_column="Data",
            months=[1, 3, 4],
            year=2026,
        )
        result = execute_spreadsheet_chat_intent(
            intent,
            "Caixa",
            ["Data", "Valor"],
            [["2026-01-01", 100], ["2026-03-01", 30]],
        )
        self.assertIn("abril: sem registros", result["answer"])
        self.assertIn("R$ 130,00", result["answer"]) is False
        self.assertIn("130,00", result["answer"])

    def test_mixed_currencies_require_clarification(self):
        intent = SpreadsheetChatIntent(
            status="ready",
            operation="sum",
            value_column="Valor",
            date_column="",
            months=[],
            year=0,
        )
        result = execute_spreadsheet_chat_intent(
            intent,
            "Caixa",
            ["Valor"],
            [["R$ 100,00"], ["US$ 50.00"]],
        )
        self.assertEqual(result["status"], "needs_clarification")
        self.assertIn("mistura", result["answer"])


if __name__ == "__main__":
    unittest.main()
