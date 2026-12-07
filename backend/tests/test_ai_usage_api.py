import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError

from ai_usage import AIUsageError, _rpc
from auth import require_authenticated_user
from gemini_service import GroundingRejectedError, SpreadsheetPlan
from main import app


class FakeProviderError(Exception):
    def __init__(self, message: str, code: int):
        super().__init__(message)
        self.code = code


class FakeHttpResponse:
    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self, _limit):
        return b'"ok"'


class AIUsageRpcAuthenticationTests(unittest.TestCase):
    def test_new_supabase_secret_key_is_never_sent_as_bearer_jwt(self):
        captured = []

        def fake_urlopen(request, timeout):
            captured.append((request, timeout))
            return FakeHttpResponse()

        with (
            patch("ai_usage.settings.SUPABASE_URL", "https://example.supabase.co"),
            patch("ai_usage.settings.SUPABASE_SECRET_KEY", "sb_secret_test_opaque_key"),
            patch("ai_usage.urlopen", side_effect=fake_urlopen),
        ):
            result = _rpc("probe_usage", {})

        request, timeout = captured[0]
        headers = {name.lower(): value for name, value in request.header_items()}
        self.assertEqual(result, "ok")
        self.assertEqual(timeout, 8)
        self.assertEqual(headers["apikey"], "sb_secret_test_opaque_key")
        self.assertNotIn("authorization", headers)

    def test_legacy_service_role_jwt_is_sent_as_apikey_and_bearer(self):
        captured = []

        def fake_urlopen(request, timeout):
            captured.append(request)
            return FakeHttpResponse()

        legacy_jwt = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature"
        with (
            patch("ai_usage.settings.SUPABASE_URL", "https://example.supabase.co"),
            patch("ai_usage.settings.SUPABASE_SECRET_KEY", legacy_jwt),
            patch("ai_usage.urlopen", side_effect=fake_urlopen),
        ):
            result = _rpc("probe_usage", {})

        headers = {name.lower(): value for name, value in captured[0].header_items()}
        self.assertEqual(result, "ok")
        self.assertEqual(headers["apikey"], legacy_jwt)
        self.assertEqual(headers["authorization"], f"Bearer {legacy_jwt}")


class AIUsageApiTests(unittest.TestCase):
    def setUp(self):
        app.dependency_overrides[require_authenticated_user] = lambda: {
            "id": "a2000000-0000-4000-8000-000000000001",
            "email": "ai-owner@example.test",
        }
        self.client = TestClient(app)
        self.settings_patcher = patch.multiple(
            "main.settings",
            GEMINI_API_KEY="test-gemini-key",
            GEMINI_MODEL="test-model",
            SUPABASE_SECRET_KEY="test-server-secret",
        )
        self.settings_patcher.start()
        self.addCleanup(self.settings_patcher.stop)
        self.addCleanup(app.dependency_overrides.clear)
        self.addCleanup(self.client.close)

    @staticmethod
    def payload():
        return {
            "organization_id": "a2100000-0000-4000-8000-000000000001",
            "request_id": "a2200000-0000-4000-8000-000000000001",
            "instruction": "Crie uma planilha com a coluna Empresa.",
        }

    @staticmethod
    def closed_circuit():
        return {
            "provider_key": "google_gemini",
            "is_open": False,
            "open_until": None,
            "consecutive_failures": 0,
            "failure_threshold": 5,
            "cooldown_seconds": 180,
            "max_attempts": 2,
            "enabled": True,
        }

    @staticmethod
    def clarification_plan():
        return SpreadsheetPlan(
            status="needs_clarification",
            title="Documento KAEL",
            sheets=[],
            questions=["Quais informações essenciais ainda faltam?"],
            notes=["Nenhum dado foi inventado."],
        )

    def test_ready_plan_is_not_charged_until_document_version_is_saved(self):
        order = []
        ready_plan = SpreadsheetPlan.model_validate({
            "status": "ready",
            "title": "Produtos",
            "sheets": [{
                "name": "Produtos",
                "columns": [{"name": "Produto", "data_type": "text"}],
                "rows": [["Notebook"]],
            }],
            "questions": [],
            "notes": [],
        })
        with (
            patch("main.get_provider_circuit", return_value=self.closed_circuit()),
            patch("main.reserve_usage", side_effect=lambda **kwargs: (
                order.append("reserve") or {
                    "event_id": "a2300000-0000-4000-8000-000000000001",
                    "usage_status": "reserved",
                    "is_new": True,
                    "used_operations": 1,
                    "operation_limit": 50,
                }
            )),
            patch("main.start_attempt", side_effect=lambda **kwargs: 1),
            patch("main.create_spreadsheet_plan", side_effect=lambda *_: (
                order.append("gemini") or ready_plan
            )),
            patch("main.finish_attempt", side_effect=lambda **kwargs: order.append("finish")),
            patch("main.record_provider_result", side_effect=lambda *_: order.append("provider_health")),
            patch("main.persist_document_version", side_effect=lambda **kwargs: (
                order.append("save") or {
                    "document_id": "d1000000-0000-4000-8000-000000000001",
                    "version_id": "d2000000-0000-4000-8000-000000000001",
                    "version_number": 1,
                    "is_idempotent": False,
                    "ai_usage_status": "committed",
                }
            )) as save,
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(order, ["reserve", "gemini", "finish", "provider_health", "save"])
        self.assertEqual(response.json()["document_id"], "d1000000-0000-4000-8000-000000000001")
        self.assertEqual(response.json()["version_number"], 1)
        self.assertEqual(save.call_args.kwargs["ai_usage_event_id"], "a2300000-0000-4000-8000-000000000001")

    def test_needs_clarification_refunds_without_returning_billable_event(self):
        with (
            patch("main.get_provider_circuit", return_value=self.closed_circuit()),
            patch("main.reserve_usage", return_value={
                "event_id": "a2300000-0000-4000-8000-000000000001",
                "usage_status": "reserved",
                "is_new": True,
                "used_operations": 1,
                "operation_limit": 50,
            }),
            patch("main.start_attempt", return_value=1),
            patch("main.create_spreadsheet_plan", return_value=self.clarification_plan()),
            patch("main.finish_attempt") as finish,
            patch("main.record_provider_result") as health,
            patch("main.refund_usage", return_value="refunded") as refund,
            patch("main.persist_document_version") as save,
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "needs_clarification")
        self.assertIsNone(response.json()["document_id"])
        self.assertEqual(refund.call_args.kwargs["reason"], "needs_clarification")
        finish.assert_called_once()
        health.assert_called_once_with("google_gemini", True)
        save.assert_not_called()

    def test_document_save_endpoint_uses_authenticated_actor(self):
        with patch("main.persist_document_version", return_value={
            "document_id": "d1000000-0000-4000-8000-000000000001",
            "version_id": "d2000000-0000-4000-8000-000000000001",
            "version_number": 1,
            "is_idempotent": False,
            "ai_usage_status": "committed",
        }) as save:
            response = self.client.post(
                "/api/documents/save-version",
                json={
                    "organization_id": "a2100000-0000-4000-8000-000000000001",
                    "save_request_id": "d3000000-0000-4000-8000-000000000001",
                    "document_id": None,
                    "title": "Estoque",
                    "document_kind": "spreadsheet",
                    "snapshot": {"schema_version": 1, "sheets": []},
                    "ai_usage_event_id": "a2300000-0000-4000-8000-000000000001",
                },
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["version_number"], 1)
        self.assertEqual(
            save.call_args.kwargs["actor_user_id"],
            "a2000000-0000-4000-8000-000000000001",
        )
        self.assertEqual(
            save.call_args.kwargs["ai_usage_event_id"],
            "a2300000-0000-4000-8000-000000000001",
        )

    def test_committed_duplicate_replays_saved_version_without_calling_gemini(self):
        snapshot = {
            "status": "ready",
            "title": "Produtos",
            "sheets": [{
                "name": "Produtos",
                "columns": [{"name": "Produto", "data_type": "text"}],
                "rows": [["Notebook"]],
            }],
            "questions": [],
            "notes": [],
        }
        with (
            patch("main.get_provider_circuit", return_value=self.closed_circuit()),
            patch("main.reserve_usage", return_value={
                "event_id": "a2300000-0000-4000-8000-000000000001",
                "usage_status": "committed",
                "is_new": False,
                "used_operations": 1,
                "operation_limit": 50,
            }),
            patch("main.get_saved_document_version_by_ai_event", return_value={
                "document_id": "d1000000-0000-4000-8000-000000000001",
                "version_id": "d2000000-0000-4000-8000-000000000001",
                "version_number": 1,
                "snapshot": snapshot,
            }),
            patch("main.create_spreadsheet_plan") as create_plan,
            patch("main.persist_document_version") as save,
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["document_id"], "d1000000-0000-4000-8000-000000000001")
        self.assertEqual(response.json()["version_number"], 1)
        create_plan.assert_not_called()
        save.assert_not_called()

    def test_duplicate_request_id_never_calls_gemini_or_reserves_again(self):
        with (
            patch("main.get_provider_circuit", return_value=self.closed_circuit()),
            patch("main.reserve_usage", return_value={
                "event_id": "a2300000-0000-4000-8000-000000000001",
                "usage_status": "committed",
                "is_new": False,
                "used_operations": 1,
                "operation_limit": 50,
            }),
            patch("main.create_spreadsheet_plan") as create_plan,
            patch("main.start_attempt") as start,
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(response.json()["detail"]["code"], "AI_REQUEST_ALREADY_SEEN")
        create_plan.assert_not_called()
        start.assert_not_called()

    def test_duplicate_refunded_request_reports_confirmed_refund(self):
        with (
            patch("main.get_provider_circuit", return_value=self.closed_circuit()),
            patch("main.reserve_usage", return_value={
                "event_id": "a2300000-0000-4000-8000-000000000001",
                "usage_status": "refunded",
                "is_new": False,
                "used_operations": 0,
                "operation_limit": 50,
            }),
            patch("main.create_spreadsheet_plan") as create_plan,
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(response.json()["detail"]["usage_status"], "refunded")
        self.assertTrue(response.json()["detail"]["reservation_refunded"])
        create_plan.assert_not_called()

    def test_circuit_opened_after_reservation_refunds_before_provider_call(self):
        open_circuit = self.closed_circuit()
        open_circuit["is_open"] = True
        open_circuit["open_until"] = "2026-12-07T02:40:00Z"
        with (
            patch("main.get_provider_circuit", side_effect=[
                self.closed_circuit(), open_circuit
            ]),
            patch("main.reserve_usage", return_value={
                "event_id": "a2300000-0000-4000-8000-000000000001",
                "usage_status": "reserved",
                "is_new": True,
                "used_operations": 1,
                "operation_limit": 50,
            }),
            patch("main.refund_usage", return_value="refunded") as refund,
            patch("main.create_spreadsheet_plan") as create_plan,
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 503, response.text)
        self.assertTrue(response.json()["detail"]["reservation_refunded"])
        self.assertEqual(refund.call_args.kwargs["reason"], "provider_circuit_open")
        create_plan.assert_not_called()

    def test_quota_limit_is_returned_before_provider_call(self):
        with (
            patch("main.get_provider_circuit", return_value=self.closed_circuit()),
            patch("main.reserve_usage", side_effect=AIUsageError(
                "KAEL_AI_QUOTA_REACHED",
                code="P0001",
                status_code=400,
            )),
            patch("main.create_spreadsheet_plan") as create_plan,
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 429, response.text)
        self.assertEqual(response.json()["detail"]["code"], "AI_QUOTA_REACHED")
        create_plan.assert_not_called()

    def test_open_circuit_does_not_reserve_or_call_provider(self):
        circuit = self.closed_circuit()
        circuit["is_open"] = True
        circuit["open_until"] = "2026-12-07T01:20:00Z"
        with (
            patch("main.get_provider_circuit", return_value=circuit),
            patch("main.reserve_usage") as reserve,
            patch("main.create_spreadsheet_plan") as create_plan,
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 503, response.text)
        self.assertEqual(response.json()["detail"]["code"], "AI_PROVIDER_CIRCUIT_OPEN")
        reserve.assert_not_called()
        create_plan.assert_not_called()

    def test_one_transient_failure_retries_once_under_the_same_reservation(self):
        order = []
        with (
            patch("main.get_provider_circuit", side_effect=[self.closed_circuit(), self.closed_circuit(), self.closed_circuit()]),
            patch("main.reserve_usage", return_value={
                "event_id": "a2300000-0000-4000-8000-000000000001",
                "usage_status": "reserved",
                "is_new": True,
                "used_operations": 1,
                "operation_limit": 50,
            }),
            patch("main.start_attempt", side_effect=[1, 2]) as start,
            patch("main.create_spreadsheet_plan", side_effect=[
                FakeProviderError("temporary unavailable", 503),
                self.clarification_plan(),
            ]) as create_plan,
            patch("main.finish_attempt", side_effect=lambda **kwargs: order.append(
                ("finish", kwargs["attempt_number"], kwargs["succeeded"])
            )),
            patch("main.record_provider_result", side_effect=lambda _, ok: (
                order.append(("health", ok)) or self.closed_circuit()
            )),
            patch("main.persist_document_version") as save,
            patch("main.refund_usage", return_value="refunded") as refund,
            patch("main.time.sleep") as sleep,
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(start.call_count, 2)
        self.assertEqual(create_plan.call_count, 2)
        sleep.assert_called_once()
        refund.assert_called_once()
        self.assertEqual(refund.call_args.kwargs["reason"], "needs_clarification")
        save.assert_not_called()
        self.assertEqual(
            order,
            [
                ("finish", 1, False),
                ("health", False),
                ("finish", 2, True),
                ("health", True),
            ],
        )

    def test_grounding_rejection_refunds_the_reserved_operation(self):
        safe_plan = self.clarification_plan()
        with (
            patch("main.get_provider_circuit", return_value=self.closed_circuit()),
            patch("main.reserve_usage", return_value={
                "event_id": "a2300000-0000-4000-8000-000000000001",
                "usage_status": "reserved",
                "is_new": True,
                "used_operations": 1,
                "operation_limit": 50,
            }),
            patch("main.start_attempt", return_value=1),
            patch("main.create_spreadsheet_plan", side_effect=GroundingRejectedError(safe_plan)),
            patch("main.finish_attempt") as finish,
            patch("main.record_provider_result") as health,
            patch("main.refund_usage", return_value="refunded") as refund,
            patch("main.persist_document_version") as save,
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "needs_clarification")
        self.assertEqual(finish.call_args.kwargs["failure_reason"], "grounding_rejected")
        self.assertEqual(refund.call_args.kwargs["reason"], "grounding_rejected")
        health.assert_called_once_with("google_gemini", True)
        save.assert_not_called()

    def test_invalid_model_output_is_refunded_without_retry(self):
        def invalid_output(*_args, **_kwargs):
            return SpreadsheetPlan.model_validate({"status": "invented"})

        with (
            patch("main.get_provider_circuit", return_value=self.closed_circuit()),
            patch("main.reserve_usage", return_value={
                "event_id": "a2300000-0000-4000-8000-000000000001",
                "usage_status": "reserved",
                "is_new": True,
                "used_operations": 1,
                "operation_limit": 50,
            }),
            patch("main.start_attempt", return_value=1),
            patch("main.create_spreadsheet_plan", side_effect=invalid_output),
            patch("main.finish_attempt") as finish,
            patch("main.record_provider_result") as health,
            patch("main.refund_usage", return_value="refunded") as refund,
            patch("main.persist_document_version") as save,
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 502, response.text)
        self.assertEqual(finish.call_args.kwargs["failure_reason"], "invalid_output")
        self.assertEqual(refund.call_args.kwargs["reason"], "invalid_output")
        health.assert_called_once_with("google_gemini", False)
        save.assert_not_called()

    def test_two_failed_provider_attempts_refund_and_return_controlled_503(self):
        with (
            patch("main.get_provider_circuit", side_effect=[
                self.closed_circuit(), self.closed_circuit(), self.closed_circuit()
            ]),
            patch("main.reserve_usage", return_value={
                "event_id": "a2300000-0000-4000-8000-000000000001",
                "usage_status": "reserved",
                "is_new": True,
                "used_operations": 1,
                "operation_limit": 50,
            }),
            patch("main.start_attempt", side_effect=[1, 2]),
            patch("main.create_spreadsheet_plan", side_effect=[
                FakeProviderError("temporary unavailable", 503),
                FakeProviderError("still unavailable", 503),
            ]),
            patch("main.finish_attempt") as finish,
            patch("main.record_provider_result", side_effect=[
                self.closed_circuit(), self.closed_circuit()
            ]),
            patch("main.refund_usage", return_value="refunded") as refund,
            patch("main.time.sleep"),
        ):
            response = self.client.post("/api/spreadsheets/plan", json=self.payload())

        self.assertEqual(response.status_code, 503, response.text)
        self.assertEqual(finish.call_count, 2)
        self.assertEqual(refund.call_args.kwargs["reason"], "provider_error")


if __name__ == "__main__":
    unittest.main()
