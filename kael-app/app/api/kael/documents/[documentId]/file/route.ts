import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

type RouteContext = {
  params: Promise<{ documentId: string }>;
};

function backendBaseUrl(): string | null {
  const value =
    process.env.KAEL_BACKEND_URL ||
    (process.env.NODE_ENV === "development"
      ? "http://127.0.0.1:8000"
      : "");

  if (!value) return null;

  try {
    const url = new URL(value);
    const localDevelopment =
      process.env.NODE_ENV === "development" &&
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

    if (
      url.username ||
      url.password ||
      (url.protocol !== "https:" && !localDevelopment)
    ) {
      return null;
    }

    return url.origin;
  } catch {
    return null;
  }
}

export async function GET(request: Request, context: RouteContext) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite.toLowerCase() !== "same-origin") {
    return NextResponse.json(
      { detail: "Solicitação não permitida." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { documentId } = await context.params;
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(documentId)
  ) {
    return NextResponse.json(
      { detail: "Identificador de documento inválido." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const supabase = await createClient();
  const { data: claimsData, error: claimsError } =
    await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;

  if (claimsError || typeof userId !== "string" || !userId) {
    return NextResponse.json(
      { detail: "Autenticação necessária." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;

  if (
    sessionError ||
    !accessToken ||
    sessionData.session?.user.id !== userId
  ) {
    return NextResponse.json(
      { detail: "Sessão inválida ou expirada." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const baseUrl = backendBaseUrl();
  if (!baseUrl) {
    return NextResponse.json(
      { detail: "Backend não configurado ou configuração inválida." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const endpoint = new URL(
    "/api/documents/" + encodeURIComponent(documentId) + "/file",
    baseUrl,
  );

  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      return new NextResponse(errorBody, {
        status: response.status,
        headers: {
          "Content-Type":
            response.headers.get("content-type") ||
            "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    const content = await response.arrayBuffer();
    if (content.byteLength > 10 * 1024 * 1024) {
      return NextResponse.json(
        { detail: "O arquivo recuperado ultrapassa o limite permitido." },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }

    return new NextResponse(content, {
      status: 200,
      headers: {
        "Content-Type":
          response.headers.get("content-type") || "application/octet-stream",
        ...(response.headers.get("content-disposition")
          ? { "Content-Disposition": response.headers.get("content-disposition")! }
          : {}),
        "Content-Length": String(content.byteLength),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json(
      { detail: "Não foi possível recuperar o arquivo original." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
