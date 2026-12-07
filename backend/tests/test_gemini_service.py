import unittest
from unittest.mock import patch

from gemini_service import (
    ColumnDraft,
    SheetDraft,
    SpreadsheetPlan,
    get_client,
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


class GeminiClientReliabilityTests(unittest.TestCase):
    def tearDown(self):
        get_client.cache_clear()

    def test_provider_timeout_fits_inside_reservation_lease_and_sdk_retry_is_disabled(self):
        get_client.cache_clear()
        with (
            patch("gemini_service.GEMINI_API_KEY", "test-gemini-key"),
            patch("gemini_service.GEMINI_MODEL", "test-gemini-model"),
            patch("gemini_service.genai.Client") as client_factory,
        ):
            get_client()

        options = client_factory.call_args.kwargs["http_options"]
        self.assertEqual(options.timeout, 90_000)
        self.assertEqual(options.retry_options.attempts, 1)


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


if __name__ == "__main__":
    unittest.main()
