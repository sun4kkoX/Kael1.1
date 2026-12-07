import "server-only";

import { createClient as createSupabaseAdminClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_BODY_BYTES = 4 * 1024;

type OrganizationInput = {
  name?: unknown;
  slug?: unknown;
};

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
      Pragma: "no-cache",
    },
  });
}

function hasTrustedOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function readBoundedJson(
  request: NextRequest,
): Promise<OrganizationInput | null> {
  const contentType = request.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") return null;

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) return null;
    const size = Number(contentLength);
    if (!Number.isSafeInteger(size) || size > MAX_BODY_BYTES) return null;
  }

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

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const parsed: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );

    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return null;
    }

    return parsed as OrganizationInput;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) {
    return jsonResponse({ detail: "Solicitação não permitida." }, 403);
  }

  const supabase = await createClient();
  const { data: userData, error: userError } =
    await supabase.auth.getUser();
  const user = userData.user;

  if (userError || !user?.id || user.is_anonymous === true) {
    return jsonResponse(
      { detail: "Autenticação necessária." },
      401,
    );
  }

  const body = await readBoundedJson(request);
  if (!body) {
    return jsonResponse(
      { detail: "Envie uma solicitação JSON válida de até 4 KB." },
      400,
    );
  }

  const name =
    typeof body.name === "string" ? body.name.trim() : "";
  const slug =
    typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";

  if (
    name.length < 2 ||
    Array.from(name).length > 120 ||
    slug.length < 3 ||
    slug.length > 63 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
  ) {
    return jsonResponse(
      { detail: "Nome ou identificador da organização inválido." },
      422,
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseSecretKey =
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseSecretKey) {
    return jsonResponse(
      { detail: "Criação de organizações temporariamente indisponível." },
      503,
    );
  }

  const admin = createSupabaseAdminClient(
    supabaseUrl,
    supabaseSecretKey,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    },
  );

  // The account ID comes only from the Auth-verified cookie session.
  // It is never accepted from the request body.
  const { data: organizationId, error: creationError } = await admin.rpc(
    "create_kael_organization_for_account",
    {
      p_account_id: user.id,
      p_name: name,
      p_slug: slug,
    },
  );

  if (creationError) {
    if (creationError.message.includes("KAEL_ACTIVE_PLAN_REQUIRED")) {
      return jsonResponse(
        { code: "ACTIVE_PLAN_REQUIRED", detail: "É necessário ter um plano ativo para criar uma organização." },
        402,
      );
    }

    if (creationError.message.includes("KAEL_ORGANIZATION_QUOTA_REACHED")) {
      return jsonResponse(
        { code: "ORGANIZATION_LIMIT_REACHED", detail: "O limite de organizações do seu plano foi atingido." },
        402,
      );
    }

    if (
      creationError.code === "23505" ||
      creationError.message.includes("KAEL_ORGANIZATION_SLUG_IN_USE")
    ) {
      return jsonResponse(
        { code: "ORGANIZATION_SLUG_IN_USE", detail: "Esse identificador já está em uso." },
        409,
      );
    }

    if (creationError.code === "22023") {
      return jsonResponse(
        { detail: "Nome ou identificador da organização inválido." },
        422,
      );
    }

    console.error("KAEL organization creation failed.", {
      code: creationError.code,
    });
    return jsonResponse(
      { detail: "Não foi possível criar a organização." },
      503,
    );
  }

  if (typeof organizationId !== "string") {
    return jsonResponse(
      { detail: "Não foi possível confirmar a criação da organização." },
      503,
    );
  }

  return jsonResponse(
    { ok: true, organization_id: organizationId },
    201,
  );
}
