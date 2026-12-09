import unittest

from analysis_service import analyze_table
from dashboard_service import build_dashboard


class DashboardServiceTests(unittest.TestCase):

    def test_dashboard_kpis_match_analysis(self):
        columns = ["Categoria", "Vendas", "CPF"]
        rows = [
            ["A", "100", "12345678900"],
            ["B", "200", "98765432100"],
            ["A", "300", "11122233344"],
            [None, "400", "55566677788"],
        ]

        analysis = analyze_table(columns, rows)
        dashboard = build_dashboard(analysis, rows)

        self.assertEqual(dashboard["kpis"]["total_records"], 4)
        self.assertEqual(dashboard["kpis"]["total_columns"], 3)
        self.assertEqual(dashboard["kpis"]["numeric_columns"], 1)

        sales = dashboard["numeric_metrics"][0]
        self.assertEqual(sales["sum"], 1000)
        self.assertEqual(sales["average"], 250)

    def test_dashboard_reports_possible_outliers_and_record_provenance(self):
        rows = [[10], [11], [12], [13], [1000]]
        analysis = analyze_table(["Vendas"], rows)
        dashboard = build_dashboard(analysis, rows)

        self.assertEqual(dashboard["kpis"]["possible_outliers"], 1)
        self.assertEqual(dashboard["data_quality"]["possible_outliers"], 1)
        self.assertEqual(
            dashboard["outlier_metrics"][0]["outliers"],
            [{"record_index": 5, "value": 1000}],
        )

    def test_category_chart_counts_all_records(self):
        columns = ["Categoria", "Vendas"]
        rows = [
            ["A", 100],
            ["B", 200],
            ["A", 300],
            [None, 400],
        ]

        dashboard = build_dashboard(
            analyze_table(columns, rows),
            rows,
        )

        chart = dashboard["charts"][0]
        counts = {
            item["category"]: item["count"]
            for item in chart["data"]
        }

        self.assertEqual(counts["A"], 2)
        self.assertEqual(counts["B"], 1)
        self.assertEqual(counts["Sem preenchimento"], 1)
        self.assertEqual(chart["total_records"], 4)

    def test_chart_limits_categories(self):
        columns = ["Categoria"]
        rows = [[f"Categoria {i}"] for i in range(12)]

        dashboard = build_dashboard(
            analyze_table(columns, rows),
            rows,
        )

        chart = dashboard["charts"][0]

        self.assertEqual(len(chart["data"]), 10)
        self.assertTrue(chart["includes_other"])
        self.assertEqual(
            sum(item["count"] for item in chart["data"]),
            12,
        )

    def test_mismatched_row_count_is_rejected(self):
        analysis = analyze_table(["Vendas"], [[100], [200]])

        with self.assertRaises(ValueError):
            build_dashboard(analysis, [[100]])

    def test_mismatched_column_count_is_rejected(self):
        analysis = analyze_table(["Produto", "Vendas"], [["A", 100]])

        with self.assertRaises(ValueError):
            build_dashboard(analysis, [["A"]])

    def test_numeric_columns_do_not_create_category_charts(self):
        columns = ["Vendas"]
        rows = [[100], [200], [300]]

        dashboard = build_dashboard(
            analyze_table(columns, rows),
            rows,
        )

        self.assertEqual(dashboard["charts"], [])


if __name__ == "__main__":
    unittest.main()
