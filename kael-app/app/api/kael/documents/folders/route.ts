import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_BODY_BYTES = 16 * 1024;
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

async function getBackendEndpoint(): Promise<URL | null> {
  const base =
    process.env.KAEL_BACKEND_URL ||
    (process.env.NODE_ENV === "development" ? "http://127.0.0.1:8000" : "");
  if (!base) return null;

  try {
    const endpoint = new URL("/api/documents/folders", base);
    const localDevelopment =
      process.env.NODE_ENV === "development" &&
      endpoint.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);

    if (
      endpoint.username ||
      endpoint.password ||
      (endpoint.protocol !== "https:" && !localDevelopment)
    ) {
      return null;
    }
    return endpoint;
  } catch {
    return null;
  }
}

export async function GET() {
  const supabase = await createClient();
  const { data: userData, error: userError } =
    await supabase.auth.getUser();
  const user = userData.user;

  if (userError || !user?.id || user.is_anonymous === true) {
    return jsonError("Autenticação necessária.", 401);
  }

  const { data: memberships, error: membershipError } = await supabase
    .from("organization_memberships")
    .select("organization_id")
    .eq("user_id", user.id)
    .eq("status", "active")
    .limit(100);

  if (membershipError) {
    return jsonError("Não foi possível carregar suas organizações.", 503);
  }

  const organizationIds = (memberships ?? []).map((item) => item.organization_id);
  const { data: folderData, error: folderError } = await supabase
    .from("kael_document_folders")
    .select("id, organization_id, name, created_at, updated_at")
    .order("name", { ascending: true })
    .limit(100);

  if (folderError) {
    return jsonError("Não foi possível carregar as pastas.", 503);
  }

  const organizationResult = organizationIds.length
    ? await supabase.from("organizations").select("id, name").in("id", organizationIds)
    : { data: [], error: null };

  if (organizationResult.error) {
    return jsonError("Não foi possível carregar suas organizações.", 503);
  }

  return NextResponse.json(
    {
      folders: folderResult.data ?? [],
      organizations: organizationResult.data ?? [],
    },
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
    session.user.id !== userId ||
    session.user.is_anonymous === true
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

  const reader = request.body?.getReader();
  if (!reader) return jsonError("Solicitação JSON inválida.", 400);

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
        return jsonError("A solicitação ultrapassa o limite permitido.", 413);
      }
      chunks.push(value);
    }
  } catch {
    return jsonError("Solicitação JSON inválida.", 400);
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return jsonError("Solicitação JSON inválida.", 400);
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return jsonError("Estrutura da solicitação inválida.", 422);
  }

  const input = parsed as Record<string, unknown>;
  const action = input.action;
  const organizationId = input.organization_id;
  const folderId = input.folder_id;
  const documentId = input.document_id;
  const name = typeof input.name === "string" ? input.name.trim() : undefined;

  if (
    !["create", "rename", "delete", "move"].includes(String(action)) ||
    typeof organizationId !== "string" ||
    !UUID_PATTERN.test(organizationId)
  ) {
    return jsonError("Dados da operação de pasta inválidos.", 422);
  }
  if (
    folderId !== undefined &&
    folderId !== null &&
    (typeof folderId !== "string" || !UUID_PATTERN.test(folderId))
  ) {
    return jsonError("Identificador da pasta inválido.", 422);
  }
  if (
    documentId !== undefined &&
    (typeof documentId !== "string" || !UUID_PATTERN.test(documentId))
  ) {
    return jsonError("Identificador do documento inválido.", 422);
  }
  if (
    (action === "rename" || action === "delete") &&
    typeof folderId !== "string"
  ) {
    return jsonError("Informe a pasta.", 422);
  }
  if (action === "move" && typeof documentId !== "string") {
    return jsonError("Informe o documento.", 422);
  }
  if (
    (action === "create" || action === "rename") &&
    (!name || Array.from(name).length > 64 || name.includes("/") || name.includes("\\"))
  ) {
    return jsonError("O nome da pasta deve ter entre 1 e 64 caracteres e não conter barras.", 422);
  }

  const { data: membership, error: membershipError } = await supabase
    .from("organization_memberships")
    .select("organization_id")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();

  if (membershipError) {
    return jsonError("Não foi possível validar sua organização.", 503);
  }
  if (!membership) {
    return jsonError("Você não possui acesso ativo a esta organização.", 403);
  }

  const endpoint = await getBackendEndpoint();
  if (!endpoint) {
    return jsonError("Backend não configurado ou sem HTTPS.", 503);
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        action,
        organization_id: organizationId,
        folder_id: folderId ?? null,
        document_id: documentId ?? null,
        name,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });

    const result = await response.text();
    return new NextResponse(result, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("content-type") || "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return jsonError(
      timedOut
        ? "A operação da pasta demorou demais para responder."
        : "Não foi possível conectar ao backend da KAEL.",
      timedOut ? 504 : 502,
    );
  }
}
