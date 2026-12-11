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

    def test_date_columns_are_excluded_from_category_charts(self):
        columns = ["Data do pedido", "Categoria"]
        rows = [
            ["2026-01-01", "A"],
            ["2026-01-02", "B"],
            ["2026-01-03", "A"],
            ["2026-01-04", "B"],
        ]

        dashboard = build_dashboard(
            analyze_table(columns, rows),
            rows,
        )

        self.assertEqual(
            [chart["source_column"] for chart in dashboard["charts"]],
            ["Categoria"],
        )
        self.assertEqual(
            dashboard["chart_exclusions"][0]["column"],
            "Data do pedido",
        )
        self.assertIn("temporal", dashboard["chart_exclusions"][0]["reason"])

    def test_date_values_are_excluded_even_when_column_name_is_generic(self):
        columns = ["Registro", "Categoria"]
        rows = [
            ["01/12/2026", "A"],
            ["02/12/2026", "B"],
            ["03/12/2026", "A"],
            ["04/12/2026", "B"],
        ]

        dashboard = build_dashboard(
            analyze_table(columns, rows),
            rows,
        )

        self.assertEqual(
            [chart["source_column"] for chart in dashboard["charts"]],
            ["Categoria"],
        )
        self.assertEqual(
            dashboard["chart_exclusions"][0]["column"],
            "Registro",
        )
        self.assertEqual(
            dashboard["time_series"][0]["source_column"],
            "Registro",
        )

    def test_high_cardinality_text_column_is_excluded(self):
        columns = ["Pedido", "Categoria"]
        rows = [
            [f"PED-{index:04d}", "A" if index % 2 == 0 else "B"]
            for index in range(100)
        ]

        dashboard = build_dashboard(
            analyze_table(columns, rows),
            rows,
        )

        self.assertEqual(
            [chart["source_column"] for chart in dashboard["charts"]],
            ["Categoria"],
        )
        exclusion = dashboard["chart_exclusions"][0]
        self.assertEqual(exclusion["column"], "Pedido")
        self.assertEqual(exclusion["distinct_values"], 100)
        self.assertEqual(exclusion["populated_values"], 100)

    def test_identifier_columns_are_reported_as_excluded(self):
        columns = ["CPF", "Categoria"]
        rows = [
            ["12345678901", "A"],
            ["98765432100", "B"],
            ["11122233344", "A"],
            ["55566677788", "B"],
        ]

        dashboard = build_dashboard(
            analyze_table(columns, rows),
            rows,
        )

        self.assertEqual(
            [chart["source_column"] for chart in dashboard["charts"]],
            ["Categoria"],
        )
        self.assertEqual(dashboard["chart_exclusions"][0]["column"], "CPF")
        self.assertIn("identificador", dashboard["chart_exclusions"][0]["reason"])

    def test_row_audit_reports_empty_repeated_header_and_summary_rows(self):
        columns = ["Pedido", "Produto", "Valor"]
        rows = [
            ["001", "Caderno", 10],
            ["002", "Caneta", 5],
            ["Pedido", "Produto", "Valor"],
            [None, None, None],
            ["Total geral", None, 15],
        ]

        analysis = analyze_table(columns, rows)
        dashboard = build_dashboard(analysis, rows)
        audit = dashboard["row_audit"]

        self.assertEqual(analysis["row_count"], 5)
        self.assertEqual(dashboard["kpis"]["total_records"], 5)
        self.assertEqual(audit["source_rows"], 5)
        self.assertEqual(audit["empty_rows"], 1)
        self.assertEqual(audit["repeated_header_rows"], 1)
        self.assertEqual(audit["possible_summary_rows"], 1)
        self.assertEqual(audit["rows_flagged_for_review"], 3)
        self.assertEqual(
            [item["kind"] for item in audit["examples"]],
            ["repeated_header", "empty", "possible_summary"],
        )
        self.assertIn("não exclui", audit["policy"])

    def test_row_audit_does_not_flag_normal_business_values_or_remove_rows(self):
        columns = ["Categoria", "Valor"]
        rows = [
            ["Totalizadores elétricos", 10],
            ["Produto A", 15],
            ["Produto B", 20],
        ]

        analysis = analyze_table(columns, rows)
        dashboard = build_dashboard(analysis, rows)

        self.assertEqual(dashboard["row_audit"]["source_rows"], 3)
        self.assertEqual(dashboard["row_audit"]["rows_flagged_for_review"], 0)
        self.assertEqual(dashboard["kpis"]["total_records"], 3)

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


    def test_time_series_counts_valid_dates_and_reports_undated_records(self):
        columns = ["Data do pedido", "Categoria"]
        rows = [
            ["2026-12-01", "A"],
            ["2026-12-02", "B"],
            ["2026-12-02", "A"],
            ["2026-12-03", "B"],
            [None, "A"],
            ["data inválida", "B"],
        ]

        dashboard = build_dashboard(analyze_table(columns, rows), rows)
        series = dashboard["time_series"][0]

        self.assertEqual(series["source_column"], "Data do pedido")
        self.assertEqual(series["granularity"], "day")
        self.assertEqual(series["total_records"], 4)
        self.assertEqual(series["undated_records"], 2)
        self.assertEqual(
            series["data"],
            [
                {"period": "01/12/2026", "count": 1},
                {"period": "02/12/2026", "count": 2},
                {"period": "03/12/2026", "count": 1},
            ],
        )

    def test_time_series_groups_iso_timestamps_by_month(self):
        columns = ["Data de venda"]
        rows = [
            ["2026-01-05T10:30:00"],
            ["2026-03-05T12:30:00"],
            ["2026-03-28T08:00:00"],
            ["2026-04-05T00:00:00Z"],
        ]

        dashboard = build_dashboard(analyze_table(columns, rows), rows)
        series = dashboard["time_series"][0]

        self.assertEqual(series["granularity"], "month")
        self.assertEqual(
            series["data"],
            [
                {"period": "01/2026", "count": 1},
                {"period": "03/2026", "count": 2},
                {"period": "04/2026", "count": 1},
            ],
        )

    def test_time_series_does_not_infer_dates_from_insufficient_or_invalid_values(self):
        columns = ["Data"]
        rows = [
            ["2026-01-01"],
            ["sem data"],
            ["2026-02-01"],
        ]

        dashboard = build_dashboard(analyze_table(columns, rows), rows)

        self.assertEqual(dashboard["time_series"], [])
        self.assertEqual(dashboard["charts"], [])
        self.assertEqual(dashboard["chart_exclusions"][0]["column"], "Data")

    def test_time_series_requires_more_than_one_distinct_date(self):
        columns = ["Data"]
        rows = [
            ["2026-01-01"],
            ["2026-01-01"],
            ["2026-01-01"],
        ]

        dashboard = build_dashboard(analyze_table(columns, rows), rows)

        self.assertEqual(dashboard["time_series"], [])
        self.assertEqual(dashboard["charts"], [])


    def test_temporal_metric_series_sums_currency_by_month_using_source_values(self):
        columns = ["Data do pedido", "Vendas"]
        rows = [
            ["2026-01-05", "R$ 100,00"],
            ["2026-01-20", "R$ 50,00"],
            ["2026-02-03", "R$ 75,00"],
            ["2026-02-18", None],
            ["data inválida", "R$ 90,00"],
        ]

        dashboard = build_dashboard(analyze_table(columns, rows), rows)
        series = dashboard["temporal_metric_series"][0]

        self.assertEqual(series["metric_column"], "Vendas")
        self.assertEqual(series["date_column"], "Data do pedido")
        self.assertEqual(series["unit"], "BRL")
        self.assertEqual(series["aggregation"], "sum")
        self.assertEqual(series["aggregated_records"], 3)
        self.assertEqual(series["undated_records"], 1)
        self.assertEqual(series["missing_metric_values"], 1)
        self.assertEqual(
            series["data"],
            [
                {"period": "01/2026", "value": 150, "records": 2, "missing_values": 0},
                {"period": "02/2026", "value": 75, "records": 1, "missing_values": 1},
            ],
        )

    def test_temporal_metric_series_averages_percentages_instead_of_summing(self):
        columns = ["Data", "Margem"]
        rows = [
            ["2026-01-01", "10%"],
            ["2026-01-15", "20%"],
            ["2026-02-01", "30%"],
            ["2026-02-15", "50%"],
        ]

        dashboard = build_dashboard(analyze_table(columns, rows), rows)
        series = dashboard["temporal_metric_series"][0]

        self.assertEqual(series["aggregation"], "average")
        self.assertEqual(series["unit"], "percent")
        self.assertEqual(
            [item["value"] for item in series["data"]],
            [15, 40],
        )

    def test_temporal_metric_series_keeps_currency_units_separate(self):
        columns = ["Data", "Vendas BRL", "Receita USD"]
        rows = [
            ["2026-01-01", "R$ 10,00", "US$ 20.00"],
            ["2026-02-01", "R$ 30,00", "US$ 40.00"],
        ]

        dashboard = build_dashboard(analyze_table(columns, rows), rows)
        series_by_metric = {
            item["metric_column"]: item
            for item in dashboard["temporal_metric_series"]
        }

        self.assertEqual(series_by_metric["Vendas BRL"]["unit"], "BRL")
        self.assertEqual(series_by_metric["Receita USD"]["unit"], "USD")
        self.assertEqual(
            [item["value"] for item in series_by_metric["Vendas BRL"]["data"]],
            [10, 30],
        )
        self.assertEqual(
            [item["value"] for item in series_by_metric["Receita USD"]["data"]],
            [20, 40],
        )

    def test_temporal_metric_series_omits_metric_without_valid_numeric_values(self):
        columns = ["Data", "Observação"]
        rows = [
            ["2026-01-01", "A"],
            ["2026-02-01", "B"],
        ]

        dashboard = build_dashboard(analyze_table(columns, rows), rows)

        self.assertEqual(dashboard["temporal_metric_series"], [])


if __name__ == "__main__":
    unittest.main()
