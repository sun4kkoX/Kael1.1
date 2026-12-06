import unittest
from unittest.mock import patch
from urllib.error import URLError

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials

import auth


class FakeResponse:
    def __init__(self, body: bytes):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        return False

    def read(self, size=-1):
        return self.body[:size] if size >= 0 else self.body


class PlatformAdminAuthorizationTests(unittest.TestCase):
    def setUp(self):
        self.credentials = HTTPAuthorizationCredentials(
            scheme="Bearer",
            credentials="header.payload.signature",
        )
        self.current_user = {
            "id": "00000000-0000-0000-0000-000000000001",
            "email": "admin@kael.local",
        }

    @patch("auth.urlopen")
    def test_private_allowlist_grants_admin(self, mocked_urlopen):
        mocked_urlopen.return_value = FakeResponse(b"true")

        result = auth.require_platform_admin(
            credentials=self.credentials,
            current_user=self.current_user,
        )

        self.assertEqual(result, self.current_user)
        request = mocked_urlopen.call_args.args[0]
        self.assertTrue(request.full_url.endswith("/rest/v1/rpc/is_platform_admin"))
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(request.data, b"{}")
        self.assertEqual(
            request.get_header("Authorization"),
            "Bearer header.payload.signature",
        )

    @patch("auth.urlopen")
    def test_non_admin_is_forbidden(self, mocked_urlopen):
        mocked_urlopen.return_value = FakeResponse(b"false")

        with self.assertRaises(HTTPException) as context:
            auth.require_platform_admin(
                credentials=self.credentials,
                current_user=self.current_user,
            )

        self.assertEqual(context.exception.status_code, 403)

    @patch("auth.urlopen")
    def test_authorization_provider_failure_fails_closed(self, mocked_urlopen):
        mocked_urlopen.side_effect = URLError("provider unavailable")

        with self.assertRaises(HTTPException) as context:
            auth.require_platform_admin(
                credentials=self.credentials,
                current_user=self.current_user,
            )

        self.assertEqual(context.exception.status_code, 503)

    def test_missing_bearer_is_unauthorized(self):
        with self.assertRaises(HTTPException) as context:
            auth.require_platform_admin(
                credentials=None,
                current_user=self.current_user,
            )

        self.assertEqual(context.exception.status_code, 401)


if __name__ == "__main__":
    unittest.main()
