import "server-only";

import { createHmac } from "node:crypto";
import { createClient as createSupabaseAdminClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_LENGTH = 1024;

type LoginReservation = {
  allowed?: boolean;
  locked?: boolean;
  busy?: boolean;
  reservation_id?: string;
  retry_after_seconds?: number;
};

type LoginCompletion = {
  completed?: boolean;
  locked?: boolean;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLoginReservation(value: unknown): value is LoginReservation {
  return isRecord(value);
}

function isLoginCompletion(value: unknown): value is LoginCompletion {
  return isRecord(value);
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

function retryAfter(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.max(1, Math.min(3600, Math.ceil(parsed)))
    : fallback;
}


function headerValues(request: NextRequest, name: string): string[] {
  return (request.headers.get(name) ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function normalizeHost(value: string, protocol: string): string | null {
  try {
    return new URL(protocol + "//" + value).host.toLowerCase();
  } catch {
    return null;
  }
}

function hasTrustedOrigin(request: NextRequest): boolean {
  const rawOrigin = request.headers.get("origin");
  if (!rawOrigin) return false;

  try {
    const origin = new URL(rawOrigin);
    if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) return false;

    const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
    const isLocalHttp =
      process.env.NODE_ENV !== "production" &&
      origin.protocol === "http:" &&
      localHosts.has(origin.hostname.toLowerCase());
    if (origin.protocol !== "https:" && !isLocalHttp) return false;

    const requestHost = new URL(request.url).host;
    const hostCandidates = [
      ...headerValues(request, "host"),
      ...headerValues(request, "x-forwarded-host"),
      ...headerValues(request, "x-original-host"),
      ...headerValues(request, "x-forwarded-server"),
      requestHost,
    ]
      .map((value) => normalizeHost(value, origin.protocol))
      .filter((value): value is string => value !== null);

    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite.toLowerCase() !== "same-origin") return false;
    if (hostCandidates.includes(origin.host.toLowerCase())) return true;

    const loginIntent = request.headers.get("x-kael-login-intent") === "kael-ui-v1";
    return origin.protocol === "https:" && (
      fetchSite?.toLowerCase() === "same-origin" || (loginIntent && !fetchSite)
    );
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) {
    return jsonResponse({ detail: "Solicitação não permitida." }, 403);
  }

  const body = await readBoundedJson(request);
  if (!body) {
    return jsonResponse({ detail: "Solicitação inválida." }, 400);
  }

  const email =
    typeof body.email === "string"
      ? body.email.normalize("NFKC").trim().toLowerCase()
      : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (
    !validEmail(email) ||
    password.length === 0 ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    return jsonResponse({ detail: "E-mail ou senha inválidos." }, 400);
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const supabaseSecretKey =
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  const rateLimitSecret = process.env.KAEL_LOGIN_RATE_LIMIT_SECRET;

  if (
    !supabaseUrl ||
    !supabasePublishableKey ||
    !supabaseSecretKey ||
    !rateLimitSecret ||
    Buffer.byteLength(rateLimitSecret, "utf8") < 32
  ) {
    return jsonResponse(
      {
        code: "AUTH_CONFIGURATION_MISSING",
        detail: "Autenticação temporariamente indisponível.",
      },
      503,
    );
  }

  const identifierHash = makeIdentifierHash(email, rateLimitSecret);
  const admin = createSupabaseAdminClient(supabaseUrl, supabaseSecretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });

  // Reserve atomically before calling Auth. This prevents parallel requests
  // from racing past the ten-attempt ceiling.
  let reservationData: unknown;
  let reservationError: unknown;

  try {
    const reservation = await admin.rpc(
      "kael_reserve_login_attempt",
      { p_identifier_hash: identifierHash },
    );
    reservationData = reservation.data;
    reservationError = reservation.error;
  } catch (cause) {
    console.error("KAEL login guard reservation request failed.", cause);
    return jsonResponse(
      {
        code: "AUTH_GUARD_UNAVAILABLE",
        detail: "A proteção de tentativas de acesso está temporariamente indisponível.",
      },
      503,
    );
  }

  if (reservationError || !isLoginReservation(reservationData)) {
    console.error("KAEL login guard reservation was rejected.", reservationError);
    return jsonResponse(
      {
        code: "AUTH_GUARD_UNAVAILABLE",
        detail: "A proteção de tentativas de acesso está temporariamente indisponível.",
      },
      503,
    );
  }

  if (reservationData.locked === true) {
    const seconds = retryAfter(reservationData.retry_after_seconds, 3600);

    return jsonResponse(
      {
        code: "LOGIN_TEMPORARILY_BLOCKED",
        detail: "Muitas tentativas incorretas. Aguarde antes de tentar novamente.",
        retry_after_seconds: seconds,
      },
      429,
      { "Retry-After": String(seconds) },
    );
  }

  if (reservationData.busy === true) {
    const seconds = retryAfter(reservationData.retry_after_seconds, 5);

    return jsonResponse(
      {
        code: "LOGIN_ATTEMPTS_BUSY",
        detail: "Há tentativas de acesso em processamento. Aguarde alguns segundos.",
        retry_after_seconds: seconds,
      },
      429,
      { "Retry-After": String(seconds) },
    );
  }

  const reservationId = reservationData.reservation_id;
  if (reservationData.allowed !== true || typeof reservationId !== "string") {
    console.error("KAEL login guard returned an invalid reservation payload.");
    return jsonResponse(
      {
        code: "AUTH_GUARD_UNAVAILABLE",
        detail: "A proteção de tentativas de acesso está temporariamente indisponível.",
      },
      503,
    );
  }

  const completeAttempt = async (
    outcome: "failed" | "success" | "neutral",
  ): Promise<LoginCompletion | null> => {
    try {
      const { data, error } = await admin.rpc("kael_complete_login_attempt", {
        p_identifier_hash: identifierHash,
        p_reservation_id: reservationId,
        p_outcome: outcome,
      });

      if (error || !isLoginCompletion(data)) {
        console.error("KAEL login guard completion failed.", error);
        return null;
      }

      return data;
    } catch (cause) {
      console.error("KAEL login guard completion request failed.", cause);
      return null;
    }
  };

  // Capture every Supabase SSR cookie on the exact response returned to the browser.
  // This avoids relying on implicit cookie mutation from a request-scoped store.
  const authResponse = jsonResponse({ ok: true }, 200);
  const supabase = createServerClient(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value, options }) => {
          authResponse.cookies.set(name, value, options);
        });
        Object.entries(headers ?? {}).forEach(([key, value]) => {
          authResponse.headers.set(key, value);
        });
      },
    },
  });
  let authResult: Awaited<ReturnType<typeof supabase.auth.signInWithPassword>>;

  try {
    authResult = await supabase.auth.signInWithPassword({ email, password });
  } catch {
    await completeAttempt("neutral");
    return jsonResponse(
      { detail: "O serviço de autenticação está temporariamente indisponível." },
      503,
    );
  }

  const { data, error } = authResult;
  const authErrorStatus =
    error && typeof error.status === "number" ? error.status : undefined;
  const authErrorCode =
    error && typeof error.code === "string" ? error.code : undefined;
  const invalidCredentials = authErrorCode === "invalid_credentials";

  if (error && (authErrorStatus === 429 || (authErrorStatus ?? 0) >= 500)) {
    await completeAttempt("neutral");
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
    // Only a confirmed invalid-credentials error counts toward lockout.
    // Other 400/401 errors (for example, unconfirmed email) must not punish the user.
    const completion = await completeAttempt(
      invalidCredentials ? "failed" : "neutral",
    );

    if (!completion?.completed) {
      return jsonResponse(
        {
          code: "AUTH_GUARD_UNAVAILABLE",
          detail: "A proteção de tentativas de acesso está temporariamente indisponível.",
        },
        503,
      );
    }

    if (completion.locked === true) {
      const seconds = retryAfter(completion.retry_after_seconds, 3600);

      return jsonResponse(
        {
          code: "LOGIN_TEMPORARILY_BLOCKED",
          detail: "Foram atingidas 10 tentativas incorretas. Aguarde 1 hora antes de tentar novamente.",
          retry_after_seconds: seconds,
        },
        429,
        { "Retry-After": String(seconds) },
      );
    }

    if (!invalidCredentials && authErrorStatus !== 400 && authErrorStatus !== 401) {
      return jsonResponse(
        { detail: "O serviço de autenticação está temporariamente indisponível." },
        503,
      );
    }

    // Do not reveal whether the email exists.
    return jsonResponse({ detail: "E-mail ou senha incorretos." }, 401);
  }

  const completion = await completeAttempt("success");
  if (!completion?.completed) {
    // Keep the successful session; the stale reservation expires automatically.
    console.error("KAEL login attempt reservation cleanup failed.");
  }

  return authResponse;
}
