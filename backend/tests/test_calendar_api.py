import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from auth import require_authenticated_user
from main import app
from routes import calendar as calendar_routes


class CalendarApiTests(unittest.TestCase):
    def setUp(self):
        app.dependency_overrides[require_authenticated_user] = lambda: {
            "id": "60000000-0000-4000-8000-000000000001",
            "email": "calendar-user@example.test",
        }
        self.client = TestClient(app)
        self.headers = {"Authorization": "Bearer test.access.token"}

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()

    @patch.object(calendar_routes, "_supabase_request")
    def test_create_event_never_accepts_client_owner_identity(self, supabase_request):
        supabase_request.return_value = [{
            "id": "70000000-0000-4000-8000-000000000001",
            "organization_id": "50000000-0000-4000-8000-000000000001",
            "title": "Entregar processo",
        }]

        response = self.client.post(
            "/api/calendar/events",
            headers=self.headers,
            json={
                "organization_id": "50000000-0000-4000-8000-000000000001",
                "title": "  Entregar processo  ",
                "event_type": "deadline",
                "starts_at": "2030-12-05T17:00:00-03:00",
                "timezone": "America/Sao_Paulo",
                "priority": "high",
            },
        )

        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["event"]["title"], "Entregar processo")
        self.assertEqual(supabase_request.call_args.args[1], "calendar_events")
        sent_payload = supabase_request.call_args.kwargs["payload"]
        self.assertNotIn("created_by", sent_payload)
        self.assertEqual(sent_payload["event_type"], "deadline")

    @patch.object(calendar_routes, "_supabase_request")
    def test_list_events_is_scoped_to_organization_and_window(self, supabase_request):
        supabase_request.return_value = []

        response = self.client.get(
            "/api/calendar/events",
            headers=self.headers,
            params={
                "organization_id": "50000000-0000-4000-8000-000000000001",
                "from_at": "2030-12-01T00:00:00-03:00",
                "to_at": "2031-01-01T00:00:00-03:00",
            },
        )

        self.assertEqual(response.status_code, 200, response.text)
        params = dict(supabase_request.call_args.kwargs["params"])
        self.assertEqual(
            params["organization_id"],
            "eq.50000000-0000-4000-8000-000000000001",
        )
        self.assertIn("starts_at", params["or"])
        self.assertEqual(params["limit"], "500")

    def test_list_events_rejects_windows_over_93_days(self):
        response = self.client.get(
            "/api/calendar/events",
            headers=self.headers,
            params={
                "organization_id": "50000000-0000-4000-8000-000000000001",
                "from_at": "2030-01-01T00:00:00Z",
                "to_at": "2030-05-01T00:00:00Z",
            },
        )
        self.assertEqual(response.status_code, 422, response.text)

    def test_create_event_rejects_naive_datetime(self):
        response = self.client.post(
            "/api/calendar/events",
            headers=self.headers,
            json={
                "organization_id": "50000000-0000-4000-8000-000000000001",
                "title": "Prazo sem fuso",
                "starts_at": "2030-12-05T14:00:00",
            },
        )
        self.assertEqual(response.status_code, 422, response.text)

    def test_update_event_rejects_identity_or_tenant_fields(self):
        response = self.client.patch(
            "/api/calendar/events/70000000-0000-4000-8000-000000000001",
            headers=self.headers,
            params={"organization_id": "50000000-0000-4000-8000-000000000001"},
            json={"created_by": "60000000-0000-4000-8000-000000000002"},
        )
        self.assertEqual(response.status_code, 422, response.text)

    @patch.object(calendar_routes, "_supabase_request")
    def test_create_reminder_calls_guarded_database_rpc(self, supabase_request):
        supabase_request.return_value = "80000000-0000-4000-8000-000000000001"

        response = self.client.post(
            "/api/calendar/reminders",
            headers=self.headers,
            json={
                "event_id": "70000000-0000-4000-8000-000000000001",
                "remind_at": "2030-12-04T14:00:00-03:00",
            },
        )

        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(
            supabase_request.call_args.args[1],
            "rpc/create_calendar_reminder",
        )
        self.assertEqual(
            supabase_request.call_args.kwargs["payload"]["p_event_id"],
            "70000000-0000-4000-8000-000000000001",
        )

    @patch.object(calendar_routes, "_supabase_request", return_value=False)
    def test_cancel_only_reports_success_for_a_pending_owned_reminder(self, _):
        response = self.client.delete(
            "/api/calendar/reminders/80000000-0000-4000-8000-000000000001",
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 404, response.text)

    @patch.object(calendar_routes, "_supabase_request", return_value=[])
    def test_unread_notifications_are_filtered_server_side(self, supabase_request):
        response = self.client.get(
            "/api/calendar/notifications",
            headers=self.headers,
            params={
                "organization_id": "50000000-0000-4000-8000-000000000001",
                "unread_only": "true",
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn(("read_at", "is.null"), supabase_request.call_args.kwargs["params"])

    def test_calendar_preflight_allows_patch_and_delete(self):
        for method in ("PATCH", "DELETE"):
            with self.subTest(method=method):
                response = self.client.options(
                    "/api/calendar/events/70000000-0000-4000-8000-000000000001",
                    headers={
                        "Origin": "http://localhost:3000",
                        "Access-Control-Request-Method": method,
                        "Access-Control-Request-Headers": "authorization,content-type",
                    },
                )

                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(
                    response.headers.get("access-control-allow-origin"),
                    "http://localhost:3000",
                )
                self.assertIn(
                    method,
                    response.headers.get("access-control-allow-methods", ""),
                )

    def test_calendar_preflight_rejects_unconfigured_origin(self):
        response = self.client.options(
            "/api/calendar/events/70000000-0000-4000-8000-000000000001",
            headers={
                "Origin": "https://untrusted.example",
                "Access-Control-Request-Method": "PATCH",
            },
        )

        self.assertEqual(response.status_code, 400, response.text)
        self.assertNotIn("access-control-allow-origin", response.headers)

    def test_calendar_routes_still_require_a_bearer_header(self):
        response = self.client.get(
            "/api/calendar/notifications",
            params={"organization_id": "50000000-0000-4000-8000-000000000001"},
        )
        self.assertEqual(response.status_code, 401, response.text)


if __name__ == "__main__":
    unittest.main()
