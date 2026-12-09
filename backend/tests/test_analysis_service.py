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

    def test_iqr_flags_extreme_value_with_imported_record_position(self):
        result = analyze_table(
            ["Vendas"],
            [[10], [11], [12], [13], [1000]],
        )

        summary = result["outlier_analysis"][0]
        self.assertEqual(summary["method"], "iqr_1_5")
        self.assertEqual(summary["sample_size"], 5)
        self.assertEqual(summary["q1"], 11)
        self.assertEqual(summary["q3"], 13)
        self.assertEqual(summary["lower_fence"], 8)
        self.assertEqual(summary["upper_fence"], 16)
        self.assertEqual(summary["count"], 1)
        self.assertEqual(
            summary["outliers"],
            [{"record_index": 5, "value": 1000}],
        )

    def test_iqr_does_not_flag_values_inside_fences(self):
        result = analyze_table(
            ["Quantidade"],
            [[10], [11], [12], [13], [14]],
        )

        self.assertEqual(result["outlier_analysis"][0]["count"], 0)

    def test_iqr_skips_small_samples_and_identifier_columns(self):
        small_sample = analyze_table(
            ["Vendas"],
            [[10], [11], [1000]],
        )
        identifiers = analyze_table(
            ["CPF"],
            [
                ["12345678900"],
                ["98765432100"],
                ["11122233344"],
                ["55566677788"],
            ],
        )

        self.assertEqual(small_sample["outlier_analysis"], [])
        self.assertEqual(identifiers["outlier_analysis"], [])

    def test_iqr_keeps_currency_units_separate(self):
        result = analyze_table(
            ["Receita"],
            [
                ["R$ 10,00"],
                ["R$ 11,00"],
                ["R$ 12,00"],
                ["R$ 13,00"],
                ["R$ 1.000,00"],
            ],
        )

        summary = result["outlier_analysis"][0]
        self.assertEqual(summary["unit"], "BRL")
        self.assertEqual(summary["outliers"][0]["value"], 1000)

    def test_iqr_caps_examples_but_preserves_exact_outlier_count(self):
        rows = [[1] for _ in range(750)] + [[100] for _ in range(250)]
        result = analyze_table(["Vendas"], rows)

        summary = result["outlier_analysis"][0]
        self.assertEqual(summary["count"], 250)
        self.assertEqual(len(summary["outliers"]), 100)
        self.assertTrue(summary["examples_truncated"])
        self.assertEqual(
            summary["outliers"][-1],
            {"record_index": 850, "value": 100},
        )

    def test_duplicate_column_names_are_rejected(self):
        with self.assertRaises(ValueError):
            analyze_table(["Venda", "Venda"], [[10, 20]])


if __name__ == "__main__":
    unittest.main()
