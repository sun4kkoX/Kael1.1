import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_BODY_BYTES = 32 * 1024;

function headerValues(request: Request, name: string): string[] {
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

function hasTrustedOrigin(request: Request): boolean {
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

    const planIntent = request.headers.get("x-kael-plan-intent") === "kael-ui-v1";
    return origin.protocol === "https:" && (
      fetchSite?.toLowerCase() === "same-origin" || (planIntent && !fetchSite)
    );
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

  const instruction = (body as Record<string, unknown>).instruction;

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
