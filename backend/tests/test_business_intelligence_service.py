import unittest
from decimal import Decimal

from business_intelligence_service import (
    build_financial_model,
    build_pareto,
    build_ranking,
    build_time_intelligence,
    generate_dax_measures,
    generate_excel_formula,
)


class TimeIntelligenceTests(unittest.TestCase):
    def test_mom_yoy_and_ytd_use_only_supplied_months(self):
        result = build_time_intelligence(
            ["Data", "Vendas"],
            [
                ["2025-01-05", 100],
                ["2025-02-05", 120],
                ["2026-01-05", 150],
                ["2026-02-05", 180],
            ],
            "Data",
            "Vendas",
        )
        january_2026 = result["periods"][2]
        february_2026 = result["periods"][3]

        self.assertEqual(january_2026["yoy_change_percent"], "50.00")
        self.assertIsNone(january_2026["mom_change_percent"])
        self.assertEqual(february_2026["mom_change_percent"], "20.00")
        self.assertEqual(february_2026["yoy_change_percent"], "50.00")
        self.assertEqual(february_2026["ytd"], "330.00")
        self.assertFalse(february_2026["ytd_is_partial"])
        self.assertEqual(february_2026["ytd_missing_months"], [])

    def test_does_not_fill_missing_months_with_zero(self):
        result = build_time_intelligence(
            ["Data", "Valor"],
            [["2026-01-01", 10], ["2026-03-01", 30]],
            "Data",
            "Valor",
        )
        self.assertEqual([item["period"] for item in result["periods"]], ["2026-01", "2026-03"])
        self.assertIsNone(result["periods"][1]["mom_previous_value"])

    def test_ambiguous_non_iso_date_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "ISO"):
            build_time_intelligence(
                ["Data", "Valor"],
                [["10/01/2026", 10]],
                "Data",
                "Valor",
            )


class ParetoAndRankingTests(unittest.TestCase):
    def test_pareto_sorts_and_calculates_cumulative_shares(self):
        result = build_pareto(
            ["Categoria", "Vendas"],
            [["A", 80], ["B", 15], ["C", 5]],
            "Categoria",
            "Vendas",
        )
        self.assertEqual(result["total"], "100.00")
        self.assertEqual(result["data"][0]["category"], "A")
        self.assertEqual(result["data"][0]["cumulative_percent"], "80.00")
        self.assertTrue(result["data"][0]["within_80_percent"])
        self.assertEqual(result["categories_to_reach_80_percent"], 1)

    def test_pareto_rejects_negative_values(self):
        with self.assertRaisesRegex(ValueError, "negativo"):
            build_pareto(
                ["Categoria", "Vendas"],
                [["A", 100], ["B", -10]],
                "Categoria",
                "Vendas",
            )

    def test_ranking_has_deterministic_ties_and_direction(self):
        result = build_ranking(
            ["Equipe", "Pontos"],
            [["Beta", 10], ["Alfa", 10], ["Gama", 7]],
            "Equipe",
            "Pontos",
            3,
            "desc",
        )
        self.assertEqual(result["data"][0]["category"], "Alfa")
        self.assertEqual(result["data"][0]["rank"], 1)
        self.assertEqual(result["data"][1]["rank"], 1)
        self.assertEqual(result["data"][2]["rank"], 3)


class FinancialModelTests(unittest.TestCase):
    def setUp(self):
        self.period = {
            "period": "2026-01",
            "gross_revenue": Decimal("1000"),
            "sales_deductions": Decimal("100"),
            "variable_costs": Decimal("300"),
            "fixed_costs": Decimal("200"),
            "depreciation": Decimal("50"),
            "financial_expenses": Decimal("20"),
            "income_taxes": Decimal("30"),
            "change_in_receivables": Decimal("20"),
            "change_in_payables": Decimal("10"),
            "capex": Decimal("100"),
            "financing_inflows": Decimal("50"),
            "debt_amortization": Decimal("20"),
            "dividends": Decimal("10"),
        }

    def test_dre_and_cash_flow_are_reconciled(self):
        result = build_financial_model("500", [self.period], currency="BRL")
        row = result["periods"][0]
        self.assertEqual(row["net_revenue"], "900.00")
        self.assertEqual(row["gross_profit"], "600.00")
        self.assertEqual(row["ebitda"], "400.00")
        self.assertEqual(row["ebit"], "350.00")
        self.assertEqual(row["net_income"], "300.00")
        self.assertEqual(row["operating_cash_flow"], "340.00")
        self.assertEqual(row["investing_cash_flow"], "-100.00")
        self.assertEqual(row["financing_cash_flow"], "20.00")
        self.assertEqual(row["ending_cash"], "760.00")

    def test_sensitivity_uses_only_explicit_rates(self):
        scenario = {
            "name": "Crescimento",
            "revenue_change_percent": Decimal("10"),
            "variable_cost_change_percent": Decimal("10"),
            "fixed_cost_change_percent": Decimal("0"),
        }
        result = build_financial_model("500", [self.period], [scenario], currency="BRL")
        self.assertEqual(result["scenarios"][0]["net_income_total"], "370.00")
        self.assertEqual(result["scenarios"][0]["ending_cash"], "830.00")

    def test_missing_financial_field_is_not_assumed_to_be_zero(self):
        incomplete = dict(self.period)
        del incomplete["income_taxes"]
        with self.assertRaisesRegex(ValueError, "income_taxes"):
            build_financial_model("500", [incomplete], currency="BRL")

    def test_missing_month_is_not_silently_skipped_in_cash_flow(self):
        january = dict(self.period)
        february = dict(self.period, period="2026-03")
        with self.assertRaisesRegex(ValueError, "intervalo sem dados"):
            build_financial_model("500", [january, february], currency="BRL")


class FormulaGenerationTests(unittest.TestCase):
    def test_generates_time_and_pareto_dax_measures(self):
        result = generate_dax_measures(
            "Vendas",
            "Valor",
            "Vendas",
            "Calendario",
            "Data",
            "Categoria",
        )
        names = {item["name"] for item in result["measures"]}
        self.assertIn("YoY %", names)
        self.assertIn("MoM %", names)
        self.assertIn("Total Vendas YTD", names)
        self.assertIn("Ranking Vendas", names)
        self.assertIn("Percentual Pareto Vendas", names)
        self.assertTrue(any("SAMEPERIODLASTYEAR" in item["formula"] for item in result["measures"]))

    def test_requires_date_table_and_date_column_together(self):
        with self.assertRaisesRegex(ValueError, "juntas"):
            generate_dax_measures("Vendas", "Valor", "Vendas", "Calendario", None)

    def test_generates_procx_let_and_lambda(self):
        procx = generate_excel_formula("procx", "A2", "Tabela[SKU]", "Tabela[Preço]")
        let_formula = generate_excel_formula("let_variation", "unused", current_value="B2", previous_value="C2")
        lambda_formula = generate_excel_formula("lambda_variation", current_value="B2", previous_value="C2")
        self.assertTrue(procx["formula"].startswith("=PROCX("))
        self.assertTrue(let_formula["formula"].startswith("=LET("))
        self.assertTrue(lambda_formula["formula"].startswith("=LAMBDA("))

    def test_generates_dynamic_array_formulas(self):
        unique = generate_excel_formula("unique", array_reference="Tabela[Produto]")
        sort = generate_excel_formula(
            "sort", array_reference="A2:C20", sort_index=3, sort_order=-1
        )
        filtered = generate_excel_formula(
            "filter",
            array_reference="Tabela[#Dados]",
            include_reference="Tabela[Status]",
            criteria_value='Ativo "premium"',
        )
        sequence = generate_excel_formula(
            "sequence", sequence_rows=4, sequence_columns=2, sequence_start=10, sequence_step=5
        )

        self.assertEqual(unique["formula"], "=ÚNICO(Tabela[Produto])")
        self.assertEqual(sort["formula"], "=CLASSIFICAR(A2:C20;3;-1)")
        self.assertIn('Tabela[Status]="Ativo ""premium"""', filtered["formula"])
        self.assertEqual(sequence["formula"], "=SEQUÊNCIA(4;2;10;5)")

    def test_rejects_unsafe_excel_references(self):
        with self.assertRaisesRegex(ValueError, "referência"):
            generate_excel_formula("procx", "A2;IMPORTAR", "Tabela[SKU]", "Tabela[Preço]")

    def test_rejects_untrusted_filter_operators(self):
        with self.assertRaisesRegex(ValueError, "Operador"):
            generate_excel_formula(
                "filter",
                array_reference="A2:C20",
                include_reference="B2:B20",
                criteria_value="Ativo",
                criteria_operator=");IMPORTAR(",
            )


if __name__ == "__main__":
    unittest.main()
