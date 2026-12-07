import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_MULTIPART_OVERHEAD = 64 * 1024;
const MAX_REQUEST_SIZE = MAX_FILE_SIZE + MAX_MULTIPART_OVERHEAD;
const ALLOWED_EXTENSIONS = [".xlsx", ".csv"];

function firstHeaderValue(value: string | null): string | null {
  return value?.split(",")[0]?.trim() || null;
}

function hasTrustedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    const parsedOrigin = new URL(origin);
    const requestUrl = new URL(request.url);

    // The app may run behind a trusted HTTPS proxy (for example,
    // GitHub Codespaces). Compare the browser origin with the public
    // forwarded host/protocol instead of the internal upstream URL.
    const expectedHost =
      firstHeaderValue(request.headers.get("x-forwarded-host")) ??
      firstHeaderValue(request.headers.get("host")) ??
      requestUrl.host;

    const expectedProtocol =
      firstHeaderValue(request.headers.get("x-forwarded-proto")) ??
      requestUrl.protocol.replace(/:$/, "");

    return (
      parsedOrigin.host.toLowerCase() === expectedHost.toLowerCase() &&
      parsedOrigin.protocol === `${expectedProtocol}:`
    );
  } catch {
    return false;
  }
}

type Action = "import" | "analyze";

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
      if (!value) continue;

      total += value.byteLength;

      if (total > MAX_REQUEST_SIZE) {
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

export async function forwardSpreadsheetUpload(
  request: Request,
  action: Action,
) {
  if (!hasTrustedOrigin(request)) {
    return NextResponse.json(
      { detail: "Solicitação não permitida." },
      { status: 403 },
    );
  }

  // 1. Autenticar antes de processar qualquer arquivo.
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
    !accessToken ||
    session.user.id !== userId
  ) {
    return NextResponse.json(
      { detail: "Sessão inválida ou expirada." },
      { status: 401 },
    );
  }

  // 2. Validar o tamanho da requisição.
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

    if (size > MAX_REQUEST_SIZE) {
      return NextResponse.json(
        { detail: "A solicitação ultrapassa o limite permitido." },
        { status: 413 },
      );
    }
  }

  const contentType = request.headers.get("content-type") ?? "";

  if (!contentType.toLowerCase().startsWith("multipart/form-data;")) {
    return NextResponse.json(
      { detail: "Envie o arquivo usando multipart/form-data." },
      { status: 400 },
    );
  }

  // 3. Ler o corpo com limite, antes de interpretar o formulário.
  let boundedBody: Uint8Array | null;

  try {
    boundedBody = await readBoundedBody(request);
  } catch {
    return NextResponse.json(
      { detail: "Não foi possível receber o arquivo." },
      { status: 400 },
    );
  }

  if (boundedBody === null) {
    return NextResponse.json(
      { detail: "A solicitação ultrapassa o limite permitido." },
      { status: 413 },
    );
  }

  // 4. Interpretar o formulário somente após autenticação e limite.
  let incoming: FormData;

  try {
    incoming = await new Response(
      boundedBody.buffer as ArrayBuffer,
      { headers: { "Content-Type": contentType } },
    ).formData();
  } catch {
    return NextResponse.json(
      { detail: "Não foi possível interpretar o formulário." },
      { status: 400 },
    );
  }

  const files = incoming.getAll("file");

  if (
    files.length !== 1 ||
    !(files[0] instanceof File)
  ) {
    return NextResponse.json(
      { detail: "Envie exatamente um arquivo Excel ou CSV." },
      { status: 400 },
    );
  }

  const file = files[0];

  if (file.size === 0) {
    return NextResponse.json(
      { detail: "O arquivo está vazio." },
      { status: 400 },
    );
  }

  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json(
      { detail: "O arquivo ultrapassa o limite de 10 MB." },
      { status: 413 },
    );
  }

  const filename = file.name.toLowerCase();

  if (!ALLOWED_EXTENSIONS.some(
    (extension) => filename.endsWith(extension)
  )) {
    return NextResponse.json(
      { detail: "Formato inválido. Envie XLSX ou CSV." },
      { status: 400 },
    );
  }

  // 5. Localizar o backend.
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

  try {
    const endpoint = new URL(
      `/api/spreadsheets/${action}`,
      backendBaseUrl,
    );

    const localDevelopment =
      process.env.NODE_ENV === "development" &&
      endpoint.protocol === "http:" &&
      ["localhost", "127.0.0.1", "::1", "[::1]"]
        .includes(endpoint.hostname);

    if (
      endpoint.protocol !== "https:" &&
      !localDevelopment
    ) {
      throw new Error("Backend precisa utilizar HTTPS.");
    }

    // 6. Encaminhar arquivo e token validado.
    const outgoing = new FormData();
    outgoing.append("file", file, file.name);

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: outgoing,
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
          ? "A análise demorou demais para responder."
          : "Não foi possível conectar ao backend da KAEL.",
      },
      { status: timedOut ? 504 : 502 },
    );
  }
}
