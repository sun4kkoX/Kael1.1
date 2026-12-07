# KAEL backend homologation and operations

## Scope

This runbook covers the FastAPI backend, Supabase Auth, the private AI usage ledger, and the existing Google Gemini planner. It does not authorize production migrations, deployment, or secret rotation.

## Required backend environment

Set these values in the backend runtime's secret manager:

- `SUPABASE_URL`: project URL.
- `SUPABASE_PUBLISHABLE_KEY`: public project key used only with the user's bearer token when validating Supabase Auth.
- `SUPABASE_SECRET_KEY`: server-only Supabase secret API key for the restricted quota/circuit RPCs. A legacy `SUPABASE_SERVICE_ROLE_KEY` is accepted for compatibility. Never put either key in a browser bundle, `NEXT_PUBLIC_*`, source control, logs, or client-visible error details.
- `GEMINI_API_KEY`: server-only Google Gemini API key.
- `GEMINI_MODEL`: the approved existing Gemini model. The router must not silently switch providers or models.

Do not reuse production secrets in a disposable test environment.

## Health endpoints

- `GET /health` and `GET /health/live`: process liveness only. These do not prove that external dependencies are available.
- `GET /health/ready`: validates required configuration and performs a read-only request to the configured Gemini circuit/usage-ledger RPC. It does not send a prompt to Gemini and therefore does not consume a provider request. An open circuit is reported separately as a degraded provider state; it does not indicate that the ASGI process is dead.

A successful readiness response proves configuration presence and ledger RPC reachability. It does not prove that a Gemini credential is accepted by Google's API. Verify that with an approved, low-cost smoke test in the isolated staging environment.

## Required migration order

Apply the repository migrations in version order to a disposable Supabase environment, not to production during homologation. The current feature chain includes:

1. Security and tenant/RLS foundation.
2. Plan quota and subscription-cycle enforcement.
3. AI usage reservation/attempt ledger.
4. Gemini circuit-breaker policy and state.

Run the complete database test suite and verify the migration/schema diff is empty before accepting the result. The cleanup scheduler must exist exactly once and run every minute.

## Smoke-test matrix

Use test-only identities, organizations, plans, and credentials.

1. No bearer token: protected endpoints return `401`.
2. Invalid, expired, or anonymous token: access is rejected.
3. Authenticated user without active organization membership: AI reservation is denied before provider invocation.
4. Active plan with remaining quota: reservation is recorded before the Gemini call, successful attempt is audited, and the operation is committed.
5. Same `request_id` and same payload: no second Gemini call and no second reservation.
6. Same `request_id` with a different fingerprint: conflict is rejected.
7. Quota exhausted: request is rejected before Gemini invocation.
8. Invalid or ungrounded provider output: attempt is audited and reservation is refunded.
9. Transient provider failure: at most one retry under the same reservation; no hidden SDK retry.
10. Two provider failures: operation is refunded and returns a controlled unavailable response.
11. Expired reservation: cleanup refunds it once and closes any still-started attempt.
12. Concurrent reservations at the last quota slot: exactly one wins.

Do not use a real customer's file or data for smoke tests.

## Rollout gates

A release candidate is not production-ready until all of the following are true:

- CI and CodeQL complete successfully on the exact commit to be released.
- The isolated Supabase environment has all expected migrations, RPCs, policies, and the cleanup schedule.
- `/health/ready` returns ready in that environment.
- The backend's secret manager contains the correct Supabase and Gemini credentials; no secret is committed or exposed client-side.
- The end-to-end smoke-test matrix passes against that isolated environment.
- The UI's organization-selection behavior is tested for users with one and multiple active memberships.
- A backup/restore or point-in-time recovery procedure is confirmed for the production database.
- Monitoring, alert ownership, and incident response are agreed before launch.

## Known product boundaries at this revision

- Gemini remains the only configured provider; no secondary provider fallback is enabled.
- Repeated logical requests are protected against duplicate charge/provider calls, but the previous response is not yet persisted for replay.
- AI usage is committed after a valid planner response, not after a separately persisted spreadsheet version is confirmed.
- Multi-organization users must have an explicit organization selection; the current proxy fails closed rather than guessing.
- Health/readiness probes are not a substitute for live provider acceptance, load testing, disaster recovery, or a security penetration test.

## Incident handling

If the database ledger is unavailable, fail closed: do not call the provider and do not estimate quota locally. If a provider circuit is open, return a controlled temporary-unavailability response and do not switch to an unconfigured provider. If a reservation cannot be finalized, retain the audit trail and allow the database cleanup process to reconcile expired reservations.

Prefer a forward corrective migration over manually editing production data. Any production migration, deployment, or key rotation requires a separately approved change window and reviewed rollback/recovery plan.
