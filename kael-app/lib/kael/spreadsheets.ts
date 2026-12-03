import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = [".xlsx", ".csv"];

type Action = "import" | "analyze";

export async function forwardSpreadsheetUpload(
  request: Request,
  action: Action,
) {
  let incoming: FormData;

  try {
    incoming = await request.formData();
  } catch {
    return NextResponse.json(
      { detail: "Não foi possível receber o arquivo." },
      { status: 400 },
    );
  }

  const file = incoming.get("file");

  if (!(file instanceof File)) {
    return NextResponse.json(
      { detail: "Selecione um arquivo Excel ou CSV." },
      { status: 400 },
    );
  }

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

  if (!ALLOWED_EXTENSIONS.some((extension) => filename.endsWith(extension))) {
    return NextResponse.json(
      { detail: "Formato inválido. Envie XLSX ou CSV." },
      { status: 400 },
    );
  }

  const supabase = await createClient();

  const { data: claimsData, error: claimsError } =
    await supabase.auth.getClaims();

  if (claimsError || typeof claimsData?.claims?.sub !== "string") {
    return NextResponse.json(
      { detail: "Autenticação necessária." },
      { status: 401 },
    );
  }

  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();

  const accessToken = sessionData.session?.access_token;

  if (sessionError || !accessToken) {
    return NextResponse.json(
      { detail: "Sessão inválida ou expirada." },
      { status: 401 },
    );
  }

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

    if (!["http:", "https:"].includes(endpoint.protocol)) {
      throw new Error("Protocolo de backend inválido.");
    }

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
      (error.name === "TimeoutError" || error.name === "AbortError");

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
