import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: userData, error: userError } =
    await supabase.auth.getUser();
  const user = userData.user;

  if (userError || !user?.id || user.is_anonymous === true) {
    return NextResponse.json(
      { detail: "Autenticação necessária." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? "").trim().slice(0, 100);
  const folderId = params.get("folder_id");
  const organizationId = params.get("organization_id");

  if (folderId && folderId !== "root" && !UUID_PATTERN.test(folderId)) {
    return NextResponse.json(
      { detail: "Identificador da pasta inválido." },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (organizationId && !UUID_PATTERN.test(organizationId)) {
    return NextResponse.json(
      { detail: "Identificador da organização inválido." },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }

  let documentQuery = supabase
    .from("kael_documents")
    .select("id, organization_id, folder_id, title, document_kind, current_version_number, updated_at")
    .order("updated_at", { ascending: false })
    .limit(100);

  if (organizationId) {
    documentQuery = documentQuery.eq("organization_id", organizationId);
  }
  if (folderId === "root") {
    documentQuery = documentQuery.is("folder_id", null);
  } else if (folderId) {
    documentQuery = documentQuery.eq("folder_id", folderId);
  }
  if (query) {
    const escapedQuery = query.replace(/[\\%_]/g, (character) => "\\" + character);
    documentQuery = documentQuery.ilike("title", "%" + escapedQuery + "%");
  }

  const { data: documents, error } = await documentQuery;

  if (error) {
    return NextResponse.json(
      { detail: "Não foi possível carregar seus documentos." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    { documents: documents ?? [] },
    { headers: { "Cache-Control": "no-store" } },
  );
}
