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

  const requestUrl = new URL(request.url);
  const organizationId = requestUrl.searchParams.get("organization_id");
  const includePreview = requestUrl.searchParams.get("include_preview") === "true";
  if (
    organizationId &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(organizationId)
  ) {
    return NextResponse.json(
      { detail: "Identificador de organização inválido." },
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
    "/api/documents/" + encodeURIComponent(documentId),
    baseUrl,
  );
  if (organizationId) {
    endpoint.searchParams.set("organization_id", organizationId);
  }
  if (includePreview) {
    endpoint.searchParams.set("include_preview", "true");
  }

  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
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
      { detail: "Não foi possível abrir o documento arquivado." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}


export async function DELETE(request: Request, context: RouteContext) {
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

  const organizationId = new URL(request.url).searchParams.get("organization_id");
  if (
    organizationId &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(organizationId)
  ) {
    return NextResponse.json(
      { detail: "Identificador de organização inválido." },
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
    "/api/documents/" + encodeURIComponent(documentId),
    baseUrl,
  );
  if (organizationId) {
    endpoint.searchParams.set("organization_id", organizationId);
  }

  try {
    const response = await fetch(endpoint, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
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
      { detail: "Não foi possível excluir o documento arquivado." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
