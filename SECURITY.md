# Security Policy — KAEL

## Supported development line

Security fixes are developed against `kael-v2-preview` and its dedicated hardening branches. Production support status is not declared until the product is launched.

## Reporting a vulnerability

Please do not publish exploit details, credentials, customer data, or a proof of concept in a public issue.

Use GitHub's **Private vulnerability reporting** for this repository when it is enabled. If private reporting is unavailable, contact the repository owner privately through GitHub and request a secure channel before sharing technical details.

Include the affected component, impact, reproduction conditions, and any proposed mitigation. Do not include real customer records or live secrets.

## Secrets and sensitive data

Never commit Supabase secret/service-role keys, Gemini API keys, backend credentials, access tokens, session cookies, real customer spreadsheets, or production exports. Rotate any credential accidentally exposed in repository history; deleting the latest file alone does not revoke a leaked credential.

## Scope

This policy covers the KAEL repository and its project-owned application code. Third-party provider vulnerabilities should be reported to the relevant provider. Do not access data or systems that you do not own or have explicit authorization to test.
