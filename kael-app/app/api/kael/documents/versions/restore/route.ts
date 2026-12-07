import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_BODY_BYTES = 8 * 1024;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { detail: message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function hasTrustedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!hasTrustedOrigin(request)) {
    return jsonError("Solicitação não permitida.", 403);
  }

  const supabase = await createClient();
  const { data: userData, error: userError } =
    await supabase.auth.getUser();
  const user = userData.user;

  if (userError || !user?.id || user.is_anonymous === true) {
    return jsonError("Autenticação necessária.", 401);
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.split(";")[0].trim().toLowerCase() !== "application/json") {
    return jsonError("Envie uma solicitação JSON.", 415);
  }

  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) {
      return jsonError("Tamanho da solicitação inválido.", 400);
    }
    const length = Number(declaredLength);
    if (!Number.isSafeInteger(length) || length > MAX_BODY_BYTES) {
      return jsonError("A solicitação ultrapassa o limite permitido.", 413);
    }
  }

  let input: unknown;
  const reader = request.body?.getReader();
  if (!reader) {
    return jsonError("Solicitação JSON inválida.", 400);
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return jsonError("A solicitação ultrapassa o limite permitido.", 413);
      }
      chunks.push(value);
    }
  } catch {
    return jsonError("Solicitação JSON inválida.", 400);
  } finally {
    reader.releaseLock();
  }

  const bodyBytes = new Uint8Array(totalBytes);
  let bodyOffset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, bodyOffset);
    bodyOffset += chunk.byteLength;
  }

  try {
    const body = new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes);
    input = JSON.parse(body);
  } catch {
    return jsonError("Solicitação JSON inválida.", 400);
  }

  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input)
  ) {
    return jsonError("Estrutura da solicitação inválida.", 422);
  }

  const values = input as Record<string, unknown>;
  const documentId = values.document_id;
  const versionId = values.version_id;
  const saveRequestId = values.save_request_id;

  if (
    typeof documentId !== "string" ||
    !UUID_PATTERN.test(documentId) ||
    typeof versionId !== "string" ||
    !UUID_PATTERN.test(versionId) ||
    typeof saveRequestId !== "string" ||
    !UUID_PATTERN.test(saveRequestId)
  ) {
    return jsonError("Identificadores da restauração inválidos.", 422);
  }

  // RLS limits this lookup to a version in an organization where the
  // authenticated user still has active membership.
  const { data: sourceVersion, error: versionError } = await supabase
    .from("kael_document_versions")
    .select("organization_id, document_id, title, document_kind, snapshot")
    .eq("id", versionId)
    .eq("document_id", documentId)
    .maybeSingle();

  if (versionError) {
    return jsonError("Não foi possível consultar a versão selecionada.", 503);
  }
  if (!sourceVersion) {
    return jsonError("A versão não existe ou não está acessível.", 404);
  }
  if (sourceVersion.document_kind !== "spreadsheet") {
    return jsonError("A restauração deste tipo de documento ainda não está disponível.", 422);
  }

  const backendBaseUrl =
    process.env.KAEL_BACKEND_URL ||
    (process.env.NODE_ENV === "development" ? "http://127.0.0.1:8000" : "");

  if (!backendBaseUrl) {
    return jsonError("Backend não configurado.", 503);
  }

  let endpoint: URL;
  try {
    endpoint = new URL("/api/documents/save-version", backendBaseUrl);
  } catch {
    return jsonError("Configuração do backend inválida.", 503);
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
    return jsonError("O backend precisa utilizar HTTPS.", 503);
  }

  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (sessionError || !accessToken || sessionData.session?.user.id !== user.id) {
    return jsonError("Sessão inválida ou expirada.", 401);
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        organization_id: sourceVersion.organization_id,
        document_id: sourceVersion.document_id,
        save_request_id: saveRequestId,
        title: sourceVersion.title,
        document_kind: sourceVersion.document_kind,
        snapshot: sourceVersion.snapshot,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });

    const resultText = await response.text();
    if (!response.ok) {
      return new NextResponse(resultText, {
        status: response.status,
        headers: {
          "Content-Type": response.headers.get("content-type") || "application/json",
          "Cache-Control": "no-store",
        },
      });
    }

    const saved = JSON.parse(resultText) as {
      document_id: string;
      version_id: string;
      version_number: number;
    };

    return NextResponse.json(
      {
        ...saved,
        restored_from_version_id: versionId,
        title: sourceVersion.title,
        snapshot: sourceVersion.snapshot,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return jsonError(
      timedOut
        ? "A restauração demorou demais para responder."
        : "Não foi possível conectar ao backend da KAEL.",
      timedOut ? 504 : 502,
    );
  }
}
