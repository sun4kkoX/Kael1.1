import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { detail: "Solicitação JSON inválida." },
      { status: 400 }
    );
  }

  // Validar a identidade pelo JWT antes de acessar o backend.
  const supabase = await createClient();

  const { data: claimsData, error: claimsError } =
    await supabase.auth.getClaims();

  if (claimsError || typeof claimsData?.claims?.sub !== "string") {
    return NextResponse.json(
      { detail: "Autenticação necessária." },
      { status: 401 }
    );
  }

  // Recuperar o token somente após validar suas claims.
  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();

  const accessToken = sessionData.session?.access_token;

  if (sessionError || !accessToken) {
    return NextResponse.json(
      { detail: "Sessão inválida ou expirada." },
      { status: 401 }
    );
  }

  const backendBaseUrl =
    process.env.KAEL_BACKEND_URL ||
    (process.env.NODE_ENV === "development"
      ? "http://127.0.0.1:8000"
      : "");

  if (!backendBaseUrl) {
    return NextResponse.json(
      { detail: "Backend não configurado." },
      { status: 503 }
    );
  }

  try {
    const endpoint = new URL(
      "/api/spreadsheets/plan",
      backendBaseUrl
    );

    if (!["http:", "https:"].includes(endpoint.protocol)) {
      throw new Error("Protocolo de backend inválido.");
    }

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(120000),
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
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" ||
        error.name === "AbortError");

    return NextResponse.json(
      {
        detail: timedOut
          ? "O backend demorou demais para responder."
          : "Não foi possível conectar ao backend da KAEL.",
      },
      { status: timedOut ? 504 : 502 }
    );
  }
}
