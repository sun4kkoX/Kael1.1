import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from ai_usage import AIUsageError
from main import app


class BackendHealthApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()

    def _configured_settings(self):
        return patch.multiple(
            "main.settings",
            SUPABASE_URL="https://example.supabase.co",
            SUPABASE_PUBLISHABLE_KEY="sb_publishable_test",
            SUPABASE_SECRET_KEY="sb_secret_test",
            GEMINI_API_KEY="gemini-test-key",
            GEMINI_MODEL="gemini-test-model",
        )

    def test_liveness_does_not_depend_on_external_services(self):
        with patch.multiple(
            "main.settings",
            SUPABASE_URL="",
            SUPABASE_PUBLISHABLE_KEY="",
            SUPABASE_SECRET_KEY="",
            GEMINI_API_KEY="",
            GEMINI_MODEL="",
        ):
            response = self.client.get("/health/live")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "ok")

    def test_readiness_fails_closed_when_required_configuration_is_missing(self):
        with (
            patch.multiple(
                "main.settings",
                SUPABASE_URL="",
                SUPABASE_PUBLISHABLE_KEY="",
                SUPABASE_SECRET_KEY="",
                GEMINI_API_KEY="",
                GEMINI_MODEL="",
            ),
            patch("main.get_provider_circuit") as get_circuit,
        ):
            response = self.client.get("/health/ready")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"]["status"], "not_ready")
        self.assertEqual(
            response.json()["detail"]["checks"]["supabase_usage_ledger"],
            "missing_configuration",
        )
        get_circuit.assert_not_called()

    def test_readiness_verifies_database_rpc_without_calling_gemini(self):
        with (
            self._configured_settings(),
            patch("main.get_provider_circuit", return_value={
                "provider_key": "google_gemini",
                "enabled": True,
                "is_open": False,
            }) as get_circuit,
            patch("main.create_spreadsheet_plan") as create_plan,
        ):
            response = self.client.get("/health/ready")

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "ready")
        self.assertEqual(response.json()["checks"]["supabase_usage_ledger"], "ready")
        self.assertEqual(response.json()["checks"]["gemini_circuit"], "closed")
        get_circuit.assert_called_once_with("google_gemini")
        create_plan.assert_not_called()

    def test_open_provider_circuit_is_reported_as_degraded_not_process_failure(self):
        with (
            self._configured_settings(),
            patch("main.get_provider_circuit", return_value={
                "provider_key": "google_gemini",
                "enabled": True,
                "is_open": True,
            }),
        ):
            response = self.client.get("/health/ready")

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "ready")
        self.assertEqual(response.json()["checks"]["gemini_circuit"], "open")

    def test_readiness_fails_closed_when_usage_ledger_is_unavailable(self):
        with (
            self._configured_settings(),
            patch("main.get_provider_circuit", side_effect=AIUsageError(
                "internal database error",
                code="KAEL_AI_USAGE_DATABASE_UNAVAILABLE",
            )),
        ):
            response = self.client.get("/health/ready")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"]["status"], "not_ready")
        self.assertEqual(
            response.json()["detail"]["checks"]["supabase_usage_ledger"],
            "unavailable",
        )
        self.assertNotIn("internal database error", response.text)


if __name__ == "__main__":
    unittest.main()
