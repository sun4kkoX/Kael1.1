import unittest
from unittest.mock import patch

from gemini_service import (
    create_spreadsheet_plan,
    ColumnDraft,
    SheetDraft,
    SpreadsheetPlan,
    validate_plan_against_instruction,
)


def plan(columns, rows=None, *, title="Documento KAEL", status="ready", questions=None, notes=None):
    return SpreadsheetPlan(
        status=status,
        title=title,
        sheets=[
            SheetDraft(
                name="Planilha 1",
                columns=columns,
                rows=rows or [],
            )
        ],
        questions=questions or [],
        notes=notes or [],
    )


class OfflinePlannerTests(unittest.TestCase):

    @patch("gemini_service.get_client", side_effect=AssertionError("Gemini must not be called"))
    @patch("gemini_service.KAEL_AI_MODE", "offline")
    def test_offline_mode_builds_only_explicit_columns(self, client_mock):
        result = create_spreadsheet_plan(
            "Crie uma planilha com as colunas Empresa, Vendas e Data."
        )

        self.assertEqual(result.status, "ready")
        self.assertEqual(
            [column.name for column in result.sheets[0].columns],
            ["Empresa", "Vendas", "Data"],
        )
        self.assertTrue(
            all(column.data_type == "text" for column in result.sheets[0].columns)
        )
        self.assertEqual(result.sheets[0].rows, [])
        self.assertIn("nenhuma IA externa", " ".join(result.notes))
        client_mock.assert_not_called()

    @patch("gemini_service.get_client", side_effect=AssertionError("Gemini must not be called"))
    @patch("gemini_service.KAEL_AI_MODE", "offline")
    def test_offline_mode_accepts_quoted_multiword_column_names(self, client_mock):
        result = create_spreadsheet_plan(
            'Crie uma planilha com as colunas "Nome do Cliente", "Valor Total" e Data.'
        )

        self.assertEqual(result.status, "ready")
        self.assertEqual(
            [column.name for column in result.sheets[0].columns],
            ["Nome do Cliente", "Valor Total", "Data"],
        )
        client_mock.assert_not_called()

    @patch("gemini_service.get_client", side_effect=AssertionError("Gemini must not be called"))
    @patch("gemini_service.KAEL_AI_MODE", "offline")
    def test_offline_mode_accepts_semicolon_separated_columns(self, client_mock):
        result = create_spreadsheet_plan(
            "Crie uma planilha com as colunas Empresa; Vendas; Data."
        )

        self.assertEqual(result.status, "ready")
        self.assertEqual(
            [column.name for column in result.sheets[0].columns],
            ["Empresa", "Vendas", "Data"],
        )
        client_mock.assert_not_called()

    @patch("gemini_service.get_client", side_effect=AssertionError("Gemini must not be called"))
    @patch("gemini_service.KAEL_AI_MODE", "offline")
    def test_offline_mode_preserves_and_splits_quoted_conjunctions(self, client_mock):
        result = create_spreadsheet_plan(
            'Crie uma planilha com as colunas "Receita e Lucro", "Valor Total" e Data.'
        )

        self.assertEqual(result.status, "ready")
        self.assertEqual(
            [column.name for column in result.sheets[0].columns],
            ["Receita e Lucro", "Valor Total", "Data"],
        )
        client_mock.assert_not_called()

    @patch("gemini_service.get_client", side_effect=AssertionError("Gemini must not be called"))
    @patch("gemini_service.KAEL_AI_MODE", "offline")
    def test_offline_mode_rejects_inline_column_values(self, client_mock):
        result = create_spreadsheet_plan(
            "Crie uma planilha com as colunas Empresa: ACME, Vendas: 100."
        )

        self.assertEqual(result.status, "needs_clarification")
        self.assertEqual(result.sheets, [])
        client_mock.assert_not_called()

    @patch("gemini_service.get_client", side_effect=AssertionError("Gemini must not be called"))
    @patch("gemini_service.KAEL_AI_MODE", "offline")
    def test_offline_mode_requests_clarification_for_open_requests(self, client_mock):
        result = create_spreadsheet_plan(
            "Crie uma planilha para acompanhar o faturamento."
        )

        self.assertEqual(result.status, "needs_clarification")
        self.assertEqual(result.sheets, [])
        client_mock.assert_not_called()

    @patch("gemini_service.get_client", side_effect=AssertionError("Gemini must not be called"))
    @patch("gemini_service.KAEL_AI_MODE", "offline")
    def test_offline_mode_never_invents_values_or_formulas(self, client_mock):
        result = create_spreadsheet_plan(
            "Crie uma planilha com as colunas Empresa, Vendas e Data. "
            "Preencha Empresa: ACME e Vendas: =B2*2."
        )

        self.assertEqual(result.status, "needs_clarification")
        self.assertEqual(result.sheets, [])
        client_mock.assert_not_called()


class DeterministicPlanValidationTests(unittest.TestCase):

    def test_accepts_only_explicit_columns_and_values(self):
        instruction = (
            "Crie uma planilha com as colunas Empresa e Vendas. "
            "A empresa é ACME. Vendas: R$ 100,00."
        )
        candidate = plan(
            [
                ColumnDraft(name="Empresa", data_type="text"),
                ColumnDraft(name="Vendas", data_type="currency"),
            ],
            [["ACME", "R$ 100,00"]],
            title="Documento KAEL",
        )

        result = validate_plan_against_instruction(instruction, candidate)

        self.assertEqual(result.status, "ready")
        self.assertEqual(result.sheets[0].rows, [["ACME", "R$ 100,00"]])
        self.assertEqual(result.notes, ["Campos sem dados explícitos permanecem vazios."])

    def test_rejects_company_not_present_in_instruction(self):
        instruction = "Crie uma planilha com a coluna Empresa e a empresa ACME."
        candidate = plan(
            [ColumnDraft(name="Empresa", data_type="text")],
            [["Outra empresa"]],
        )

        result = validate_plan_against_instruction(instruction, candidate)

        self.assertEqual(result.status, "needs_clarification")
        self.assertEqual(result.sheets, [])

    def test_rejects_invented_numeric_value(self):
        instruction = "Crie uma planilha com a coluna Vendas."
        candidate = plan(
            [ColumnDraft(name="Vendas", data_type="number")],
            [["150"]],
        )

        result = validate_plan_against_instruction(instruction, candidate)

        self.assertEqual(result.status, "needs_clarification")
        self.assertEqual(result.sheets, [])

    def test_rejects_numeric_value_that_appears_in_unrelated_context(self):
        instruction = (
            "Crie uma planilha com a coluna Vendas. O relatório é de 2026."
        )
        candidate = plan(
            [ColumnDraft(name="Vendas", data_type="number")],
            [["2026"]],
        )

        result = validate_plan_against_instruction(instruction, candidate)

        self.assertEqual(result.status, "needs_clarification")
        self.assertEqual(result.sheets, [])

    def test_rejects_unsolicited_column(self):
        instruction = "Crie uma planilha com a coluna Empresa."
        candidate = plan(
            [
                ColumnDraft(name="Empresa", data_type="text"),
                ColumnDraft(name="Lucro", data_type="currency"),
            ],
        )

        result = validate_plan_against_instruction(instruction, candidate)

        self.assertEqual(result.status, "needs_clarification")

    def test_rejects_formula_when_expression_is_not_explicit(self):
        instruction = "Crie uma planilha com a coluna Total calculado por fórmula."
        candidate = plan(
            [ColumnDraft(name="Total", data_type="formula")],
        )

        result = validate_plan_against_instruction(instruction, candidate)

        self.assertEqual(result.status, "needs_clarification")

    def test_accepts_exact_formula_from_instruction(self):
        instruction = (
            "Crie as colunas Quantidade, Preço e Total. "
            "Quantidade: 2, Preço: R$ 10,00, Total: =B2*C2."
        )
        candidate = plan(
            [
                ColumnDraft(name="Quantidade", data_type="number"),
                ColumnDraft(name="Preço", data_type="currency"),
                ColumnDraft(name="Total", data_type="formula"),
            ],
            [["2", "R$ 10,00", "=B2*C2"]],
        )

        result = validate_plan_against_instruction(instruction, candidate)

        self.assertEqual(result.status, "ready")
        self.assertEqual(result.sheets[0].rows[0][2], "=B2*C2")

    def test_rejects_row_with_wrong_number_of_cells(self):
        instruction = "Crie as colunas Empresa e Vendas."
        candidate = plan(
            [
                ColumnDraft(name="Empresa", data_type="text"),
                ColumnDraft(name="Vendas", data_type="number"),
            ],
            [["ACME"]],
        )

        result = validate_plan_against_instruction(instruction, candidate)

        self.assertEqual(result.status, "needs_clarification")

    def test_does_not_forward_model_generated_questions_or_notes(self):
        candidate = SpreadsheetPlan(
            status="needs_clarification",
            title="A empresa inventada teve lucro",
            sheets=[],
            questions=["A empresa ACME faturou R$ 900?"],
            notes=["Os resultados cresceram 20%."],
        )

        result = validate_plan_against_instruction(
            "Crie uma planilha com a coluna Empresa.",
            candidate,
        )

        self.assertEqual(result.status, "needs_clarification")
        self.assertEqual(
            result.questions,
            ["Quais informações essenciais ainda faltam para definir a estrutura da planilha?"],
        )
        self.assertEqual(result.title, "Documento KAEL")
        self.assertNotIn("Os resultados cresceram 20%.", result.notes)


class GeminiFastPathTests(unittest.TestCase):

    @patch(
        "gemini_service.get_client",
        side_effect=AssertionError("Gemini must not be called for explicit blank layouts"),
    )
    @patch("gemini_service.KAEL_AI_MODE", "gemini")
    def test_natural_language_registrar_list_uses_fast_path(self, client_mock):
        result = create_spreadsheet_plan(
            "Preciso de uma planilha para acompanhar pedidos de uma loja. "
            "Quero registrar Cliente, Produto, Quantidade, Valor unitário, "
            "Total e Data do pedido. Deixe todas as células vazias."
        )

        self.assertEqual(result.status, "ready")
        self.assertEqual(
            [column.name for column in result.sheets[0].columns],
            [
                "Cliente",
                "Produto",
                "Quantidade",
                "Valor unitário",
                "Total",
                "Data do pedido",
            ],
        )
        self.assertEqual(result.sheets[0].rows, [])
        client_mock.assert_not_called()

    @patch(
        "gemini_service.get_client",
        side_effect=AssertionError("Gemini must not be called for numbered blank columns"),
    )
    @patch("gemini_service.KAEL_AI_MODE", "gemini")
    def test_numbered_columns_and_empty_cells_use_fast_path(self, client_mock):
        result = create_spreadsheet_plan(
            "Crie uma planilha com estas colunas:\\n"
            "1. Cliente\\n"
            "2. Produto\\n"
            "3. Quantidade\\n"
            "Deixe todas as células vazias."
        )

        self.assertEqual(result.status, "ready")
        self.assertEqual(
            [column.name for column in result.sheets[0].columns],
            ["Cliente", "Produto", "Quantidade"],
        )
        self.assertEqual(result.sheets[0].rows, [])
        client_mock.assert_not_called()

    def test_numbered_columns_with_records_are_sent_to_gemini(self):
        from types import SimpleNamespace
        from unittest.mock import MagicMock

        client = MagicMock()
        client.interactions.create.return_value = SimpleNamespace(
            output_text=(
                '{"status":"ready","title":"Teste de Vendas","sheets":['
                '{"name":"Planilha 1","columns":['
                '{"name":"Cliente","data_type":"text"},'
                '{"name":"Produto","data_type":"text"},'
                '{"name":"Quantidade","data_type":"number"},'
                '{"name":"Valor Unitário","data_type":"currency"},'
                '{"name":"Data da Venda","data_type":"date"}],"rows":['
                '["Ana","Caderno","2","R$ 15,00","10/12/2026"],'
                '["Bruno","Mochila","1","R$ 120,00","10/12/2026"]]}]}'
            )
        )

        instruction = (
            "Crie uma planilha chamada Teste de Vendas com exatamente estas colunas:\n"
            "1. Cliente\n"
            "2. Produto\n"
            "3. Quantidade\n"
            "4. Valor Unitário\n"
            "5. Data da Venda\n\n"
            "Registro 1: Cliente: Ana, Produto: Caderno, Quantidade: 2, "
            "Valor Unitário: R$ 15,00, Data da Venda: 10/12/2026.\n"
            "Registro 2: Cliente: Bruno, Produto: Mochila, Quantidade: 1, "
            "Valor Unitário: R$ 120,00, Data da Venda: 10/12/2026."
        )

        with (
            patch("gemini_service.KAEL_AI_MODE", "gemini"),
            patch("gemini_service.GEMINI_API_KEY", "test-key"),
            patch("gemini_service.GEMINI_MODEL", "gemini-test-model"),
            patch("gemini_service.get_client", return_value=client),
        ):
            result = create_spreadsheet_plan(instruction)

        self.assertEqual(result.status, "ready")
        self.assertEqual(
            [column.name for column in result.sheets[0].columns],
            ["Cliente", "Produto", "Quantidade", "Valor Unitário", "Data da Venda"],
        )
        self.assertEqual(
            result.sheets[0].rows,
            [
                ["Ana", "Caderno", "2", "R$ 15,00", "10/12/2026"],
                ["Bruno", "Mochila", "1", "R$ 120,00", "10/12/2026"],
            ],
        )
        client.interactions.create.assert_called_once()

    @patch(
        "gemini_service.get_client",
        side_effect=AssertionError("Gemini must not be called for explicit blank layouts"),
    )
    @patch("gemini_service.KAEL_AI_MODE", "gemini")
    def test_explicit_columns_and_blank_cells_use_fast_path(self, client_mock):
        result = create_spreadsheet_plan(
            "Crie uma planilha com as colunas Cliente, Produto e Data do pedido. "
            "Deixe todas as células vazias."
        )

        self.assertEqual(result.status, "ready")
        self.assertEqual(
            [column.name for column in result.sheets[0].columns],
            ["Cliente", "Produto", "Data do pedido"],
        )
        self.assertEqual(result.sheets[0].rows, [])
        self.assertIn("nenhuma IA externa", " ".join(result.notes))
        client_mock.assert_not_called()


class GeminiStructuredOutputTests(unittest.TestCase):

    def test_gemini_uses_compact_schema_and_still_validates_output(self):
        from types import SimpleNamespace
        from unittest.mock import MagicMock

        client = MagicMock()
        client.interactions.create.return_value = SimpleNamespace(
            output_text=(
                '{"status":"ready","title":"Documento KAEL","sheets":['
                '{"name":"Planilha 1","columns":['
                '{"name":"Cliente","data_type":"text"},'
                '{"name":"Produto","data_type":"text"}],"rows":[]}'
                ']}'
            )
        )

        with (
            patch("gemini_service.KAEL_AI_MODE", "gemini"),
            patch("gemini_service.GEMINI_API_KEY", "test-key"),
            patch("gemini_service.GEMINI_MODEL", "gemini-test-model"),
            patch("gemini_service.get_client", return_value=client),
        ):
            result = create_spreadsheet_plan(
                "Crie uma planilha com as colunas Cliente e Produto e organize a apresentação de forma simples."
            )

        self.assertEqual(result.status, "ready")
        self.assertEqual(
            [column.name for column in result.sheets[0].columns],
            ["Cliente", "Produto"],
        )
        self.assertEqual(result.sheets[0].rows, [])

        response_format = client.interactions.create.call_args.kwargs[
            "response_format"
        ]
        self.assertEqual(response_format["mime_type"], "application/json")
        schema = response_format["schema"]

        def assert_no_large_provider_constraints(value):
            if isinstance(value, dict):
                self.assertNotIn("maxItems", value)
                self.assertNotIn("maxLength", value)
                for nested in value.values():
                    assert_no_large_provider_constraints(nested)
            elif isinstance(value, list):
                for nested in value:
                    assert_no_large_provider_constraints(nested)

        assert_no_large_provider_constraints(schema)
        self.assertEqual(
            schema["properties"]["status"]["enum"],
            ["ready", "needs_clarification"],
        )
        data_type_schema = (
            schema["properties"]["sheets"]["items"]["properties"]["columns"]
            ["items"]["properties"]["data_type"]
        )
        self.assertEqual(
            data_type_schema["enum"],
            ["text", "number", "date", "currency", "percentage", "formula"],
        )

    def test_gemini_output_still_rejects_an_invented_column(self):
        from types import SimpleNamespace
        from unittest.mock import MagicMock

        client = MagicMock()
        client.interactions.create.return_value = SimpleNamespace(
            output_text=(
                '{"status":"ready","title":"Documento KAEL","sheets":['
                '{"name":"Planilha 1","columns":['
                '{"name":"Cliente","data_type":"text"},'
                '{"name":"Lucro","data_type":"currency"}],"rows":[]}'
                ']}'
            )
        )

        with (
            patch("gemini_service.KAEL_AI_MODE", "gemini"),
            patch("gemini_service.GEMINI_API_KEY", "test-key"),
            patch("gemini_service.GEMINI_MODEL", "gemini-test-model"),
            patch("gemini_service.get_client", return_value=client),
        ):
            result = create_spreadsheet_plan(
                "Crie uma planilha com a coluna Cliente e prepare a estrutura para revisão."
            )

        self.assertEqual(result.status, "needs_clarification")
        self.assertEqual(result.sheets, [])


if __name__ == "__main__":
    unittest.main()
