import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_BODY_BYTES = 32 * 1024;

function hasTrustedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function readBoundedBody(
  request: Request,
): Promise<Uint8Array | null> {
  const reader = request.body?.getReader();

  if (!reader) return new Uint8Array();

  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      total += value.byteLength;

      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return result;
}

export async function POST(request: Request) {
  if (!hasTrustedOrigin(request)) {
    return NextResponse.json(
      { detail: "Solicitação não permitida." },
      { status: 403 },
    );
  }

  // 1. Autenticar antes de ler o corpo.
  const supabase = await createClient();

  const { data: claimsData, error: claimsError } =
    await supabase.auth.getClaims();

  const userId = claimsData?.claims?.sub;

  if (
    claimsError ||
    typeof userId !== "string" ||
    !userId
  ) {
    return NextResponse.json(
      { detail: "Autenticação necessária." },
      { status: 401 },
    );
  }

  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();

  const session = sessionData.session;
  const accessToken = session?.access_token;

  if (
    sessionError ||
    !session ||
    !accessToken ||
    session.user.id !== userId
  ) {
    return NextResponse.json(
      { detail: "Sessão inválida ou expirada." },
      { status: 401 },
    );
  }

  // 2. Validar o tamanho informado.
  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      return NextResponse.json(
        { detail: "Tamanho da solicitação inválido." },
        { status: 400 },
      );
    }

    const size = Number(contentLength);

    if (!Number.isSafeInteger(size)) {
      return NextResponse.json(
        { detail: "Tamanho da solicitação inválido." },
        { status: 400 },
      );
    }

    if (size > MAX_BODY_BYTES) {
      return NextResponse.json(
        { detail: "A solicitação ultrapassa o limite permitido." },
        { status: 413 },
      );
    }
  }

  // 3. Exigir JSON.
  const contentType = request.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";")[0].trim().toLowerCase();

  if (mediaType !== "application/json") {
    return NextResponse.json(
      { detail: "Envie uma solicitação JSON." },
      { status: 415 },
    );
  }

  // 4. Ler o corpo com limite real de bytes.
  let boundedBody: Uint8Array | null;

  try {
    boundedBody = await readBoundedBody(request);
  } catch {
    return NextResponse.json(
      { detail: "Não foi possível receber a solicitação." },
      { status: 400 },
    );
  }

  if (boundedBody === null) {
    return NextResponse.json(
      { detail: "A solicitação ultrapassa o limite permitido." },
      { status: 413 },
    );
  }

  // 5. Interpretar e validar os dados.
  let body: unknown;

  try {
    const json = new TextDecoder("utf-8", {
      fatal: true,
    }).decode(boundedBody);

    body = JSON.parse(json);
  } catch {
    return NextResponse.json(
      { detail: "Solicitação JSON inválida." },
      { status: 400 },
    );
  }

  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body)
  ) {
    return NextResponse.json(
      { detail: "Estrutura da solicitação inválida." },
      { status: 422 },
    );
  }

  const input = body as Record<string, unknown>;
  const instruction = input.instruction;
  const requestId = input.request_id;
  const requestedOrganizationId = input.organization_id;

  if (
    typeof instruction !== "string" ||
    !instruction.trim() ||
    Array.from(instruction).length > 5000
  ) {
    return NextResponse.json(
      { detail: "Instrução inválida ou acima de 5000 caracteres." },
      { status: 422 },
    );
  }

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (typeof requestId !== "string" || !uuidPattern.test(requestId)) {
    return NextResponse.json(
      {
        detail: {
          code: "REQUEST_ID_REQUIRED",
          message: "A solicitação precisa de um request_id UUID para garantir idempotência.",
        },
      },
      { status: 422 },
    );
  }

  let organizationId: string;

  if (requestedOrganizationId !== undefined) {
    if (
      typeof requestedOrganizationId !== "string" ||
      !uuidPattern.test(requestedOrganizationId)
    ) {
      return NextResponse.json(
        { detail: "Identificador da organização inválido." },
        { status: 422 },
      );
    }

    const { data: membership, error: membershipError } = await supabase
      .from("organization_memberships")
      .select("organization_id")
      .eq("user_id", userId)
      .eq("organization_id", requestedOrganizationId)
      .eq("status", "active")
      .maybeSingle();

    if (membershipError) {
      return NextResponse.json(
        { detail: "Não foi possível verificar o acesso à organização." },
        { status: 503 },
      );
    }

    if (!membership) {
      return NextResponse.json(
        {
          detail: {
            code: "ORGANIZATION_ACCESS_DENIED",
            message: "Você não possui acesso ativo a essa organização.",
          },
        },
        { status: 403 },
      );
    }

    organizationId = membership.organization_id;
  } else {
    // Backward-compatible proxy behavior: resolve automatically only when
    // the authenticated user has exactly one active organization.
    const { data: memberships, error: membershipsError } = await supabase
      .from("organization_memberships")
      .select("organization_id")
      .eq("user_id", userId)
      .eq("status", "active")
      .limit(2);

    if (membershipsError) {
      return NextResponse.json(
        { detail: "Não foi possível localizar sua organização ativa." },
        { status: 503 },
      );
    }

    if (!memberships?.length) {
      return NextResponse.json(
        {
          detail: {
            code: "ORGANIZATION_REQUIRED",
            message: "Sua conta ainda não possui uma organização ativa.",
          },
        },
        { status: 409 },
      );
    }

    if (memberships.length > 1) {
      return NextResponse.json(
        {
          detail: {
            code: "ORGANIZATION_SELECTION_REQUIRED",
            message: "Sua conta possui mais de uma organização ativa. Selecione a organização antes de gerar a planilha.",
          },
        },
        { status: 409 },
      );
    }

    organizationId = memberships[0].organization_id;
  }

  // 6. Configurar o backend.
  const backendBaseUrl =
    process.env.KAEL_BACKEND_URL ||
    (process.env.NODE_ENV === "development"
      ? "http://127.0.0.1:8000"
      : "");

  if (!backendBaseUrl) {
    return NextResponse.json(
      { detail: "Backend não configurado." },
      { status: 503 },
    );
  }

  let endpoint: URL;

  try {
    endpoint = new URL(
      "/api/spreadsheets/plan",
      backendBaseUrl,
    );
  } catch {
    return NextResponse.json(
      { detail: "Configuração do backend inválida." },
      { status: 503 },
    );
  }

  const localDevelopment =
    process.env.NODE_ENV === "development" &&
    endpoint.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(
      endpoint.hostname,
    );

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

  // 7. Encaminhar somente após validar a sessão e a entrada.
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({\n        organization_id: organizationId,\n        request_id: requestId,\n        instruction: instruction.trim(),\n      }),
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
      (
        error.name === "TimeoutError" ||
        error.name === "AbortError"
      );

    return NextResponse.json(
      {
        detail: timedOut
          ? "O backend demorou demais para responder."
          : "Não foi possível conectar ao backend da KAEL.",
      },
      { status: timedOut ? 504 : 502 },
    );
  }
}
