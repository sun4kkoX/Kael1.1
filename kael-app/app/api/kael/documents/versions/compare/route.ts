import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_REPORTED_CHANGES = 200;

type SnapshotColumn = { name?: unknown };
type SnapshotSheet = {
  name?: unknown;
  columns?: SnapshotColumn[];
  rows?: unknown[][];
};
type Snapshot = { title?: unknown; sheets?: SnapshotSheet[] };

type Change = {
  type: "title" | "sheet_added" | "sheet_removed" | "column_added" |
    "column_removed" | "row_added" | "row_removed" | "cell_changed";
  sheet: string;
  row?: number;
  column?: string;
  before?: unknown;
  after?: unknown;
};

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { detail: message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function readSnapshot(value: unknown): Snapshot | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const snapshot = value as Snapshot;
  if (!Array.isArray(snapshot.sheets) || snapshot.sheets.length > 10) {
    return null;
  }
  return snapshot;
}

function safeLabel(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: userData, error: userError } =
    await supabase.auth.getUser();
  const user = userData.user;

  if (userError || !user?.id || user.is_anonymous === true) {
    return jsonError("Autenticação necessária.", 401);
  }

  const params = new URL(request.url).searchParams;
  const documentId = params.get("document_id");
  const leftId = params.get("left");
  const rightId = params.get("right");

  if (
    !documentId || !UUID_PATTERN.test(documentId) ||
    !leftId || !UUID_PATTERN.test(leftId) ||
    !rightId || !UUID_PATTERN.test(rightId) ||
    leftId === rightId
  ) {
    return jsonError("Selecione duas versões diferentes do mesmo documento.", 422);
  }

  const { data: versions, error } = await supabase
    .from("kael_document_versions")
    .select("id, document_id, version_number, title, document_kind, created_at, snapshot")
    .eq("document_id", documentId)
    .in("id", [leftId, rightId]);

  if (error) {
    return jsonError("Não foi possível carregar as versões selecionadas.", 503);
  }
  if (!versions || versions.length !== 2) {
    return jsonError("Uma das versões não existe ou não está acessível.", 404);
  }

  const left = versions.find((version) => version.id === leftId);
  const right = versions.find((version) => version.id === rightId);
  if (!left || !right) {
    return jsonError("As versões selecionadas são inválidas.", 404);
  }
  if (left.document_kind !== "spreadsheet" || right.document_kind !== "spreadsheet") {
    return jsonError("A comparação está disponível apenas para planilhas.", 422);
  }

  const leftSnapshot = readSnapshot(left.snapshot);
  const rightSnapshot = readSnapshot(right.snapshot);
  if (!leftSnapshot || !rightSnapshot) {
    return jsonError("Uma das versões possui um formato não compatível para comparação.", 422);
  }

  const changes: Change[] = [];
  let totalChanges = 0;

  const pushChange = (change: Change) => {
    totalChanges += 1;
    if (changes.length < MAX_REPORTED_CHANGES) {
      changes.push(change);
    }
  };

  if (left.title !== right.title) {
    pushChange({
      type: "title",
      sheet: "Documento",
      before: left.title,
      after: right.title,
    });
  }

  const leftSheets = leftSnapshot.sheets ?? [];
  const rightSheets = rightSnapshot.sheets ?? [];
  const leftMap = new Map(leftSheets.map((sheet, index) => [
    safeLabel(sheet.name, "Planilha " + (index + 1)),
    sheet,
  ]));
  const rightMap = new Map(rightSheets.map((sheet, index) => [
    safeLabel(sheet.name, "Planilha " + (index + 1)),
    sheet,
  ]));

  for (const [name] of leftMap) {
    if (!rightMap.has(name)) {
      pushChange({ type: "sheet_removed", sheet: name });
    }
  }
  for (const [name] of rightMap) {
    if (!leftMap.has(name)) {
      pushChange({ type: "sheet_added", sheet: name });
    }
  }

  for (const [sheetName, leftSheet] of leftMap) {
    const rightSheet = rightMap.get(sheetName);
    if (!rightSheet) continue;

    const leftColumns = (leftSheet.columns ?? []).map((column, index) =>
      safeLabel(column?.name, "Coluna " + (index + 1)),
    );
    const rightColumns = (rightSheet.columns ?? []).map((column, index) =>
      safeLabel(column?.name, "Coluna " + (index + 1)),
    );

    for (const column of leftColumns) {
      if (!rightColumns.includes(column)) {
        pushChange({ type: "column_removed", sheet: sheetName, column });
      }
    }
    for (const column of rightColumns) {
      if (!leftColumns.includes(column)) {
        pushChange({ type: "column_added", sheet: sheetName, column });
      }
    }

    const leftRows = leftSheet.rows ?? [];
    const rightRows = rightSheet.rows ?? [];
    const maxRows = Math.max(leftRows.length, rightRows.length);

    for (let rowIndex = 0; rowIndex < maxRows; rowIndex += 1) {
      const beforeRow = leftRows[rowIndex];
      const afterRow = rightRows[rowIndex];

      if (beforeRow === undefined && afterRow !== undefined) {
        pushChange({
          type: "row_added",
          sheet: sheetName,
          row: rowIndex + 1,
          after: afterRow,
        });
        continue;
      }
      if (afterRow === undefined && beforeRow !== undefined) {
        pushChange({
          type: "row_removed",
          sheet: sheetName,
          row: rowIndex + 1,
          before: beforeRow,
        });
        continue;
      }
      if (!beforeRow || !afterRow) continue;

      const maxColumns = Math.max(leftColumns.length, rightColumns.length);
      for (let columnIndex = 0; columnIndex < maxColumns; columnIndex += 1) {
        const beforeValue = beforeRow[columnIndex] ?? null;
        const afterValue = afterRow[columnIndex] ?? null;
        if (JSON.stringify(beforeValue) !== JSON.stringify(afterValue)) {
          pushChange({
            type: "cell_changed",
            sheet: sheetName,
            row: rowIndex + 1,
            column: rightColumns[columnIndex] ?? leftColumns[columnIndex] ?? "Coluna " + (columnIndex + 1),
            before: beforeValue,
            after: afterValue,
          });
        }
      }
    }
  }

  return NextResponse.json(
    {
      left: {
        id: left.id,
        version_number: left.version_number,
        title: left.title,
        created_at: left.created_at,
      },
      right: {
        id: right.id,
        version_number: right.version_number,
        title: right.title,
        created_at: right.created_at,
      },
      total_changes: totalChanges,
      changes,
      truncated: totalChanges > changes.length,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
