import unittest
from unittest.mock import patch

from spreadsheet_chat_service import (
    SpreadsheetChatIntent,
    _extract_explicit_column_reference,
    _extract_requested_months,
    _classify_question_intent,
    _filter_non_data_rows,
    _parse_date,
    _refine_intent_from_question,
    execute_spreadsheet_chat_intent,
    chat_with_spreadsheet,
    parse_spreadsheet_chat_intent,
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
        self.assertIn("abril", result["answer"])
        self.assertIn("sem registros", result["answer"])
        self.assertIn("130,00", result["answer"])

    def test_mixed_currencies_require_clarification(self):
        intent = SpreadsheetChatIntent(
            status="ready",
            operation="sum",
            value_column="Valor",
        )
        result = execute_spreadsheet_chat_intent(
            intent,
            "Caixa",
            ["Valor"],
            [["R$ 100,00"], ["US$ 50.00"]],
        )
        self.assertEqual(result["status"], "needs_clarification")
        self.assertIn("mistura", result["answer"])

    def test_automatically_chooses_expense_column_over_quantity(self):
        intent = SpreadsheetChatIntent(
            status="ready",
            operation="sum",
            value_column="",
        )
        result = execute_spreadsheet_chat_intent(
            intent,
            "Compras",
            ["Descrição", "Quantidade", "Despesa", "ID"],
            [
                ["Mercado", 2, "R$ 150,00", 1],
                ["Combustível", 1, "R$ 300,00", 2],
            ],
            "Quanto gastei no total?",
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("Despesa", result["answer"])
        self.assertIn("R$ 450,00", result["answer"])

    def test_top_groups_finds_category_without_asking_for_column(self):
        intent = SpreadsheetChatIntent(
            status="ready",
            operation="top_groups",
            value_column="Despesa",
            group_column="",
        )
        result = execute_spreadsheet_chat_intent(
            intent,
            "Despesas",
            ["Despesa", "Categoria", "Fornecedor"],
            [
                ["R$ 100,00", "Alimentação", "Mercado A"],
                ["R$ 300,00", "Moradia", "Imobiliária"],
                ["R$ 50,00", "Alimentação", "Mercado B"],
                ["R$ 200,00", "Transporte", "Posto"],
            ],
            "Em qual categoria gastei mais?",
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("Categoria", result["answer"])
        self.assertIn("Moradia", result["answer"])
        self.assertIn("R$ 300,00", result["answer"])

    def test_maximum_and_minimum_include_the_source_record(self):
        columns = ["Descrição", "Valor", "Quantidade"]
        rows = [
            ["Padaria", "R$ 15,00", 1],
            ["Aluguel", "R$ 900,00", 1],
            ["Mercado", "R$ 120,00", 3],
        ]
        maximum = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(
                status="ready",
                operation="maximum",
                value_column="",
            ),
            "Gastos",
            columns,
            rows,
            "Qual foi o maior valor?",
        )
        minimum = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(
                status="ready",
                operation="minimum",
                value_column="",
            ),
            "Gastos",
            columns,
            rows,
            "Qual foi o menor valor?",
        )
        self.assertIn("R$ 900,00", maximum["answer"])
        self.assertIn("Aluguel", maximum["answer"])
        self.assertIn("R$ 15,00", minimum["answer"])
        self.assertIn("Padaria", minimum["answer"])

    def test_spending_overview_compares_categories_and_suppliers(self):
        intent = SpreadsheetChatIntent(
            status="ready",
            operation="spending_overview",
            value_column="",
        )
        result = execute_spreadsheet_chat_intent(
            intent,
            "Minha planilha",
            ["Data", "Categoria", "Fornecedor", "Valor", "Quantidade"],
            [
                ["2026-01-01", "Alimentação", "Mercado A", "R$ 100,00", 1],
                ["2026-01-02", "Moradia", "Imobiliária", "R$ 900,00", 1],
                ["2026-01-03", "Alimentação", "Mercado B", "R$ 50,00", 2],
                ["2026-01-04", "Transporte", "Posto", "R$ 200,00", 1],
            ],
            "Qual eu gastei mais?",
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("R$ 1.250,00", result["answer"])
        self.assertIn("Maiores totais por Categoria", result["answer"])
        self.assertIn("Cinco maiores lançamentos em Valor", result["answer"])
        self.assertIn("Moradia", result["answer"])
        self.assertIn("Maiores totais por Fornecedor", result["answer"])
        self.assertIn("Imobiliária", result["answer"])

    def test_summary_analyzes_multiple_numeric_columns(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(status="ready", operation="summary"),
            "Vendas",
            ["Produto", "Valor", "Quantidade"],
            [
                ["Caderno", 30, 2],
                ["Caneta", 10, 5],
                ["Mochila", 100, 1],
            ],
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("Registros:** 3", result["answer"])
        self.assertIn("Valor", result["answer"])
        self.assertIn("Quantidade", result["answer"])
        self.assertIn("maior", result["answer"])



    def test_common_all_words_select_full_sheet_summary(self):
        phrases = [
            "todos",
            "todas",
            "tudo",
            "todos os números",
            "todos os valores",
            "todas as colunas",
            "todos os valores que você citou",
            "analise a planilha inteira",
            "quero ver cada coluna",
        ]
        for phrase in phrases:
            with self.subTest(phrase=phrase):
                intent = SpreadsheetChatIntent(
                    status="needs_clarification",
                    operation="sum",
                    clarification="Qual coluna devo usar?",
                )
                refined = _refine_intent_from_question(phrase, intent)
                self.assertEqual(refined.status, "ready")
                self.assertEqual(refined.operation, "summary")
                self.assertEqual(refined.clarification, "")

    def test_ambiguous_maximum_analyzes_numeric_columns_separately(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(
                status="ready",
                operation="maximum",
                value_column="",
            ),
            "Relatório",
            ["Coluna 2", "Coluna 18"],
            [
                [100, 3],
                [250, 5],
                [20, 1],
            ],
            "Qual foi o maior valor?",
        )
        self.assertEqual(result["status"], "answered")
        self.assertEqual(result["operation"], "summary")
        self.assertIn("Coluna 2", result["answer"])
        self.assertIn("Coluna 18", result["answer"])
        self.assertIn("Não escolhi uma coluna ao acaso", result["answer"])

    def test_currency_format_identifies_amount_column_with_generic_header(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(
                status="ready",
                operation="maximum",
                value_column="",
            ),
            "Relatório",
            ["Coluna 2", "Coluna 18"],
            [
                ["R$ 100,00", 3],
                ["R$ 250,00", 5],
                ["R$ 20,00", 1],
            ],
            "Qual foi o maior valor?",
        )
        self.assertEqual(result["status"], "answered")
        self.assertEqual(result["operation"], "maximum")
        self.assertIn("R$ 250,00", result["answer"])
        self.assertIn("Coluna 2", result["answer"])

    def test_explicit_generic_column_reference_20_is_resolved(self):
        columns = [f"Coluna {index}" for index in range(1, 21)]
        self.assertEqual(
            _extract_explicit_column_reference("Quanto gastei na coluna 20?", columns),
            "Coluna 20",
        )
        self.assertEqual(
            _extract_explicit_column_reference("some a coluna vinte", columns),
            "Coluna 20",
        )

    def test_month_names_are_extracted_and_classified_as_period_comparison(self):
        self.assertEqual(_extract_requested_months("calcula março e abril"), [3, 4])
        refined = _refine_intent_from_question(
            "calcula março e abril",
            SpreadsheetChatIntent(
                status="needs_clarification",
                operation="sum",
                clarification="Qual coluna?",
            ),
            columns=["Data", "Valor"],
        )
        self.assertEqual(refined.status, "ready")
        self.assertEqual(refined.operation, "sum_by_month")
        self.assertEqual(refined.months, [3, 4])

    def test_monthly_chat_detects_generic_date_column_and_formats_currency(self):
        columns = ["Coluna 1", "Coluna 20", "Categoria"]
        rows = [
            ["01/03/2026", 100, "A"],
            ["15/03/2026", 50, "B"],
            ["02/04/2026", 200, "A"],
        ]
        metadata = {
            "columns": [
                {"name": "Coluna 20", "unit": "BRL (R$)"},
            ],
        }
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(
                status="ready",
                operation="sum_by_month",
                value_column="Coluna 20",
                months=[3, 4],
                year=2026,
            ),
            "Relatório",
            columns,
            rows,
            "calcule março e abril na coluna 20",
            metadata,
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("R$ 150,00", result["answer"])
        self.assertIn("R$ 200,00", result["answer"])
        self.assertIn("R$ 350,00", result["answer"])
        self.assertIn("Como calculei", result["answer"])

    def test_monthly_analysis_breaks_out_real_mixed_currencies(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(
                status="ready",
                operation="sum_by_month",
                value_column="Valor",
                date_column="Data",
                months=[3, 4],
                year=2026,
            ),
            "Caixa",
            ["Data", "Valor"],
            [
                ["2026-03-01", "R$ 100,00"],
                ["2026-03-02", "US$ 50.00"],
                ["2026-04-01", "R$ 25,00"],
            ],
            "calcule março e abril",
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("R$ 100,00", result["answer"])
        self.assertIn("US$ 50,00", result["answer"])
        self.assertIn("R$ 125,00", result["answer"])
        self.assertIn("não somei unidades diferentes", result["answer"])

    def test_business_metrics_without_column_definition_are_not_guessed(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(status="ready", operation="average"),
            "Vendas",
            ["Receita", "Pedidos"],
            [[1000, 10], [1500, 12]],
            "calcule meu ticket médio",
        )
        self.assertEqual(result["status"], "needs_clarification")
        self.assertIn("definição usada no seu negócio", result["answer"])

    def test_metadata_unit_hint_formats_plain_numeric_currency_column(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(status="ready", operation="sum", value_column="Coluna 20"),
            "Gastos",
            ["Descrição", "Coluna 20"],
            [["Aluguel", 1200], ["Mercado", 300]],
            "Quanto eu gastei na coluna 20?",
            {"columns": [{"name": "Coluna 20", "unit": "BRL (R$)"}]},
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("R$ 1.500,00", result["answer"])

    def test_drop_investigation_uses_monthly_trend_engine(self):
        question = "Investigue por que as vendas caíram"
        refined = _refine_intent_from_question(
            question,
            SpreadsheetChatIntent(
                status="needs_clarification",
                operation="summary",
                clarification="",
            ),
            columns=["Data", "Receita", "Categoria"],
        )
        self.assertEqual(refined.operation, "trend")
        self.assertEqual(_classify_question_intent(question), "investigacao_de_variacao")

        result = execute_spreadsheet_chat_intent(
            refined,
            "Vendas",
            ["Data", "Receita", "Categoria"],
            [
                ["2026-01-01", "R$ 1000,00", "A"],
                ["2026-01-05", "R$ 600,00", "A"],
                ["2026-02-01", "R$ 800,00", "A"],
                ["2026-02-05", "R$ 400,00", "A"],
            ],
            question,
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("janeiro de 2026", result["answer"])
        self.assertIn("fevereiro de 2026", result["answer"])
        self.assertIn("queda", result["answer"])
        self.assertIn("não prova por si só a causa", result["answer"])

    def test_simple_and_exploratory_questions_get_different_intent_types(self):
        self.assertEqual(_classify_question_intent("Quanto gastei?"), "consulta_direta")
        self.assertEqual(_classify_question_intent("Faça uma análise geral"), "analise_exploratoria")
        self.assertEqual(_classify_question_intent("Compare março e abril"), "comparacao_de_periodos")

    def test_ambiguous_dates_require_format_confirmation_in_monthly_analysis(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(
                status="ready",
                operation="sum_by_month",
                value_column="Valor",
                date_column="Data",
                months=[3, 4],
                year=2026,
            ),
            "Relatório",
            ["Data", "Valor"],
            [
                ["03/04/2026", 100],
                ["04/03/2026", 200],
            ],
            "calcule março e abril",
        )
        self.assertEqual(result["status"], "needs_clarification")
        self.assertIn("ambíguas", result["answer"])
        self.assertIn("dia/mês/ano", result["answer"])
        self.assertNotIn("R$ 300,00", result["answer"])

    def test_totals_and_observation_rows_are_excluded_unless_requested(self):
        rows = [
            ["A", "100"],
            ["B", "200"],
            ["Total geral", "300"],
            ["Observação: usar como referência", "999"],
        ]
        metadata = {
            "non_data_rows": [
                {"data_row_index": 2, "sheet_row_number": 6, "kind": "summary"},
                {"data_row_index": 3, "sheet_row_number": 7, "kind": "observation"},
            ],
        }
        filtered, excluded = _filter_non_data_rows(rows, metadata, "Quanto foi o total?")
        self.assertEqual(filtered, rows[:2])
        self.assertEqual(len(excluded), 2)
        self.assertEqual(
            [item["sheet_row_number"] for item in excluded],
            [6, 7],
        )

        filtered_total_question, still_excluded = _filter_non_data_rows(
            rows, metadata, "Qual valor está na linha de total geral?"
        )
        self.assertEqual(filtered_total_question, rows)
        self.assertEqual(still_excluded, [])

        filtered_sum_question, excluded_for_sum = _filter_non_data_rows(
            rows, metadata, "Some os gastos de toda a planilha."
        )
        self.assertEqual(filtered_sum_question, rows[:2])
        self.assertEqual(len(excluded_for_sum), 2)

    def test_user_can_resolve_ambiguous_dates_in_follow_up_turn(self):
        refined = _refine_intent_from_question(
            "dia/mês/ano",
            SpreadsheetChatIntent(
                status="ready",
                operation="sum_by_month",
                months=[3, 4],
                year=2026,
            ),
            question_history=[
                "KAEL: A coluna Data contém datas ambíguas como 03/04/2026. Qual formato devo usar?"
            ],
            columns=["Data", "Valor"],
        )
        self.assertEqual(refined.date_format, "DMY")
        self.assertEqual(_parse_date("03/04/2026", refined.date_format).isoformat(), "2026-04-03")

        us_format = _refine_intent_from_question(
            "mês/dia/ano",
            SpreadsheetChatIntent(
                status="ready",
                operation="sum_by_month",
                months=[3, 4],
                year=2026,
            ),
            question_history=[
                "KAEL: A coluna Data contém datas ambíguas como 03/04/2026. Qual formato devo usar?"
            ],
            columns=["Data", "Valor"],
        )
        self.assertEqual(us_format.date_format, "MDY")
        self.assertEqual(_parse_date("03/04/2026", us_format.date_format).isoformat(), "2026-03-04")

    def test_date_format_reply_resumes_previous_month_question(self):
        refined = _refine_intent_from_question(
            "DD/MM/AAAA",
            SpreadsheetChatIntent(
                status="needs_clarification",
                operation="sum",
                clarification="Qual formato devo usar?",
            ),
            question_history=[
                "Usuário: calcule março e abril",
                "KAEL: A coluna Data contém datas ambíguas como 03/04/2026. Qual formato devo usar?",
            ],
            columns=["Data", "Valor"],
        )
        self.assertEqual(refined.status, "ready")
        self.assertEqual(refined.operation, "sum_by_month")
        self.assertEqual(refined.months, [3, 4])
        self.assertEqual(refined.date_column, "Data")
        self.assertEqual(refined.date_format, "DMY")

    def test_mixed_unambiguous_date_orders_require_confirmation(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(
                status="ready",
                operation="sum_by_month",
                value_column="Valor",
                date_column="Data",
                months=[3, 4],
                year=2026,
            ),
            "Datas",
            ["Data", "Valor"],
            [
                ["15/04/2026", 100],
                ["04/15/2026", 200],
            ],
            "calcule abril",
        )
        self.assertEqual(result["status"], "needs_clarification")
        self.assertIn("padrões de data", result["answer"])
        self.assertIn("misturados", result["answer"])

    def test_unambiguous_hyphen_dates_infer_dmy_for_monthly_calculation(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(
                status="ready",
                operation="sum_by_month",
                value_column="Valor",
                date_column="Data",
                months=[4],
                year=2026,
            ),
            "Datas",
            ["Data", "Valor"],
            [
                ["15-04-2026", 100],
                ["03-04-2026", 200],
            ],
            "some abril",
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("R$ 300,00", result["answer"]) if "R$" in result["answer"] else self.assertIn("300,00", result["answer"])

    def test_original_raw_date_format_is_not_silently_reversed(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(
                status="ready",
                operation="sum_by_month",
                value_column="Valor",
                date_column="Data",
                months=[3, 4],
                year=2026,
            ),
            "Datas",
            ["Data", "Valor"],
            [["04/03/2026", 100]],
            "calcule março e abril",
        )
        self.assertEqual(result["status"], "needs_clarification")
        self.assertIn("04/03/2026", result["answer"])

    def test_full_summary_includes_minimum_and_maximum_source_rows(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(status="ready", operation="summary"),
            "Despesas",
            ["Estabelecimento", "Valor", "Categoria"],
            [
                ["Padaria", "R$ 15,00", "Alimentação"],
                ["Aluguel", "R$ 900,00", "Moradia"],
                ["Mercado", "R$ 120,00", "Alimentação"],
            ],
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("Registro do menor", result["answer"])
        self.assertIn("Padaria", result["answer"])
        self.assertIn("Registro do maior", result["answer"])
        self.assertIn("Aluguel", result["answer"])
        self.assertIn("Maiores totais por Categoria", result["answer"])


    def test_literal_record_listing_prompt_selects_show_records(self):
        question = (
            "Reproduza literalmente o conteúdo das 4 linhas da aba Observacoes, "
            "incluindo todas as colunas. Organize em uma tabela."
        )
        refined = _refine_intent_from_question(
            question,
            SpreadsheetChatIntent(
                status="needs_clarification",
                operation="summary",
                clarification="",
            ),
            columns=["Moeda", "Valores monetários estão em reais (R$)."],
        )
        self.assertEqual(refined.status, "ready")
        self.assertEqual(refined.operation, "show_records")

    def test_literal_listing_wins_over_all_columns_summary_shortcut(self):
        question = (
            "Reproduza literalmente o conteúdo das 4 linhas da aba Observacoes, "
            "incluindo todas as colunas. Organize em uma tabela, preservando os textos."
        )
        intent = parse_spreadsheet_chat_intent(
            question,
            "Observacoes",
            ["Moeda", "Valores monetários estão em reais (R$)."],
        )
        self.assertEqual(intent.status, "ready")
        self.assertEqual(intent.operation, "show_records")

    def test_structural_question_is_not_mistaken_for_literal_record_listing(self):
        question = (
            "Na aba Vendas, informe quantas fórmulas foram detectadas ao todo, "
            "quantas pertencem aos registros e quantas são de totalização. "
            "Apresente as referências das células e as fórmulas de exemplo. "
            "Informe também se há células mescladas e tabela com filtro."
        )
        intent = parse_spreadsheet_chat_intent(
            question,
            "Vendas",
            ["Data", "Produto", "Quantidade", "Preço unitário", "Receita total"],
        )
        self.assertEqual(intent.status, "ready")
        self.assertEqual(intent.operation, "structure")

    def test_row_filter_request_is_not_misclassified_as_structure_audit(self):
        refined = _refine_intent_from_question(
            "Filtre as vendas por março",
            SpreadsheetChatIntent(
                status="ready",
                operation="sum",
                value_column="Receita",
            ),
            columns=["Data", "Receita"],
        )
        self.assertNotEqual(refined.operation, "structure")

    def test_structure_answer_lists_all_formula_cells_and_layout_metadata(self):
        metadata = {
            "formula_count": 4,
            "columns": [{
                "name": "Receita total (R$)",
                "formula_count": 4,
                "formula_data_count": 3,
                "formula_summary_count": 1,
            }],
            "formula_details": [
                {"cell": "E5", "column": "Receita total (R$)", "formula": "=C5*D5", "cached_result": "25", "row_kind": "data"},
                {"cell": "E6", "column": "Receita total (R$)", "formula": "=C6*D6", "cached_result": "24", "row_kind": "data"},
                {"cell": "E7", "column": "Receita total (R$)", "formula": "=C7*D7", "cached_result": "26", "row_kind": "data"},
                {"cell": "E8", "column": "Receita total (R$)", "formula": "=SUM(E5:E7)", "cached_result": "75", "row_kind": "summary"},
            ],
            "formula_details_truncated": False,
            "merged_ranges": ["A1:E1", "A2:E2", "A8:D8"],
            "auto_filter_range": "A4:E7",
            "table_filter_ranges": ["A4:E7"],
            "tables": [{
                "name": "VendasFiltro",
                "ref": "A4:E7",
                "has_filter": True,
                "active_filter_count": 0,
            }],
            "active_filter_count": 0,
        }
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(status="ready", operation="structure"),
            "Vendas",
            ["Data", "Produto", "Quantidade", "Preço unitário", "Receita total"],
            [],
            "Liste a estrutura da aba",
            metadata,
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("Total: 4", result["answer"])
        self.assertIn("Em registros: 3", result["answer"])
        self.assertIn("Em totalizações: 1", result["answer"])
        for cell, formula in {
            "E5": "=C5*D5",
            "E6": "=C6*D6",
            "E7": "=C7*D7",
            "E8": "=SUM(E5:E7)",
        }.items():
            self.assertIn(cell, result["answer"])
            self.assertIn(formula, result["answer"])
        for merged_range in ("A1:E1", "A2:E2", "A8:D8"):
            self.assertIn(merged_range, result["answer"])
        self.assertIn("VendasFiltro", result["answer"])
        self.assertIn("A4:E7", result["answer"])

    def test_structure_audit_warns_when_formula_reference_list_is_truncated(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(status="ready", operation="structure"),
            "Vendas",
            ["Data", "Receita"],
            [],
            "Informe as fórmulas",
            {
                "formula_count": 51,
                "columns": [{
                    "name": "Receita",
                    "formula_count": 51,
                    "formula_data_count": 50,
                    "formula_summary_count": 1,
                }],
                "formula_details": [{
                    "cell": "B2",
                    "column": "Receita",
                    "formula": "=A2*2",
                    "row_kind": "data",
                }],
                "formula_details_truncated": True,
                "merged_ranges": [],
                "tables": [],
                "table_filter_ranges": [],
                "active_filter_count": 0,
            },
        )
        self.assertIn("Total: 51", result["answer"])
        self.assertIn("A lista de referências foi limitada", result["answer"])

    def test_structure_audit_does_not_claim_stale_metadata_for_draft_edits(self):
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(status="ready", operation="structure"),
            "Vendas",
            ["Data", "Receita"],
            [],
            "Informe a estrutura",
            {
                "structure_metadata_available": False,
                "formula_count": 4,
                "merged_ranges": ["A1:E1"],
            },
        )
        self.assertEqual(result["status"], "answered")
        self.assertIn("alterações em rascunho", result["answer"])
        self.assertNotIn("Total: 4", result["answer"])
        self.assertNotIn("A1:E1", result["answer"])

    def test_show_records_preserves_all_cells_and_non_data_rows(self):
        columns = ["Tipo", "Observação"]
        rows = [
            ["Duplicidade", "A linha 11 repete exatamente a linha 6."],
            ["Campo ausente", "A quantidade está vazia; não preencher."],
            ["Totais", "TOTAL GERAL é uma fórmula de fechamento, não um registro novo."],
            ["Período", "Datas abrangem março e abril de 2026."],
        ]
        result = execute_spreadsheet_chat_intent(
            SpreadsheetChatIntent(status="ready", operation="show_records"),
            "Observacoes",
            columns,
            rows,
            "Reproduza literalmente as 4 linhas.",
        )
        self.assertEqual(result["status"], "answered")
        self.assertEqual(result["used_rows"], 4)
        self.assertIn("| Tipo | Observação |", result["answer"])
        for row in rows:
            for value in row:
                self.assertIn(value, result["answer"])

    def test_chat_literal_listing_does_not_filter_observation_or_summary_rows(self):
        rows = [
            ["Registro", "Valor"],
            ["Total geral", "300"],
            ["Observação", "Preservar esta linha."],
        ]
        intent = SpreadsheetChatIntent(status="ready", operation="show_records")
        metadata = {
            "non_data_rows": [
                {"data_row_index": 1, "sheet_row_number": 4, "kind": "summary"},
                {"data_row_index": 2, "sheet_row_number": 5, "kind": "observation"},
            ],
            "summary_row_indexes": [1],
            "observation_row_indexes": [2],
            "warnings": ["Aviso estrutural que não deve interromper a transcrição."],
        }
        with patch("spreadsheet_chat_service.parse_spreadsheet_chat_intent", return_value=intent):
            result = chat_with_spreadsheet(
                "Reproduza literalmente todas as linhas.",
                "Observacoes",
                ["Tipo", "Observação"],
                rows,
                metadata=metadata,
            )
        self.assertEqual(result["status"], "answered")
        self.assertEqual(result["audit"]["non_data_rows_excluded"], 0)
        self.assertIn("Total geral", result["answer"])
        self.assertIn("Observação", result["answer"])
        self.assertNotIn("Conferência da planilha", result["answer"])


if __name__ == "__main__":
    unittest.main()
