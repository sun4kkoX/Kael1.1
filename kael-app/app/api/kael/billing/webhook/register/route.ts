import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

function trustedOrigin(request: Request): boolean {
  const value = request.headers.get("origin");
  if (!value) return false;

  try {
    const origin = new URL(value);
    if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
      return false;
    }

    const requestHost = new URL(request.url).host.toLowerCase();
    const forwardedHosts = [
      request.headers.get("host"),
      request.headers.get("x-forwarded-host"),
      request.headers.get("x-original-host"),
    ].filter((item): item is string => Boolean(item));

    const matches = forwardedHosts.some((host) =>
      host.split(",").some((part) => part.trim().toLowerCase() === origin.host.toLowerCase()),
    );

    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite.toLowerCase() !== "same-origin") return false;

    return (
      origin.protocol === "https:" &&
      (matches || requestHost === origin.host.toLowerCase() ||
        fetchSite?.toLowerCase() === "same-origin")
    );
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!trustedOrigin(request)) {
    return NextResponse.json({ detail: "Solicitação não permitida." }, { status: 403 });
  }

  const supabase = await createClient();
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;

  if (claimsError || typeof userId !== "string" || !userId) {
    return NextResponse.json({ detail: "Autenticação necessária." }, { status: 401 });
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;

  if (sessionError || !accessToken || sessionData.session?.user.id !== userId) {
    return NextResponse.json({ detail: "Sessão inválida ou expirada." }, { status: 401 });
  }

  const backendBaseUrl =
    process.env.KAEL_BACKEND_URL ||
    (process.env.NODE_ENV === "development" ? "http://127.0.0.1:8000" : "");

  if (!backendBaseUrl) {
    return NextResponse.json({ detail: "Backend não configurado." }, { status: 503 });
  }

  let endpoint: URL;
  try {
    endpoint = new URL("/api/billing/webhook/register", backendBaseUrl);
  } catch {
    return NextResponse.json({ detail: "Configuração do backend inválida." }, { status: 503 });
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
    return NextResponse.json({ detail: "O backend precisa utilizar HTTPS." }, { status: 503 });
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({}),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });

    const result = await response.text();
    return new NextResponse(result, {
      status: response.status,
      headers: {
        "Content-Type": response.headers.get("content-type") || "application/json; charset=utf-8",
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
