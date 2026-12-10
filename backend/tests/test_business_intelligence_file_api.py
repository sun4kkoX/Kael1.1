import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from auth import require_authenticated_user
from main import app


class BusinessIntelligenceFileApiTests(unittest.TestCase):
    def setUp(self):
        app.dependency_overrides[require_authenticated_user] = lambda: {
            "id": "00000000-0000-0000-0000-000000000001",
            "email": "teste@kael.local",
        }
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()

    def test_analyzes_and_archives_selected_csv_time_series(self):
        content = (
            b"Data,Receita\n"
            b"2025-01-05,100\n"
            b"2026-01-05,125\n"
        )

        with (
            patch(
                "routes.intelligence.find_imported_document",
                return_value=(
                    {
                        "id": "41000000-0000-4000-8000-000000000001",
                        "status": "ready",
                    },
                    "31000000-0000-4000-8000-000000000001",
                ),
            ),
            patch(
                "routes.intelligence.save_analysis",
                return_value={
                    "id": "51000000-0000-4000-8000-000000000001",
                },
            ) as save_analysis,
        ):
            response = self.client.post(
                "/api/intelligence/file/analyze",
                headers={"Authorization": "Bearer test-access-token"},
                data={
                    "analysis_type": "time",
                    "sheet_name": "Dados",
                    "date_column": "Data",
                    "value_column": "Receita",
                },
                files={"file": ("vendas.csv", content, "text/csv")},
            )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["analysis_saved"])
        self.assertEqual(payload["analysis_id"], "51000000-0000-4000-8000-000000000001")
        self.assertEqual(payload["result"]["periods"][1]["yoy_change_percent"], "25.00")
        self.assertEqual(save_analysis.call_args.args[3]["analysis_type"], "time")

    def test_rejects_unarchived_files(self):
        content = b"Produto,Receita\nA,10\n"
        with patch(
            "routes.intelligence.find_imported_document",
            side_effect=__import__("archive_service").ArchiveError(
                409, "Importe o arquivo antes da análise."
            ),
        ):
            response = self.client.post(
                "/api/intelligence/file/analyze",
                headers={"Authorization": "Bearer test-access-token"},
                data={
                    "analysis_type": "pareto",
                    "sheet_name": "Dados",
                    "category_column": "Produto",
                    "value_column": "Receita",
                },
                files={"file": ("vendas.csv", content, "text/csv")},
            )

        self.assertEqual(response.status_code, 409)

    def test_requires_bearer_token_even_with_authenticated_dependency(self):
        response = self.client.post(
            "/api/intelligence/file/analyze",
            data={
                "analysis_type": "ranking",
                "sheet_name": "Dados",
                "category_column": "Produto",
                "value_column": "Receita",
            },
            files={"file": ("vendas.csv", b"Produto,Receita\nA,10\n", "text/csv")},
        )
        self.assertEqual(response.status_code, 401)


if __name__ == "__main__":
    unittest.main()
