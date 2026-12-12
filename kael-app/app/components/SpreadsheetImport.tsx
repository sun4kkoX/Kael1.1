"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import * as XLSX from "xlsx";
import {
  FileSpreadsheet,
  Upload,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  BarChart3,
  Clock3,
  FolderOpen,
  Search,
  Trash2,
  X,
  Plus,
  Save,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

import "./spreadsheet-import.css";

type Cell = string | number | boolean | null;

type ImportedSheet = {
  name: string;
  columns: string[];
  row_count: number;
  column_count: number;
  preview: Cell[][];
};

type EditableSheet = {
  name: string;
  columns: string[];
  rows: Cell[][];
};

type ImportResult = {
  filename: string;
  format: string;
  sheet_count: number;
  document_id?: string;
  organization_id?: string;
  sheets: ImportedSheet[];
};

type ArchivedDocument = {
  id: string;
  original_filename: string;
  file_format: string;
  size_bytes: number;
  status: string;
  created_at: string;
};

type SearchArchiveDocument = {
  id: string;
  filename: string;
  format: string;
  createdAt: string;
};

type SpreadsheetSearchFocus = {
  query: string;
  sheetName: string;
  rowNumber: number;
  matchingColumnIndexes: number[];
};

type FocusedSearchPreview = {
  sheetName: string;
  columns: string[];
  rows: Cell[][];
  rowNumbers: number[];
};

type SpreadsheetPanel = "workspace" | "library" | "analysis";

const noopSpreadsheetPanelChange = (_panel: SpreadsheetPanel) => {};

type SpreadsheetImportProps = {
  activePanel?: SpreadsheetPanel;
  onPanelChange?: (panel: SpreadsheetPanel) => void;
  onSearchFileChange?: (file: File | null) => void;
  onSearchDocumentsChange?: (documents: SearchArchiveDocument[]) => void;
  searchFocus?: SpreadsheetSearchFocus | null;
  onClearSearchFocus?: () => void;
};

type DocumentListResponse = {
  organization_id: string;
  documents: ArchivedDocument[];
  pagination: {
    limit: number;
    offset: number;
    has_more: boolean;
  };
};

type ArchivedAnalysis = {
  id: string;
  created_at: string;
  result?: AnalysisResult;
};

type ArchivedDocumentDetail = {
  organization_id: string;
  document: ArchivedDocument & {
    mime_type?: string;
    sha256?: string;
  };
  analyses: ArchivedAnalysis[];
};



type NumericMetric = {
  column: string;
  unit: string;
  sum: number | null;
  average: number;
  median: number;
  minimum: number;
  maximum: number;
};

type AnalysisSheet = {
  name: string;
  insights: {
    status: string;
    headline: string;
    findings: Array<{
      code: string;
      title: string;
      description: string;
    }>;
    limitations: string[];
  };
  dashboard: {
    kpis: {
      total_records: number;
      total_columns: number;
      missing_cells: number;
      completeness_percent: number | null;
      duplicate_rows: number;
    };
    numeric_metrics: NumericMetric[];
    charts: Array<{
      title: string;
      total_records: number;
      data: Array<{ category: string; count: number }>;
    }>;
  };
};

type AnalysisResult = {
  filename: string;
  format: string;
  sheet_count: number;
  document_id?: string;
  analysis_id?: string;
  analysis_saved?: boolean;
  sheets: AnalysisSheet[];
};

async function readApiResponse<T>(response: Response): Promise<T> {
  const payload: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const detail =
      typeof payload === "object" &&
      payload !== null &&
      "detail" in payload &&
      typeof payload.detail === "string"
        ? payload.detail
        : `Erro ao processar arquivo (${response.status}).`;

    const apiError = new Error(detail) as Error & { status: number };
    apiError.status = response.status;
    throw apiError;
  }

  if (!payload) {
    throw new Error("A KAEL retornou uma resposta vazia.");
  }

  return payload as T;
}


const numberFormat = new Intl.NumberFormat("pt-BR", {
  maximumFractionDigits: 2,
});

const periodMonthOptions = [
  { value: "1", label: "Janeiro" },
  { value: "2", label: "Fevereiro" },
  { value: "3", label: "Março" },
  { value: "4", label: "Abril" },
  { value: "5", label: "Maio" },
  { value: "6", label: "Junho" },
  { value: "7", label: "Julho" },
  { value: "8", label: "Agosto" },
  { value: "9", label: "Setembro" },
  { value: "10", label: "Outubro" },
  { value: "11", label: "Novembro" },
  { value: "12", label: "Dezembro" },
];

function formatFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "Tamanho indisponível";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${numberFormat.format(bytes / 1024)} KB`;
  return `${numberFormat.format(bytes / (1024 * 1024))} MB`;
}

function formatArchiveDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Data indisponível";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

const ACTIVE_SPREADSHEET_STORAGE_PREFIX = "kael-active-spreadsheet:v1:";
const LAST_ACTIVE_SPREADSHEET_ORG_KEY = "kael-active-spreadsheet:last-org:v1:";

function activeSpreadsheetStorageKey(organizationId: string) {
  return ACTIVE_SPREADSHEET_STORAGE_PREFIX + organizationId;
}

function readActiveSpreadsheetDocumentId(organizationId: string) {
  if (!organizationId) return null;
  try {
    return window.localStorage.getItem(activeSpreadsheetStorageKey(organizationId));
  } catch {
    return null;
  }
}

function readLastActiveSpreadsheetHint() {
  try {
    const markedOrganizationId = window.localStorage.getItem(LAST_ACTIVE_SPREADSHEET_ORG_KEY);
    if (markedOrganizationId) {
      const documentId = readActiveSpreadsheetDocumentId(markedOrganizationId);
      if (documentId) return { organizationId: markedOrganizationId, documentId };
    }

    // Migrate existing installations that saved a document before the
    // last-organization marker was introduced. Only use an unambiguous org.
    const matches: Array<{ organizationId: string; documentId: string }> = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(ACTIVE_SPREADSHEET_STORAGE_PREFIX)) continue;
      const organizationId = key.slice(ACTIVE_SPREADSHEET_STORAGE_PREFIX.length);
      const documentId = window.localStorage.getItem(key);
      if (
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(organizationId) &&
        documentId
      ) {
        matches.push({ organizationId, documentId });
      }
    }
    return matches.length === 1 ? matches[0] : null;
  } catch {
    return null;
  }
}

function rememberActiveSpreadsheetDocument(organizationId: string, documentId?: string) {
  if (!organizationId || !documentId) return;
  try {
    window.localStorage.setItem(activeSpreadsheetStorageKey(organizationId), documentId);
    window.localStorage.setItem(LAST_ACTIVE_SPREADSHEET_ORG_KEY, organizationId);
  } catch {
    // The current workbook remains usable if browser storage is unavailable.
  }
}

function forgetActiveSpreadsheetDocument(organizationId: string) {
  if (!organizationId) return;
  try {
    window.localStorage.removeItem(activeSpreadsheetStorageKey(organizationId));
    if (window.localStorage.getItem(LAST_ACTIVE_SPREADSHEET_ORG_KEY) === organizationId) {
      window.localStorage.removeItem(LAST_ACTIVE_SPREADSHEET_ORG_KEY);
    }
  } catch {
    // The archive remains available through the server even if browser storage is unavailable.
  }
}

function formatMetric(value: number | null, unit = "number") {
  if (value === null || !Number.isFinite(value)) return "—";

  if (["BRL", "USD", "EUR"].includes(unit)) {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: unit,
    }).format(value);
  }

  if (unit === "percent") {
    return `${numberFormat.format(value)}%`;
  }

  return numberFormat.format(value);
}

function spreadsheetCellToDisplay(value: unknown): Cell {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Intl.DateTimeFormat("pt-BR").format(value);
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  return String(value);
}

type ParsedSpreadsheetAmount = {
  value: number;
  unit: "number" | "BRL" | "USD" | "EUR" | "currency";
};

function parseSpreadsheetAmount(value: Cell): ParsedSpreadsheetAmount | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? { value, unit: "number" } : null;
  }
  if (typeof value !== "string" || !value.trim()) return null;

  let raw = value.trim().replace(/\s/g, "");
  if (raw.endsWith("%")) return null;

  let unit: ParsedSpreadsheetAmount["unit"] = "number";
  if (raw.startsWith("R$") || /BRL$/i.test(raw)) {
    unit = "BRL";
    raw = raw.replace(/^R\$/i, "").replace(/BRL$/i, "");
  } else if (raw.startsWith("US$") || /USD$/i.test(raw)) {
    unit = "USD";
    raw = raw.replace(/^US\$/i, "").replace(/USD$/i, "");
  } else if (raw.startsWith("€") || /EUR$/i.test(raw)) {
    unit = "EUR";
    raw = raw.replace(/^€/i, "").replace(/EUR$/i, "");
  } else if (raw.startsWith("$")) {
    unit = "currency";
    raw = raw.slice(1);
  }

  const negativeByParentheses = raw.startsWith("(") && raw.endsWith(")");
  if (negativeByParentheses) raw = raw.slice(1, -1);
  if (raw.includes(",") && raw.includes(".")) {
    raw = raw.lastIndexOf(",") > raw.lastIndexOf(".")
      ? raw.replace(/\./g, "").replace(",", ".")
      : raw.replace(/,/g, "");
  } else if (raw.includes(",")) {
    raw = raw.replace(",", ".");
  } else if (/^[+-]?\d{1,3}(?:\.\d{3})+$/.test(raw)) {
    raw = raw.replace(/\./g, "");
  }

  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;
  return { value: negativeByParentheses ? -Math.abs(parsed) : parsed, unit };
}

function parseSpreadsheetDate(value: Cell): Date | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 20000 || value > 80000) return null;
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    return Number.isNaN(date.getTime())
      ? null
      : new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  }
  if (typeof value !== "string" || !value.trim()) return null;

  const raw = value.trim();
  let match = raw.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?:[T\s].*)?$/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3] ?? "1");
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
  }

  match = raw.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})(?:\s+.*)?$/);
  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    const shortYear = Number(match[3]);
    const year = match[3].length === 2 ? (shortYear >= 70 ? 1900 + shortYear : 2000 + shortYear) : shortYear;
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
  }

  const normalized = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
  const monthNames: Record<string, number> = {
    jan: 1, janeiro: 1,
    fev: 2, fevereiro: 2,
    mar: 3, marco: 3, março: 3,
    abr: 4, abril: 4,
    mai: 5, maio: 5,
    jun: 6, junho: 6,
    jul: 7, julho: 7,
    ago: 8, agosto: 8,
    set: 9, setembro: 9,
    out: 10, outubro: 10,
    nov: 11, novembro: 11,
    dez: 12, dezembro: 12,
  };
  match = normalized.match(/^([a-z]+)[/\s.-]+(\d{4})$/);
  if (match && monthNames[match[1]]) {
    return new Date(Number(match[2]), monthNames[match[1]] - 1, 1);
  }
  match = normalized.match(/^(\d{1,2})[/\s.-]+([a-z]+)[/\s.-]+(\d{4})$/);
  if (match && monthNames[match[2]]) {
    const day = Number(match[1]);
    const month = monthNames[match[2]];
    const year = Number(match[3]);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
  }

  return null;
}

function formatPeriodAmount(value: number, unit: ParsedSpreadsheetAmount["unit"] | null) {
  if (unit === "BRL" || unit === "USD" || unit === "EUR") {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: unit }).format(value);
  }
  if (unit === "currency") {
    return "$" + new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(value);
  }
  return numberFormat.format(value);
}

async function readEditableSheets(file: File): Promise<EditableSheet[]> {
  const workbook = XLSX.read(await file.arrayBuffer(), {
    type: "array",
    cellDates: true,
    raw: false,
  });

  if (!workbook.SheetNames.length || workbook.SheetNames.length > 10) {
    throw new Error("O arquivo não possui uma quantidade válida de abas para edição.");
  }

  return workbook.SheetNames.map((name) => {
    const worksheet = workbook.Sheets[name];
    if (!worksheet) {
      throw new Error("Não foi possível abrir a aba " + name + " para edição.");
    }

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: false,
    });
    const header = matrix[0] ?? [];
    const columnCount = Math.max(1, header.length, ...matrix.map((row) => row.length));

    if (columnCount > 100) {
      throw new Error("A aba " + name + " ultrapassa o limite de 100 colunas.");
    }
    if (matrix.length - 1 > 5000) {
      throw new Error("A aba " + name + " ultrapassa o limite de 5.000 linhas.");
    }

    const usedNames = new Set<string>();
    const columns = Array.from({ length: columnCount }, (_, index) => {
      const baseName = String(header[index] ?? "").trim() || "Coluna " + String(index + 1);
      let candidate = baseName;
      let suffix = 1;
      while (usedNames.has(candidate)) {
        candidate = baseName + "." + String(suffix++);
      }
      usedNames.add(candidate);
      return candidate;
    });

    const rows = matrix.slice(1).map((row) =>
      columns.map((_, columnIndex) => spreadsheetCellToDisplay(row[columnIndex]))
    );

    return { name, columns, rows };
  });
}

function cloneEditableSheets(sheets: EditableSheet[]): EditableSheet[] {
  return sheets.map((sheet) => ({
    name: sheet.name,
    columns: [...sheet.columns],
    rows: sheet.rows.map((row) => [...row]),
  }));
}

function buildEditedSpreadsheetFile(source: File, sheets: EditableSheet[]): File {
  if (!sheets.length) {
    throw new Error("A planilha precisa ter pelo menos uma aba.");
  }

  const workbook = XLSX.utils.book_new();
  const usedNames = new Set<string>();

  sheets.forEach((sheet, index) => {
    if (!sheet.columns.length || sheet.columns.length > 100 || sheet.rows.length > 5000) {
      throw new Error("A aba " + sheet.name + " ultrapassa os limites permitidos.");
    }

    const baseName = sheet.name.trim().slice(0, 31)
      || "Planilha " + String(index + 1);
    let sheetName = baseName;
    let suffix = 1;
    while (usedNames.has(sheetName)) {
      const ending = " " + String(suffix++);
      sheetName = baseName.slice(0, 31 - ending.length) + ending;
    }
    usedNames.add(sheetName);

    const matrix = [
      sheet.columns,
      ...sheet.rows.map((row) =>
        sheet.columns.map((_, columnIndex) => row[columnIndex] ?? "")
      ),
    ];
    const worksheet = XLSX.utils.aoa_to_sheet(matrix);
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  });

  const bytes = XLSX.write(workbook, {
    bookType: "xlsx",
    type: "array",
    compression: true,
  });
  const baseFilename = source.name
    .replace(/\.(xls|xlsx|xlsm|csv)$/i, "")
    .replace(/_editado$/i, "");
  return new File(
    [bytes],
    baseFilename + "_editado.xlsx",
    { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }
  );
}

async function buildArchivedImportPreview(
  file: File,
  documentId: string,
  organizationId: string,
): Promise<ImportResult> {
  const workbook = XLSX.read(await file.arrayBuffer(), {
    type: "array",
    cellDates: true,
    raw: true,
  });

  if (!workbook.SheetNames.length || workbook.SheetNames.length > 10) {
    throw new Error("O arquivo arquivado não possui uma quantidade válida de abas.");
  }

  const sheets: ImportedSheet[] = workbook.SheetNames.map((name) => {
    const worksheet = workbook.Sheets[name];
    if (!worksheet) {
      throw new Error("Não foi possível recuperar a aba " + name + ".");
    }

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      raw: true,
      defval: "",
      blankrows: false,
    });

    if (!matrix.length) {
      throw new Error("A aba " + name + " não possui cabeçalhos válidos.");
    }

    const header = matrix[0] ?? [];
    const columnCount = Math.max(
      header.length,
      ...matrix.map((row) => row.length),
    );
    if (!columnCount || columnCount > 100) {
      throw new Error("A aba " + name + " possui uma quantidade inválida de colunas.");
    }

    const usedNames = new Set<string>();
    const columns = Array.from({ length: columnCount }, (_, index) => {
      const baseName = String(header[index] ?? "").trim() || "Coluna " + String(index + 1);
      let candidate = baseName;
      let suffix = 1;
      while (usedNames.has(candidate)) {
        candidate = baseName + "." + String(suffix++);
      }
      usedNames.add(candidate);
      return candidate;
    });

    const rows = matrix.slice(1).map((row) =>
      columns.map((_, columnIndex) => spreadsheetCellToDisplay(row[columnIndex]))
    );

    if (rows.length > 5000) {
      throw new Error("A aba " + name + " ultrapassa o limite de 5.000 linhas.");
    }

    return {
      name,
      columns,
      row_count: rows.length,
      column_count: columns.length,
      preview: rows.slice(0, 100),
    };
  });

  return {
    filename: file.name,
    format: file.name.split(".").pop()?.toLowerCase() || "xlsx",
    sheet_count: sheets.length,
    document_id: documentId,
    organization_id: organizationId,
    sheets,
  };
}

function normalizeHighlightText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
}

function highlightSpreadsheetText(value: string, query: string) {
  const terms = Array.from(new Set(normalizeHighlightText(query).trim().split(/\s+/).filter(Boolean)));
  if (!value || terms.length === 0) return value;

  const normalizedCharacters: string[] = [];
  const originalRanges: Array<{ start: number; end: number }> = [];
  let originalOffset = 0;

  for (const character of value) {
    const start = originalOffset;
    originalOffset += character.length;
    const normalizedCharacter = normalizeHighlightText(character);
    for (const normalizedUnit of normalizedCharacter) {
      normalizedCharacters.push(normalizedUnit);
      originalRanges.push({ start, end: originalOffset });
    }
  }

  const normalizedValue = normalizedCharacters.join("");
  const ranges: Array<{ start: number; end: number }> = [];
  for (const term of terms) {
    let searchFrom = 0;
    while (searchFrom < normalizedValue.length) {
      const matchIndex = normalizedValue.indexOf(term, searchFrom);
      if (matchIndex < 0) break;
      const first = originalRanges[matchIndex];
      const last = originalRanges[matchIndex + term.length - 1];
      if (first && last) ranges.push({ start: first.start, end: last.end });
      searchFrom = matchIndex + Math.max(1, term.length);
    }
  }

  if (!ranges.length) return value;
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const previous = merged[merged.length - 1];
    if (previous && range.start <= previous.end) {
      previous.end = Math.max(previous.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }

  const parts: ReactNode[] = [];
  let cursor = 0;
  merged.forEach((range, index) => {
    if (range.start > cursor) parts.push(value.slice(cursor, range.start));
    parts.push(
      <mark className="siSearchMatchText" key={index}>
        {value.slice(range.start, range.end)}
      </mark>
    );
    cursor = range.end;
  });
  if (cursor < value.length) parts.push(value.slice(cursor));
  return parts;
}

export default function SpreadsheetImport({
  activePanel: requestedPanel,
  onPanelChange = noopSpreadsheetPanelChange,
  onSearchFileChange,
  onSearchDocumentsChange,
  searchFocus = null,
  onClearSearchFocus,
}: SpreadsheetImportProps) {
  const legacyMode = requestedPanel === undefined;
  const activePanel = requestedPanel ?? "workspace";
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [analysisResult, setAnalysisResult] =
    useState<AnalysisResult | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(
    "Selecione uma planilha para começar."
  );
  const [activeSheet, setActiveSheet] = useState(0);
  const [archivedDocuments, setArchivedDocuments] = useState<ArchivedDocument[]>([]);
  const [archiveOrganizationId, setArchiveOrganizationId] = useState("");
  const autoRestoreAttemptedForOrganization = useRef("");
  const [libraryBusy, setLibraryBusy] = useState(true);
  const [libraryError, setLibraryError] = useState("");
  const [selectedArchivedDocument, setSelectedArchivedDocument] =
    useState<ArchivedDocument | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedArchivedIds, setSelectedArchivedIds] = useState<string[]>([]);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [focusedSearchPreview, setFocusedSearchPreview] = useState<FocusedSearchPreview | null>(null);
  const [searchPreviewError, setSearchPreviewError] = useState("");
  const [editableSheets, setEditableSheets] = useState<EditableSheet[]>([]);
  const [originalEditableSheets, setOriginalEditableSheets] = useState<EditableSheet[]>([]);
  const [hasDraftChanges, setHasDraftChanges] = useState(false);
  const [editingCell, setEditingCell] = useState<{
    sheetIndex: number;
    rowIndex: number;
    columnIndex: number;
  } | null>(null);
  const [previewPage, setPreviewPage] = useState(0);
  const [addingColumn, setAddingColumn] = useState(false);
  const [newColumnName, setNewColumnName] = useState("");
  const [periodDateColumn, setPeriodDateColumn] = useState("");
  const [periodValueColumn, setPeriodValueColumn] = useState("");
  const [periodYear, setPeriodYear] = useState("");
  const [selectedPeriodMonths, setSelectedPeriodMonths] = useState<string[]>(["1", "3", "4"]);

  useEffect(() => {
    onSearchFileChange?.(importResult && file ? file : null);
  }, [file, importResult, onSearchFileChange]);

  useEffect(() => {
    if (searchFocus) onPanelChange("workspace");
  }, [searchFocus, onPanelChange]);

  useEffect(() => {
    onSearchDocumentsChange?.(
      archivedDocuments.map((document) => ({
        id: document.id,
        filename: document.original_filename,
        format: document.file_format,
        createdAt: document.created_at,
      }))
    );
  }, [archivedDocuments, onSearchDocumentsChange]);

  useEffect(() => {
    let cancelled = false;

    async function prepareFocusedSearchPreview() {
      if (!searchFocus || !file || !importResult) {
        setFocusedSearchPreview(null);
        setSearchPreviewError("");
        return;
      }

      setFocusedSearchPreview(null);
      setSearchPreviewError("");

      const sheetIndex = importResult.sheets.findIndex(
        (sheet) => sheet.name === searchFocus.sheetName
      );
      if (sheetIndex < 0) {
        setSearchPreviewError("A aba encontrada não está disponível nesta importação.");
        return;
      }

      try {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, {
          type: "array",
          cellDates: true,
          raw: false,
        });
        const worksheet = workbook.Sheets[searchFocus.sheetName];
        if (!worksheet) {
          throw new Error("A aba encontrada não existe no arquivo importado.");
        }

        const matrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
          header: 1,
          raw: false,
          defval: "",
          blankrows: true,
        });
        const targetRowIndex = searchFocus.rowNumber - 1;
        if (!matrix[targetRowIndex]) {
          throw new Error("A linha pesquisada não está disponível na prévia local.");
        }

        const header = matrix[0] ?? [];
        let columnCount = header.length;
        for (const row of matrix) {
          if (row.length > columnCount) columnCount = row.length;
        }
        const columns = Array.from({ length: columnCount }, (_, index) =>
          String(header[index] ?? "").trim() || "Coluna " + String(index + 1)
        );

        const previewStartIndex = Math.max(1, targetRowIndex - 3);
        const previewEndIndex = Math.min(matrix.length, previewStartIndex + 8);
        const rows = matrix
          .slice(previewStartIndex, previewEndIndex)
          .map((row) => columns.map((_, columnIndex) =>
            spreadsheetCellToDisplay(row[columnIndex])
          ));
        const rowNumbers = Array.from(
          { length: previewEndIndex - previewStartIndex },
          (_, index) => previewStartIndex + index + 1
        );

        if (!cancelled) {
          setActiveSheet(sheetIndex);
          setFocusedSearchPreview({
            sheetName: searchFocus.sheetName,
            columns,
            rows,
            rowNumbers,
          });
        }
      } catch {
        if (!cancelled) {
          setSearchPreviewError(
            "A KAEL encontrou o resultado, mas não conseguiu abrir a linha correspondente. Reimporte o arquivo para atualizar a prévia."
          );
        }
      }
    }

    void Promise.resolve().then(prepareFocusedSearchPreview);
    return () => {
      cancelled = true;
    };
  }, [file, importResult, searchFocus]);

  const loadArchivedDocuments = useCallback(async () => {
    setLibraryBusy(true);
    setLibraryError("");

    try {
      const response = await fetch("/api/kael/documents?limit=100&offset=0", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const result = await readApiResponse<DocumentListResponse>(response);
      const documents = Array.isArray(result.documents) ? result.documents : [];
      setArchiveOrganizationId(result.organization_id);
      setArchivedDocuments(documents);
      setSelectedArchivedIds((current) =>
        current.filter((id) => documents.some((document) => document.id === id))
      );
    } catch (cause) {
      const requiresAuthentication =
        typeof cause === "object" &&
        cause !== null &&
        "status" in cause &&
        cause.status === 401;

      if (requiresAuthentication) {
        setLibraryError("Entre na sua conta para carregar os arquivos salvos.");
        window.dispatchEvent(new Event("kael-auth-required"));
      } else {
        setLibraryError(
          cause instanceof Error
            ? cause.message
            : "Não foi possível carregar os arquivos salvos."
        );
      }
    } finally {
      setLibraryBusy(false);
    }
  }, []);

  function toggleArchivedSelection(documentId: string) {
    setSelectedArchivedIds((current) =>
      current.includes(documentId)
        ? current.filter((id) => id !== documentId)
        : [...current, documentId]
    );
  }

  function toggleAllArchivedSelection() {
    const allSelected =
      archivedDocuments.length > 0 &&
      archivedDocuments.every((document) => selectedArchivedIds.includes(document.id));

    setSelectedArchivedIds(
      allSelected ? [] : archivedDocuments.map((document) => document.id)
    );
  }

  async function deleteSelectedArchivedDocuments() {
    const ids = selectedArchivedIds.filter((id) =>
      archivedDocuments.some((document) => document.id === id)
    );

    if (!ids.length || deleteBusy) return;

    const confirmed = window.confirm(
      `Excluir permanentemente ${ids.length} arquivo(s) selecionado(s)? Essa ação não pode ser desfeita.`
    );
    if (!confirmed) return;

    setDeleteBusy(true);
    setLibraryError("");

    const deletedIds: string[] = [];
    const failedIds: string[] = [];
    const failures: string[] = [];

    try {
      for (const id of ids) {
        try {
          const response = await fetch(
            `/api/kael/documents/${encodeURIComponent(id)}`,
            {
              method: "DELETE",
              credentials: "same-origin",
              cache: "no-store",
            }
          );
          await readApiResponse<{ deleted: boolean }>(response);
          deletedIds.push(id);
        } catch (cause) {
          failedIds.push(id);
          failures.push(
            cause instanceof Error ? cause.message : "Falha ao excluir um arquivo."
          );
        }
      }

      if (deletedIds.length) {
        const activeDocumentId =
          readActiveSpreadsheetDocumentId(archiveOrganizationId);
        if (activeDocumentId && deletedIds.includes(activeDocumentId)) {
          forgetActiveSpreadsheetDocument(archiveOrganizationId);
        }

        setArchivedDocuments((current) =>
          current.filter((document) => !deletedIds.includes(document.id))
        );

        if (
          selectedArchivedDocument &&
          deletedIds.includes(selectedArchivedDocument.id)
        ) {
          setSelectedArchivedDocument(null);
          setAnalysisResult(null);
          setImportResult(null);
          setFile(null);
          setEditableSheets([]);
          setOriginalEditableSheets([]);
          setHasDraftChanges(false);
          setEditingCell(null);
          setPreviewPage(0);
        }
      }

      await loadArchivedDocuments();
      setSelectedArchivedIds(failedIds);

      if (failures.length) {
        setSelectionMode(true);
        setLibraryError(
          `${deletedIds.length} arquivo(s) excluído(s). ${failures.length} não foi(ram) excluído(s): ${failures[0]}`
        );
      } else {
        setSelectionMode(false);
        setNotice(
          deletedIds.length === 1
            ? "1 arquivo foi excluído da biblioteca."
            : `${deletedIds.length} arquivos foram excluídos da biblioteca.`
        );
      }
    } finally {
      setDeleteBusy(false);
    }
  }

  useEffect(() => {
    const initialLoad = window.setTimeout(() => {
      void loadArchivedDocuments();
    }, 0);

    return () => window.clearTimeout(initialLoad);
  }, [loadArchivedDocuments]);

  useEffect(() => {
    const refreshAfterAuthentication = () => {
      void loadArchivedDocuments();
    };

    window.addEventListener("kael-session-ready", refreshAfterAuthentication);
    return () => {
      window.removeEventListener("kael-session-ready", refreshAfterAuthentication);
    };
  }, [loadArchivedDocuments]);

  const openArchivedDocument = useCallback(async (document: Pick<ArchivedDocument, "id">) => {
    if (detailBusy) return;
    if (hasDraftChanges && !window.confirm("Descartar as alterações não salvas antes de abrir outro arquivo?")) return;

    setDetailBusy(true);
    setLibraryError("");
    setNotice("Recuperando o arquivo original e sua análise...");
    setError("");

    try {
      const [detail, fileResponse] = await Promise.all([
        fetch(
          `/api/kael/documents/${encodeURIComponent(document.id)}`,
          {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
          }
        ).then((response) =>
          readApiResponse<ArchivedDocumentDetail>(response)
        ),
        fetch(
          `/api/kael/documents/${encodeURIComponent(document.id)}/file`,
          {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
          }
        ),
      ]);

      if (!fileResponse.ok) {
        const payload: unknown = await fileResponse.json().catch(() => null);
        const detailText =
          typeof payload === "object" &&
          payload !== null &&
          "detail" in payload &&
          typeof payload.detail === "string"
            ? payload.detail
            : "Não foi possível recuperar o arquivo original.";
        const downloadError = new Error(detailText) as Error & { status: number };
        downloadError.status = fileResponse.status;
        throw downloadError;
      }

      const originalBlob = await fileResponse.blob();
      if (
        originalBlob.size !== detail.document.size_bytes ||
        originalBlob.size === 0 ||
        originalBlob.size > 10 * 1024 * 1024
      ) {
        throw new Error(
          "O arquivo recuperado não corresponde ao tamanho registrado no histórico."
        );
      }

      const restoredFile = new File(
        [originalBlob],
        detail.document.original_filename,
        {
          type:
            detail.document.mime_type ||
            originalBlob.type ||
            "application/octet-stream",
          lastModified:
            Date.parse(detail.document.created_at) || Date.now(),
        }
      );

      const restoredImportResult = await buildArchivedImportPreview(
        restoredFile,
        detail.document.id,
        detail.organization_id,
      );

      if (
        restoredImportResult.document_id !== detail.document.id ||
        !restoredImportResult.sheets.length
      ) {
        throw new Error(
          "A KAEL não conseguiu confirmar que o arquivo recuperado corresponde ao documento selecionado."
        );
      }

      const restoredEditableSheets = await readEditableSheets(restoredFile);
      const latestAnalysis = detail.analyses?.[0];
      const savedResult = latestAnalysis?.result;

      rememberActiveSpreadsheetDocument(detail.organization_id, detail.document.id);
      onClearSearchFocus?.();
      setFile(restoredFile);
      setImportResult(restoredImportResult);
      setEditableSheets(restoredEditableSheets);
      setOriginalEditableSheets(cloneEditableSheets(restoredEditableSheets));
      setHasDraftChanges(false);
      setEditingCell(null);
      setPreviewPage(0);
      setAddingColumn(false);
      setNewColumnName("");
      setActiveSheet(0);
      setSelectedArchivedDocument(detail.document);

      if (savedResult && Array.isArray(savedResult.sheets)) {
        setAnalysisResult(savedResult);
        setNotice(
          `Arquivo original e última análise recuperados. Última análise: ${formatArchiveDate(latestAnalysis.created_at)}.`
        );
      } else {
        setAnalysisResult(null);
        setNotice(
          "Arquivo original recuperado e pronto para prévia e análise. Ainda não existe uma análise salva para ele."
        );
      }

    } catch (cause) {
      const requiresAuthentication =
        typeof cause === "object" &&
        cause !== null &&
        "status" in cause &&
        cause.status === 401;

      if (requiresAuthentication) {
        setError("Sua sessão precisa ser renovada para abrir este arquivo.");
        window.dispatchEvent(new Event("kael-auth-required"));
      } else {
        setError(
          cause instanceof Error
            ? cause.message
            : "Não foi possível abrir o arquivo salvo."
        );
      }
      setNotice("Falha ao recuperar o arquivo.");
    } finally {
      setDetailBusy(false);
    }
  }, [detailBusy, hasDraftChanges, onClearSearchFocus]);


  useEffect(() => {
    if (
      libraryBusy ||
      !archiveOrganizationId ||
      autoRestoreAttemptedForOrganization.current === archiveOrganizationId
    ) {
      return;
    }

    const fastHint = readLastActiveSpreadsheetHint();
    const organizationScopedId = readActiveSpreadsheetDocumentId(archiveOrganizationId);
    const candidateId =
      fastHint?.organizationId === archiveOrganizationId
        ? fastHint.documentId
        : organizationScopedId;

    // Never open a stale cross-organization ID. The current organization's
    // authenticated archive list is the source of truth before restoration.
    const activeDocument = candidateId
      ? archivedDocuments.find((document) => document.id === candidateId)
      : null;

    autoRestoreAttemptedForOrganization.current = archiveOrganizationId;
    if (!activeDocument) return;

    const scheduledRestore = window.setTimeout(() => {
      void openArchivedDocument(activeDocument);
    }, 0);

    return () => window.clearTimeout(scheduledRestore);
  }, [
    archiveOrganizationId,
    archivedDocuments,
    libraryBusy,
    openArchivedDocument,
  ]);

  function selectFile(selected: File | null) {
    if (hasDraftChanges && !window.confirm("Descartar as alterações não salvas e selecionar outro arquivo?")) return;
    onClearSearchFocus?.();
    setError("");
    setImportResult(null);
    setAnalysisResult(null);
    setSelectedArchivedDocument(null);
    setEditableSheets([]);
    setOriginalEditableSheets([]);
    setHasDraftChanges(false);
    setEditingCell(null);
    setPreviewPage(0);
    setAddingColumn(false);
    setNewColumnName("");
    setActiveSheet(0);

    if (!selected) {
      setFile(null);
      setNotice("Selecione uma planilha para começar.");
      return;
    }

    if (!/\.(xls|xlsx|xlsm|csv)$/i.test(selected.name)) {
      setFile(null);
      setError("Escolha um arquivo XLS, XLSX, XLSM ou CSV.");
      return;
    }

    if (selected.size === 0) {
      setFile(null);
      setError("O arquivo está vazio.");
      return;
    }

    if (selected.size > 10 * 1024 * 1024) {
      setFile(null);
      setError("O limite permitido é 10 MB.");
      return;
    }

    setFile(selected);
    setNotice(`Arquivo selecionado: ${selected.name}`);
  }


  async function importFile() {
    if (!file || busy) return;

    setBusy(true);
    setError("");
    setNotice("A KAEL está lendo sua planilha...");

    try {
      const form = new FormData();
      form.append("file", file);

      const response = await fetch("/api/kael/spreadsheets/import", {
        method: "POST",
        headers: {
          "X-KAEL-Upload-Intent": "kael-ui-v1",
        },
        body: form,
      });

      const result = await readApiResponse<ImportResult>(response);

      if (!result.sheets?.length) {
        throw new Error("Nenhuma aba foi encontrada no arquivo.");
      }

      const loadedEditableSheets = await readEditableSheets(file);
      if (loadedEditableSheets.length !== result.sheets.length) {
        throw new Error("A prévia local não corresponde à quantidade de abas recebida pela KAEL.");
      }

      setImportResult(result);
      setEditableSheets(loadedEditableSheets);
      setOriginalEditableSheets(cloneEditableSheets(loadedEditableSheets));
      setHasDraftChanges(false);
      setEditingCell(null);
      setPreviewPage(0);
      setAddingColumn(false);
      setNewColumnName("");
      rememberActiveSpreadsheetDocument(
        result.organization_id || archiveOrganizationId,
        result.document_id
      );
      setSelectedArchivedDocument(null);
      setActiveSheet(0);
      setNotice("Leitura concluída com sucesso. O arquivo foi arquivado na sua organização.");
      await loadArchivedDocuments();
    } catch (cause) {
      const requiresAuthentication =
        typeof cause === "object" &&
        cause !== null &&
        "status" in cause &&
        cause.status === 401;

      if (requiresAuthentication) {
        setError("Entre no painel de acesso que foi aberto. Depois, tente ler o arquivo novamente.");
        window.dispatchEvent(new Event("kael-auth-required"));
      } else {
        setError(
          cause instanceof Error
            ? cause.message
            : "Falha ao importar a planilha."
        );
      }
      setNotice("Não foi possível ler o arquivo.");
    } finally {
      setBusy(false);
    }
  }


  async function analyzeFile() {
    if (!file || !importResult || busy) return;
    if (hasDraftChanges) {
      setError("Salve as alterações antes de analisar a planilha.");
      setNotice("A análise só pode usar uma versão já arquivada.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("A KAEL está analisando os dados...");

    try {
      const form = new FormData();
      form.append("file", file);

      const response = await fetch("/api/kael/spreadsheets/analyze", {
        method: "POST",
        headers: {
          "X-KAEL-Upload-Intent": "kael-ui-v1",
        },
        body: form,
      });

      const result = await readApiResponse<AnalysisResult>(response);

      if (!result.sheets?.length) {
        throw new Error("A análise não retornou nenhuma aba.");
      }

      setAnalysisResult(result);
      rememberActiveSpreadsheetDocument(
        importResult.organization_id || archiveOrganizationId,
        result.document_id || importResult.document_id
      );
      setSelectedArchivedDocument(
        result.document_id
          ? archivedDocuments.find((item) => item.id === result.document_id) ?? selectedArchivedDocument
          : selectedArchivedDocument
      );
      setActiveSheet(0);
      setNotice("Análise concluída e salva no histórico do arquivo.");
      onPanelChange("analysis");
      await loadArchivedDocuments();
    } catch (cause) {
      const requiresAuthentication =
        typeof cause === "object" &&
        cause !== null &&
        "status" in cause &&
        cause.status === 401;

      if (requiresAuthentication) {
        setError("Entre no painel de acesso que foi aberto. Depois, tente analisar o arquivo novamente.");
        window.dispatchEvent(new Event("kael-auth-required"));
      } else {
        setError(
          cause instanceof Error
            ? cause.message
            : "Falha ao analisar a planilha."
        );
      }
      setNotice("Não foi possível concluir a análise.");
    } finally {
      setBusy(false);
    }
  }


  function updateEditableCell(sheetIndex: number, rowIndex: number, columnIndex: number, rawValue: string) {
    const currentSheet = editableSheets[sheetIndex];
    const previousValue = currentSheet?.rows[rowIndex]?.[columnIndex];
    if (previousValue === undefined) return;

    let nextValue: Cell = rawValue === "" ? null : rawValue;
    if (typeof previousValue === "number" && rawValue.trim() !== "") {
      let normalized = rawValue.trim().replace(/\s/g, "");
      if (normalized.includes(",") && normalized.includes(".")) {
        normalized = normalized.lastIndexOf(",") > normalized.lastIndexOf(".")
          ? normalized.replace(/\./g, "").replace(",", ".")
          : normalized.replace(/,/g, "");
      } else if (normalized.includes(",")) {
        normalized = normalized.replace(",", ".");
      }
      if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(normalized)) {
        const parsed = Number(normalized);
        if (Number.isFinite(parsed)) nextValue = parsed;
      }
    } else if (typeof previousValue === "boolean" && rawValue.trim() !== "") {
      const normalized = rawValue.trim().toLocaleLowerCase("pt-BR");
      if (normalized === "true" || normalized === "verdadeiro") nextValue = true;
      if (normalized === "false" || normalized === "falso") nextValue = false;
    }

    if (Object.is(previousValue, nextValue)) return;
    setEditableSheets((current) => current.map((sheet, index) => {
      if (index !== sheetIndex) return sheet;
      return {
        ...sheet,
        rows: sheet.rows.map((row, rowIndexInSheet) =>
          rowIndexInSheet !== rowIndex
            ? row
            : row.map((value, cellIndex) =>
                cellIndex === columnIndex ? nextValue : value
              )
        ),
      };
    }));
    setHasDraftChanges(true);
    setAnalysisResult(null);
    setNotice("Há alterações na planilha. Salve a nova versão antes de analisar.");
  }

  function addBlankRow() {
    const sheet = editableSheets[activeSheet];
    if (!sheet || sheet.rows.length >= 5000) return;
    const newRowIndex = sheet.rows.length;
    setEditableSheets((current) => current.map((item, index) =>
      index === activeSheet
        ? { ...item, rows: [...item.rows, item.columns.map(() => null)] }
        : item
    ));
    setPreviewPage(Math.floor(newRowIndex / 25));
    setHasDraftChanges(true);
    setAnalysisResult(null);
    setNotice("Linha em branco adicionada. Preencha as células e salve a nova versão.");
  }

  function clearEditableRows() {
    const sheet = editableSheets[activeSheet];
    if (!sheet || sheet.rows.length === 0) return;
    if (!window.confirm("Remover todos os registros desta cópia de trabalho e manter apenas os cabeçalhos? O arquivo original continuará preservado.")) return;

    setEditableSheets((current) => current.map((item, index) =>
      index === activeSheet ? { ...item, rows: [] } : item
    ));
    setPreviewPage(0);
    setEditingCell(null);
    setHasDraftChanges(true);
    setAnalysisResult(null);
    setNotice("Registros removidos da cópia de trabalho. Os cabeçalhos foram mantidos; adicione novas linhas para preencher manualmente.");
  }

  function removeEditableRow(rowIndex: number) {
    const sheet = editableSheets[activeSheet];
    if (!sheet || rowIndex < 0 || rowIndex >= sheet.rows.length) return;
    if (!window.confirm("Excluir a linha " + String(rowIndex + 2) + " da nova versão?")) return;

    setEditableSheets((current) => current.map((item, index) =>
      index === activeSheet
        ? { ...item, rows: item.rows.filter((_, currentIndex) => currentIndex !== rowIndex) }
        : item
    ));
    setPreviewPage((page) => Math.min(page, Math.max(0, Math.ceil((sheet.rows.length - 1) / 25) - 1)));
    setHasDraftChanges(true);
    setAnalysisResult(null);
    setNotice("Linha removida da cópia de trabalho. Salve para aplicar a alteração.");
  }

  function removeEditableColumn(columnIndex: number) {
    const sheet = editableSheets[activeSheet];
    if (!sheet || sheet.columns.length <= 1) {
      setError("A planilha precisa manter pelo menos uma coluna.");
      return;
    }
    const columnName = sheet.columns[columnIndex];
    if (!window.confirm("Excluir a coluna “" + columnName + "” e todos os valores dela na nova versão?")) return;

    setEditableSheets((current) => current.map((item, index) =>
      index === activeSheet
        ? {
            ...item,
            columns: item.columns.filter((_, currentIndex) => currentIndex !== columnIndex),
            rows: item.rows.map((row) => row.filter((_, currentIndex) => currentIndex !== columnIndex)),
          }
        : item
    ));
    setHasDraftChanges(true);
    setAnalysisResult(null);
    setNotice("Coluna removida da cópia de trabalho. Salve para aplicar a alteração.");
  }

  function addEditableColumn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const sheet = editableSheets[activeSheet];
    const name = newColumnName.trim();
    if (!sheet || !name) return;
    if (sheet.columns.length >= 100) {
      setError("O limite permitido é de 100 colunas por aba.");
      return;
    }
    if (sheet.columns.some((column) => column.trim().toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR"))) {
      setError("Já existe uma coluna com esse nome nesta aba.");
      return;
    }

    setEditableSheets((current) => current.map((item, index) =>
      index === activeSheet
        ? {
            ...item,
            columns: [...item.columns, name],
            rows: item.rows.map((row) => [...row, null]),
          }
        : item
    ));
    setNewColumnName("");
    setAddingColumn(false);
    setHasDraftChanges(true);
    setAnalysisResult(null);
    setNotice("Coluna adicionada. Preencha os valores e salve a nova versão.");
  }

  function discardEditableChanges() {
    if (!hasDraftChanges) return;
    if (!window.confirm("Descartar todas as alterações feitas nesta cópia de trabalho?")) return;
    const restored = cloneEditableSheets(originalEditableSheets);
    setEditableSheets(restored);
    setHasDraftChanges(false);
    setEditingCell(null);
    setPreviewPage(0);
    setAnalysisResult(null);
    setError("");
    setNotice("Alterações descartadas. A planilha original foi mantida.");
  }

  async function saveEditedSpreadsheet() {
    if (!file || !importResult || !hasDraftChanges || busy) return;

    setBusy(true);
    setError("");
    setNotice("Salvando uma nova versão da planilha...");

    try {
      const snapshot = cloneEditableSheets(editableSheets);
      const editedFile = buildEditedSpreadsheetFile(file, snapshot);
      if (editedFile.size === 0 || editedFile.size > 10 * 1024 * 1024) {
        throw new Error("A versão editada precisa ter até 10 MB para ser salva.");
      }

      const form = new FormData();
      form.append("file", editedFile);
      const response = await fetch("/api/kael/spreadsheets/import", {
        method: "POST",
        headers: { "X-KAEL-Upload-Intent": "kael-ui-v1" },
        body: form,
      });
      const result = await readApiResponse<ImportResult>(response);
      if (!result.sheets?.length || result.sheets.length !== snapshot.length) {
        throw new Error("A KAEL não confirmou todas as abas da nova versão editada.");
      }

      setFile(editedFile);
      setImportResult(result);
      setEditableSheets(snapshot);
      setOriginalEditableSheets(cloneEditableSheets(snapshot));
      setHasDraftChanges(false);
      setEditingCell(null);
      setAnalysisResult(null);
      setSelectedArchivedDocument(null);
      rememberActiveSpreadsheetDocument(
        result.organization_id || archiveOrganizationId,
        result.document_id
      );
      setNotice("Nova versão salva. O arquivo original continua preservado na biblioteca.");
      await loadArchivedDocuments();
    } catch (cause) {
      const requiresAuthentication =
        typeof cause === "object" &&
        cause !== null &&
        "status" in cause &&
        cause.status === 401;

      if (requiresAuthentication) {
        setError("Entre no painel de acesso que foi aberto. Depois, salve a versão editada novamente.");
        window.dispatchEvent(new Event("kael-auth-required"));
      } else {
        setError(cause instanceof Error ? cause.message : "Não foi possível salvar a versão editada.");
      }
      setNotice("As alterações continuam na cópia de trabalho e ainda não foram arquivadas.");
    } finally {
      setBusy(false);
    }
  }


  const preview = importResult?.sheets[activeSheet];
  const focusPreview =
    searchFocus &&
    preview?.name === searchFocus.sheetName &&
    focusedSearchPreview?.sheetName === searchFocus.sheetName
      ? focusedSearchPreview
      : null;
  const searchPreviewReady =
    Boolean(searchFocus && focusedSearchPreview?.sheetName === searchFocus.sheetName);
  const currentEditableSheet = editableSheets[activeSheet];
  const currentRows = currentEditableSheet?.rows ?? preview?.preview ?? [];
  const previewPageSize = 25;
  const currentRowCount = currentEditableSheet?.rows.length ?? preview?.row_count ?? 0;
  const currentColumnCount = currentEditableSheet?.columns.length ?? preview?.column_count ?? 0;
  const pageCount = Math.max(1, Math.ceil(currentRowCount / previewPageSize));
  const currentPage = Math.min(previewPage, pageCount - 1);
  const pageOffset = currentPage * previewPageSize;
  const tableColumns = focusPreview?.columns ?? currentEditableSheet?.columns ?? preview?.columns ?? [];
  const tableRows = focusPreview?.rows ?? currentRows.slice(pageOffset, pageOffset + previewPageSize);
  const tableRowNumbers =
    focusPreview?.rowNumbers ?? tableRows.map((_, index) => pageOffset + index + 2);
  const canEditPreview = Boolean(currentEditableSheet && !focusPreview && !searchFocus);

  const periodColumnCandidates = useMemo(() => {
    if (!currentEditableSheet) return { date: [] as string[], numeric: [] as string[] };
    const date: string[] = [];
    const numeric: string[] = [];
    currentEditableSheet.columns.forEach((column, columnIndex) => {
      const values = currentEditableSheet.rows.map((row) => row[columnIndex]);
      if (values.some((value) => parseSpreadsheetDate(value) !== null)) date.push(column);
      if (values.some((value) => parseSpreadsheetAmount(value) !== null)) numeric.push(column);
    });
    return { date, numeric };
  }, [currentEditableSheet]);

  const effectivePeriodDateColumn = currentEditableSheet?.columns.includes(periodDateColumn)
    ? periodDateColumn
    : periodColumnCandidates.date.length === 1
      ? periodColumnCandidates.date[0]
      : "";
  const effectivePeriodValueColumn = currentEditableSheet?.columns.includes(periodValueColumn)
    ? periodValueColumn
    : periodColumnCandidates.numeric.length === 1
      ? periodColumnCandidates.numeric[0]
      : "";
  const periodDateIndex = currentEditableSheet?.columns.indexOf(effectivePeriodDateColumn) ?? -1;
  const periodValueIndex = currentEditableSheet?.columns.indexOf(effectivePeriodValueColumn) ?? -1;
  const availablePeriodYears = useMemo(() => {
    if (!currentEditableSheet || periodDateIndex < 0) return [];
    return Array.from(new Set(
      currentEditableSheet.rows
        .map((row) => parseSpreadsheetDate(row[periodDateIndex]))
        .filter((date): date is Date => date !== null)
        .map((date) => date.getFullYear())
    )).sort((a, b) => a - b);
  }, [currentEditableSheet, periodDateIndex]);
  const effectivePeriodYear = availablePeriodYears.includes(Number(periodYear))
    ? periodYear
    : availablePeriodYears.length === 1
      ? String(availablePeriodYears[0])
      : "";

  const selectedMonthNumbers = useMemo(() => selectedPeriodMonths
    .map(Number)
    .filter((month) => Number.isInteger(month) && month >= 1 && month <= 12)
    .sort((a, b) => a - b), [selectedPeriodMonths]);

  const periodCalculation = useMemo(() => {
    if (!currentEditableSheet || periodDateIndex < 0 || periodValueIndex < 0 ||
      !effectivePeriodYear || !selectedMonthNumbers.length) {
      return null;
    }

    const selectedYear = Number(effectivePeriodYear);
    const unitSet = new Set<ParsedSpreadsheetAmount["unit"]>();
    const matchingRows = currentEditableSheet.rows.flatMap((row) => {
      const date = parseSpreadsheetDate(row[periodDateIndex]);
      if (!date || date.getFullYear() !== selectedYear ||
        !selectedMonthNumbers.includes(date.getMonth() + 1)) return [];
      const amount = parseSpreadsheetAmount(row[periodValueIndex]);
      if (amount) unitSet.add(amount.unit);
      return [{ month: date.getMonth() + 1, amount }];
    });

    const months = selectedMonthNumbers.map((month) => {
      const monthRows = matchingRows.filter((row) => row.month === month);
      const values = monthRows.flatMap((row) => row.amount ? [row.amount] : []);
      const monthUnits = new Set(values.map((value) => value.unit));
      return {
        month,
        records: monthRows.length,
        validAmounts: values.length,
        missingAmounts: monthRows.length - values.length,
        total: values.reduce((sum, item) => sum + item.value, 0),
        unit: monthUnits.size === 1 ? Array.from(monthUnits)[0] : null,
        mixedUnits: monthUnits.size > 1,
      };
    });

    const selectedDateRows = currentEditableSheet.rows
      .map((row) => parseSpreadsheetDate(row[periodDateIndex]))
      .filter((date) => date !== null);
    const invalidDateRows = currentEditableSheet.rows.length - selectedDateRows.length;
    const mixedUnits = unitSet.size > 1;

    return {
      months,
      records: matchingRows.length,
      values: matchingRows.filter((row) => row.amount !== null).length,
      missingAmounts: matchingRows.filter((row) => row.amount === null).length,
      total: months.reduce((sum, item) => sum + item.total, 0),
      unit: unitSet.size === 1 ? Array.from(unitSet)[0] : null,
      mixedUnits,
      invalidDateRows,
    };
  }, [currentEditableSheet, periodDateIndex, periodValueIndex, effectivePeriodYear, selectedMonthNumbers]);

  const analysis = analysisResult?.sheets[activeSheet];
  const dashboard = analysis?.dashboard;
  const kpis = dashboard?.kpis;
  const hasAnalysis = Boolean(analysis && dashboard && kpis);

  return (
    <section className="spreadsheetImport">
      <header className="siHeading" hidden={!legacyMode && activePanel !== "workspace"}>
        <div>
          <div className="siEyebrow">
            <FileSpreadsheet size={15} />
            ANÁLISE DE ARQUIVOS
          </div>
          <h2>Importe seus dados para a KAEL.</h2>
          <p>Envie uma planilha e gere indicadores reais.</p>
        </div>
        <span className="siStatus">PROCESSAMENTO REAL</span>
      </header>

      <div className="siViewPanel siLibraryView" hidden={!legacyMode && activePanel !== "library"}>
      <section className="siLibrary" aria-label="Biblioteca de arquivos salvos">
        <header className="siLibraryHeading">
          <div>
            <span className="siEyebrow"><FolderOpen size={14} /> BIBLIOTECA DO WORKSPACE</span>
            <h3>Arquivos salvos</h3>
            <p>Seus documentos permanecem disponíveis depois que você troca de tela ou entra novamente.</p>
          </div>
          <div className="siLibraryHeadingActions">
            {archivedDocuments.length > 0 && (
              <button
                type="button"
                className="siLibrarySelect"
                onClick={() => {
                  setSelectionMode((current) => !current);
                  setSelectedArchivedIds([]);
                }}
                disabled={deleteBusy}
              >
                {selectionMode ? "Cancelar" : "Selecionar"}
              </button>
            )}
            <button
              type="button"
              className="siLibraryRefresh"
              onClick={() => void loadArchivedDocuments()}
              disabled={libraryBusy || deleteBusy}
              aria-label="Atualizar arquivos salvos"
            >
              <RefreshCw size={15} className={libraryBusy ? "siSpin" : ""} />
              Atualizar
            </button>
          </div>
        </header>

        {libraryError && (
          <div className="siNotice siNoticeError" role="alert">
            <AlertTriangle size={16} />
            <span>{libraryError}</span>
          </div>
        )}

        {selectionMode && archivedDocuments.length > 0 && (
          <div className="siSelectionBar">
            <label>
              <input
                type="checkbox"
                checked={
                  archivedDocuments.length > 0 &&
                  archivedDocuments.every((document) =>
                    selectedArchivedIds.includes(document.id)
                  )
                }
                onChange={toggleAllArchivedSelection}
                disabled={deleteBusy}
              />
              Selecionar todos
            </label>
            <span>{selectedArchivedIds.length} selecionada(s)</span>
            <button
              type="button"
              className="siDeleteSelected"
              onClick={() => void deleteSelectedArchivedDocuments()}
              disabled={selectedArchivedIds.length === 0 || deleteBusy}
            >
              {deleteBusy ? <RefreshCw size={15} className="siSpin" /> : <Trash2 size={15} />}
              {deleteBusy ? "Excluindo..." : "Excluir selecionadas"}
            </button>
          </div>
        )}

        {libraryBusy && archivedDocuments.length === 0 ? (
          <div className="siLibraryEmpty">
            <RefreshCw size={17} className="siSpin" />
            <span>Carregando documentos arquivados...</span>
          </div>
        ) : archivedDocuments.length > 0 ? (
          <div className="siLibraryList">
            {archivedDocuments.map((document) => (
              <div className="siLibraryEntry" key={document.id}>
                {selectionMode && (
                  <input
                    className="siLibraryCheckbox"
                    type="checkbox"
                    checked={selectedArchivedIds.includes(document.id)}
                    onChange={() => toggleArchivedSelection(document.id)}
                    disabled={deleteBusy}
                    aria-label={`Selecionar ${document.original_filename}`}
                  />
                )}
                <button
                  type="button"
                  className={
                    "siLibraryItem" +
                    (selectedArchivedDocument?.id === document.id ? " is-selected" : "")
                  }
                  onClick={() => {
                    onPanelChange("workspace");
                    void openArchivedDocument(document);
                  }}
                  disabled={detailBusy || deleteBusy}
                >
                  <span className="siLibraryFileIcon"><FileSpreadsheet size={18} /></span>
                  <span className="siLibraryFileInfo">
                    <strong>{document.original_filename}</strong>
                    <small>
                      {document.file_format.toUpperCase()} · {formatFileSize(document.size_bytes)}
                    </small>
                    <small><Clock3 size={11} /> {formatArchiveDate(document.created_at)}</small>
                  </span>
                  <span className="siLibraryOpen">
                    {detailBusy && selectedArchivedDocument?.id === document.id
                      ? <RefreshCw size={15} className="siSpin" />
                      : <FolderOpen size={16} />}
                  </span>
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="siLibraryEmpty">
            <FolderOpen size={20} />
            <strong>{libraryBusy ? "Atualizando biblioteca..." : "Nenhum arquivo arquivado ainda"}</strong>
            <span>Quando você importar uma planilha, ela aparecerá aqui.</span>
          </div>
        )}
      </section>
      </div>

      <div className="siViewPanel siWorkspaceView" hidden={!legacyMode && activePanel !== "workspace"}>
      {selectedArchivedDocument && (
        <article className="siPanel siArchiveSelected">
          <div>
            <span className="siEyebrow">ARQUIVO RECUPERADO</span>
            <h3>{selectedArchivedDocument.original_filename}</h3>
            <p>
              {selectedArchivedDocument.file_format.toUpperCase()} · {formatFileSize(selectedArchivedDocument.size_bytes)}
              {" · "}Salvo em {formatArchiveDate(selectedArchivedDocument.created_at)}
            </p>
          </div>
          <span className="siFileBadge">
            {analysisResult ? "ANÁLISE DISPONÍVEL" : "ARQUIVADO"}
          </span>
        </article>
      )}

      {detailBusy && !file && (
        <div className="siNotice siRestoreLoading" role="status">
          <RefreshCw size={16} className="siSpin" />
          <span>Restaurando sua última planilha e preparando a prévia...</span>
        </div>
      )}

      {(libraryBusy || detailBusy) && !file && (
        <div className="siNotice" role="status">
          <RefreshCw size={16} className="siSpin" />
          <span>
            {detailBusy
              ? "Abrindo sua última planilha e preparando a prévia..."
              : "Verificando seus arquivos salvos..."}
          </span>
        </div>
      )}

      <article className="siUploadPanel">
        <div className="siUploadIcon">
          <Upload size={22} />
        </div>

        <div className="siUploadText">
          <strong>Selecione sua planilha</strong>
          <span>XLS, XLSX, XLSM ou CSV · Até 10 MB</span>
          {file && <small>{file.name}</small>}
        </div>

        <input
          ref={inputRef}
          className="siHiddenInput"
          type="file"
          accept=".xls,.xlsx,.xlsm,.csv"
          onChange={(event) => {
            selectFile(event.target.files?.[0] ?? null);
            event.currentTarget.value = "";
          }}
        />

        <button
          type="button"
          className="siSecondaryButton"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          Escolher arquivo
        </button>
      </article>

      <div className="siActions">
        <button
          type="button"
          className="siPrimaryButton"
          disabled={!file || busy || hasDraftChanges}
          onClick={importFile}
        >
          {busy ? <RefreshCw size={16} /> : <FileSpreadsheet size={16} />}
          {busy ? "Lendo..." : "Ler arquivo"}
        </button>

        <button
          type="button"
          className="siAnalyzeButton"
          disabled={!file || !importResult || busy || hasDraftChanges}
          onClick={analyzeFile}
        >
          <BarChart3 size={16} />
          Analisar dados
        </button>
      </div>

      <div className="siNotice" role="status">
        {error ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
        <span>{error || notice}</span>
      </div>
    
      {importResult && preview && (
        <article className="siPanel">
          <span className="siEyebrow">PRÉVIA DO ARQUIVO</span>
          <h3>{importResult.filename}</h3>
          <p>
            {currentRowCount} registros · {currentColumnCount} colunas
          </p>

          {importResult.sheets.length > 1 && (
            <div className="siSheetTabs">
              {importResult.sheets.map((sheet, index) => (
                <button
                  type="button"
                  key={`${sheet.name}-${index}`}
                  className={activeSheet === index ? "siTabActive" : ""}
                  onClick={() => {
                    setActiveSheet(index);
                    setPreviewPage(0);
                    setEditingCell(null);
                  }}
                >
                  {sheet.name}
                </button>
              ))}
            </div>
          )}

          {searchFocus && (
            <div className="siSearchFocusNotice" role="status">
              <span className="siSearchFocusIcon"><Search size={16} /></span>
              <div>
                <strong>Resultado da pesquisa selecionado</strong>
                <p>
                  <mark className="siSearchMatchText">{searchFocus.query}</mark>
                  {" · "}{searchFocus.sheetName}{" · "}linha {searchFocus.rowNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onClearSearchFocus?.()}
                aria-label="Remover destaque da pesquisa"
                title="Remover destaque"
              >
                <X size={16} />
              </button>
            </div>
          )}
          {searchFocus && !searchPreviewReady && !searchPreviewError && (
            <p className="siSearchFocusLoading">Localizando a linha correspondente na planilha...</p>
          )}
          {searchPreviewError && (
            <p className="siSearchFocusError" role="status">{searchPreviewError}</p>
          )}

          {canEditPreview && (
            <section className="siEditorToolbar" aria-label="Editar dados da planilha">
              <div className="siEditorToolbarIntro">
                <div>
                  <strong>EDIÇÃO DA PLANILHA</strong>
                  <small>Clique em uma célula para alterar. Apague o conteúdo para deixá-la vazia.</small>
                </div>
                <span className={hasDraftChanges ? "siEditorDirty" : "siEditorClean"}>
                  {hasDraftChanges ? "ALTERAÇÕES PENDENTES" : "CÓPIA DE TRABALHO"}
                </span>
              </div>
              <div className="siEditorToolbarActions">
                <button type="button" onClick={addBlankRow} disabled={busy || currentRowCount >= 5000}>
                  <Plus size={14} /> Nova linha
                </button>
                <button type="button" onClick={clearEditableRows} disabled={busy || currentRowCount === 0}>
                  <Trash2 size={14} /> Limpar registros
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingColumn((value) => !value);
                    setError("");
                  }}
                  disabled={busy || currentColumnCount >= 100}
                >
                  <Plus size={14} /> Nova coluna
                </button>
                <button type="button" onClick={discardEditableChanges} disabled={!hasDraftChanges || busy}>
                  Descartar
                </button>
                <button
                  type="button"
                  className="siEditorSave"
                  onClick={() => void saveEditedSpreadsheet()}
                  disabled={!hasDraftChanges || busy}
                >
                  {busy ? <RefreshCw size={14} className="siSpin" /> : <Save size={14} />}
                  {busy ? "Salvando..." : "Salvar alterações"}
                </button>
              </div>
              {addingColumn && (
                <form className="siAddColumnForm" onSubmit={addEditableColumn}>
                  <label htmlFor="si-new-column-name">Nome da nova coluna</label>
                  <input
                    id="si-new-column-name"
                    value={newColumnName}
                    onChange={(event) => setNewColumnName(event.target.value)}
                    placeholder="Digite o nome da coluna"
                    maxLength={80}
                    autoFocus
                  />
                  <button type="submit" disabled={!newColumnName.trim() || busy}>Adicionar</button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingColumn(false);
                      setNewColumnName("");
                    }}
                  >
                    Cancelar
                  </button>
                </form>
              )}
              <p className="siEditorSafetyNote">
                As alterações são salvas em uma nova versão focada nos valores. O arquivo original permanece na biblioteca; fórmulas e formatação avançada não são preservadas nesta cópia editada.
              </p>
            </section>
          )}

          <div className="siTableWrap">
            <table className="siTable">
              <thead>
                <tr>
                  <th className="siRowNumberHead">Linha</th>
                  {tableColumns.map((column, index) => (
                    <th
                      key={index}
                      className={
                        focusPreview && searchFocus?.matchingColumnIndexes.includes(index)
                          ? "is-search-cell siColumnHead"
                          : "siColumnHead"
                      }
                    >
                      <div className="siColumnHeadContent">
                        <span>
                          {focusPreview && searchFocus
                            ? highlightSpreadsheetText(column, searchFocus.query)
                            : column}
                        </span>
                        {canEditPreview && (
                          <button
                            type="button"
                            className="siDeleteColumnButton"
                            onClick={() => removeEditableColumn(index)}
                            disabled={busy || currentColumnCount <= 1}
                            aria-label={"Excluir coluna " + column}
                            title={"Excluir coluna " + column}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tableRows.length === 0 && (
                  <tr>
                    <td className="siNoRows" colSpan={tableColumns.length + 1}>
                      Nenhum registro nesta aba. Use “Nova linha” para começar.
                    </td>
                  </tr>
                )}
                {tableRows.map((row, rowIndex) => {
                  const rowNumber = tableRowNumbers[rowIndex];
                  const absoluteRowIndex = focusPreview ? rowNumber - 2 : pageOffset + rowIndex;
                  const isMatchingRow =
                    Boolean(focusPreview && searchFocus && rowNumber === searchFocus.rowNumber);

                  return (
                    <tr
                      key={rowNumber}
                      className={isMatchingRow ? "is-search-match" : undefined}
                    >
                      <td className="siRowNumber">
                        <span>{rowNumber}</span>
                        {canEditPreview && (
                          <button
                            type="button"
                            className="siDeleteRowButton"
                            onClick={() => removeEditableRow(absoluteRowIndex)}
                            disabled={busy}
                            aria-label={"Excluir linha " + rowNumber}
                            title={"Excluir linha " + rowNumber}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </td>
                      {tableColumns.map((column, columnIndex) => {
                        const cellValue = row[columnIndex];
                        const isMatchingCell = Boolean(
                          isMatchingRow &&
                          searchFocus?.matchingColumnIndexes.includes(columnIndex)
                        );
                        const isEditing =
                          editingCell?.sheetIndex === activeSheet &&
                          editingCell.rowIndex === absoluteRowIndex &&
                          editingCell.columnIndex === columnIndex &&
                          canEditPreview;

                        return (
                          <td
                            key={columnIndex}
                            className={isMatchingCell ? "is-search-cell" : undefined}
                          >
                            {isEditing ? (
                              <input
                                className="siCellEditor"
                                value={cellValue == null ? "" : String(cellValue)}
                                onChange={(event) =>
                                  updateEditableCell(activeSheet, absoluteRowIndex, columnIndex, event.target.value)
                                }
                                onBlur={() => setEditingCell(null)}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    event.preventDefault();
                                    setEditingCell(null);
                                  }
                                }}
                                aria-label={"Editar linha " + rowNumber + ", coluna " + column}
                                autoFocus
                              />
                            ) : (
                              <button
                                type="button"
                                className={"siEditableCell" + (cellValue == null || cellValue === "" ? " is-empty" : "")}
                                disabled={!canEditPreview || busy}
                                onClick={() => setEditingCell({
                                  sheetIndex: activeSheet,
                                  rowIndex: absoluteRowIndex,
                                  columnIndex,
                                })}
                                aria-label={"Editar linha " + rowNumber + ", coluna " + column}
                                title={canEditPreview ? "Toque para editar esta célula" : undefined}
                              >
                                {cellValue == null || cellValue === ""
                                  ? "—"
                                  : isMatchingCell && searchFocus
                                    ? highlightSpreadsheetText(String(cellValue), searchFocus.query)
                                    : String(cellValue)}
                              </button>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!focusPreview && currentEditableSheet && (
            <div className="siEditorPagination">
              <span>
                {currentRowCount === 0
                  ? "Nenhum registro"
                  : "Exibindo " + String(pageOffset + 1) + "–" + String(Math.min(pageOffset + tableRows.length, currentRowCount)) + " de " + String(currentRowCount) + " registros"}
              </span>
              <div>
                <button
                  type="button"
                  onClick={() => setPreviewPage((page) => Math.max(0, page - 1))}
                  disabled={currentPage === 0}
                  aria-label="Página anterior"
                >
                  <ChevronLeft size={15} />
                </button>
                <small>{String(currentPage + 1)} / {String(pageCount)}</small>
                <button
                  type="button"
                  onClick={() => setPreviewPage((page) => Math.min(pageCount - 1, page + 1))}
                  disabled={currentPage >= pageCount - 1}
                  aria-label="Próxima página"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </article>
      )}

      {currentEditableSheet && importResult && (
        <section className="siPeriodPanel" aria-label="Cálculo por mês">
          <header className="siPeriodHeader">
            <div>
              <span className="siEyebrow">ANÁLISE POR PERÍODO</span>
              <h3>Quanto foi o total em cada mês?</h3>
              <p>Escolha a coluna de datas e a coluna de valores. A KAEL soma somente os registros encontrados.</p>
            </div>
            <span className="siPeriodChip"><BarChart3 size={13} /> CÁLCULO DA PLANILHA</span>
          </header>

          <div className="siPeriodFields">
            <label className="siPeriodField">
              <span>Coluna de data</span>
              <select value={effectivePeriodDateColumn} onChange={(event) => setPeriodDateColumn(event.target.value)}>
                <option value="">Selecione a coluna de datas</option>
                {currentEditableSheet.columns.map((column, index) => (
                  <option key={index} value={column}>{column}</option>
                ))}
              </select>
            </label>

            <label className="siPeriodField">
              <span>Coluna de valores</span>
              <select value={effectivePeriodValueColumn} onChange={(event) => setPeriodValueColumn(event.target.value)}>
                <option value="">Selecione a coluna de valores</option>
                {currentEditableSheet.columns.map((column, index) => (
                  <option key={index} value={column}>{column}</option>
                ))}
              </select>
            </label>

            <label className="siPeriodField">
              <span>Ano</span>
              <select
                value={effectivePeriodYear}
                onChange={(event) => setPeriodYear(event.target.value)}
                disabled={!effectivePeriodDateColumn || availablePeriodYears.length === 0}
              >
                <option value="">Selecione o ano</option>
                {availablePeriodYears.map((year) => (
                  <option key={year} value={String(year)}>{year}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="siPeriodMonthSection">
            <div className="siPeriodMonthHeading">
              <strong>Meses para comparar</strong>
              <small>Você pode marcar um ou vários meses.</small>
            </div>
            <div className="siPeriodMonths">
              {periodMonthOptions.map((month) => {
                const selected = selectedPeriodMonths.includes(month.value);
                return (
                  <label className={"siPeriodMonth" + (selected ? " is-selected" : "")} key={month.value}>
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={(event) => {
                        setSelectedPeriodMonths((current) =>
                          event.target.checked
                            ? Array.from(new Set([...current, month.value]))
                            : current.filter((value) => value !== month.value)
                        );
                      }}
                    />
                    <span>{month.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {!effectivePeriodDateColumn && (
            <p className="siPeriodHint">Selecione qual coluna contém as datas dos lançamentos.</p>
          )}
          {effectivePeriodDateColumn && availablePeriodYears.length === 0 && (
            <p className="siPeriodHint">Não reconheci datas nessa coluna. Use datas como 15/01/2026 ou 2026-01-15.</p>
          )}
          {!effectivePeriodValueColumn && (
            <p className="siPeriodHint">Selecione a coluna que contém os valores que deseja somar, como despesas ou custos.</p>
          )}
          {effectivePeriodDateColumn && availablePeriodYears.length > 1 && !effectivePeriodYear && (
            <p className="siPeriodHint">A coluna contém mais de um ano. Escolha o ano para não misturar períodos diferentes.</p>
          )}
          {selectedPeriodMonths.length === 0 && (
            <p className="siPeriodHint">Marque pelo menos um mês para calcular.</p>
          )}

          {periodCalculation && (
            <div className="siPeriodResults">
              <div className="siPeriodSummary">
                <div className="siPeriodTotal">
                  <span>TOTAL DOS MESES SELECIONADOS</span>
                  <strong>
                    {periodCalculation.mixedUnits
                      ? "Unidades misturadas"
                      : periodCalculation.values > 0
                        ? formatPeriodAmount(periodCalculation.total, periodCalculation.unit)
                        : "—"}
                  </strong>
                  <small>{effectivePeriodYear} · {selectedPeriodMonths.length} mês(es) selecionado(s)</small>
                </div>
                <div className="siPeriodStat">
                  <span>Registros encontrados</span>
                  <strong>{numberFormat.format(periodCalculation.records)}</strong>
                </div>
                <div className="siPeriodStat">
                  <span>Valores somados</span>
                  <strong>{numberFormat.format(periodCalculation.values)}</strong>
                </div>
              </div>

              <div className="siPeriodTableWrap">
                <table className="siPeriodTable">
                  <thead>
                    <tr>
                      <th>Mês</th>
                      <th>Total calculado</th>
                      <th>Registros</th>
                      <th>Sem valor numérico</th>
                    </tr>
                  </thead>
                  <tbody>
                    {periodCalculation.months.map((item) => (
                      <tr key={item.month}>
                        <td>{periodMonthOptions.find((month) => Number(month.value) === item.month)?.label}</td>
                        <td className="siPeriodAmount">
                          {item.records === 0
                            ? "Sem registros"
                            : item.mixedUnits
                              ? "Unidades misturadas"
                              : item.validAmounts > 0
                                ? formatPeriodAmount(item.total, item.unit)
                                : "Sem valores numéricos"}
                        </td>
                        <td>{numberFormat.format(item.records)}</td>
                        <td>{numberFormat.format(item.missingAmounts)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th>Total</th>
                      <th>
                        {periodCalculation.mixedUnits
                          ? "Unidades misturadas"
                          : periodCalculation.values > 0
                            ? formatPeriodAmount(periodCalculation.total, periodCalculation.unit)
                            : "—"}
                      </th>
                      <th>{numberFormat.format(periodCalculation.records)}</th>
                      <th>{numberFormat.format(periodCalculation.missingAmounts)}</th>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {periodCalculation.mixedUnits && (
                <p className="siPeriodWarning">A coluna contém unidades ou moedas diferentes. A KAEL não soma valores incompatíveis automaticamente.</p>
              )}
              {periodCalculation.records === 0 && (
                <p className="siPeriodHint">Nenhum registro foi encontrado para o ano e os meses selecionados.</p>
              )}
              {periodCalculation.invalidDateRows > 0 && (
                <p className="siPeriodFootnote">
                  {numberFormat.format(periodCalculation.invalidDateRows)} linha(s) sem data reconhecida foram deixadas fora do cálculo.
                </p>
              )}
              {periodCalculation.missingAmounts > 0 && (
                <p className="siPeriodFootnote">
                  {numberFormat.format(periodCalculation.missingAmounts)} registro(s) do período não tinham valor numérico e não entraram na soma.
                </p>
              )}
            </div>
          )}
          <p className="siPeriodDisclaimer">O cálculo considera os dados desta aba e a coluna de valores escolhida. Nenhuma despesa ou categoria é presumida pela KAEL.</p>
        </section>
      )}

      </div>

      <div className="siViewPanel siAnalysisView" hidden={!legacyMode && activePanel !== "analysis"}>
      {!hasAnalysis && (
        <div className="siAnalysisEmpty" role="status">
          <span className="siAnalysisEmptyIcon"><BarChart3 size={22} /></span>
          <strong>Suas análises aparecerão aqui.</strong>
          <p>Abra uma planilha, selecione “Analisar dados” e a KAEL apresentará somente os resultados calculados a partir do arquivo.</p>
          <button type="button" onClick={() => onPanelChange("workspace")}>
            <FileSpreadsheet size={15} /> Ir para minha planilha
          </button>
        </div>
      )}

      {analysis && dashboard && kpis && (
        <section className="siResults">
          <span className="siEyebrow">RESULTADOS CALCULADOS</span>
          <h3>{analysis.insights.headline}</h3>

          <div className="siKpis">
            <div className="siKpi">
              <span>Registros</span>
              <strong>{numberFormat.format(kpis.total_records)}</strong>
            </div>

            <div className="siKpi">
              <span>Completude</span>
              <strong>
                {kpis.completeness_percent === null
                  ? "—"
                  : `${numberFormat.format(kpis.completeness_percent)}%`}
              </strong>
            </div>

            <div className="siKpi">
              <span>Células vazias</span>
              <strong>{numberFormat.format(kpis.missing_cells)}</strong>
            </div>

            <div className="siKpi">
              <span>Linhas repetidas</span>
              <strong>{numberFormat.format(kpis.duplicate_rows)}</strong>
            </div>
          </div>
        </section>
      )}


          {dashboard && dashboard.numeric_metrics.length > 0 && (
            <article className="siPanel">
              <span className="siEyebrow">CÁLCULOS POR COLUNA</span>
              <h3>Indicadores numéricos</h3>

              <div className="siMetricList">
                {dashboard.numeric_metrics.map((metric) => (
                  <div className="siMetric" key={metric.column}>
                    <strong>{metric.column}</strong>

                    <div>
                      <span>Soma</span>
                      <b>{formatMetric(metric.sum, metric.unit)}</b>
                    </div>

                    <div>
                      <span>Média</span>
                      <b>{formatMetric(metric.average, metric.unit)}</b>
                    </div>

                    <div>
                      <span>Mediana</span>
                      <b>{formatMetric(metric.median, metric.unit)}</b>
                    </div>

                    <div>
                      <span>Mínimo / Máximo</span>
                      <b>
                        {formatMetric(metric.minimum, metric.unit)} / {formatMetric(metric.maximum, metric.unit)}
                      </b>
                    </div>
                  </div>
                ))}
              </div>
            </article>
          )}


          {dashboard && dashboard.charts.map((chart, index) => {
            const maximum = Math.max(
              1,
              ...chart.data.map((item) => item.count)
            );

            return (
              <article className="siPanel" key={`${chart.title}-${index}`}>
                <span className="siEyebrow">DISTRIBUIÇÃO</span>
                <h3>{chart.title}</h3>

                <div className="siBars">
                  {chart.data.map((item) => (
                    <div className="siBarRow" key={item.category}>
                      <span title={item.category}>{item.category}</span>

                      <div className="siBarTrack">
                        <i
                          style={{
                            width: `${(item.count / maximum) * 100}%`,
                          }}
                        />
                      </div>

                      <b>{item.count}</b>
                    </div>
                  ))}
                </div>
              </article>
            );
          })}


      {analysis && (
        <article className="siPanel">
          <span className="siEyebrow">LEITURA DA KAEL</span>
          <h3>Observações e verificações</h3>

          {analysis.insights.findings.map((finding, index) => (
            <div className="siFinding" key={`${finding.code}-${index}`}>
              <strong>{finding.title}</strong>
              <p>{finding.description}</p>
            </div>
          ))}

          {analysis.insights.limitations.map((limitation, index) => (
            <p className="siFootnote" key={index}>{limitation}</p>
          ))}
        </article>
      )}
      </div>

</section>
  );

}
