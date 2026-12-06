import "server-only";

import { createHmac } from "node:crypto";
import { createClient as createSupabaseAdminClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient as createSessionClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_LENGTH = 1024;

type LockStatus = {
  locked?: boolean;
  attempts_remaining?: number;
  retry_after_seconds?: number;
};

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  extraHeaders: Record<string, string> = {},
) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
      Pragma: "no-cache",
      ...extraHeaders,
    },
  });
}

async function readBoundedJson(
  request: NextRequest,
): Promise<Record<string, unknown> | null> {
  const contentType = request.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";")[0].trim().toLowerCase();

  if (mediaType !== "application/json") return null;

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) return null;
    const size = Number(contentLength);
    if (!Number.isSafeInteger(size) || size > MAX_BODY_BYTES) return null;
  }

  const reader = request.body?.getReader();
  if (!reader) return null;

  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const parsed: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );

    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return null;
    }

    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function isLockStatus(value: unknown): value is LockStatus {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function makeIdentifierHash(email: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(email, "utf8")
    .digest("hex");
}

function validEmail(email: string): boolean {
  return (
    email.length > 0 &&
    email.length <= MAX_EMAIL_LENGTH &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

export async function POST(request: NextRequest) {
  // Same-origin protection for browser login requests.
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) {
        return jsonResponse({ detail: "Solicitação não permitida." }, 403);
      }
    } catch {
      return jsonResponse({ detail: "Solicitação não permitida." }, 403);
    }
  }

  const body = await readBoundedJson(request);
  if (!body) {
    return jsonResponse({ detail: "Solicitação inválida." }, 400);
  }

  const email =
    typeof body.email === "string"
      ? body.email.normalize("NFKC").trim().toLowerCase()
      : "";
  const password =
    typeof body.password === "string"
      ? body.password
      : "";

  if (
    !validEmail(email) ||
    password.length === 0 ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    return jsonResponse({ detail: "E-mail ou senha inválidos." }, 400);
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseSecretKey =
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  const rateLimitSecret = process.env.KAEL_LOGIN_RATE_LIMIT_SECRET;

  if (
    !supabaseUrl ||
    !supabaseSecretKey ||
    !rateLimitSecret ||
    Buffer.byteLength(rateLimitSecret, "utf8") < 32
  ) {
    return jsonResponse(
      { detail: "Autenticação temporariamente indisponível." },
      503,
    );
  }

  const identifierHash = makeIdentifierHash(email, rateLimitSecret);
  const admin = createSupabaseAdminClient(
    supabaseUrl,
    supabaseSecretKey,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    },
  );

  // Fail closed: if the lockout store is unavailable, do not bypass it.
  const { data: lockData, error: lockError } = await admin.rpc(
    "kael_login_lock_status",
    { p_identifier_hash: identifierHash },
  );

  if (lockError || !isLockStatus(lockData)) {
    return jsonResponse(
      { detail: "Autenticação temporariamente indisponível." },
      503,
    );
  }

  if (lockData.locked === true) {
    const retryAfter = Math.max(
      1,
      Math.min(3600, Number(lockData.retry_after_seconds) || 3600),
    );

    return jsonResponse(
      {
        code: "LOGIN_TEMPORARILY_BLOCKED",
        detail: "Muitas tentativas incorretas. Aguarde antes de tentar novamente.",
        retry_after_seconds: retryAfter,
      },
      429,
      { "Retry-After": String(retryAfter) },
    );
  }

  // Supabase Auth writes the session cookies through the SSR cookie adapter.
  const supabase = await createSessionClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  const authErrorStatus =
    error && typeof error.status === "number" ? error.status : 400;

  if (error && (authErrorStatus === 429 || authErrorStatus >= 500)) {
    const providerLimited = authErrorStatus === 429;

    return jsonResponse(
      {
        code: providerLimited
          ? "AUTH_PROVIDER_RATE_LIMITED"
          : "AUTH_PROVIDER_UNAVAILABLE",
        detail: "O serviço de autenticação está temporariamente indisponível.",
      },
      providerLimited ? 429 : 503,
      providerLimited ? { "Retry-After": "60" } : {},
    );
  }

  if (error || !data.session) {
    const { data: failureData, error: failureError } = await admin.rpc(
      "kael_record_login_failure",
      { p_identifier_hash: identifierHash },
    );

    if (failureError || !isLockStatus(failureData)) {
      return jsonResponse(
        { detail: "Autenticação temporariamente indisponível." },
        503,
      );
    }

    if (failureData.locked === true) {
      const retryAfter = Math.max(
        1,
        Math.min(3600, Number(failureData.retry_after_seconds) || 3600),
      );

      return jsonResponse(
        {
          code: "LOGIN_TEMPORARILY_BLOCKED",
          detail: "Muitas tentativas incorretas. Aguarde 1 hora antes de tentar novamente.",
          retry_after_seconds: retryAfter,
        },
        429,
        { "Retry-After": String(retryAfter) },
      );
    }

    // Do not reveal whether the email exists.
    return jsonResponse(
      { detail: "E-mail ou senha incorretos." },
      401,
    );
  }

  // A successful password sign-in resets the counter. A cleanup failure
  // must not invalidate an otherwise successful authenticated session.
  const { error: clearError } = await admin.rpc(
    "kael_clear_login_failures",
    { p_identifier_hash: identifierHash },
  );

  if (clearError) {
    console.error("KAEL login counter cleanup failed.");
  }

  return jsonResponse({ ok: true }, 200);
}
