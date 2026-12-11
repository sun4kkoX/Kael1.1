"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Bell,
  CalendarDays,
  FileSpreadsheet,
  FolderOpen,
  LayoutDashboard,
  Library,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import * as XLSX from "xlsx";
import "./global-search.css";

type ModuleId =
  | "dashboard"
  | "sheets"
  | "intelligence"
  | "calendar"
  | "notifications"
  | "results"
  | "library"
  | "team";

type SearchFilter = "all" | "kael" | "sheets" | "reminders";

type ReminderSearchItem = {
  id: string;
  title: string;
  date: string;
  time: string;
};

type ArchiveSearchItem = {
  id: string;
  filename: string;
  format: string;
  createdAt: string;
};

type SearchSheetRow = {
  rowNumber: number;
  values: string[];
};

type SearchSheet = {
  name: string;
  columns: string[];
  rows: SearchSheetRow[];
};

type SpreadsheetSearchFocus = {
  query: string;
  sheetName: string;
  rowNumber: number;
  matchingColumnIndexes: number[];
};

type SearchResult = {
  id: string;
  title: string;
  description: string;
  category: "kael" | "sheets" | "reminders";
  target: ModuleId;
  icon: LucideIcon;
  searchFocus?: SpreadsheetSearchFocus;
};

type GlobalSearchProps = {
  onNavigate: (module: ModuleId, focus?: SpreadsheetSearchFocus) => void;
  reminders: ReminderSearchItem[];
  workbookFile: File | null;
  archivedDocuments: ArchiveSearchItem[];
};

const searchableFeatures: Array<SearchResult & { keywords: string }> = [
  {
    id: "dashboard",
    title: "Dashboard",
    description: "Painel geral, indicadores e atividade da operação.",
    keywords: "início inicio visão geral resumo painel kpis métricas atividade atalhos",
    category: "kael",
    target: "dashboard",
    icon: LayoutDashboard,
  },
  {
    id: "sheets",
    title: "Planilhas inteligentes",
    description: "Importação de arquivos, tabelas, linhas, colunas e dados.",
    keywords: "excel xls xlsx xlsm csv importar arquivo tabela dados células celulas registros valores",
    category: "sheets",
    target: "sheets",
    icon: FileSpreadsheet,
  },
  {
    id: "intelligence",
    title: "Inteligência",
    description: "Análises operacionais, gráficos e indicadores.",
    keywords: "bi business intelligence gráficos graficos análise analise insights indicadores",
    category: "kael",
    target: "intelligence",
    icon: Activity,
  },
  {
    id: "calendar",
    title: "Calendário",
    description: "Agenda, datas e criação de lembretes.",
    keywords: "agenda datas mês mes semana compromissos novo lembrete",
    category: "kael",
    target: "calendar",
    icon: CalendarDays,
  },
  {
    id: "notifications",
    title: "Notificações",
    description: "Central de avisos e lembretes cadastrados.",
    keywords: "avisos alertas notificações notificacoes lembretes pendências",
    category: "kael",
    target: "notifications",
    icon: Bell,
  },
  {
    id: "results",
    title: "Resultados e evolução",
    description: "Histórico de análises, evolução dos valores e registros por período.",
    keywords: "resultados evolução evolucao valores período periodo datas auditoria linhas registros gráficos graficos somas médias moedas percentuais",
    category: "kael",
    target: "results",
    icon: Activity,
  },
  {
    id: "library",
    title: "Biblioteca",
    description: "Arquivos salvos, relatórios e documentos.",
    keywords: "acervo arquivos documentos relatórios relatorios planilhas salvos biblioteca",
    category: "kael",
    target: "library",
    icon: Library,
  },
  {
    id: "team",
    title: "Perfil e equipe",
    description: "Conta, preferências visuais e configurações do espaço.",
    keywords: "perfil conta usuário usuario equipe configurações configuracoes aparência aparencia tema segurança seguranca",
    category: "kael",
    target: "team",
    icon: Users,
  },
  {
    id: "precision",
    title: "Modo de precisão",
    description: "Rastreabilidade, dados de origem e validações.",
    keywords: "precisão precisao integridade rastreabilidade origem auditoria segurança seguranca dados reais",
    category: "kael",
    target: "results",
    icon: ShieldCheck,
  },
  {
    id: "document-creator",
    title: "Criador de documentos",
    description: "Criação de arquivos Excel, PDF e PowerPoint.",
    keywords: "criar documento excel pdf powerpoint pptx apresentação apresentacao exportar",
    category: "sheets",
    target: "sheets",
    icon: FileSpreadsheet,
  },
];

const filters: Array<{ id: SearchFilter; label: string }> = [
  { id: "all", label: "Tudo" },
  { id: "kael", label: "KAEL" },
  { id: "sheets", label: "Planilhas" },
  { id: "reminders", label: "Lembretes" },
];

function normalizeSearchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim();
}

function valueToSearchText(value: unknown) {
  if (value === null || value === undefined) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Intl.DateTimeFormat("pt-BR").format(value);
  }
  return String(value).trim();
}

function matchesEveryTerm(value: string, terms: string[]) {
  const normalized = normalizeSearchText(value);
  return terms.every((term) => normalized.includes(term));
}

function highlightSearchText(value: string, query: string) {
  const terms = Array.from(new Set(normalizeSearchText(query).split(/\\s+/).filter(Boolean)));
  if (!value || terms.length === 0) return value;

  const normalizedCharacters: string[] = [];
  const originalRanges: Array<{ start: number; end: number }> = [];
  let originalOffset = 0;

  for (const character of value) {
    const start = originalOffset;
    originalOffset += character.length;
    const normalizedCharacter = character
      .normalize("NFD")
      .replace(/[\\u0300-\\u036f]/g, "")
      .toLocaleLowerCase("pt-BR");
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

  if (ranges.length === 0) return value;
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

  const parts: Array<string | JSX.Element> = [];
  let cursor = 0;
  merged.forEach((range, index) => {
    if (range.start > cursor) parts.push(value.slice(cursor, range.start));
    parts.push(
      <mark className="kw-global-search-match" key={index}>
        {value.slice(range.start, range.end)}
      </mark>
    );
    cursor = range.end;
  });
  if (cursor < value.length) parts.push(value.slice(cursor));
  return parts;
}


function formatReminderDate(value: string) {
  if (!value) return "Data não informada";
  const date = new Date(value + "T12:00:00");
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function buildWorkbookIndex(buffer: ArrayBuffer): SearchSheet[] {
  const workbook = XLSX.read(buffer, {
    type: "array",
    cellDates: true,
    raw: false,
  });

  return workbook.SheetNames.map((sheetName) => {
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) {
      return { name: sheetName, columns: [], rows: [] };
    }

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: true,
    });

    const header = matrix[0] ?? [];
    let columnCount = header.length;
    for (const row of matrix) {
      if (row.length > columnCount) columnCount = row.length;
    }

    const columns = Array.from({ length: columnCount }, (_, index) => {
      return valueToSearchText(header[index]) || "Coluna " + String(index + 1);
    });

    const rows = matrix.slice(1, 5001).map((row, index) => ({
      rowNumber: index + 2,
      values: columns.map((_, columnIndex) =>
        valueToSearchText(row[columnIndex])
      ),
    }));

    return { name: sheetName, columns, rows };
  });
}

export default function GlobalSearch({
  onNavigate,
  reminders,
  workbookFile,
  archivedDocuments,
}: GlobalSearchProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [activeFilter, setActiveFilter] = useState<SearchFilter>("all");
  const [workbookIndex, setWorkbookIndex] = useState<SearchSheet[]>([]);
  const [isIndexing, setIsIndexing] = useState(false);
  const [indexError, setIndexError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setIsOpen(true);
      }
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }

    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  useEffect(() => {
    let cancelled = false;

    async function prepareWorkbookIndex() {
      setWorkbookIndex([]);
      setIndexError("");

      if (!workbookFile) {
        setIsIndexing(false);
        return;
      }

      setIsIndexing(true);

      try {
        const buffer = await workbookFile.arrayBuffer();
        const nextIndex = buildWorkbookIndex(buffer);
        if (!cancelled) setWorkbookIndex(nextIndex);
      } catch {
        if (!cancelled) {
          setIndexError("Não foi possível preparar a pesquisa deste arquivo.");
        }
      } finally {
        if (!cancelled) setIsIndexing(false);
      }
    }

    // Move the state transition out of the synchronous effect body.
    void Promise.resolve().then(prepareWorkbookIndex);

    return () => {
      cancelled = true;
    };
  }, [workbookFile]);

  const normalizedQuery = normalizeSearchText(searchText);
  const queryTerms = normalizedQuery.split(/\s+/).filter(Boolean);
  const queryIsReady = normalizedQuery.length >= 2;

  const resultGroups = useMemo(() => {
    const kael: SearchResult[] = [];
    const sheets: SearchResult[] = [];
    const reminderResults: SearchResult[] = [];

    if (!queryIsReady) return { kael, sheets, reminders: reminderResults };

    for (const feature of searchableFeatures) {
      if (
        (activeFilter === "all" || activeFilter === feature.category) &&
        matchesEveryTerm(
          feature.title + " " + feature.description + " " + feature.keywords,
          queryTerms
        )
      ) {
        const result: SearchResult = {
          id: feature.id,
          title: feature.title,
          description: feature.description,
          category: feature.category,
          target: feature.target,
          icon: feature.icon,
        };
        if (result.category === "sheets") sheets.push(result);
        else kael.push(result);
      }
    }

    if (activeFilter === "all" || activeFilter === "sheets") {
      for (const document of archivedDocuments) {
        if (
          matchesEveryTerm(
            document.filename + " " + document.format + " " + document.createdAt,
            queryTerms
          )
        ) {
          sheets.push({
            id: "archive-" + document.id,
            title: document.filename,
            description:
              document.format.toUpperCase() +
              " · Arquivo salvo na biblioteca · " +
              formatReminderDate(document.createdAt.slice(0, 10)),
            category: "sheets",
            target: "sheets",
            icon: FolderOpen,
          });
        }
      }

      let rowMatches = 0;
      for (const sheet of workbookIndex) {
        for (const row of sheet.rows) {
          const rowText = sheet.columns
            .map((column, index) => column + " " + (row.values[index] ?? ""))
            .join(" ");
          if (!matchesEveryTerm(rowText, queryTerms)) continue;

          const matchingCells = sheet.columns
            .map((column, index) => ({
              column,
              index,
              value: row.values[index] ?? "",
            }))
            .filter((cell) =>
              cell.value &&
              queryTerms.some((term) =>
                normalizeSearchText(cell.column + " " + cell.value).includes(term)
              )
            );
          const excerptCells = matchingCells.slice(0, 3);

          const excerpt = excerptCells.length
            ? excerptCells
                .map((cell) => cell.column + ": " + cell.value)
                .join(" · ")
            : rowText;

          sheets.push({
            id:
              "row-" +
              normalizeSearchText(sheet.name) +
              "-" +
              String(row.rowNumber),
            title: sheet.name + " · linha " + String(row.rowNumber),
            description:
              (workbookFile?.name ?? "Planilha ativa") +
              " · " +
              excerpt.slice(0, 190),
            category: "sheets",
            target: "sheets",
            icon: FileSpreadsheet,
            searchFocus: {
              query: searchText.trim(),
              sheetName: sheet.name,
              rowNumber: row.rowNumber,
              matchingColumnIndexes: matchingCells.map((cell) => cell.index),
            },
          });

          rowMatches += 1;
          if (rowMatches >= 25) break;
        }
        if (rowMatches >= 25) break;
      }
    }

    if (activeFilter === "all" || activeFilter === "reminders") {
      for (const reminder of reminders) {
        if (
          matchesEveryTerm(
            reminder.title + " " + reminder.date + " " + reminder.time,
            queryTerms
          )
        ) {
          reminderResults.push({
            id: "reminder-" + reminder.id,
            title: reminder.title,
            description:
              formatReminderDate(reminder.date) + " · " + reminder.time,
            category: "reminders",
            target: "notifications",
            icon: CalendarDays,
          });
        }
      }
    }

    return { kael, sheets, reminders: reminderResults };
  }, [
    activeFilter,
    archivedDocuments,
    queryIsReady,
    queryTerms,
    reminders,
    workbookFile,
    workbookIndex,
  ]);

  const resultCount =
    resultGroups.kael.length +
    resultGroups.sheets.length +
    resultGroups.reminders.length;

  function openResult(result: SearchResult) {
    onNavigate(result.target, result.searchFocus);
    setIsOpen(false);
    setSearchText("");
    setActiveFilter("all");
  }

  return (
    <>
      <button
        type="button"
        className="kw-global-search-trigger"
        onClick={() => setIsOpen(true)}
        aria-label="Pesquisar em toda a KAEL"
        title="Pesquisar · Ctrl K"
      >
        <Search size={16} />
        <span>Pesquisar</span>
        <kbd>Ctrl K</kbd>
      </button>

      {isOpen && (
        <div
          className="kw-global-search-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsOpen(false);
          }}
        >
          <section
            className="kw-global-search-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Pesquisa global da KAEL"
          >
            <div className="kw-global-search-field">
              <Search size={20} />
              <input
                ref={inputRef}
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Pesquise telas, recursos, arquivos ou dados..."
                aria-label="Termo de pesquisa"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setSearchText("");
                }}
                aria-label="Fechar pesquisa"
              >
                <X size={18} />
              </button>
            </div>

            <div className="kw-global-search-filters" role="tablist" aria-label="Filtrar pesquisa">
              {filters.map((filter) => (
                <button
                  type="button"
                  key={filter.id}
                  role="tab"
                  aria-selected={activeFilter === filter.id}
                  className={activeFilter === filter.id ? "is-active" : ""}
                  onClick={() => setActiveFilter(filter.id)}
                >
                  {filter.label}
                </button>
              ))}
            </div>

            <div className="kw-global-search-body">
              {!searchText.trim() ? (
                <div className="kw-global-search-empty">
                  <span><Sparkles size={20} /></span>
                  <strong>Encontre qualquer parte da KAEL.</strong>
                  <p>
                    Pesquise módulos, recursos, lembretes, arquivos salvos e
                    trechos da planilha importada.
                  </p>
                  <small>Use palavras inteiras ou apenas um trecho do nome ou conteúdo.</small>
                </div>
              ) : !queryIsReady ? (
                <div className="kw-global-search-empty">
                  <strong>Continue digitando.</strong>
                  <p>Digite pelo menos 2 caracteres para iniciar a pesquisa.</p>
                </div>
              ) : (
                <>
                  <div className="kw-global-search-count">
                    {String(resultCount)} resultado(s) encontrado(s)
                  </div>

                  {resultGroups.kael.length > 0 && (
                    <section className="kw-global-search-group">
                      <h3>Partes da KAEL</h3>
                      {resultGroups.kael.map((result) => {
                        const Icon = result.icon;
                        return (
                          <button
                            type="button"
                            className="kw-global-search-result"
                            key={result.id}
                            onClick={() => openResult(result)}
                          >
                            <span className="kw-global-search-result-icon"><Icon size={17} /></span>
                            <span className="kw-global-search-result-copy">
                              <strong>{highlightSearchText(result.title, searchText)}</strong>
                              <small>{highlightSearchText(result.description, searchText)}</small>
                            </span>
                            <ArrowUpRight size={15} />
                          </button>
                        );
                      })}
                    </section>
                  )}

                  {resultGroups.sheets.length > 0 && (
                    <section className="kw-global-search-group">
                      <h3>Planilhas e arquivos</h3>
                      {resultGroups.sheets.map((result) => {
                        const Icon = result.icon;
                        return (
                          <button
                            type="button"
                            className="kw-global-search-result"
                            key={result.id}
                            onClick={() => openResult(result)}
                          >
                            <span className="kw-global-search-result-icon"><Icon size={17} /></span>
                            <span className="kw-global-search-result-copy">
                              <strong>{highlightSearchText(result.title, searchText)}</strong>
                              <small>{highlightSearchText(result.description, searchText)}</small>
                            </span>
                            <ArrowUpRight size={15} />
                          </button>
                        );
                      })}
                      {isIndexing && (
                        <p className="kw-global-search-note">Preparando a pesquisa do arquivo importado...</p>
                      )}
                      {indexError && (
                        <p className="kw-global-search-note is-error">{indexError}</p>
                      )}
                      {workbookFile && !isIndexing && !indexError && (
                        <p className="kw-global-search-note">
                          Conteúdo pesquisado localmente: {workbookFile.name}
                        </p>
                      )}
                    </section>
                  )}

                  {resultGroups.reminders.length > 0 && (
                    <section className="kw-global-search-group">
                      <h3>Lembretes</h3>
                      {resultGroups.reminders.map((result) => {
                        const Icon = result.icon;
                        return (
                          <button
                            type="button"
                            className="kw-global-search-result"
                            key={result.id}
                            onClick={() => openResult(result)}
                          >
                            <span className="kw-global-search-result-icon"><Icon size={17} /></span>
                            <span className="kw-global-search-result-copy">
                              <strong>{highlightSearchText(result.title, searchText)}</strong>
                              <small>{highlightSearchText(result.description, searchText)}</small>
                            </span>
                            <ArrowUpRight size={15} />
                          </button>
                        );
                      })}
                    </section>
                  )}

                  {resultCount === 0 && (
                    <div className="kw-global-search-empty">
                      <strong>Nenhum resultado encontrado.</strong>
                      <p>
                        Tente outro trecho, confira o filtro ou importe a planilha
                        para pesquisar o conteúdo completo dela.
                      </p>
                      {isIndexing && (
                        <small>O arquivo atual ainda está sendo preparado para pesquisa.</small>
                      )}
                      {indexError && <small>{indexError}</small>}
                    </div>
                  )}
                </>
              )}
            </div>

            <footer className="kw-global-search-footer">
              <span><kbd>ESC</kbd> fechar</span>
              <span>
                <ShieldCheck size={13} />
                Busca local no arquivo ativo
              </span>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}
