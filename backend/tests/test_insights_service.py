import unittest

from analysis_service import analyze_table
from insights_service import generate_insights


class InsightsServiceTests(unittest.TestCase):

    def test_numeric_interpretation_uses_calculated_values(self):
        analysis = analyze_table(
            ["Vendas"],
            [["100"], ["200"]],
        )

        result = generate_insights(analysis)

        finding = next(
            item for item in result["findings"]
            if item["code"] == "numeric_summary"
        )

        self.assertIn("150", finding["description"])
        self.assertIn("100", finding["description"])
        self.assertIn("200", finding["description"])

    def test_missing_values_generate_warning(self):
        analysis = analyze_table(
            ["Produto", "Vendas"],
            [["A", 100], ["B", None]],
        )

        result = generate_insights(analysis)

        self.assertEqual(result["status"], "attention")
        self.assertIn(
            "missing_values",
            [item["code"] for item in result["findings"]],
        )

    def test_duplicates_generate_warning(self):
        analysis = analyze_table(
            ["Produto"],
            [["A"], ["A"]],
        )

        result = generate_insights(analysis)

        self.assertIn(
            "duplicate_rows",
            [item["code"] for item in result["findings"]],
        )

    def test_mixed_units_are_not_aggregated(self):
        analysis = analyze_table(
            ["Receita"],
            [["R$ 100"], ["US$ 50"]],
        )

        result = generate_insights(analysis)

        self.assertIn(
            "mixed_numeric_units",
            [item["code"] for item in result["findings"]],
        )

        self.assertEqual(analysis["numeric_summaries"], [])

    def test_empty_dataset_is_reported(self):
        analysis = analyze_table(["Vendas"], [])
        result = generate_insights(analysis)

        self.assertEqual(result["status"], "no_data")
        self.assertEqual(result["findings"][0]["code"], "no_data")

    def test_clean_dataset_has_no_quality_warning(self):
        analysis = analyze_table(
            ["Produto", "Vendas"],
            [["A", 100], ["B", 200]],
        )

        result = generate_insights(analysis)

        self.assertEqual(result["status"], "ok")

    def test_possible_outliers_generate_evidence_based_warning(self):
        analysis = analyze_table(
            ["Vendas"],
            [[10], [11], [12], [13], [1000]],
        )

        result = generate_insights(analysis)
        finding = next(
            item for item in result["findings"]
            if item["code"] == "possible_outliers"
        )

        self.assertEqual(result["status"], "attention")
        self.assertIn("1 valor(es)", finding["description"])
        self.assertEqual(
            finding["evidence"]["outliers"],
            [{"record_index": 5, "value": 1000}],
        )
        self.assertEqual(result["summary"]["possible_outliers"], 1)
        self.assertTrue(
            any("não necessariamente erros" in item
                for item in result["limitations"])
        )

    def test_interpretation_does_not_claim_trends(self):
        analysis = analyze_table(["Vendas"], [["100"], ["200"]])
        result = generate_insights(analysis)

        self.assertTrue(
            any("tendências temporais" in item
                for item in result["limitations"])
        )


if __name__ == "__main__":
    unittest.main()
