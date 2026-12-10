import unittest

from fastapi.testclient import TestClient

from auth import require_authenticated_user
from main import app


class BusinessIntelligenceApiTests(unittest.TestCase):
    def setUp(self):
        app.dependency_overrides[require_authenticated_user] = lambda: {
            "id": "00000000-0000-0000-0000-000000000001",
            "email": "teste@kael.local",
        }
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()

    def test_time_endpoint_returns_authenticated_calculations(self):
        response = self.client.post(
            "/api/intelligence/time",
            json={
                "columns": ["Data", "Receita"],
                "rows": [
                    ["2025-01-01", 100],
                    ["2026-01-01", 125],
                ],
                "date_column": "Data",
                "value_column": "Receita",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json()["periods"][1]["yoy_change_percent"],
            "25.00",
        )

    def test_pareto_endpoint_uses_selected_columns(self):
        response = self.client.post(
            "/api/intelligence/pareto",
            json={
                "columns": ["Produto", "Receita"],
                "rows": [["A", 80], ["B", 20]],
                "category_column": "Produto",
                "value_column": "Receita",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["categories_to_reach_80_percent"], 1)

    def test_dax_endpoint_generates_requested_measure_set(self):
        response = self.client.post(
            "/api/intelligence/powerbi/dax",
            json={
                "table_name": "Vendas",
                "value_column": "Valor",
                "measure_name": "Vendas",
                "date_table": "Calendario",
                "date_column": "Data",
                "category_column": "Produto",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertGreaterEqual(response.json()["measure_count"], 9)

    def test_new_routes_require_authentication(self):
        app.dependency_overrides.clear()
        response = self.client.post(
            "/api/intelligence/ranking",
            json={
                "columns": ["Produto", "Receita"],
                "rows": [["A", 10]],
                "category_column": "Produto",
                "value_column": "Receita",
            },
        )
        self.assertEqual(response.status_code, 401)

    def test_unknown_request_fields_are_rejected(self):
        response = self.client.post(
            "/api/intelligence/ranking",
            json={
                "columns": ["Produto", "Receita"],
                "rows": [["A", 10]],
                "category_column": "Produto",
                "value_column": "Receita",
                "organization_id": "not-consumed-by-this-stateless-endpoint",
            },
        )
        self.assertEqual(response.status_code, 422)


if __name__ == "__main__":
    unittest.main()
