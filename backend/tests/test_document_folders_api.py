import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from ai_usage import AIUsageError
from auth import require_authenticated_user
from main import app


class DocumentFoldersApiTests(unittest.TestCase):
    USER_ID = "a2000000-0000-4000-8000-000000000001"
    ORGANIZATION_ID = "a2100000-0000-4000-8000-000000000001"
    FOLDER_ID = "a2200000-0000-4000-8000-000000000001"
    DOCUMENT_ID = "a2300000-0000-4000-8000-000000000001"

    def setUp(self):
        app.dependency_overrides[require_authenticated_user] = lambda: {
            "id": self.USER_ID,
            "email": "folder-owner@example.test",
        }
        self.client = TestClient(app)
        self.settings_patcher = patch(
            "main.settings.SUPABASE_SECRET_KEY",
            "test-server-secret",
        )
        self.settings_patcher.start()
        self.addCleanup(self.settings_patcher.stop)
        self.addCleanup(app.dependency_overrides.clear)
        self.addCleanup(self.client.close)

    def payload(self, action, **extra):
        return {
            "action": action,
            "organization_id": self.ORGANIZATION_ID,
            **extra,
        }

    def test_create_folder_uses_authenticated_actor(self):
        with patch("main.manage_document_folder", return_value={
            "folder_id": self.FOLDER_ID,
            "name": "Financeiro",
        }) as manage:
            response = self.client.post(
                "/api/documents/folders",
                json=self.payload("create", name="Financeiro"),
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["folder_id"], self.FOLDER_ID)
        self.assertEqual(manage.call_args.kwargs["actor_user_id"], self.USER_ID)
        self.assertEqual(manage.call_args.kwargs["action"], "create")

    def test_rename_folder_requires_folder_id_and_name(self):
        with patch("main.manage_document_folder") as manage:
            response = self.client.post(
                "/api/documents/folders",
                json=self.payload("rename", folder_id=self.FOLDER_ID),
            )

        self.assertEqual(response.status_code, 422, response.text)
        manage.assert_not_called()

    def test_move_document_can_return_it_to_root(self):
        with patch("main.manage_document_folder", return_value={
            "document_id": self.DOCUMENT_ID,
            "folder_id": None,
        }) as manage:
            response = self.client.post(
                "/api/documents/folders",
                json=self.payload("move", document_id=self.DOCUMENT_ID, folder_id=None),
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNone(response.json()["folder_id"])
        self.assertIsNone(manage.call_args.kwargs["folder_id"])
        self.assertEqual(manage.call_args.kwargs["document_id"], self.DOCUMENT_ID)

    def test_delete_folder_preserves_documents_by_server_contract(self):
        with patch("main.manage_document_folder", return_value={"deleted": True}) as manage:
            response = self.client.post(
                "/api/documents/folders",
                json=self.payload("delete", folder_id=self.FOLDER_ID),
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()["deleted"])
        self.assertEqual(manage.call_args.kwargs["action"], "delete")

    def test_duplicate_folder_name_returns_conflict(self):
        with patch("main.manage_document_folder", side_effect=AIUsageError(
            "duplicate key",
            code="23505",
            status_code=409,
        )):
            response = self.client.post(
                "/api/documents/folders",
                json=self.payload("create", name="Financeiro"),
            )

        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(
            response.json()["detail"]["code"],
            "DOCUMENT_FOLDER_NAME_EXISTS",
        )

    def test_cross_tenant_access_is_forbidden(self):
        with patch("main.manage_document_folder", side_effect=AIUsageError(
            "KAEL_DOCUMENT_ORGANIZATION_ACCESS_DENIED",
            code="42501",
            status_code=403,
        )):
            response = self.client.post(
                "/api/documents/folders",
                json=self.payload("create", name="Financeiro"),
            )

        self.assertEqual(response.status_code, 403, response.text)

    def test_invalid_folder_name_is_rejected_by_request_validation(self):
        with patch("main.manage_document_folder") as manage:
            response = self.client.post(
                "/api/documents/folders",
                json=self.payload("create", name="  "),
            )

        self.assertEqual(response.status_code, 422, response.text)
        manage.assert_not_called()


if __name__ == "__main__":
    unittest.main()
