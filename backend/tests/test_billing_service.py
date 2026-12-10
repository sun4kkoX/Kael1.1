import unittest
from unittest.mock import patch

from billing_service import (
    BillingServiceError,
    parse_asaas_event_datetime,
    process_asaas_event,
)

SESSION_ID = "51000000-0000-4000-8000-000000000001"


class AsaasBillingServiceTests(unittest.TestCase):
    def test_parse_asaas_local_datetime_as_sao_paulo(self):
        parsed = parse_asaas_event_datetime("2026-12-10 10:30:00")
        self.assertEqual(parsed, "2026-12-10T13:30:00+00:00")

    def test_parse_iso_datetime_preserves_timezone(self):
        parsed = parse_asaas_event_datetime("2026-12-10T10:30:00-03:00")
        self.assertEqual(parsed, "2026-12-10T13:30:00+00:00")

    def test_invalid_datetime_is_ignored_not_guessed(self):
        self.assertIsNone(parse_asaas_event_datetime("not-a-date"))

    @patch("billing_service._supabase_rpc", return_value="activated")
    def test_checkout_paid_maps_checkout_id(self, rpc):
        result = process_asaas_event({
            "id": "evt_checkout_paid_1",
            "event": "CHECKOUT_PAID",
            "dateCreated": "2026-12-10 10:30:00",
            "checkout": {"id": "checkout_123", "customer": "cus_123"},
        })

        self.assertEqual(result, "activated")
        self.assertEqual(
            rpc.call_args.args[0],
            "process_kael_asaas_webhook_event",
        )
        payload = rpc.call_args.args[1]
        self.assertEqual(payload["p_checkout_id"], "checkout_123")
        self.assertIsNone(payload["p_external_reference"])
        self.assertEqual(payload["p_customer_id"], "cus_123")

    @patch("billing_service._supabase_rpc", return_value="recorded")
    def test_subscription_created_maps_external_reference_and_subscription(self, rpc):
        result = process_asaas_event({
            "id": "evt_subscription_created_1",
            "event": "SUBSCRIPTION_CREATED",
            "dateCreated": "2026-12-10 10:30:00",
            "subscription": {
                "id": "sub_123",
                "status": "ACTIVE",
                "externalReference": SESSION_ID,
                "customer": "cus_123",
            },
        })

        self.assertEqual(result, "recorded")
        payload = rpc.call_args.args[1]
        self.assertEqual(payload["p_external_reference"], SESSION_ID)
        self.assertEqual(payload["p_subscription_id"], "sub_123")
        self.assertEqual(payload["p_subscription_status"], "ACTIVE")
        self.assertEqual(payload["p_customer_id"], "cus_123")

    @patch("billing_service._supabase_rpc", return_value="activated")
    def test_recurring_payment_maps_subscription_id(self, rpc):
        result = process_asaas_event({
            "id": "evt_payment_received_1",
            "event": "PAYMENT_CONFIRMED",
            "dateCreated": "2026-12-10 10:30:00",
            "payment": {
                "id": "pay_123",
                "subscription": "sub_123",
            },
        })

        self.assertEqual(result, "activated")
        self.assertEqual(
            rpc.call_args.args[1]["p_subscription_id"],
            "sub_123",
        )

    @patch("billing_service._supabase_rpc")
    def test_invalid_event_fails_before_database_call(self, rpc):
        with self.assertRaises(BillingServiceError):
            process_asaas_event({"id": "", "event": "CHECKOUT_PAID"})
        rpc.assert_not_called()


if __name__ == "__main__":
    unittest.main()
