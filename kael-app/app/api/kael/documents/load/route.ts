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

  const documentId = new URL(request.url).searchParams.get("document_id");
  if (!documentId || !UUID_PATTERN.test(documentId)) {
    return NextResponse.json(
      { detail: "Identificador do documento inválido." },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data: document, error: documentError } = await supabase
    .from("kael_documents")
    .select("id, organization_id, title, document_kind, current_version_number")
    .eq("id", documentId)
    .maybeSingle();

  if (documentError) {
    return NextResponse.json(
      { detail: "Não foi possível consultar o documento." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!document) {
    return NextResponse.json(
      { detail: "Documento não encontrado ou sem acesso." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (document.document_kind !== "spreadsheet") {
    return NextResponse.json(
      { detail: "A abertura deste tipo de documento ainda não está disponível." },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data: version, error: versionError } = await supabase
    .from("kael_document_versions")
    .select("id, version_number, snapshot")
    .eq("document_id", documentId)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (versionError) {
    return NextResponse.json(
      { detail: "Não foi possível recuperar a versão mais recente." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!version) {
    return NextResponse.json(
      { detail: "O documento ainda não possui uma versão salva." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    {
      document_id: document.id,
      organization_id: document.organization_id,
      title: document.title,
      version_number: version.version_number,
      snapshot: version.snapshot,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
