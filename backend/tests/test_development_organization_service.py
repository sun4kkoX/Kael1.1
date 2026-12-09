import io
import json
import unittest
from urllib.error import HTTPError
from unittest.mock import patch

from development_organization_service import (
    DevelopmentOrganizationError,
    create_development_organization,
)


ACCOUNT_ID = "21000000-0000-4000-8000-000000000001"
ORG_ID = "31000000-0000-4000-8000-000000000001"


class FakeResponse:
    def __init__(self, body: bytes):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        return False

    def read(self, size=-1):
        return self.body[:size] if size >= 0 else self.body


class DevelopmentOrganizationServiceTests(unittest.TestCase):
    @patch("development_organization_service.urlopen")
    @patch("development_organization_service.settings.SUPABASE_SECRET_KEY", "sb_secret_test")
    @patch("development_organization_service.settings.SUPABASE_URL", "https://kael.example.test")
    def test_new_secret_key_is_sent_only_as_api_key(self, urlopen_mock):
        urlopen_mock.return_value = FakeResponse(json.dumps(ORG_ID).encode())

        result = create_development_organization(
            ACCOUNT_ID,
            "KAEL Teste",
            "kael-teste",
        )

        self.assertEqual(result, ORG_ID)
        request = urlopen_mock.call_args.args[0]
        self.assertEqual(request.full_url,
            "https://kael.example.test/rest/v1/rpc/create_kael_free_development_organization_for_admin")
        self.assertEqual(request.get_header("Apikey"), "sb_secret_test")
        self.assertIsNone(request.get_header("Authorization"))
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(
            json.loads(request.data.decode()),
            {
                "p_account_id": ACCOUNT_ID,
                "p_name": "KAEL Teste",
                "p_slug": "kael-teste",
            },
        )

    @patch("development_organization_service.urlopen")
    @patch("development_organization_service.settings.SUPABASE_SECRET_KEY", "legacy_service_role_jwt")
    @patch("development_organization_service.settings.SUPABASE_URL", "https://kael.example.test")
    def test_legacy_service_role_key_keeps_bearer_compatibility(self, urlopen_mock):
        urlopen_mock.return_value = FakeResponse(json.dumps(ORG_ID).encode())

        create_development_organization(
            ACCOUNT_ID,
            "KAEL Teste",
            "kael-teste",
        )

        request = urlopen_mock.call_args.args[0]
        self.assertEqual(
            request.get_header("Authorization"),
            "Bearer legacy_service_role_jwt",
        )

    @patch("development_organization_service.urlopen")
    @patch("development_organization_service.settings.SUPABASE_SECRET_KEY", "")
    @patch("development_organization_service.settings.SUPABASE_URL", "https://kael.example.test")
    def test_missing_server_secret_fails_closed(self, urlopen_mock):
        with self.assertRaises(DevelopmentOrganizationError) as raised:
            create_development_organization(
                ACCOUNT_ID,
                "KAEL Teste",
                "kael-teste",
            )

        self.assertEqual(raised.exception.status_code, 503)
        urlopen_mock.assert_not_called()

    @patch("development_organization_service.urlopen")
    @patch("development_organization_service.settings.SUPABASE_SECRET_KEY", "sb_secret_test")
    @patch("development_organization_service.settings.SUPABASE_URL", "https://kael.example.test")
    def test_duplicate_development_workspace_maps_to_conflict(self, urlopen_mock):
        body = json.dumps({
            "code": "P0001",
            "message": "KAEL_DEVELOPMENT_ORGANIZATION_ALREADY_EXISTS",
        }).encode()
        urlopen_mock.side_effect = HTTPError(
            "https://kael.example.test/rpc",
            400,
            "Bad Request",
            {},
            io.BytesIO(body),
        )

        with self.assertRaises(DevelopmentOrganizationError) as raised:
            create_development_organization(
                ACCOUNT_ID,
                "KAEL Teste",
                "kael-teste",
            )

        self.assertEqual(raised.exception.status_code, 409)

    @patch("development_organization_service.urlopen")
    @patch("development_organization_service.settings.SUPABASE_SECRET_KEY", "sb_secret_test")
    @patch("development_organization_service.settings.SUPABASE_URL", "https://kael.example.test")
    def test_invalid_account_id_fails_before_network_call(self, urlopen_mock):
        with self.assertRaises(DevelopmentOrganizationError) as raised:
            create_development_organization(
                "not-a-uuid",
                "KAEL Teste",
                "kael-teste",
            )

        self.assertEqual(raised.exception.status_code, 400)
        urlopen_mock.assert_not_called()


if __name__ == "__main__":
    unittest.main()
