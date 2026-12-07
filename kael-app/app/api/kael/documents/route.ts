import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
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

  const { data: documents, error } = await supabase
    .from("kael_documents")
    .select("id, organization_id, title, document_kind, current_version_number, updated_at")
    .order("updated_at", { ascending: false })
    .limit(25);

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
