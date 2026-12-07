import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from archive_service import ArchiveError
from auth import require_authenticated_user
from main import app


USER_ID = "21000000-0000-4000-8000-000000000001"
ORG_ID = "31000000-0000-4000-8000-000000000001"
DOC_ID = "41000000-0000-4000-8000-000000000001"


class DocumentArchiveApiTests(unittest.TestCase):
    def setUp(self):
        app.dependency_overrides[require_authenticated_user] = lambda: {
            "id": USER_ID,
            "email": "archive-user@example.test",
        }
        self.client = TestClient(app)
        self.headers = {"Authorization": "Bearer test-access-token"}

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()

    def test_document_endpoints_require_a_bearer_token(self):
        paths = [
            ("GET", "/api/documents"),
            ("GET", f"/api/documents/{DOC_ID}"),
            ("DELETE", f"/api/documents/{DOC_ID}"),
            ("DELETE", "/api/documents"),
        ]

        for method, path in paths:
            with self.subTest(method=method, path=path):
                response = self.client.request(method, path)
                self.assertEqual(response.status_code, 401, response.text)

    @patch("routes.documents.list_documents")
    def test_list_documents_scopes_to_resolved_organization(self, list_mock):
        list_mock.return_value = (
            [{
                "id": DOC_ID,
                "organization_id": ORG_ID,
                "original_filename": "relatorio.csv",
                "status": "ready",
            }],
            ORG_ID,
            100,
            0,
            False,
        )

        response = self.client.get(
            "/api/documents",
            headers=self.headers,
        )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(response.json()["organization_id"], ORG_ID)
        self.assertEqual(len(response.json()["documents"]), 1)
        self.assertEqual(
            response.json()["pagination"],
            {"limit": 100, "offset": 0, "has_more": False},
        )
        list_mock.assert_called_once_with(
            USER_ID,
            "test-access-token",
            None,
            limit=100,
            offset=0,
        )

    @patch("routes.documents.list_documents")
    def test_list_documents_supports_pagination(self, list_mock):
        list_mock.return_value = ([], ORG_ID, 25, 50, True)

        response = self.client.get(
            f"/api/documents?organization_id={ORG_ID}&limit=25&offset=50",
            headers=self.headers,
        )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(
            response.json()["pagination"],
            {"limit": 25, "offset": 50, "has_more": True},
        )
        list_mock.assert_called_once_with(
            USER_ID,
            "test-access-token",
            ORG_ID,
            limit=25,
            offset=50,
        )

    def test_list_documents_rejects_excessive_page_size(self):
        response = self.client.get(
            "/api/documents?limit=201",
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 422)

    @patch("routes.documents.get_document")
    def test_read_document_returns_persisted_analysis(self, get_mock):
        document = {
            "id": DOC_ID,
            "organization_id": ORG_ID,
            "original_filename": "relatorio.csv",
            "status": "ready",
        }
        analyses = [{
            "id": "51000000-0000-4000-8000-000000000001",
            "document_id": DOC_ID,
            "result": {"sheets": [], "filename": "relatorio.csv"},
        }]
        get_mock.return_value = (document, analyses)

        response = self.client.get(
            f"/api/documents/{DOC_ID}?organization_id={ORG_ID}",
            headers=self.headers,
        )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["document"]["id"], DOC_ID)
        self.assertEqual(len(response.json()["analyses"]), 1)
        get_mock.assert_called_once_with(
            DOC_ID,
            USER_ID,
            "test-access-token",
            ORG_ID,
        )

    @patch("routes.documents.delete_document")
    def test_delete_single_document_uses_authenticated_identity(self, delete_mock):
        delete_mock.return_value = {"deleted": True, "document_id": DOC_ID}

        response = self.client.delete(
            f"/api/documents/{DOC_ID}?organization_id={ORG_ID}",
            headers=self.headers,
        )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()["deleted"])
        delete_mock.assert_called_once_with(
            DOC_ID,
            USER_ID,
            "test-access-token",
            ORG_ID,
        )

    @patch("routes.documents.delete_all_documents")
    def test_delete_all_propagates_authorization_failure(self, delete_mock):
        delete_mock.side_effect = ArchiveError(
            403,
            "A exclusão de todos os documentos exige permissão de proprietário ou administrador.",
        )

        response = self.client.delete(
            f"/api/documents?organization_id={ORG_ID}",
            headers=self.headers,
        )

        self.assertEqual(response.status_code, 403)
        self.assertIn("proprietário ou administrador", response.json()["detail"])
        delete_mock.assert_called_once_with(
            USER_ID,
            "test-access-token",
            ORG_ID,
        )

    @patch("routes.documents.list_documents")
    def test_list_hides_archive_backend_errors(self, list_mock):
        list_mock.side_effect = ArchiveError(409, "Selecione a organização.")

        response = self.client.get(
            "/api/documents",
            headers=self.headers,
        )

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["detail"], "Selecione a organização.")


if __name__ == "__main__":
    unittest.main()
