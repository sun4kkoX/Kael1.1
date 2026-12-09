import unittest
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient

from auth import require_platform_admin
from main import app


ADMIN_ID = "21000000-0000-4000-8000-000000000001"
ORG_ID = "31000000-0000-4000-8000-000000000001"


class DevelopmentOrganizationApiTests(unittest.TestCase):
    def setUp(self):
        app.dependency_overrides[require_platform_admin] = lambda: {
            "id": ADMIN_ID,
            "email": "platform-admin@example.test",
        }
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()

    @patch("routes.development.create_development_organization")
    @patch("routes.development.settings.KAEL_ENABLE_FREE_DEVELOPMENT_ORG", False)
    def test_feature_is_disabled_by_default(self, create_mock):
        response = self.client.post(
            "/api/development/organizations",
            json={"name": "KAEL Teste", "slug": "kael-teste"},
        )

        self.assertEqual(response.status_code, 404)
        create_mock.assert_not_called()

    @patch("routes.development.create_development_organization", return_value=ORG_ID)
    @patch("routes.development.settings.KAEL_ENABLE_FREE_DEVELOPMENT_ORG", True)
    def test_admin_can_create_internal_workspace(self, create_mock):
        response = self.client.post(
            "/api/development/organizations",
            json={"name": "  KAEL Teste  ", "slug": "KAEL-TESTE"},
        )

        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json(), {
            "organization_id": ORG_ID,
            "name": "KAEL Teste",
            "slug": "kael-teste",
            "access": "internal_development",
            "commercial_plan": None,
        })
        create_mock.assert_called_once_with(
            ADMIN_ID,
            "KAEL Teste",
            "kael-teste",
        )

    @patch("routes.development.create_development_organization")
    @patch("routes.development.settings.KAEL_ENABLE_FREE_DEVELOPMENT_ORG", True)
    def test_invalid_slug_is_rejected_before_rpc(self, create_mock):
        response = self.client.post(
            "/api/development/organizations",
            json={"name": "KAEL Teste", "slug": "nome inválido"},
        )

        self.assertEqual(response.status_code, 422)
        create_mock.assert_not_called()

    @patch("routes.development.create_development_organization")
    @patch("routes.development.settings.KAEL_ENABLE_FREE_DEVELOPMENT_ORG", True)
    def test_platform_admin_dependency_fails_closed(self, create_mock):
        def deny_access():
            raise HTTPException(status_code=403, detail="Acesso restrito.")

        app.dependency_overrides[require_platform_admin] = deny_access
        response = self.client.post(
            "/api/development/organizations",
            json={"name": "KAEL Teste", "slug": "kael-teste"},
        )

        self.assertEqual(response.status_code, 403)
        create_mock.assert_not_called()


if __name__ == "__main__":
    unittest.main()
