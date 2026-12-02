import unittest

from analysis_service import analyze_table


class AnalysisServiceTests(unittest.TestCase):

    def test_numeric_metrics(self):
        result = analyze_table(
            ["Vendas"],
            [["100"], ["200"], ["200"]],
        )

        summary = result["numeric_summaries"][0]

        self.assertEqual(summary["sum"], 500)
        self.assertEqual(summary["average"], 500 / 3)
        self.assertEqual(summary["median"], 200)
        self.assertEqual(summary["minimum"], 100)
        self.assertEqual(summary["maximum"], 200)

    def test_missing_values(self):
        result = analyze_table(
            ["Produto", "Vendas"],
            [["A", 100], ["B", None]],
        )

        self.assertEqual(result["missing_cells"], 1)
        self.assertEqual(result["completeness_percent"], 75)

    def test_duplicate_rows(self):
        result = analyze_table(
            ["Produto", "Quantidade"],
            [["A", 2], ["A", 2], ["B", 3]],
        )

        self.assertEqual(result["duplicate_rows"], 1)

    def test_identifier_is_not_summed(self):
        result = analyze_table(
            ["CPF"],
            [["12345678900"], ["98765432100"]],
        )

        self.assertEqual(result["columns"][0]["type"], "identifier")
        self.assertEqual(result["numeric_summaries"], [])

    def test_brazilian_currency(self):
        result = analyze_table(
            ["Receita"],
            [["R$ 1.234,50"], ["R$ 2.000,50"]],
        )

        summary = result["numeric_summaries"][0]
        self.assertEqual(summary["unit"], "BRL")
        self.assertEqual(summary["sum"], 3235)

    def test_percentage_is_not_summed(self):
        result = analyze_table(
            ["Taxa"],
            [["10%"], ["20%"]],
        )

        summary = result["numeric_summaries"][0]
        self.assertEqual(summary["unit"], "percent")
        self.assertIsNone(summary["sum"])
        self.assertEqual(summary["average"], 15)

    def test_duplicate_column_names_are_rejected(self):
        with self.assertRaises(ValueError):
            analyze_table(["Venda", "Venda"], [[10, 20]])


if __name__ == "__main__":
    unittest.main()
