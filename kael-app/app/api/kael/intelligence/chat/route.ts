import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_REQUEST_SIZE = 5 * 1024 * 1024;

function jsonError(detail: string, status: number) {
  return NextResponse.json(
    { detail },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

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

async function readBoundedJson(request: Request): Promise<string | null> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new TypeError("Envie a pergunta usando application/json.");
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new TypeError("Tamanho da solicitação inválido.");
    }

    const size = Number(contentLength);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new TypeError("Tamanho da solicitação inválido.");
    }
    if (size > MAX_REQUEST_SIZE) return null;
  }

  const reader = request.body?.getReader();
  if (!reader) {
    throw new TypeError("A solicitação está vazia.");
  }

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

  const bytes = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const rawBody = new TextDecoder().decode(bytes);

  try {
    const payload: unknown = JSON.parse(rawBody);
    if (
      typeof payload !== "object" ||
      payload === null ||
      Array.isArray(payload)
    ) {
      throw new TypeError("A solicitação precisa ser um objeto JSON.");
    }
  } catch (error) {
    if (error instanceof TypeError) throw error;
    throw new TypeError("O conteúdo enviado não é um JSON válido.");
  }

  return rawBody;
}

export async function POST(request: Request) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite.toLowerCase() !== "same-origin") {
    return jsonError("Solicitação não permitida.", 403);
  }

  let body: string | null;
  try {
    body = await readBoundedJson(request);
  } catch (error) {
    return jsonError(
      error instanceof Error
        ? error.message
        : "Não foi possível ler a pergunta.",
      400,
    );
  }

  if (body === null) {
    return jsonError("A solicitação ultrapassa o limite de 5 MB.", 413);
  }

  const supabase = await createClient();
  const { data: claimsData, error: claimsError } =
    await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;

  if (claimsError || typeof userId !== "string" || !userId) {
    return jsonError("Autenticação necessária.", 401);
  }

  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;

  if (
    sessionError ||
    !accessToken ||
    sessionData.session?.user.id !== userId
  ) {
    return jsonError("Sessão inválida ou expirada.", 401);
  }

  const baseUrl = backendBaseUrl();
  if (!baseUrl) {
    return jsonError(
      "Backend não configurado ou configuração inválida.",
      503,
    );
  }

  const endpoint = new URL("/api/intelligence/chat", baseUrl);

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body,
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
      (error.name === "TimeoutError" || error.name === "AbortError");

    return jsonError(
      timedOut
        ? "A KAEL demorou demais para responder. Tente novamente."
        : "Não foi possível conectar ao backend da KAEL.",
      timedOut ? 504 : 502,
    );
  }
}
