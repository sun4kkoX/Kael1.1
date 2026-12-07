import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from auth import require_authenticated_user
from main import app


class DashboardApiTests(unittest.TestCase):

    def setUp(self):
        app.dependency_overrides[require_authenticated_user] = lambda: {
            "id": "00000000-0000-0000-0000-000000000001",
            "email": "teste@kael.local",
        }
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()

    def test_analysis_returns_real_dashboard_data(self):
        content = (
            b"Categoria,Vendas\n"
            b"A,100\n"
            b"B,200\n"
            b"A,300\n"
        )

        with (
            patch(
                "routes.spreadsheets.find_imported_document",
                return_value=(
                    {
                        "id": "41000000-0000-4000-8000-000000000001",
                        "status": "ready",
                    },
                    "31000000-0000-4000-8000-000000000001",
                ),
            ),
            patch(
                "routes.spreadsheets.save_analysis",
                return_value={
                    "id": "51000000-0000-4000-8000-000000000001",
                },
            ),
        ):
            response = self.client.post(
                "/api/spreadsheets/analyze",
                headers={"Authorization": "Bearer test-access-token"},
                data={
                    "organization_id": "31000000-0000-4000-8000-000000000001",
                },
                files={
                    "file": (
                        "vendas.csv",
                        content,
                        "text/csv",
                    )
                },
            )

        self.assertEqual(response.status_code, 200)

        sheet = response.json()["sheets"][0]
        dashboard = sheet["dashboard"]

        self.assertEqual(dashboard["kpis"]["total_records"], 3)
        self.assertEqual(dashboard["numeric_metrics"][0]["sum"], 600)

        chart = dashboard["charts"][0]
        counts = {
            item["category"]: item["count"]
            for item in chart["data"]
        }

        self.assertEqual(counts["A"], 2)
        self.assertEqual(counts["B"], 1)

        self.assertEqual(sheet["insights"]["status"], "ok")


if __name__ == "__main__":
    unittest.main()
