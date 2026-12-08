import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from auth import require_authenticated_user
from main import app


USER_ID = "21000000-0000-4000-8000-000000000001"
ORG_ID = "31000000-0000-4000-8000-000000000001"
DOC_ID = "41000000-0000-4000-8000-000000000001"
ANALYSIS_ID = "51000000-0000-4000-8000-000000000001"
TOKEN = "test-access-token"
CSV_BYTES = b"Empresa,Vendas\nLoja A,10\n"


class SpreadsheetPersistenceApiTests(unittest.TestCase):
    def setUp(self):
        app.dependency_overrides[require_authenticated_user] = lambda: {
            "id": USER_ID,
            "email": "spreadsheet-user@example.test",
        }
        self.client = TestClient(app)
        self.headers = {"Authorization": f"Bearer {TOKEN}"}

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()

    @patch("routes.spreadsheets.save_imported_document")
    @patch("routes.spreadsheets.read_spreadsheet")
    def test_import_persists_original_and_returns_document_id(
        self,
        read_mock,
        save_mock,
    ):
        read_mock.return_value = {
            "filename": "relatorio.csv",
            "format": "csv",
            "sheet_count": 1,
            "sheets": [],
        }
        save_mock.return_value = (
            {
                "id": DOC_ID,
                "original_filename": "relatorio.csv",
            },
            ORG_ID,
            True,
        )

        response = self.client.post(
            "/api/spreadsheets/import",
            headers=self.headers,
            data={"organization_id": ORG_ID},
            files={"file": ("relatorio.csv", CSV_BYTES, "text/csv")},
        )

        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["document_id"], DOC_ID)
        self.assertEqual(body["organization_id"], ORG_ID)
        self.assertTrue(body["stored"])
        self.assertFalse(body["already_existed"])
        save_mock.assert_called_once_with(
            "relatorio.csv",
            CSV_BYTES,
            USER_ID,
            TOKEN,
            ORG_ID,
        )

    @patch("routes.spreadsheets.save_analysis")
    @patch("routes.spreadsheets.build_dashboard", return_value={"charts": []})
    @patch("routes.spreadsheets.generate_insights", return_value={"findings": []})
    @patch("routes.spreadsheets.analyze_table", return_value={"kpis": {"records": 1}})
    @patch("routes.spreadsheets.read_spreadsheet_for_analysis")
    @patch("routes.spreadsheets.find_imported_document")
    def test_analysis_persists_result_snapshot(
        self,
        find_mock,
        read_mock,
        analyze_mock,
        insights_mock,
        dashboard_mock,
        save_mock,
    ):
        find_mock.return_value = (
            {"id": DOC_ID, "status": "ready"},
            ORG_ID,
        )
        read_mock.return_value = {
            "filename": "relatorio.csv",
            "format": "csv",
            "sheets": [{
                "name": "Dados",
                "columns": ["Empresa", "Vendas"],
                "rows": [["Loja A", 10]],
            }],
        }
        save_mock.return_value = {
            "id": ANALYSIS_ID,
            "document_id": DOC_ID,
            "organization_id": ORG_ID,
        }

        response = self.client.post(
            "/api/spreadsheets/analyze",
            headers=self.headers,
            data={"organization_id": ORG_ID},
            files={"file": ("relatorio.csv", CSV_BYTES, "text/csv")},
        )

        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["document_id"], DOC_ID)
        self.assertEqual(body["analysis_id"], ANALYSIS_ID)
        self.assertTrue(body["analysis_saved"])
        self.assertEqual(body["sheets"][0]["kpis"]["records"], 1)
        find_mock.assert_called_once_with(
            "relatorio.csv",
            CSV_BYTES,
            USER_ID,
            TOKEN,
            ORG_ID,
        )
        save_mock.assert_called_once()
        self.assertEqual(save_mock.call_args.args[0], DOC_ID)
        self.assertEqual(save_mock.call_args.args[1], ORG_ID)
        self.assertEqual(save_mock.call_args.args[2], USER_ID)
        self.assertEqual(save_mock.call_args.args[4], TOKEN)


if __name__ == "__main__":
    unittest.main()
