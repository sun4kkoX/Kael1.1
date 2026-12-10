import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_BODY_BYTES = 2048;
const PLAN_KEYS = new Set(["essential", "professional", "enterprise"]);

function normalizeHost(value: string, protocol: string): string | null {
  try {
    return new URL(protocol + "//" + value).host.toLowerCase();
  } catch {
    return null;
  }
}

function headerValues(request: Request, name: string): string[] {
  return (request.headers.get(name) ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function hasTrustedOrigin(request: Request): boolean {
  const rawOrigin = request.headers.get("origin");
  if (!rawOrigin) return false;

  try {
    const origin = new URL(rawOrigin);
    if (
      origin.username ||
      origin.password ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash
    ) return false;

    const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
    const localHttp =
      process.env.NODE_ENV !== "production" &&
      origin.protocol === "http:" &&
      localHosts.has(origin.hostname.toLowerCase());

    if (origin.protocol !== "https:" && !localHttp) return false;

    const candidates = [
      ...headerValues(request, "host"),
      ...headerValues(request, "x-forwarded-host"),
      ...headerValues(request, "x-original-host"),
      new URL(request.url).host,
    ]
      .map((value) => normalizeHost(value, origin.protocol))
      .filter((value): value is string => value !== null);

    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite.toLowerCase() !== "same-origin") return false;

    return candidates.includes(origin.host.toLowerCase()) ||
      (origin.protocol === "https:" && fetchSite?.toLowerCase() === "same-origin");
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!hasTrustedOrigin(request)) {
    return NextResponse.json(
      { detail: "Solicitação não permitida." },
      { status: 403 },
    );
  }

  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) {
    return NextResponse.json(
      { detail: "Solicitação inválida ou acima do limite." },
      { status: 413 },
    );
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json(
      { detail: "Não foi possível receber a solicitação." },
      { status: 400 },
    );
  }

  if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
    return NextResponse.json(
      { detail: "Solicitação acima do limite permitido." },
      { status: 413 },
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { detail: "Solicitação JSON inválida." },
      { status: 400 },
    );
  }

  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    !PLAN_KEYS.has(String((body as Record<string, unknown>).plan_key))
  ) {
    return NextResponse.json(
      { detail: "Plano inválido." },
      { status: 422 },
    );
  }

  const supabase = await createClient();
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;

  if (claimsError || typeof userId !== "string" || !userId) {
    return NextResponse.json(
      { detail: "Autenticação necessária." },
      { status: 401 },
    );
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;

  if (
    sessionError ||
    !accessToken ||
    sessionData.session?.user.id !== userId
  ) {
    return NextResponse.json(
      { detail: "Sessão inválida ou expirada." },
      { status: 401 },
    );
  }

  const backendBaseUrl =
    process.env.KAEL_BACKEND_URL ||
    (process.env.NODE_ENV === "development" ? "http://127.0.0.1:8000" : "");

  if (!backendBaseUrl) {
    return NextResponse.json(
      { detail: "Backend não configurado." },
      { status: 503 },
    );
  }

  let endpoint: URL;
  try {
    endpoint = new URL("/api/billing/checkout", backendBaseUrl);
  } catch {
    return NextResponse.json(
      { detail: "Configuração do backend inválida." },
      { status: 503 },
    );
  }

  const localDevelopment =
    process.env.NODE_ENV === "development" &&
    endpoint.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);

  if (
    endpoint.username ||
    endpoint.password ||
    (endpoint.protocol !== "https:" && !localDevelopment)
  ) {
    return NextResponse.json(
      { detail: "O backend precisa utilizar HTTPS." },
      { status: 503 },
    );
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });

    const result = await response.text();
    return new NextResponse(result, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("content-type") ||
          "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { detail: "Não foi possível conectar ao backend da KAEL." },
      { status: 502 },
    );
  }
}
