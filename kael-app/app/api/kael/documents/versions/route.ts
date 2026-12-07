import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_BODY_BYTES = 5 * 1024 * 1024 + 64 * 1024;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function hasTrustedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function readBoundedBody(request: Request): Promise<Uint8Array | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;

  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { detail: message },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: userData, error: userError } =
    await supabase.auth.getUser();
  const user = userData.user;

  if (userError || !user?.id || user.is_anonymous === true) {
    return jsonError("Autenticação necessária.", 401);
  }

  const documentId = new URL(request.url).searchParams.get("document_id");
  if (!documentId || !UUID_PATTERN.test(documentId)) {
    return jsonError("Identificador do documento inválido.", 422);
  }

  const { data: versions, error } = await supabase
    .from("kael_document_versions")
    .select("id, version_number, title, document_kind, created_at, created_by")
    .eq("document_id", documentId)
    .order("version_number", { ascending: false })
    .limit(50);

  if (error) {
    return jsonError("Não foi possível carregar o histórico do documento.", 503);
  }

  return NextResponse.json(
    { versions: versions ?? [] },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!hasTrustedOrigin(request)) {
    return jsonError("Solicitação não permitida.", 403);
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
  const session = sessionData.session;
  const accessToken = session?.access_token;

  if (
    sessionError ||
    !session ||
    !accessToken ||
    session.user.id !== userId
  ) {
    return jsonError("Sessão inválida ou expirada.", 401);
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

  const bytes = await readBoundedBody(request);
  if (!bytes) {
    return jsonError("A solicitação ultrapassa o limite permitido.", 413);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return jsonError("Solicitação JSON inválida.", 400);
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed)
  ) {
    return jsonError("Estrutura da solicitação inválida.", 422);
  }

  const input = parsed as Record<string, unknown>;
  const organizationId = input.organization_id;
  const documentId = input.document_id;
  const saveRequestId = input.save_request_id;
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const snapshot = input.snapshot;

  if (
    typeof organizationId !== "string" ||
    !UUID_PATTERN.test(organizationId) ||
    typeof documentId !== "string" ||
    !UUID_PATTERN.test(documentId) ||
    typeof saveRequestId !== "string" ||
    !UUID_PATTERN.test(saveRequestId) ||
    !title ||
    Array.from(title).length > 120 ||
    input.document_kind !== "spreadsheet" ||
    typeof snapshot !== "object" ||
    snapshot === null ||
    Array.isArray(snapshot)
  ) {
    return jsonError("Dados da versão inválidos.", 422);
  }

  const snapshotBytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
  if (snapshotBytes > 5_000_000) {
    return jsonError("O documento ultrapassa o limite de 5 MB.", 413);
  }

  const { data: membership, error: membershipError } = await supabase
    .from("organization_memberships")
    .select("organization_id")
    .eq("user_id", userId)
    .eq("organization_id", organizationId)
    .eq("status", "active")
    .maybeSingle();

  if (membershipError) {
    return jsonError("Não foi possível verificar o acesso à organização.", 503);
  }
  if (!membership) {
    return jsonError("Você não possui acesso ativo a esta organização.", 403);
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

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        organization_id: organizationId,
        document_id: documentId,
        save_request_id: saveRequestId,
        title,
        document_kind: "spreadsheet",
        snapshot,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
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
        ? "O salvamento demorou demais para responder."
        : "Não foi possível conectar ao backend da KAEL.",
      timedOut ? 504 : 502,
    );
  }
}
