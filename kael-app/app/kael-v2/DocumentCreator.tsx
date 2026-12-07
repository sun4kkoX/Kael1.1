"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  FileSpreadsheet,
  FileText,
  Presentation,
  Plus,
  Trash2,
  CheckCircle2,
  Download,
  Sparkles,
} from "lucide-react";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import pptxgen from "pptxgenjs";
import "./document-creator.css";

const PENDING_PLAN_REQUEST_KEY = "kael:pending-spreadsheet-plan:v1";
const REQUEST_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type PendingPlanRequest = {
  instructionFingerprint: string;
  requestId: string;
};

async function fingerprintPlanInstruction(instruction: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(instruction),
  );

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function readPendingPlanRequestId(instructionFingerprint: string): string | null {
  try {
    const raw = sessionStorage.getItem(PENDING_PLAN_REQUEST_KEY);
    if (!raw) return null;

    const pending = JSON.parse(raw) as Partial<PendingPlanRequest>;
    if (
      pending.instructionFingerprint !== instructionFingerprint ||
      typeof pending.requestId !== "string" ||
      !REQUEST_ID_PATTERN.test(pending.requestId)
    ) {
      return null;
    }

    return pending.requestId;
  } catch {
    return null;
  }
}

function savePendingPlanRequest(instructionFingerprint: string, requestId: string) {
  try {
    sessionStorage.setItem(
      PENDING_PLAN_REQUEST_KEY,
      JSON.stringify({ instructionFingerprint, requestId } satisfies PendingPlanRequest),
    );
  } catch {
    // The in-memory ref still protects retries in this component instance.
  }
}

function clearPendingPlanRequest(requestId: string) {
  try {
    const raw = sessionStorage.getItem(PENDING_PLAN_REQUEST_KEY);
    if (!raw) return;

    const pending = JSON.parse(raw) as Partial<PendingPlanRequest>;
    if (pending.requestId === requestId) {
      sessionStorage.removeItem(PENDING_PLAN_REQUEST_KEY);
    }
  } catch {
    // A corrupt or unavailable session entry must not interrupt UI recovery.
  }
}

type ColumnDataType = "text" | "number" | "date" | "currency" | "percentage" | "formula";

type Sheet = {
  id: string;
  name: string;
  columns: string[];
  columnTypes: ColumnDataType[];
  rows: string[][];
};

type VersionSummary = {
  id: string;
  version_number: number;
  title: string;
  created_at: string;
};

type SavedDocument = {
  id: string;
  organization_id: string;
  folder_id: string | null;
  title: string;
  current_version_number: number;
  updated_at: string;
};

type SavedFolder = {
  id: string;
  organization_id: string;
  name: string;
  updated_at: string;
};

type OrganizationOption = {
  id: string;
  name: string;
};

type ComparisonChange = {
  type: string;
  sheet: string;
  row?: number;
  column?: string;
  before?: unknown;
  after?: unknown;
};

type ComparisonResult = {
  left: { id: string; version_number: number; title: string };
  right: { id: string; version_number: number; title: string };
  total_changes: number;
  changes: ComparisonChange[];
  truncated: boolean;
};

function makeSheet(name = "Planilha 1"): Sheet {
  return {
    id: `sheet-${Date.now()}-${Math.random()}`,
    name,
    columns: ["Empresa"],
    columnTypes: ["text"],
    rows: [[""]],
  };
}

function safeFileName(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9-_]+/g, "-")
    .replace(/^-|-$/g, "") || "documento-kael";
}

export default function DocumentCreator() {
  const [prompt, setPrompt] = useState("");
  const [title, setTitle] = useState("Nova planilha");
  const [sheets, setSheets] = useState<Sheet[]>([makeSheet()]);
  const [activeId, setActiveId] = useState(sheets[0].id);
  const [notice, setNotice] = useState(
    "Descreva o documento que deseja montar.",
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [versionNumber, setVersionNumber] = useState<number | null>(null);
  const [versions, setVersions] = useState<VersionSummary[]>([]);
  const [savedDocuments, setSavedDocuments] = useState<SavedDocument[]>([]);
  const [folders, setFolders] = useState<SavedFolder[]>([]);
  const [organizations, setOrganizations] = useState<OrganizationOption[]>([]);
  const [selectedOrganizationId, setSelectedOrganizationId] = useState("");
  const [newFolderName, setNewFolderName] = useState("");
  const [folderSearch, setFolderSearch] = useState("");
  const [documentSearch, setDocumentSearch] = useState("");
  const [documentFolderFilter, setDocumentFolderFilter] = useState("all");
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renamingFolderName, setRenamingFolderName] = useState("");
  const [movingDocumentId, setMovingDocumentId] = useState<string | null>(null);
  const [comparisonLeftId, setComparisonLeftId] = useState("");
  const [comparisonRightId, setComparisonRightId] = useState("");
  const [comparison, setComparison] = useState<ComparisonResult | null>(null);
  const [isComparing, setIsComparing] = useState(false);
  const [openingDocumentId, setOpeningDocumentId] = useState<string | null>(null);
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null);
  const isGeneratingRef = useRef(false);
  const requestIdRef = useRef<string | null>(null);

  const activeSheet = sheets.find((sheet) => sheet.id === activeId) ?? sheets[0];

  const blankCells = useMemo(
    () => sheets.reduce(
      (total, sheet) =>
        total + sheet.rows.reduce(
          (count, row) =>
            count + row.filter((cell) => !cell.trim()).length,
          0,
        ),
      0,
    ),
    [sheets],
  );

  function updateActive(updater: (sheet: Sheet) => Sheet) {
    setSheets((current) =>
      current.map((sheet) =>
        sheet.id === activeId ? updater(sheet) : sheet,
      ),
    );
  }

  async function refreshDocuments(
    query = documentSearch,
    folderId = documentFolderFilter,
  ) {
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (folderId !== "all") params.set("folder_id", folderId);
      const queryString = params.toString();
      const suffix = queryString ? "?" + queryString : "";
      const response = await fetch("/api/kael/documents" + suffix, { cache: "no-store" });
      const result = await response.json() as { documents?: SavedDocument[] };
      if (response.ok && Array.isArray(result.documents)) {
        setSavedDocuments(result.documents);
      }
    } catch {
      // Document listing is secondary to the current editor session.
    }
  }

  async function refreshFolders() {
    try {
      const response = await fetch("/api/kael/documents/folders", { cache: "no-store" });
      const result = await response.json() as {
        folders?: SavedFolder[];
        organizations?: OrganizationOption[];
      };
      if (response.ok) {
        const nextFolders = Array.isArray(result.folders) ? result.folders : [];
        const nextOrganizations = Array.isArray(result.organizations) ? result.organizations : [];
        setFolders(nextFolders);
        setOrganizations(nextOrganizations);
        setSelectedOrganizationId((current) =>
          current && nextOrganizations.some((organization) => organization.id === current)
            ? current
            : nextOrganizations[0]?.id ?? "",
        );
      }
    } catch {
      // The document editor remains available if folder metadata cannot load.
    }
  }

  async function runFolderAction(
    action: "create" | "rename" | "delete" | "move",
    organizationIdForAction: string,
    options: { folderId?: string | null; documentId?: string; name?: string } = {},
  ): Promise<boolean> {
    try {
      const response = await fetch("/api/kael/documents/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          organization_id: organizationIdForAction,
          folder_id: options.folderId ?? null,
          document_id: options.documentId,
          name: options.name,
        }),
      });
      const result = await response.json() as {
        detail?: string | { message?: string };
      };
      if (!response.ok) {
        const detail = typeof result.detail === "string"
          ? result.detail
          : result.detail?.message || "Não foi possível concluir a operação.";
        throw new Error(detail);
      }

      await Promise.all([refreshFolders(), refreshDocuments()]);
      return true;
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Não foi possível concluir a operação da pasta.",
      );
      return false;
    }
  }

  async function createFolder() {
    if (!selectedOrganizationId) {
      setNotice("Selecione uma organização antes de criar uma pasta.");
      return;
    }
    const name = newFolderName.trim();
    if (!name) {
      setNotice("Digite um nome para a pasta.");
      return;
    }
    const success = await runFolderAction("create", selectedOrganizationId, { name });
    if (success) {
      setNewFolderName("");
      setNotice("Pasta criada para a organização selecionada.");
    }
  }

  async function renameFolder(folder: SavedFolder) {
    const name = renamingFolderName.trim();
    if (!name) {
      setNotice("Digite o novo nome da pasta.");
      return;
    }
    const success = await runFolderAction("rename", folder.organization_id, {
      folderId: folder.id,
      name,
    });
    if (success) {
      setRenamingFolderId(null);
      setRenamingFolderName("");
      setNotice("Pasta renomeada.");
    }
  }

  async function deleteFolder(folder: SavedFolder) {
    const confirmed = window.confirm(
      "Excluir a pasta " + folder.name + "? Os documentos voltarão para Sem pasta; nenhuma versão será apagada.",
    );
    if (!confirmed) return;
    const success = await runFolderAction("delete", folder.organization_id, {
      folderId: folder.id,
    });
    if (success) {
      if (documentFolderFilter === folder.id) {
        setDocumentFolderFilter("all");
      }
      setNotice("Pasta excluída. Os documentos e seus históricos foram preservados.");
      await refreshDocuments(documentSearch, documentFolderFilter === folder.id ? "all" : documentFolderFilter);
    }
  }

  async function moveDocument(document: SavedDocument, targetFolderId: string) {
    setMovingDocumentId(document.id);
    const success = await runFolderAction("move", document.organization_id, {
      documentId: document.id,
      folderId: targetFolderId === "root" ? null : targetFolderId,
    });
    if (success) {
      setNotice(
        targetFolderId === "root"
          ? "Documento movido para Sem pasta."
          : "Documento movido para a pasta selecionada.",
      );
    }
    setMovingDocumentId(null);
  }

  async function compareVersions() {
    if (!documentId || !comparisonLeftId || !comparisonRightId ||
        comparisonLeftId === comparisonRightId) {
      setNotice("Escolha duas versões diferentes para comparar.");
      return;
    }
    setIsComparing(true);
    setComparison(null);
    try {
      const params = new URLSearchParams({
        document_id: documentId,
        left: comparisonLeftId,
        right: comparisonRightId,
      });
      const response = await fetch(
        "/api/kael/documents/versions/compare?" + params.toString(),
        { cache: "no-store" },
      );
      const result = await response.json() as ComparisonResult & {
        detail?: string | { message?: string };
      };
      if (!response.ok) {
        const detail = typeof result.detail === "string"
          ? result.detail
          : result.detail?.message || "Não foi possível comparar as versões.";
        throw new Error(detail);
      }
      setComparison(result);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Não foi possível comparar as versões.",
      );
    } finally {
      setIsComparing(false);
    }
  }

  async function openSavedDocument(targetDocumentId: string) {
    if (openingDocumentId) return;

    setOpeningDocumentId(targetDocumentId);
    try {
      const response = await fetch(
        "/api/kael/documents/load?document_id=" + encodeURIComponent(targetDocumentId),
        { cache: "no-store" },
      );
      const result = await response.json() as {
        detail?: string | { message?: string };
        document_id?: string;
        organization_id?: string;
        title?: string;
        version_number?: number;
        snapshot?: {
          title?: string;
          sheets?: Array<{
            name: string;
            columns: Array<{ name: string; data_type?: ColumnDataType }>;
            rows: Array<Array<string | null>>;
          }>;
        };
      };

      if (
        !response.ok ||
        !result.document_id ||
        !result.organization_id ||
        typeof result.version_number !== "number" ||
        !result.snapshot ||
        !Array.isArray(result.snapshot.sheets) ||
        !result.snapshot.sheets.length
      ) {
        const detail = typeof result.detail === "string"
          ? result.detail
          : result.detail?.message || "Erro HTTP " + response.status;
        throw new Error(detail);
      }

      const loadedSheets: Sheet[] = result.snapshot.sheets.map((sheet, index) => {
        const columns = sheet.columns.map((column) => column.name.trim());
        if (
          !columns.length ||
          columns.length > 100 ||
          columns.some((column) => !column) ||
          !Array.isArray(sheet.rows) ||
          sheet.rows.length > 5000 ||
          sheet.rows.some((row) => !Array.isArray(row) || row.length !== columns.length)
        ) {
          throw new Error("O documento salvo contém uma estrutura inválida.");
        }

        return {
          ...makeSheet(sheet.name || "Planilha " + (index + 1)),
          columns,
          columnTypes: sheet.columns.map((column) => column.data_type ?? "text"),
          rows: sheet.rows.map((row) =>
            row.map((value) => value == null ? "" : String(value))
          ),
        };
      });

      setOrganizationId(result.organization_id);
      setSelectedOrganizationId(result.organization_id);
      setDocumentId(result.document_id);
      setVersionNumber(result.version_number);
      setTitle(result.snapshot.title || result.title || "Documento KAEL");
      setSheets(loadedSheets);
      setActiveId(loadedSheets[0].id);
      await refreshHistory(result.document_id);
      setNotice("Documento aberto na versão " + result.version_number + ".");
    } catch (error) {
      setNotice(
        "Não foi possível abrir o documento: " +
        (error instanceof Error ? error.message : "Erro desconhecido."),
      );
    } finally {
      setOpeningDocumentId(null);
    }
  }

  async function refreshHistory(targetDocumentId: string) {
    try {
      const response = await fetch(
        `/api/kael/documents/versions?document_id=${encodeURIComponent(targetDocumentId)}`,
        { cache: "no-store" },
      );
      const result = await response.json() as { versions?: VersionSummary[] };
      if (response.ok && Array.isArray(result.versions)) {
        const nextVersions = result.versions;
        setVersions(nextVersions);
        setComparisonLeftId((current) =>
          current && nextVersions.some((version) => version.id === current)
            ? current
            : nextVersions[1]?.id ?? "",
        );
        setComparisonRightId((current) =>
          current && nextVersions.some((version) => version.id === current)
            ? current
            : nextVersions[0]?.id ?? "",
        );
        setComparison(null);
      }
    } catch {
      // Saving a version remains successful even if the history refresh fails.
    }
  }

  async function generatePreview() {
  const instruction = prompt.trim();

  if (isGeneratingRef.current) return;

  if (!instruction) {
    setNotice("Escreva uma instrução antes de gerar a prévia.");
    return;
  }

  isGeneratingRef.current = true;
  setIsGenerating(true);
  setNotice("A KAEL está interpretando seu pedido com inteligência artificial...");

  try {
    const instructionFingerprint =
      await fingerprintPlanInstruction(instruction);
    const requestId =
      requestIdRef.current ??
      readPendingPlanRequestId(instructionFingerprint) ??
      crypto.randomUUID();
    requestIdRef.current = requestId;
    savePendingPlanRequest(instructionFingerprint, requestId);

    const response = await fetch("/api/kael/spreadsheets/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instruction, request_id: requestId }),
    });

    const data = await response.json() as {
      detail?: string | {
        code?: string;
        message?: string;
        reservation_refunded?: boolean;
      };
      status?: string;
      title?: string;
      organization_id?: string;
      document_id?: string;
      version_number?: number;
      sheets?: Array<{
        name: string;
        columns: Array<{ name: string; data_type?: ColumnDataType }>;
        rows: Array<Array<string | null>>;
      }>;
      questions?: string[];
      notes?: string[];
    };

    if (!response.ok) {
      if (
        typeof data.detail === "object" &&
        data.detail?.reservation_refunded === true
      ) {
        // A confirmed refund released the previous reservation. A deliberate
        // user retry is a new operation and may receive one fresh reservation.
        requestIdRef.current = null;
        clearPendingPlanRequest(requestId);
      }

      const detail = typeof data.detail === "string"
        ? data.detail
        : data.detail?.message || data.detail?.code || `Erro HTTP ${response.status}`;
      throw new Error(detail);
    }

    // A successful clarification is also a completed logical operation.
    // The next user message receives a new request ID.
    if (data.status === "needs_clarification") {
      requestIdRef.current = null;
      clearPendingPlanRequest(requestId);
      const questions = (data.questions || []).filter(Boolean);
      setNotice(
        questions.length
          ? `Preciso esclarecer: ${questions.join(" ")}`
          : "A KAEL precisa de mais informações antes de criar a planilha."
      );
      return;
    }

    if (data.status !== "ready" || !data.sheets?.length) {
      throw new Error("A IA não retornou uma estrutura válida.");
    }

    if (data.sheets.length > 10) {
      throw new Error("A resposta excede o limite de 10 abas.");
    }

    const newSheets: Sheet[] = data.sheets.map((sheet, index) => {
      const columns = sheet.columns.map((column) => column.name.trim());

      if (
        !columns.length ||
        columns.length > 100 ||
        columns.some((column) => !column) ||
        new Set(columns.map((column) => column.toLocaleLowerCase("pt-BR"))).size !== columns.length
      ) {
        throw new Error("Uma aba retornou cabeçalhos inválidos ou repetidos.");
      }

      if (
        !Array.isArray(sheet.rows) ||
        sheet.rows.length > 5000 ||
        sheet.rows.some((row) => !Array.isArray(row) || row.length !== columns.length)
      ) {
        throw new Error("A estrutura das linhas não corresponde às colunas.");
      }

      const rows = sheet.rows.map((row) =>
        row.map((value) => value == null ? "" : String(value))
      );

      return {
        ...makeSheet(sheet.name || `Planilha ${index + 1}`),
        columns,
        columnTypes: sheet.columns.map((column) => column.data_type ?? "text"),
        rows,
      };
    });

    if (
      !data.organization_id ||
      !data.document_id ||
      typeof data.version_number !== "number"
    ) {
      throw new Error("A KAEL gerou a estrutura, mas não confirmou o salvamento da primeira versão.");
    }

    requestIdRef.current = null;
    clearPendingPlanRequest(requestId);
    setOrganizationId(data.organization_id);
    setSelectedOrganizationId(data.organization_id);
    setDocumentId(data.document_id);
    setVersionNumber(data.version_number);
    void refreshHistory(data.document_id);
    void refreshDocuments();
    setSheets(newSheets);
    setActiveId(newSheets[0].id);
    setTitle(data.title || "Documento KAEL");

    const notes = (data.notes || []).filter(Boolean);
    setNotice(
      `Rascunho criado pela IA com ${newSheets.length} aba(s). Revise os dados antes de exportar.` +
      (notes.length ? ` Observações: ${notes.join(" ")}` : "")
    );
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : "Erro desconhecido.";

    setNotice(`Não foi possível gerar a planilha: ${message}`);
  } finally {
    isGeneratingRef.current = false;
    setIsGenerating(false);
  }
}

  async function saveVersion() {
    if (!organizationId || !documentId) {
      setNotice("Gere e salve a primeira versão com a KAEL antes de criar o histórico.");
      return;
    }

    if (isSaving) return;

    const hasEmptyHeader = sheets.some((sheet) =>
      sheet.columns.some((column) => !column.trim()),
    );
    if (hasEmptyHeader) {
      setNotice("Existem colunas sem título. Revise os cabeçalhos antes de salvar.");
      return;
    }

    setIsSaving(true);
    setNotice("Salvando uma nova versão segura na KAEL...");

    try {
      const response = await fetch("/api/kael/documents/versions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization_id: organizationId,
          document_id: documentId,
          save_request_id: crypto.randomUUID(),
          title: title.trim(),
          document_kind: "spreadsheet",
          snapshot: {
            schema_version: 1,
            title: title.trim(),
            sheets: sheets.map((sheet) => ({
              name: sheet.name,
              columns: sheet.columns.map((name, index) => ({
                name,
                data_type: sheet.columnTypes[index] ?? "text",
              })),
              rows: sheet.rows,
            })),
          },
        }),
      });

      const result = await response.json() as {
        detail?: string | { message?: string };
        version_number?: number;
      };

      if (!response.ok || typeof result.version_number !== "number") {
        const detail = typeof result.detail === "string"
          ? result.detail
          : result.detail?.message || `Erro HTTP ${response.status}`;
        throw new Error(detail);
      }

      setVersionNumber(result.version_number);
      await refreshHistory(documentId);
      await refreshDocuments();
      setNotice(`Versão ${result.version_number} salva. A versão anterior foi preservada no histórico.`);
    } catch (error) {
      setNotice(
        `Não foi possível salvar a nova versão: ${error instanceof Error ? error.message : "Erro desconhecido."}`,
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function restoreVersion(versionId: string) {
    if (!documentId || restoringVersionId) return;

    setRestoringVersionId(versionId);
    setNotice("Recuperando a versão selecionada como uma nova versão...");

    try {
      const response = await fetch("/api/kael/documents/versions/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          document_id: documentId,
          version_id: versionId,
          save_request_id: crypto.randomUUID(),
        }),
      });

      const result = await response.json() as {
        detail?: string | { message?: string };
        version_number?: number;
        snapshot?: {
          title?: string;
          sheets?: Array<{
            name: string;
            columns: Array<{ name: string; data_type?: ColumnDataType }>;
            rows: Array<Array<string | null>>;
          }>;
        };
      };

      if (
        !response.ok ||
        typeof result.version_number !== "number" ||
        !result.snapshot ||
        !Array.isArray(result.snapshot.sheets) ||
        result.snapshot.sheets.length === 0
      ) {
        const detail = typeof result.detail === "string"
          ? result.detail
          : result.detail?.message || `Erro HTTP ${response.status}`;
        throw new Error(detail);
      }

      const restoredSheets: Sheet[] = result.snapshot.sheets.map((sheet, index) => {
        const columns = sheet.columns.map((column) => column.name.trim());
        if (
          !columns.length ||
          columns.length > 100 ||
          columns.some((column) => !column) ||
          !Array.isArray(sheet.rows) ||
          sheet.rows.length > 5000 ||
          sheet.rows.some((row) => !Array.isArray(row) || row.length !== columns.length)
        ) {
          throw new Error("A versão arquivada contém uma estrutura inválida.");
        }

        return {
          ...makeSheet(sheet.name || `Planilha ${index + 1}`),
          columns,
          columnTypes: sheet.columns.map((column) => column.data_type ?? "text"),
          rows: sheet.rows.map((row) =>
            row.map((value) => value == null ? "" : String(value))
          ),
        };
      });

      setSheets(restoredSheets);
      setActiveId(restoredSheets[0].id);
      setTitle(result.snapshot.title || "Documento KAEL");
      setVersionNumber(result.version_number);
      await refreshHistory(documentId);
      await refreshDocuments();
      setNotice(
        `Versão recuperada. A KAEL criou a versão ${result.version_number}; o histórico anterior continua preservado.`,
      );
    } catch (error) {
      setNotice(
        `Não foi possível recuperar a versão: ${error instanceof Error ? error.message : "Erro desconhecido."}`,
      );
    } finally {
      setRestoringVersionId(null);
    }
  }

  function addRow() {
    updateActive((sheet) => ({
      ...sheet,
      rows: [...sheet.rows, sheet.columns.map(() => "")],
    }));
  }

  function addColumn() {
    updateActive((sheet) => ({
      ...sheet,
      columns: [...sheet.columns, "Nova coluna"],
      columnTypes: [...sheet.columnTypes, "text"],
      rows: sheet.rows.map((row) => [...row, ""]),
    }));
  }

  function addSheet() {
    const sheet = makeSheet(`Planilha ${sheets.length + 1}`);
    setSheets((current) => [...current, sheet]);
    setActiveId(sheet.id);
    setNotice("Nova aba criada.");
  }

  function updateCell(rowIndex: number, columnIndex: number, value: string) {
    updateActive((sheet) => ({
      ...sheet,
      rows: sheet.rows.map((row, index) =>
        index === rowIndex
          ? row.map((cell, col) => col === columnIndex ? value : cell)
          : row,
      ),
    }));
  }

  function updateColumn(index: number, value: string) {
    updateActive((sheet) => ({
      ...sheet,
      columns: sheet.columns.map((column, i) =>
        i === index ? value : column,
      ),
    }));
  }

  function removeRow(index: number) {
    updateActive((sheet) => ({
      ...sheet,
      rows: sheet.rows.filter((_, i) => i !== index),
    }));
  }

  function validate() {
    const emptyHeaders = sheets.some((sheet) =>
      sheet.columns.some((column) => !column.trim()),
    );

    if (emptyHeaders) {
      setNotice("Existem colunas sem título. Revise os cabeçalhos.");
      return;
    }

    setNotice(
      blankCells
        ? `Estrutura verificada. Existem ${blankCells} células vazias para preencher ou confirmar.`
        : "Estrutura verificada. Nenhuma célula vazia foi encontrada.",
    );
  }

  function exportExcel() {
    const workbook = XLSX.utils.book_new();

    sheets.forEach((sheet, index) => {
      const data = [sheet.columns, ...sheet.rows];
      const worksheet = XLSX.utils.aoa_to_sheet(data);
      const name = sheet.name.slice(0, 31) || `Planilha ${index + 1}`;
      XLSX.utils.book_append_sheet(workbook, worksheet, name);
    });

    XLSX.writeFile(workbook, `${safeFileName(title)}.xlsx`);
    setNotice("Arquivo Excel preparado.");
  }

  function exportPDF() {
    const pdf = new jsPDF({ orientation: "landscape" });

    sheets.forEach((sheet, index) => {
      if (index > 0) pdf.addPage();

      pdf.setFontSize(18);
      pdf.text(title, 14, 17);
      pdf.setFontSize(11);
      pdf.text(sheet.name, 14, 25);

      autoTable(pdf, {
        head: [sheet.columns],
        body: sheet.rows,
        startY: 31,
        styles: { fontSize: 9, cellPadding: 3 },
        headStyles: { fillColor: [24, 69, 54] },
        margin: { left: 14, right: 14 },
      });
    });

    pdf.save(`${safeFileName(title)}.pdf`);
    setNotice("Arquivo PDF preparado.");
  }

  async function exportPowerPoint() {
    const pptx = new pptxgen();
    pptx.layout = "LAYOUT_WIDE";
    pptx.author = "KAEL";
    pptx.subject = "Documento criado na KAEL";

    sheets.forEach((sheet) => {
      const slide = pptx.addSlide();
      slide.background = { color: "F5F8F6" };

      slide.addText(title, {
        x: 0.55,
        y: 0.35,
        w: 12,
        h: 0.45,
        fontSize: 24,
        bold: true,
        color: "173D30",
      });

      slide.addText(sheet.name, {
        x: 0.58,
        y: 0.92,
        w: 12,
        h: 0.3,
        fontSize: 13,
        color: "547367",
      });

      slide.addTable(
        [sheet.columns, ...sheet.rows].map((row) =>
          row.map((cell) => ({ text: String(cell) })),
        ),
        {
          x: 0.55,
          y: 1.45,
          w: 12.2,
          border: { type: "solid", color: "D7E2DB", pt: 1 },
          fontSize: 11,
          color: "24372D",
          fill: { color: "FFFFFF" },
          margin: 0.1,
          rowH: 0.38,
        },
      );
    });

    await pptx.writeFile({ fileName: `${safeFileName(title)}.pptx` });
    setNotice("Arquivo PowerPoint preparado.");
  }

  useEffect(() => {
    let cancelled = false;

    async function loadWorkspace() {
      try {
        const [documentsResponse, foldersResponse] = await Promise.all([
          fetch("/api/kael/documents", { cache: "no-store" }),
          fetch("/api/kael/documents/folders", { cache: "no-store" }),
        ]);
        const [documentsResult, foldersResult] = await Promise.all([
          documentsResponse.json() as Promise<{ documents?: SavedDocument[] }>,
          foldersResponse.json() as Promise<{
            folders?: SavedFolder[];
            organizations?: OrganizationOption[];
          }>,
        ]);

        if (!cancelled && documentsResponse.ok && Array.isArray(documentsResult.documents)) {
          setSavedDocuments(documentsResult.documents);
        }
        if (!cancelled && foldersResponse.ok) {
          const nextFolders = Array.isArray(foldersResult.folders) ? foldersResult.folders : [];
          const nextOrganizations = Array.isArray(foldersResult.organizations) ? foldersResult.organizations : [];
          setFolders(nextFolders);
          setOrganizations(nextOrganizations);
          setSelectedOrganizationId((current) =>
            current && nextOrganizations.some((organization) => organization.id === current)
              ? current
              : nextOrganizations[0]?.id ?? "",
          );
        }
      } catch {
        // The editor remains available if the workspace listing is unavailable.
      }
    }

    void loadWorkspace();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="documentCreator">
      <header className="dcHeading">
        <div>
          <div className="dcEyebrow">
            <Sparkles size={15} /> CRIAÇÃO INTELIGENTE
          </div>
          <h1>Transforme sua ideia em um documento.</h1>
          <p>Descreva, revise a prévia e exporte nos formatos desejados.</p>
        </div>
        <span className="dcDraftStatus">{versionNumber ? `VERSÃO ${versionNumber}` : "PRÉVIA EDITÁVEL"}</span>
      </header>

      <article className="dcPromptPanel">
        <label htmlFor="documentPrompt">O que deseja criar?</label>
        <textarea
          id="documentPrompt"
          value={prompt}
          onChange={(event) => {
            const nextInstruction = event.target.value;
            if (nextInstruction.trim() !== prompt.trim()) {
              requestIdRef.current = null;
            }
            setPrompt(nextInstruction);
          }}
          placeholder={'Exemplo: Monte uma planilha com as empresas "A", "B" e "C".'}
          rows={3}
        />
        <div className="dcPromptFooter">
          <span>Os nomes informados serão usados. Nenhum valor será inventado.</span>
          <button type="button" onClick={generatePreview} disabled={isGenerating}>
            <Sparkles size={16} /> {isGenerating ? "Gerando..." : "Gerar prévia"}
          </button>
        </div>
      </article>

      <section className="dcSavedDocumentsPanel">
        <div className="dcHistoryHeading">
          <div>
            <span className="dcEyebrow">ESPAÇO DE DOCUMENTOS</span>
            <p>Pesquise, organize em pastas e continue de onde parou.</p>
          </div>
          <span className="dcHistoryCount">{savedDocuments.length} documento(s)</span>
        </div>

        <div className="dcFolderCreateRow">
          {organizations.length > 1 && (
            <select
              value={selectedOrganizationId}
              onChange={(event) => setSelectedOrganizationId(event.target.value)}
              aria-label="Organização da nova pasta"
            >
              {organizations.map((organization) => (
                <option key={organization.id} value={organization.id}>
                  {organization.name}
                </option>
              ))}
            </select>
          )}
          <input
            value={newFolderName}
            onChange={(event) => setNewFolderName(event.target.value)}
            maxLength={64}
            placeholder="Nome da nova pasta"
            aria-label="Nome da nova pasta"
          />
          <button type="button" onClick={createFolder} disabled={!selectedOrganizationId}>
            <Plus size={15} /> Criar pasta
          </button>
        </div>

        {folders.length > 0 && (
          <input
            className="dcFolderSearchInput"
            value={folderSearch}
            onChange={(event) => setFolderSearch(event.target.value)}
            placeholder="Filtrar nomes de pastas..."
            aria-label="Filtrar pastas"
          />
        )}

        {folders.length > 0 && (
          <div className="dcFolderList">
            {folders
              .filter((folder) => !folderSearch.trim() ||
                folder.name.toLocaleLowerCase("pt-BR").includes(folderSearch.trim().toLocaleLowerCase("pt-BR")))
              .map((folder) => (
                <div className="dcFolderItem" key={folder.id}>
                  {renamingFolderId === folder.id ? (
                    <>
                      <input
                        value={renamingFolderName}
                        onChange={(event) => setRenamingFolderName(event.target.value)}
                        maxLength={64}
                        aria-label="Novo nome da pasta"
                      />
                      <button type="button" onClick={() => renameFolder(folder)}>Salvar</button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingFolderId(null);
                          setRenamingFolderName("");
                        }}
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="dcFolderName">{folder.name}</span>
                      <small>{organizations.find((org) => org.id === folder.organization_id)?.name ?? "Organização"}</small>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingFolderId(folder.id);
                          setRenamingFolderName(folder.name);
                        }}
                      >
                        Renomear
                      </button>
                      <button type="button" onClick={() => deleteFolder(folder)}>
                        Excluir
                      </button>
                    </>
                  )}
                </div>
              ))}
          </div>
        )}

        <div className="dcDocumentFilters">
          <input
            value={documentSearch}
            onChange={(event) => setDocumentSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void refreshDocuments(documentSearch, documentFolderFilter);
            }}
            maxLength={100}
            placeholder="Buscar documento pelo nome..."
            aria-label="Buscar documento"
          />
          <select
            value={documentFolderFilter}
            onChange={(event) => {
              setDocumentFolderFilter(event.target.value);
              void refreshDocuments(documentSearch, event.target.value);
            }}
            aria-label="Filtrar documentos por pasta"
          >
            <option value="all">Todas as pastas</option>
            <option value="root">Sem pasta</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name} · {organizations.find((org) => org.id === folder.organization_id)?.name ?? "Organização"}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => refreshDocuments(documentSearch, documentFolderFilter)}
          >
            Buscar
          </button>
        </div>

        <div className="dcSavedDocumentsList">
          {savedDocuments.map((document) => {
            const documentFolder = folders.find((folder) =>
              folder.id === document.folder_id &&
              folder.organization_id === document.organization_id
            );
            const availableFolders = folders.filter((folder) =>
              folder.organization_id === document.organization_id
            );
            return (
              <div className="dcSavedDocumentItem" key={document.id}>
                <div className="dcHistoryMeta">
                  <strong>{document.title}</strong>
                  <span>
                    Versão {document.current_version_number}
                    {documentFolder ? " · " + documentFolder.name : " · Sem pasta"}
                  </span>
                  <small>{new Date(document.updated_at).toLocaleString("pt-BR")}</small>
                </div>
                <div className="dcSavedDocumentActions">
                  <select
                    value={document.folder_id ?? "root"}
                    onChange={(event) => void moveDocument(document, event.target.value)}
                    disabled={movingDocumentId === document.id}
                    aria-label={"Mover " + document.title + " para uma pasta"}
                  >
                    <option value="root">Sem pasta</option>
                    {availableFolders.map((folder) => (
                      <option key={folder.id} value={folder.id}>{folder.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => openSavedDocument(document.id)}
                    disabled={openingDocumentId !== null}
                  >
                    {openingDocumentId === document.id ? "Abrindo..." : "Abrir"}
                  </button>
                </div>
              </div>
            );
          })}
          {savedDocuments.length === 0 && (
            <p className="dcHistoryEmpty">Nenhum documento encontrado com esses filtros.</p>
          )}
        </div>
      </section>

      <article className="dcEditorPanel">
        <div className="dcEditorTop">
          <div>
            <span className="dcEyebrow">DOCUMENTO EM EDIÇÃO</span>
            <input
              className="dcTitleInput"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              aria-label="Título do documento"
            />
          </div>
          <span className="dcEditableLabel">
            <CheckCircle2 size={14} /> Editável
          </span>
        </div>

        <div className="dcTabs">
          {sheets.map((sheet) => (
            <button
              type="button"
              key={sheet.id}
              className={sheet.id === activeId ? "selected" : ""}
              onClick={() => setActiveId(sheet.id)}
            >
              {sheet.name}
            </button>
          ))}
          <button type="button" className="dcAddTab" onClick={addSheet}>
            <Plus size={14} /> Nova aba
          </button>
        </div>

        <div className="dcTableWrap">
          <table className="dcTable">
            <thead>
              <tr>
                {activeSheet.columns.map((column, index) => (
                  <th key={index}>
                    <input
                      value={column}
                      onChange={(event) => updateColumn(index, event.target.value)}
                      aria-label={`Nome da coluna ${index + 1}`}
                    />
                  </th>
                ))}
                <th aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {activeSheet.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {activeSheet.columns.map((_, columnIndex) => (
                    <td key={columnIndex}>
                      <input
                        value={row[columnIndex] ?? ""}
                        onChange={(event) =>
                          updateCell(rowIndex, columnIndex, event.target.value)
                        }
                        aria-label={`Linha ${rowIndex + 1}, coluna ${columnIndex + 1}`}
                      />
                    </td>
                  ))}
                  <td>
                    <button
                      type="button"
                      className="dcIconButton"
                      onClick={() => removeRow(rowIndex)}
                      aria-label={`Excluir linha ${rowIndex + 1}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="dcTableActions">
          <button type="button" onClick={addRow}>
            <Plus size={15} /> Adicionar linha
          </button>
          <button type="button" onClick={addColumn}>
            <Plus size={15} /> Adicionar coluna
          </button>
          <button type="button" onClick={validate}>
            <CheckCircle2 size={15} /> Validar estrutura
          </button>
          <button type="button" onClick={saveVersion} disabled={!documentId || isSaving}>
            <CheckCircle2 size={15} /> {isSaving ? "Salvando..." : "Salvar nova versão"}
          </button>
        </div>
      </article>

      <div className="dcNotice" role="status">{notice}</div>

      {documentId && (
        <section className="dcHistoryPanel">
          <div className="dcHistoryHeading">
            <div>
              <span className="dcEyebrow">HISTÓRICO DE VERSÕES</span>
              <p>As versões anteriores são preservadas. Restaurar cria uma nova versão.</p>
            </div>
            <span className="dcHistoryCount">{versions.length} versão(ões)</span>
          </div>
          {versions.length ? (
            <>
              <div className="dcVersionCompareControls">
                <label>
                  Comparar de
                  <select value={comparisonLeftId} onChange={(event) => setComparisonLeftId(event.target.value)}>
                    {versions.map((version) => (
                      <option key={version.id} value={version.id}>Versão {version.version_number}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Comparar com
                  <select value={comparisonRightId} onChange={(event) => setComparisonRightId(event.target.value)}>
                    {versions.map((version) => (
                      <option key={version.id} value={version.id}>Versão {version.version_number}</option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={compareVersions}
                  disabled={isComparing || versions.length < 2 || comparisonLeftId === comparisonRightId}
                >
                  {isComparing ? "Comparando..." : "Comparar versões"}
                </button>
              </div>
              <div className="dcHistoryList">
                {versions.map((version) => (
                  <div className="dcHistoryItem" key={version.id}>
                    <div className="dcHistoryMeta">
                      <strong>Versão {version.version_number}</strong>
                      <span>{version.title}</span>
                      <small>{new Date(version.created_at).toLocaleString("pt-BR")}</small>
                    </div>
                    <button
                      type="button"
                      onClick={() => restoreVersion(version.id)}
                      disabled={
                        version.version_number === versionNumber ||
                        restoringVersionId !== null
                      }
                    >
                      {restoringVersionId === version.id
                        ? "Recuperando..."
                        : version.version_number === versionNumber
                          ? "Versão atual"
                          : "Restaurar"}
                    </button>
                  </div>
                ))}
              </div>
              {comparison && (
                <div className="dcComparisonPanel">
                  <div className="dcComparisonHeading">
                    <strong>
                      Versão {comparison.left.version_number} → Versão {comparison.right.version_number}
                    </strong>
                    <span>{comparison.total_changes} alteração(ões)</span>
                  </div>
                  {comparison.changes.length ? (
                    <div className="dcComparisonList">
                      {comparison.changes.map((change, index) => (
                        <div className="dcComparisonItem" key={index}>
                          <div>
                            <strong>
                              {change.type === "title" ? "Título alterado"
                                : change.type === "sheet_added" ? "Aba adicionada"
                                : change.type === "sheet_removed" ? "Aba removida"
                                : change.type === "column_added" ? "Coluna adicionada"
                                : change.type === "column_removed" ? "Coluna removida"
                                : change.type === "row_added" ? "Linha adicionada"
                                : change.type === "row_removed" ? "Linha removida"
                                : "Célula alterada"}
                            </strong>
                            <small>
                              {change.sheet}
                              {change.row ? " · Linha " + change.row : ""}
                              {change.column ? " · " + change.column : ""}
                            </small>
                          </div>
                          {change.type === "cell_changed" || change.type === "title" ? (
                            <div className="dcComparisonValues">
                              <span className="before">{JSON.stringify(change.before ?? null)}</span>
                              <span className="after">{JSON.stringify(change.after ?? null)}</span>
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="dcHistoryEmpty">Nenhuma diferença encontrada entre as versões.</p>
                  )}
                  {comparison.truncated && (
                    <p className="dcHistoryEmpty">
                      A comparação encontrou mais alterações; mostrando as primeiras {comparison.changes.length}.
                    </p>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="dcHistoryEmpty">Nenhuma versão disponível ainda.</p>
          )}
        </section>
      )}

      <section className="dcExportPanel">
        <div>
          <span className="dcEyebrow">ENTREGA</span>
          <h2>Exporte seu documento</h2>
          <p>Revise a prévia antes de compartilhar os arquivos.</p>
        </div>
        <div className="dcExportButtons">
          <button type="button" onClick={exportExcel}>
            <FileSpreadsheet size={17} /> Excel
            <Download size={14} />
          </button>
          <button type="button" onClick={exportPDF}>
            <FileText size={17} /> PDF
            <Download size={14} />
          </button>
          <button type="button" onClick={exportPowerPoint}>
            <Presentation size={17} /> PowerPoint
            <Download size={14} />
          </button>
        </div>
      </section>

      <p className="dcDisclaimer">
        A IA só pode utilizar nomes, colunas, valores e fórmulas explicitamente
        informados. Revise a prévia antes de exportar; células sem dados permanecem vazias.
      </p>
    </section>
  );
}
