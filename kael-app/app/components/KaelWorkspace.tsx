"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type FormEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Bell,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Database,
  FileSpreadsheet,
  Folder,
  FileText,
  Presentation,
  LockKeyhole,
  Sparkles,
  SlidersHorizontal,
  UserRound,
  LayoutDashboard,
  Library,
  Menu,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
  X,
  BarChart3,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import SpreadsheetImport from "./SpreadsheetImport";
import GlobalSearch from "./GlobalSearch";
import DocumentCreator from "./DocumentCreator";
import AuthAccess from "./AuthAccess";
import BusinessIntelligence from "./BusinessIntelligence";
import "./kael-workspace.css";

type ModuleId =
  | "dashboard"
  | "sheets"
  | "intelligence"
  | "calendar"
  | "notifications"
  | "results"
  | "library"
  | "team";

type AmbientStyle = "forest" | "mist" | "night";

const preferencesStorageKey = "kael-workspace-preferences-v1";

const defaultWorkspacePreferences = JSON.stringify({ ambientStyle: "forest", ambientMotion: true });
type WorkspacePreferences = { ambientStyle: AmbientStyle; ambientMotion: boolean };

function parseWorkspacePreferences(snapshot: string): WorkspacePreferences {
  try {
    const parsed: unknown = JSON.parse(snapshot);
    if (parsed && typeof parsed === "object") {
      const value = parsed as { ambientStyle?: unknown; ambientMotion?: unknown };
      return {
        ambientStyle: value.ambientStyle === "mist" || value.ambientStyle === "night" || value.ambientStyle === "forest" ? value.ambientStyle : "forest",
        ambientMotion: typeof value.ambientMotion === "boolean" ? value.ambientMotion : true,
      };
    }
  } catch { /* Keep the default appearance. */ }
  return { ambientStyle: "forest", ambientMotion: true };
}
function subscribeToWorkspacePreferences(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener("kael-workspace-preferences-change", onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener("kael-workspace-preferences-change", onStoreChange);
  };
}
function getWorkspacePreferencesSnapshot() {
  try { return window.localStorage.getItem(preferencesStorageKey) ?? defaultWorkspacePreferences; }
  catch { return defaultWorkspacePreferences; }
}
function getWorkspacePreferencesServerSnapshot() { return defaultWorkspacePreferences; }
function saveWorkspacePreferences(preferences: WorkspacePreferences) {
  try {
    window.localStorage.setItem(preferencesStorageKey, JSON.stringify(preferences));
    window.dispatchEvent(new Event("kael-workspace-preferences-change"));
  } catch { /* Visual settings still work for the current render. */ }
}

type Reminder = {
  id: string;
  title: string;
  date: string;
  time: string;
};

type NavItem = {
  id: ModuleId;
  label: string;
  icon: LucideIcon;
};

const navItems: NavItem[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "sheets", label: "Planilhas", icon: FileSpreadsheet },
  { id: "intelligence", label: "Inteligência", icon: BarChart3 },
  { id: "calendar", label: "Calendário", icon: CalendarDays },
  { id: "notifications", label: "Notificações", icon: Bell },
  { id: "results", label: "Resultados", icon: BarChart3 },
  { id: "library", label: "Biblioteca", icon: Library },
  { id: "team", label: "Perfil e equipe", icon: Users },
];

const weekdayLabels = ["SEG", "TER", "QUA", "QUI", "SEX", "SÁB", "DOM"];
const storageKey = "kael-workspace-reminders-v1";

function toIsoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return year + "-" + month + "-" + day;
}

function fromIsoDate(value: string) {
  return new Date(value + "T12:00:00");
}

function formatDate(value: string, options?: Intl.DateTimeFormatOptions) {
  if (!value) return "—";
  return fromIsoDate(value).toLocaleDateString("pt-BR", options ?? {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function getMonthCells(month: Date) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(month.getFullYear(), month.getMonth(), 1 - offset);
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
}

function sortReminders(reminders: Reminder[]) {
  return [...reminders].sort((a, b) =>
    (a.date + "T" + a.time).localeCompare(b.date + "T" + b.time)
  );
}

function parseReminderSnapshot(snapshot: string): Reminder[] {
  try {
    const parsed: unknown = JSON.parse(snapshot);
    if (!Array.isArray(parsed)) return [];

    return parsed.filter((item): item is Reminder =>
      Boolean(item) &&
      typeof item.id === "string" &&
      typeof item.title === "string" &&
      typeof item.date === "string" &&
      typeof item.time === "string"
    );
  } catch {
    return [];
  }
}

function subscribeToReminders(onStoreChange: () => void) {
  const handleChange = () => onStoreChange();
  window.addEventListener("storage", handleChange);
  window.addEventListener("kael-reminders-change", handleChange);

  return () => {
    window.removeEventListener("storage", handleChange);
    window.removeEventListener("kael-reminders-change", handleChange);
  };
}

function getRemindersSnapshot() {
  try {
    return window.localStorage.getItem(storageKey) ?? "[]";
  } catch {
    return "[]";
  }
}

function getRemindersServerSnapshot() {
  return "[]";
}

function saveRemindersToStorage(reminders: Reminder[]) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(reminders));
    window.dispatchEvent(new Event("kael-reminders-change"));
  } catch {
    // The preview remains usable when browser storage is unavailable.
  }
}

function subscribeToLocalDate(onStoreChange: () => void) {
  const handleChange = () => onStoreChange();
  window.addEventListener("focus", handleChange);
  document.addEventListener("visibilitychange", handleChange);

  return () => {
    window.removeEventListener("focus", handleChange);
    document.removeEventListener("visibilitychange", handleChange);
  };
}

function getLocalDateSnapshot() {
  return toIsoDate(new Date());
}

function getLocalDateServerSnapshot() {
  return "";
}

function PageMotion({
  children,
  reduceMotion,
}: {
  children: React.ReactNode;
  reduceMotion: boolean;
}) {
  return (
    <motion.div
      className="kw-page-motion"
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
      transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  onAction,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="kw-empty">
      <span className="kw-empty-icon"><Icon size={22} strokeWidth={1.6} /></span>
      <strong>{title}</strong>
      <p>{description}</p>
      {action && onAction && (
        <button className="kw-button kw-button-soft" type="button" onClick={onAction}>
          {action}<ArrowRight size={15} />
        </button>
      )}
    </div>
  );
}

function ModuleHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: React.ReactNode;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="kw-module-heading">
      <div>
        <div className="kw-eyebrow"><span />{eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action && <div className="kw-heading-action">{action}</div>}
    </div>
  );
}

function DashboardModule({
  reminders, today, week, onNavigate, onSelectDate, onCreateReminder, reduceMotion,
}: {
  reminders: Reminder[];
  reduceMotion: boolean;
  today: string;
  week: Date[];
  onNavigate: (module: ModuleId) => void;
  onSelectDate: (date: string) => void;
  onCreateReminder: () => void;
}) {
  const [summaryReloadKey, setSummaryReloadKey] = useState(0);
  const [sourceSummary, setSourceSummary] = useState<{
    sourceCount: number | null;
    analysisCount: number | null;
    loading: boolean;
    error: string | null;
  }>({ sourceCount: null, analysisCount: null, loading: true, error: null });

  useEffect(() => {
    const controller = new AbortController();

    async function loadDashboardSummary() {
      try {
        const response = await fetch("/api/kael/documents?summary=true", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await response.json().catch(() => null) as {
          detail?: string;
          source_count?: number;
          analysis_count?: number;
        } | null;

        if (!response.ok) {
          if (response.status === 401) {
            window.dispatchEvent(new Event("kael-auth-required"));
          }
          throw new Error(payload?.detail || "Não foi possível consultar o histórico da organização.");
        }

        if (
          !Number.isSafeInteger(payload?.source_count) ||
          !Number.isSafeInteger(payload?.analysis_count) ||
          (payload?.source_count ?? -1) < 0 ||
          (payload?.analysis_count ?? -1) < 0
        ) {
          throw new Error("O histórico retornou uma contagem inválida.");
        }

        if (controller.signal.aborted) return;
        setSourceSummary({
          sourceCount: payload!.source_count!,
          analysisCount: payload!.analysis_count!,
          loading: false,
          error: null,
        });
      } catch (cause) {
        if (controller.signal.aborted) return;
        setSourceSummary({
          sourceCount: null,
          analysisCount: null,
          loading: false,
          error: cause instanceof Error ? cause.message : "Não foi possível carregar o resumo da organização.",
        });
      }
    }

    const scheduledLoad = window.setTimeout(() => {
      void loadDashboardSummary();
    }, 0);

    return () => {
      window.clearTimeout(scheduledLoad);
      controller.abort();
    };
  }, [summaryReloadKey]);

  const upcoming = sortReminders(reminders).filter((reminder) => !today || reminder.date >= today).slice(0, 3);
  const todayLabel = today ? formatDate(today, { weekday: "long", day: "numeric", month: "long" }) : "Carregando data";
  const quickActions = [
    { label: "Importar planilha", description: "Conecte uma base que sua empresa já utiliza.", action: "Abrir planilhas", icon: FileSpreadsheet, target: "sheets" as const },
    { label: "Criar documento", description: "Prepare Excel, PDF ou uma apresentação.", action: "Abrir criador", icon: FileText, target: "sheets" as const },
    { label: "Analisar resultados", description: "Consulte indicadores após validar os dados.", action: "Ver resultados", icon: BarChart3, target: "results" as const },
  ];

  return (
    <div className="kw-module kw-dashboard-module">
      <ModuleHeading
        eyebrow="INTELIGÊNCIA OPERACIONAL"
        title={<>Seu negócio, em <em>perspectiva.</em></>}
        description="Informações, compromissos e ferramentas essenciais reunidos em um só espaço."
        action={<div className="kw-dashboard-heading-actions">
          <button className="kw-button kw-button-outline" type="button" onClick={() => onNavigate("calendar")}><CalendarDays size={16} /> Calendário</button>
          <button className="kw-button kw-button-accent" type="button" onClick={onCreateReminder}><Plus size={16} /> Novo lembrete</button>
        </div>}
      />

      <div className="kw-dashboard-top">
        <motion.section className="kw-welcome glass-card"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}>
          <div className="kw-welcome-copy">
            <div className="kw-eyebrow kw-eyebrow-light"><span /> KAEL WORKSPACE</div>
            <h2>Informação organizada.<br /><em>Decisões mais claras.</em></h2>
            <p>Conecte planilhas e documentos para começar a construir uma visão confiável da operação.</p>
            <button className="kw-button kw-button-accent" type="button" onClick={() => onNavigate("sheets")}>Explorar ferramentas <ArrowRight size={16} /></button>
          </div>
          <div className="kw-welcome-orbit" aria-hidden="true">
            <div className="kw-orbit-ring ring-a" /><div className="kw-orbit-ring ring-b" /><div className="kw-orbit-ring ring-c" />
            <div className="kw-orbit-core">K</div><span className="kw-orbit-caption">DATA INTELLIGENCE</span>
          </div>
          <div className="kw-welcome-foot"><span><i /> ESPAÇO DE TRABALHO</span><span>KAEL 1.1</span></div>
        </motion.section>

        <motion.section className="glass-card kw-panel kw-mini-calendar kw-top-calendar"
          initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.04, duration: 0.26 }} whileHover={reduceMotion ? undefined : { y: -4, transition: { duration: 0.2 } }} whileTap={reduceMotion ? undefined : { scale: 0.985, transition: { duration: 0.12 } }}>
          <div className="kw-panel-heading">
            <div><span className="kw-kicker">AGENDA</span><h2>Esta semana</h2><p>{todayLabel}</p></div>
            <button className="kw-icon-button" type="button" onClick={() => onNavigate("calendar")} aria-label="Abrir calendário"><ArrowRight size={17} /></button>
          </div>
          <div className="kw-week-strip">
            {week.map((date) => {
              const iso = toIsoDate(date), hasReminder = reminders.some((reminder) => reminder.date === iso);
              return <button key={iso} type="button" className={"kw-week-day" + (iso === today ? " is-today" : "")}
                onClick={() => { onSelectDate(iso); onNavigate("calendar"); }}
                aria-label={"Ver " + date.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}>
                <small>{weekdayLabels[(date.getDay() + 6) % 7]}</small><strong>{date.getDate()}</strong><i className={hasReminder ? "has-reminder" : ""} />
              </button>;
            })}
          </div>
          <div className="kw-mini-calendar-foot"><span><i /> Hoje</span><span><i className="is-event" /> Com lembrete</span></div>
          <button className="kw-text-link" type="button" onClick={() => onNavigate("calendar")}>Abrir calendário completo <ChevronRight size={14} /></button>
        </motion.section>
      </div>

      <section className="kw-stat-grid" aria-label="Indicadores da operação">
        {[
          {
            label: "Fontes conectadas",
            value: sourceSummary.loading ? "…" : sourceSummary.error ? "—" : sourceSummary.sourceCount!.toLocaleString("pt-BR"),
            note: sourceSummary.error ? "Histórico indisponível" : sourceSummary.loading ? "Consultando a organização…" : "Arquivos arquivados na organização",
            icon: Database,
          },
          {
            label: "Análises realizadas",
            value: sourceSummary.loading ? "…" : sourceSummary.error ? "—" : sourceSummary.analysisCount!.toLocaleString("pt-BR"),
            note: sourceSummary.error ? "Histórico indisponível" : sourceSummary.loading ? "Consultando análises…" : "Análises salvas no histórico",
            icon: Activity,
          },
          { label: "Lembretes salvos", value: String(reminders.length), note: "Neste navegador", icon: Bell },
        ].map((item, index) => {
          const Icon = item.icon;
          return <motion.article className="kw-stat glass-card" key={item.label}
            initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.06 + 0.04 * index, duration: 0.24 }} whileHover={reduceMotion ? undefined : { y: -5, transition: { duration: 0.2 } }} whileTap={reduceMotion ? undefined : { scale: 0.985, transition: { duration: 0.12 } }}>
            <div className="kw-stat-top"><span>{item.label}</span><i><Icon size={17} /></i></div>
            <strong>{item.value}</strong><small>{item.note}</small>
          </motion.article>;
        })}
      </section>

      {sourceSummary.error && (
        <div className="kw-dashboard-summary-error" role="alert">
          <span>{sourceSummary.error}</span>
          <button
            className="kw-text-link"
            type="button"
            onClick={() => setSummaryReloadKey((value) => value + 1)}
          >
            Tentar novamente <ArrowRight size={13} />
          </button>
        </div>
      )}

      <div className="kw-dashboard-lower">
        <section className="kw-dashboard-actions-panel glass-card">
          <div className="kw-panel-heading">
            <div><span className="kw-kicker">CENTRAL DE AÇÕES</span><h2>O que deseja fazer agora?</h2><p>Atalhos para começar a trabalhar com seus dados.</p></div>
            <span className="kw-panel-icon"><Sparkles size={18} /></span>
          </div>
          <div className="kw-dashboard-quick-grid">
            {quickActions.map(({ label, description, action, icon: Icon, target }, index) => (
              <motion.article className="kw-dashboard-quick-card" key={label}
                initial={{ opacity: 0, y: 13 }} animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 + index * 0.07, duration: 0.32 }} whileHover={reduceMotion ? undefined : { y: -4 }} whileTap={reduceMotion ? undefined : { scale: 0.985, transition: { duration: 0.12 } }}>
                <span className="kw-dashboard-quick-icon"><Icon size={18} /></span>
                <strong>{label}</strong><p>{description}</p>
                <button className="kw-text-link" type="button" onClick={() => onNavigate(target)}>{action} <ChevronRight size={14} /></button>
              </motion.article>
            ))}
          </div>
          <div className="kw-dashboard-precision-note"><ShieldCheck size={14} /> A KAEL só apresenta análises depois de validar os dados de origem.</div>
        </section>

        <section className="kw-dashboard-agenda-panel glass-card">
          <div className="kw-panel-heading">
            <div><span className="kw-kicker">SUA ROTINA</span><h2>Próximos compromissos</h2><p>Lembretes a partir de hoje.</p></div>
            <button className="kw-icon-button" type="button" onClick={() => onNavigate("calendar")} aria-label="Abrir agenda"><ArrowRight size={17} /></button>
          </div>
          {upcoming.length ? <div className="kw-dashboard-upcoming-list">
            {upcoming.map((reminder) => <div className="kw-dashboard-upcoming-row" key={reminder.id}>
              <span className="kw-dashboard-upcoming-date"><strong>{fromIsoDate(reminder.date).getDate()}</strong><small>{fromIsoDate(reminder.date).toLocaleDateString("pt-BR", { month: "short" })}</small></span>
              <div><strong>{reminder.title}</strong><small><Clock3 size={12} /> {reminder.time}</small></div>
            </div>)}
          </div> : <EmptyState icon={CalendarDays} title="Agenda livre" description="Seus próximos lembretes aparecerão aqui assim que forem cadastrados." action="Criar lembrete" onAction={onCreateReminder} />}
          <button className="kw-text-link" type="button" onClick={() => onNavigate("calendar")}>Ver agenda completa <ChevronRight size={14} /></button>
        </section>
      </div>
      <div className="kw-data-note"><ShieldCheck size={14} /> Nenhum indicador é inventado. Os dados aparecem somente quando houver uma fonte real.</div>
    </div>
  );
}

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

function SheetsModule({
  onSearchFileChange,
  onSearchDocumentsChange,
  searchFocus,
  onClearSearchFocus,
}: {
  onSearchFileChange: (file: File | null) => void;
  onSearchDocumentsChange: (documents: SearchArchiveDocument[]) => void;
  searchFocus: SpreadsheetSearchFocus | null;
  onClearSearchFocus: () => void;
}) {
  const [activePanel, setActivePanel] = useState<"workspace" | "library" | "analysis" | "creator">("workspace");

  const panels = [
    { id: "workspace", label: "Minha planilha", description: "Importar e editar", icon: FileSpreadsheet },
    { id: "library", label: "Biblioteca", description: "Arquivos salvos", icon: Library },
    { id: "analysis", label: "Análises", description: "Indicadores e gráficos", icon: BarChart3 },
    { id: "creator", label: "Criar documento", description: "Excel, PDF e PowerPoint", icon: Sparkles },
  ] as const;

  return (
    <div className="kw-module kw-sheets-module">
      <ModuleHeading
        eyebrow="DADOS E ARQUIVOS"
        title={<>Planilhas <em>inteligentes.</em></>}
        description="Importe, organize, analise e exporte suas planilhas em um espaço separado do Dashboard."
      />

      <nav className="kw-sheets-tabs" aria-label="Áreas de Planilhas">
        {panels.map(({ id, label, description, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={"kw-sheets-tab" + (activePanel === id ? " is-active" : "")}
            onClick={() => setActivePanel(id)}
            aria-pressed={activePanel === id}
          >
            <span className="kw-sheets-tab-icon"><Icon size={19} strokeWidth={1.8} /></span>
            <span className="kw-sheets-tab-copy">
              <strong>{label}</strong>
              <small>{description}</small>
            </span>
            {activePanel === id && <Check size={15} className="kw-sheets-tab-check" />}
          </button>
        ))}
      </nav>

      <div className="kw-sheets-precision">
        <ShieldCheck size={15} />
        <span>Precisão antes de tudo: a KAEL preserva os dados da origem e não completa lacunas.</span>
      </div>

      <div className="kw-sheets-view" hidden={activePanel === "creator"}>
        <SpreadsheetImport
          activePanel={activePanel === "creator" ? "workspace" : activePanel}
          onPanelChange={setActivePanel}
          onSearchFileChange={onSearchFileChange}
          onSearchDocumentsChange={onSearchDocumentsChange}
          searchFocus={searchFocus}
          onClearSearchFocus={onClearSearchFocus}
        />
      </div>

      <div className="kw-sheets-view kw-sheets-creator-view" hidden={activePanel !== "creator"}>
        <DocumentCreator />
      </div>
    </div>
  );
}

function CalendarModule({
  today,
  month,
  setMonth,
  selectedDate,
  setSelectedDate,
  reminders,
  onCreate,
}: {
  today: string;
  month: Date;
  setMonth: (date: Date) => void;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  reminders: Reminder[];
  onCreate: () => void;
}) {
  const cells = useMemo(() => getMonthCells(month), [month]);
  const selectedReminders = sortReminders(reminders.filter((item) => item.date === selectedDate));
  const monthTitle = month.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });

  function shiftMonth(amount: number) {
    setMonth(new Date(month.getFullYear(), month.getMonth() + amount, 1));
  }

  return (
    <div className="kw-module">
      <ModuleHeading
        eyebrow="TEMPO E ORGANIZAÇÃO"
        title={<>Calendário e <em>avisos.</em></>}
        description="Organize datas importantes e acompanhe seus lembretes em um só lugar."
        action={<button className="kw-button kw-button-accent" type="button" onClick={onCreate}><Plus size={16} /> Novo lembrete</button>}
      />
      <div className="kw-calendar-layout">
        <section className="glass-card kw-calendar-main">
          <div className="kw-calendar-toolbar">
            <div><span className="kw-kicker">CALENDÁRIO</span><h2>{monthTitle}</h2></div>
            <div className="kw-month-controls">
              <button className="kw-icon-button" type="button" aria-label="Mês anterior" onClick={() => shiftMonth(-1)}><ChevronLeft size={17} /></button>
              <button className="kw-icon-button" type="button" aria-label="Próximo mês" onClick={() => shiftMonth(1)}><ChevronRight size={17} /></button>
            </div>
          </div>
          <div className="kw-month-grid">
            {weekdayLabels.map((day) => <div className="kw-weekday-label" key={day}>{day}</div>)}
            {cells.map((date) => {
              const iso = toIsoDate(date);
              const hasReminder = reminders.some((item) => item.date === iso);
              const outside = date.getMonth() !== month.getMonth();
              return (
                <button
                  type="button"
                  key={iso}
                  className={[
                    "kw-month-day",
                    outside ? "is-outside" : "",
                    iso === today ? "is-today" : "",
                    iso === selectedDate ? "is-selected" : "",
                    hasReminder ? "has-reminder" : "",
                  ].filter(Boolean).join(" ")}
                  onClick={() => setSelectedDate(iso)}
                  aria-pressed={iso === selectedDate}
                >
                  <span>{date.getDate()}</span>
                  {hasReminder && <i />}
                </button>
              );
            })}
          </div>
          <div className="kw-calendar-legend"><span><i className="today-dot" /> Hoje</span><span><i className="event-dot" /> Dia com lembrete</span></div>
        </section>

        <aside className="glass-card kw-day-agenda">
          <span className="kw-kicker">AGENDA DO DIA</span>
          <h2>{formatDate(selectedDate, { weekday: "long", day: "numeric", month: "long" })}</h2>
          <p className="kw-agenda-subtitle">Compromissos e lembretes desta data.</p>
          {selectedReminders.length ? (
            <div className="kw-reminder-list kw-agenda-list">
              {selectedReminders.map((reminder) => (
                <div className="kw-reminder-row" key={reminder.id}>
                  <span className="kw-reminder-dot" />
                  <div><strong>{reminder.title}</strong><small><Clock3 size={12} /> {reminder.time}</small></div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={CalendarDays} title="Dia livre" description="Nenhum lembrete cadastrado para esta data." action="Adicionar lembrete" onAction={onCreate} />
          )}
          <div className="kw-local-note">Lembretes desta prévia ficam salvos somente neste navegador.</div>
        </aside>
      </div>
    </div>
  );
}

function NotificationsModule({
  reminders,
  onDelete,
  onNavigate,
}: {
  reminders: Reminder[];
  onDelete: (id: string) => void;
  onNavigate: (module: ModuleId) => void;
}) {
  const ordered = sortReminders(reminders);
  return (
    <div className="kw-module">
      <ModuleHeading
        eyebrow="CENTRAL DE AVISOS"
        title={<>Tudo sob <em>atenção.</em></>}
        description="Acompanhe lembretes cadastrados e avisos importantes da sua rotina."
        action={<button className="kw-button kw-button-outline" type="button" onClick={() => onNavigate("calendar")}><CalendarDays size={16} /> Ir para o calendário</button>}
      />
      <section className="glass-card kw-notification-panel">
        <div className="kw-panel-heading">
          <div><span className="kw-kicker">SEUS AVISOS</span><h2>{ordered.length ? "Lembretes cadastrados" : "Nenhuma notificação"}</h2><p>Os avisos criados nesta prévia aparecem aqui.</p></div>
          <span className="kw-panel-icon"><Bell size={18} /></span>
        </div>
        {ordered.length ? (
          <div className="kw-notification-list">
            {ordered.map((item) => (
              <article className="kw-notification-item" key={item.id}>
                <span className="kw-notification-icon"><CalendarDays size={17} /></span>
                <div className="kw-notification-copy"><strong>{item.title}</strong><small>{formatDate(item.date)} · {item.time}</small></div>
                <button className="kw-icon-button kw-delete-button" type="button" aria-label={"Excluir " + item.title} onClick={() => onDelete(item.id)}><Trash2 size={16} /></button>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState icon={Bell} title="Você está em dia" description="Quando você criar um lembrete no calendário, ele será listado nesta central." action="Abrir calendário" onAction={() => onNavigate("calendar")} />
        )}
      </section>
      <p className="kw-data-note"><ShieldCheck size={14} /> Notificações do sistema e alertas em tempo real serão conectados em uma etapa de backend.</p>
    </div>
  );
}

type ResultsDocument = {
  id: string;
  original_filename: string;
  created_at: string;
  file_format: string;
};

type ResultsNumericMetric = {
  column: string;
  unit: string;
  sum: number | null;
  average: number;
  median: number;
  minimum: number;
  maximum: number;
};

type ResultsChart = {
  title: string;
  total_records: number;
  data: Array<{ category: string; count: number }>;
};

type ResultsTimeSeries = {
  title: string;
  source_column: string;
  granularity: "day" | "month" | "year";
  total_records: number;
  undated_records: number;
  data: Array<{ period: string; count: number }>;
};

type ResultsTemporalMetricSeries = {
  title: string;
  date_column: string;
  metric_column: string;
  unit: string;
  aggregation: "sum" | "average";
  granularity: "day" | "month" | "year";
  dated_records: number;
  undated_records: number;
  aggregated_records: number;
  missing_metric_values: number;
  data: Array<{
    period: string;
    value: number | null;
    records: number;
    missing_values: number;
  }>;
};

type ResultsChartExclusion = {
  column: string;
  reason: string;
  distinct_values?: number;
  populated_values?: number;
};

type ResultsRowAudit = {
  source_rows: number;
  empty_rows: number;
  repeated_header_rows: number;
  possible_summary_rows: number;
  rows_flagged_for_review: number;
  examples: Array<{
    row_number: number;
    kind: "empty" | "repeated_header" | "possible_summary";
    reason: string;
  }>;
  examples_truncated: boolean;
  policy: string;
};

type ResultsSheet = {
  name: string;
  row_count?: number;
  insights?: {
    headline?: string;
    findings?: Array<{ title: string; description: string }>;
    limitations?: string[];
  };
  dashboard?: {
    kpis?: {
      total_records: number;
      total_columns: number;
      missing_cells: number;
      completeness_percent: number | null;
      duplicate_rows: number;
    };
    numeric_metrics?: ResultsNumericMetric[];
    charts?: ResultsChart[];
    time_series?: ResultsTimeSeries[];
    temporal_metric_series?: ResultsTemporalMetricSeries[];
    temporal_metric_series_truncated?: boolean;
    chart_exclusions?: ResultsChartExclusion[];
    row_audit?: ResultsRowAudit;
    limitations?: string[];
  };
};

type SavedResults = {
  filename?: string;
  sheets?: ResultsSheet[];
  engine?: string;
  analysis_type?: "time" | "pareto" | "ranking";
  sheet_name?: string;
  row_count?: number;
  columns?: string[];
  result?: {
    metric_column?: string;
    date_column?: string;
    category_column?: string;
    value_column?: string;
    unit?: string;
    grain?: string;
    total?: string;
    category_count?: number;
    categories_to_reach_80_percent?: number;
    periods?: Array<{
      period: string;
      value: string;
      mom_change_percent?: string | null;
      yoy_change_percent?: string | null;
    }>;
    data?: Array<{
      rank: number;
      category: string;
      value: string;
      share_percent?: string | null;
      cumulative_percent?: string | null;
    }>;
    notes?: string[];
  };
};

type LoadedResults = {
  documentId: string;
  filename: string;
  analyzedAt: string;
  result: SavedResults;
};

function formatResultsMetric(value: number | null | undefined, unit = "number") {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (["BRL", "USD", "EUR"].includes(unit)) {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: unit,
      maximumFractionDigits: 2,
    }).format(value);
  }
  if (unit === "percent") return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(value) + "%";
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(value);
}

function formatResultsDate(value: string) {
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

function ResultsModule({ onNavigate, reduceMotion }: { onNavigate: (module: ModuleId) => void; reduceMotion: boolean }) {
  const [results, setResults] = useState<LoadedResults[]>([]);
  const [selectedDocumentId, setSelectedDocumentId] = useState("");
  const [totalFiles, setTotalFiles] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function loadSavedResults() {
      setLoading(true);
      setError("");

      try {
        const listResponse = await fetch("/api/kael/documents?limit=24&offset=0", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        const listPayload = await listResponse.json().catch(() => null) as {
          detail?: string;
          documents?: ResultsDocument[];
        } | null;

        if (!listResponse.ok) {
          if (listResponse.status === 401) window.dispatchEvent(new Event("kael-auth-required"));
          throw new Error(listPayload?.detail || "Não foi possível carregar os arquivos da biblioteca.");
        }

        const documents = Array.isArray(listPayload?.documents) ? listPayload.documents : [];
        setTotalFiles(documents.length);

        const loaded: Array<LoadedResults | null> = [];
        for (
          let offset = 0;
          offset < documents.length && loaded.filter((item) => item !== null).length < 8;
          offset += 4
        ) {
          const batchResults = await Promise.all(
            documents.slice(offset, offset + 4).map(async (document) => {
            const detailResponse = await fetch(
              "/api/kael/documents/" + encodeURIComponent(document.id),
              {
                method: "GET",
                credentials: "same-origin",
                cache: "no-store",
                signal: controller.signal,
              },
            );

            if (detailResponse.status === 401) {
              window.dispatchEvent(new Event("kael-auth-required"));
              throw new Error("Sua sessão precisa ser renovada para consultar os resultados.");
            }
            if (!detailResponse.ok) return null;

            const detail = await detailResponse.json().catch(() => null) as {
              analyses?: Array<{
                created_at: string;
                result?: SavedResults;
              }>;
            } | null;
            const latestAnalysis = detail?.analyses?.[0];
            const analysisResult = latestAnalysis?.result;

            const hasSpreadsheetAnalysis =
              Array.isArray(analysisResult?.sheets) && analysisResult.sheets.length > 0;
            const hasBusinessIntelligenceAnalysis =
              analysisResult?.engine === "kael_business_intelligence_v1" &&
              ["time", "pareto", "ranking"].includes(analysisResult.analysis_type ?? "") &&
              Boolean(analysisResult.result);

            if (!analysisResult || (!hasSpreadsheetAnalysis && !hasBusinessIntelligenceAnalysis)) {
              return null;
            }

            return {
              documentId: document.id,
              filename: analysisResult.filename || document.original_filename,
              analyzedAt: latestAnalysis?.created_at ?? document.created_at,
              result: analysisResult,
            } satisfies LoadedResults;
            }),
          );
          loaded.push(...batchResults);
        }

        if (controller.signal.aborted) return;
        const availableResults = loaded.filter((item): item is LoadedResults => item !== null);
        setResults(availableResults);
        setSelectedDocumentId((currentId) =>
          availableResults.some((item) => item.documentId === currentId)
            ? currentId
            : availableResults[0]?.documentId ?? "",
        );
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "Não foi possível carregar os resultados salvos.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    const scheduledLoad = window.setTimeout(() => {
      void loadSavedResults();
    }, 0);

    return () => {
      window.clearTimeout(scheduledLoad);
      controller.abort();
    };
  }, [reloadKey]);

  const selectedResult = results.find((item) => item.documentId === selectedDocumentId) ?? results[0] ?? null;
  const totalSheets = results.reduce(
    (count, item) => count + (item.result.sheets?.length ?? (item.result.engine ? 1 : 0)),
    0,
  );
  const totalIndicators = results.reduce(
    (count, item) => count + (
      item.result.sheets
        ? item.result.sheets.reduce(
            (sheetCount, sheet) => sheetCount + (sheet.dashboard?.numeric_metrics?.length ?? 0),
            0,
          )
        : item.result.result?.periods?.length ?? item.result.result?.data?.length ?? 0
    ),
    0,
  );
  const totalRecords = results.reduce(
    (count, item) => count + (
      item.result.sheets
        ? item.result.sheets.reduce(
            (sheetCount, sheet) => sheetCount + (sheet.dashboard?.kpis?.total_records ?? sheet.row_count ?? 0),
            0,
          )
        : item.result.row_count ?? 0
    ),
    0,
  );
  const selectedBIData =
    selectedResult?.result.engine === "kael_business_intelligence_v1"
      ? selectedResult.result.result
      : undefined;
  const selectedBIItems = selectedBIData && selectedResult?.result.analysis_type === "time"
    ? (selectedBIData.periods ?? []).map((item) => ({
        label: item.period,
        value: Number(item.value),
        secondary: item.mom_change_percent ? "MoM " + item.mom_change_percent + "%" : "",
      }))
    : (selectedBIData?.data ?? []).map((item) => ({
        label: item.category,
        value: Number(item.value),
        secondary: item.share_percent ? item.share_percent + "%" : "",
      }));

  return (
    <div className="kw-module">
      <ModuleHeading
        eyebrow="ANÁLISES E DESEMPENHO"
        title={<>Resultados com <em>contexto.</em></>}
        description="Indicadores e gráficos calculados a partir das análises salvas em Planilhas e Inteligência."
        action={
          <div className="kw-results-heading-actions">
            <button className="kw-button kw-button-outline" type="button" onClick={() => setReloadKey((value) => value + 1)} disabled={loading}>
              {loading ? "Atualizando..." : "Atualizar resultados"}
            </button>
            <button className="kw-button kw-button-accent" type="button" onClick={() => onNavigate("sheets")}><Plus size={16} /> Adicionar dados</button>
          </div>
        }
      />

      <div className="kw-result-metrics">
        {[
          { label: "Fontes analisadas", value: results.length, icon: Database },
          { label: "Abas em relatórios", value: totalSheets, icon: FileText },
          { label: "Indicadores e pontos", value: totalIndicators, icon: BarChart3 },
        ].map(({ label, value, icon: Icon }, index) => (
          <motion.article
            className="kw-result-metric glass-card"
            key={label}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.07, duration: 0.35 }}
            whileHover={reduceMotion ? undefined : { y: -4 }}
            whileTap={reduceMotion ? undefined : { scale: 0.985, transition: { duration: 0.12 } }}
          >
            <span className="kw-result-metric-icon"><Icon size={17} /></span>
            <div><strong>{loading ? "…" : value.toLocaleString("pt-BR")}</strong><small>{label}</small></div>
          </motion.article>
        ))}
      </div>

      {error && (
        <section className="kw-results-feedback is-error" role="alert">
          <strong>Não foi possível carregar os resultados.</strong>
          <p>{error}</p>
          <button className="kw-button kw-button-outline" type="button" onClick={() => setReloadKey((value) => value + 1)}>Tentar novamente</button>
        </section>
      )}

      {loading && (
        <section className="kw-results-feedback" role="status">
          <span className="kw-kicker">HISTÓRICO DE ANÁLISES</span>
          <strong>Carregando resultados salvos…</strong>
          <p>A KAEL está consultando os relatórios da sua organização.</p>
        </section>
      )}

      {!loading && !error && !selectedResult && (
        <section className="glass-card kw-results-empty">
          <span className="kw-results-next-icon"><BarChart3 size={21} /></span>
          <span className="kw-kicker">SEM ANÁLISES SALVAS</span>
          <h2>Seus gráficos aparecem depois da análise dos dados.</h2>
          <p>
            {totalFiles > 0
              ? "Há arquivos na biblioteca, mas nenhum deles possui uma análise salva. Abra um arquivo em Planilhas e clique em Analisar."
              : "Ainda não há arquivos importados e analisados. Exporte sua planilha em Excel, importe o arquivo em Planilhas e depois clique em Analisar."}
          </p>
          <ol className="kw-result-steps">
            <li><span>01</span><div><strong>Importar</strong><small>Envie o arquivo Excel ou CSV.</small></div></li>
            <li><span>02</span><div><strong>Validar</strong><small>Confira a estrutura e os dados da origem.</small></div></li>
            <li><span>03</span><div><strong>Analisar</strong><small>Salve a análise para disponibilizar os gráficos aqui.</small></div></li>
          </ol>
          <button className="kw-button kw-button-accent" type="button" onClick={() => onNavigate("sheets")}>Ir para planilhas <ArrowRight size={15} /></button>
        </section>
      )}

      {!loading && !error && selectedResult && (
        <>
          <section className="glass-card kw-results-source">
            <div>
              <span className="kw-kicker">FONTE SELECIONADA</span>
              <h2>{selectedResult.filename}</h2>
              <p>Análise salva em {formatResultsDate(selectedResult.analyzedAt)}</p>
            </div>
            <label>
              <span>Relatório</span>
              <select
                value={selectedResult.documentId}
                onChange={(event) => setSelectedDocumentId(event.target.value)}
                aria-label="Selecionar relatório analisado"
              >
                {results.map((item) => (
                  <option key={item.documentId} value={item.documentId}>{item.filename}</option>
                ))}
              </select>
            </label>
          </section>

          {selectedResult.result.sheets?.map((sheet, sheetIndex) => {
            const kpis = sheet.dashboard?.kpis;
            const charts = sheet.dashboard?.charts ?? [];
            const timeSeries = sheet.dashboard?.time_series ?? [];
            const temporalMetricSeries = sheet.dashboard?.temporal_metric_series ?? [];
            const numericMetrics = sheet.dashboard?.numeric_metrics ?? [];
            const rowAudit = sheet.dashboard?.row_audit;

            return (
              <section className="kw-results-sheet" key={sheet.name + ":" + sheetIndex}>
                <div className="kw-results-sheet-heading">
                  <div>
                    <span className="kw-kicker">ABA ANALISADA</span>
                    <h2>{sheet.name}</h2>
                    {sheet.insights?.headline && <p>{sheet.insights.headline}</p>}
                  </div>
                  <span className="kw-results-sheet-records">
                    {(kpis?.total_records ?? sheet.row_count ?? 0).toLocaleString("pt-BR")} registros
                  </span>
                </div>

                {kpis && (
                  <div className="kw-results-kpis">
                    <article><span>Completude</span><strong>{kpis.completeness_percent === null ? "—" : formatResultsMetric(kpis.completeness_percent, "percent")}</strong></article>
                    <article><span>Células vazias</span><strong>{kpis.missing_cells.toLocaleString("pt-BR")}</strong></article>
                    <article><span>Linhas repetidas</span><strong>{kpis.duplicate_rows.toLocaleString("pt-BR")}</strong></article>
                    <article><span>Colunas</span><strong>{kpis.total_columns.toLocaleString("pt-BR")}</strong></article>
                  </div>
                )}

                {rowAudit && (
                  <section className="kw-results-row-audit">
                    <div className="kw-results-row-audit-heading">
                      <div>
                        <span className="kw-kicker">CONFERÊNCIA DA ORIGEM</span>
                        <strong>Auditoria das linhas</strong>
                      </div>
                      <span>{rowAudit.source_rows.toLocaleString("pt-BR")} linhas lidas</span>
                    </div>
                    <div className="kw-results-row-audit-stats">
                      <article>
                        <strong>{rowAudit.empty_rows.toLocaleString("pt-BR")}</strong>
                        <span>Linhas vazias</span>
                      </article>
                      <article>
                        <strong>{rowAudit.repeated_header_rows.toLocaleString("pt-BR")}</strong>
                        <span>Cabeçalhos repetidos</span>
                      </article>
                      <article>
                        <strong>{rowAudit.possible_summary_rows.toLocaleString("pt-BR")}</strong>
                        <span>Possíveis totais/resumos</span>
                      </article>
                    </div>
                    <p>{rowAudit.policy}</p>
                    {rowAudit.examples.length > 0 && (
                      <div className="kw-results-row-audit-examples">
                        {rowAudit.examples.map((item) => (
                          <article key={item.row_number + ":" + item.kind}>
                            <b>Registro {item.row_number}</b>
                            <span>{item.reason}</span>
                          </article>
                        ))}
                        {rowAudit.examples_truncated && (
                          <span className="kw-results-row-audit-more">Há outras linhas sinalizadas que não foram listadas individualmente.</span>
                        )}
                      </div>
                    )}
                    {rowAudit.rows_flagged_for_review === 0 && (
                      <p className="kw-results-row-audit-clean">
                        Nenhuma linha auxiliar foi reconhecida por estes critérios. A diferença entre a quantidade de linhas e a quantidade declarada de pedidos depende de uma regra de negócio ou coluna de identificação que precisa ser validada.
                      </p>
                    )}
                  </section>
                )}

                {charts.length > 0 && (
                  <div className="kw-results-chart-grid">
                    {charts.map((chart, chartIndex) => {
                      const maximum = Math.max(1, ...chart.data.map((item) => item.count));
                      return (
                        <article className="glass-card kw-results-data-chart" key={chart.title + ":" + chartIndex}>
                          <span className="kw-kicker">DISTRIBUIÇÃO DE REGISTROS</span>
                          <h3>{chart.title}</h3>
                          <p>{chart.total_records.toLocaleString("pt-BR")} registros considerados</p>
                          <div className="kw-results-bars">
                            {chart.data.map((item) => (
                              <div className="kw-results-bar-row" key={item.category}>
                                <span title={item.category}>{item.category}</span>
                                <div className="kw-results-bar-track">
                                  <i style={{ width: (item.count / maximum) * 100 + "%" }} />
                                </div>
                                <strong>{item.count.toLocaleString("pt-BR")}</strong>
                              </div>
                            ))}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}

                {timeSeries.length > 0 && (
                  <section className="kw-results-time-series">
                    <div className="kw-results-section-heading">
                      <span className="kw-kicker">EVOLUÇÃO TEMPORAL</span>
                      <h3>Registros ao longo do tempo</h3>
                    </div>
                    <div className="kw-results-chart-grid">
                      {timeSeries.map((series, seriesIndex) => {
                        const maximum = Math.max(1, ...series.data.map((item) => item.count));
                        const granularityLabel = series.granularity === "day"
                          ? "dia"
                          : series.granularity === "month" ? "mês" : "ano";
                        return (
                          <article className="glass-card kw-results-data-chart" key={series.source_column + ":" + seriesIndex}>
                            <span className="kw-kicker">CONTAGEM POR {granularityLabel.toUpperCase()}</span>
                            <h3>{series.title}</h3>
                            <p>
                              {series.total_records.toLocaleString("pt-BR")} registros com data reconhecida
                              {series.undated_records > 0
                                ? " · " + series.undated_records.toLocaleString("pt-BR") + " sem data válida"
                                : ""}
                            </p>
                            <div className="kw-results-bars">
                              {series.data.map((item) => (
                                <div className="kw-results-bar-row" key={item.period}>
                                  <span title={item.period}>{item.period}</span>
                                  <div className="kw-results-bar-track">
                                    <i style={{ width: (item.count / maximum) * 100 + "%" }} />
                                  </div>
                                  <strong>{item.count.toLocaleString("pt-BR")}</strong>
                                </div>
                              ))}
                            </div>
                            <small className="kw-results-time-series-note">
                              Apenas períodos presentes na planilha são exibidos; lacunas não são preenchidas.
                            </small>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                )}

                {temporalMetricSeries.length > 0 && (
                  <section className="kw-results-time-series">
                    <div className="kw-results-section-heading">
                      <span className="kw-kicker">INDICADORES POR PERÍODO</span>
                      <h3>Evolução dos valores</h3>
                    </div>
                    <div className="kw-results-chart-grid">
                      {temporalMetricSeries.map((series, seriesIndex) => {
                        const validValues = series.data
                          .map((item) => item.value)
                          .filter((value): value is number => value !== null && Number.isFinite(value));
                        const maximum = Math.max(1, ...validValues.map((value) => Math.abs(value)));
                        const aggregationLabel = series.aggregation === "average" ? "Média" : "Soma";
                        const granularityLabel = series.granularity === "day"
                          ? "dia"
                          : series.granularity === "month" ? "mês" : "ano";
                        return (
                          <article className="glass-card kw-results-data-chart kw-results-temporal-metric" key={series.date_column + ":" + series.metric_column + ":" + seriesIndex}>
                            <span className="kw-kicker">{aggregationLabel.toUpperCase()} POR {granularityLabel.toUpperCase()}</span>
                            <h3>{series.metric_column}</h3>
                            <p>
                              Data: {series.date_column} · {series.aggregated_records.toLocaleString("pt-BR")} valores utilizados
                            </p>
                            <div className="kw-results-bars">
                              {series.data.map((item) => (
                                <div className="kw-results-bar-row" key={item.period}>
                                  <span title={item.period}>{item.period}</span>
                                  <div className="kw-results-bar-track">
                                    <i style={{ width: item.value === null ? "0%" : (Math.abs(item.value) / maximum) * 100 + "%" }} />
                                  </div>
                                  <strong>{formatResultsMetric(item.value, series.unit)}</strong>
                                </div>
                              ))}
                            </div>
                            <small className="kw-results-time-series-note">
                              {series.aggregation === "average"
                                ? "Percentuais são apresentados pela média dos valores preenchidos."
                                : "Valores preenchidos são somados sem misturar unidades."}
                              {series.missing_metric_values > 0
                                ? " " + series.missing_metric_values.toLocaleString("pt-BR") + " registros datados não tinham valor numérico válido."
                                : ""}
                              {series.undated_records > 0
                                ? " " + series.undated_records.toLocaleString("pt-BR") + " registros não tinham data reconhecida."
                                : ""}
                              {" "}Apenas períodos presentes na fonte são exibidos.
                            </small>
                          </article>
                        );
                      })}
                    </div>
                    {sheet.dashboard?.temporal_metric_series_truncated && (
                      <p className="kw-results-time-series-note">
                        A exibição foi limitada para manter o painel legível. Algumas combinações entre datas e indicadores não foram listadas.
                      </p>
                    )}
                  </section>
                )}

                {charts.length === 0 && timeSeries.length === 0 && temporalMetricSeries.length === 0 && (
                  <div className="kw-results-feedback">
                    <strong>
                      {sheet.dashboard?.chart_exclusions?.length
                        ? "Campos técnicos ou temporais foram preservados fora dos gráficos categóricos."
                        : "Esta aba não gerou gráfico categórico ou temporal."}
                    </strong>
                    <p>
                      {sheet.dashboard?.chart_exclusions?.length
                        ? "A KAEL não transforma códigos, datas ou colunas com valores quase todos únicos em rankings artificiais. A evolução temporal só aparece quando há datas reconhecíveis em pelo menos dois períodos."
                        : "A análise encontrou " + numericMetrics.length.toLocaleString("pt-BR") + " indicadores numéricos. Não foi criada uma tendência sem dados adequados."}
                    </p>
                  </div>
                )}

                {sheet.dashboard?.chart_exclusions && sheet.dashboard.chart_exclusions.length > 0 && (
                  <section className="kw-results-chart-notes">
                    <div>
                      <span className="kw-kicker">FILTRO DE RELEVÂNCIA</span>
                      <strong>Campos fora dos gráficos categóricos</strong>
                    </div>
                    {sheet.dashboard.chart_exclusions.map((item) => (
                      <article key={item.column}>
                        <b>{item.column}</b>
                        <p>{item.reason}</p>
                      </article>
                    ))}
                  </section>
                )}

                {numericMetrics.length > 0 && (
                  <section className="kw-results-numeric">
                    <div className="kw-results-section-heading">
                      <span className="kw-kicker">CÁLCULOS DA FONTE</span>
                      <h3>Indicadores numéricos</h3>
                    </div>
                    <div className="kw-results-numeric-grid">
                      {numericMetrics.map((metric) => (
                        <article className="glass-card kw-results-numeric-card" key={metric.column}>
                          <strong>{metric.column}</strong>
                          <div><span>Soma</span><b>{formatResultsMetric(metric.sum, metric.unit)}</b></div>
                          <div><span>Média</span><b>{formatResultsMetric(metric.average, metric.unit)}</b></div>
                          <div><span>Mediana</span><b>{formatResultsMetric(metric.median, metric.unit)}</b></div>
                          <div><span>Mínimo / Máximo</span><b>{formatResultsMetric(metric.minimum, metric.unit)} / {formatResultsMetric(metric.maximum, metric.unit)}</b></div>
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {sheet.insights?.findings && sheet.insights.findings.length > 0 && (
                  <section className="kw-results-insights">
                    <span className="kw-kicker">CONTEXTO DA ANÁLISE</span>
                    {sheet.insights.findings.map((finding, findingIndex) => (
                      <article key={finding.title + ":" + findingIndex}>
                        <strong>{finding.title}</strong>
                        <p>{finding.description}</p>
                      </article>
                    ))}
                  </section>
                )}

                {(sheet.dashboard?.limitations ?? sheet.insights?.limitations ?? []).length > 0 && (
                  <p className="kw-data-note">
                    <ShieldCheck size={14} />
                    {(sheet.dashboard?.limitations ?? sheet.insights?.limitations ?? []).join(" ")}
                  </p>
                )}
              </section>
            );
          })}
          {selectedBIData && selectedResult.result.analysis_type && (
            <section className="kw-results-sheet">
              <div className="kw-results-sheet-heading">
                <div>
                  <span className="kw-kicker">INTELIGÊNCIA EMPRESARIAL</span>
                  <h2>{selectedResult.result.sheet_name || "Análise de dados"}</h2>
                  <p>
                    {selectedResult.result.analysis_type === "time"
                      ? "Evolução por período"
                      : selectedResult.result.analysis_type === "pareto"
                        ? "Análise de Pareto"
                        : "Ranking por valor"}
                    {" · "}
                    {selectedBIData.value_column || selectedBIData.metric_column || "Métrica analisada"}
                  </p>
                </div>
                <span className="kw-results-sheet-records">
                  {(selectedResult.result.row_count ?? 0).toLocaleString("pt-BR")} registros de origem
                </span>
              </div>

              <div className="kw-results-kpis">
                <article>
                  <span>{selectedResult.result.analysis_type === "time" ? "Períodos" : "Categorias"}</span>
                  <strong>{selectedBIItems.length.toLocaleString("pt-BR")}</strong>
                </article>
                <article>
                  <span>Coluna de valor</span>
                  <strong className="kw-results-kpi-text">{selectedBIData.value_column || selectedBIData.metric_column || "—"}</strong>
                </article>
                <article>
                  <span>Unidade</span>
                  <strong>{selectedBIData.unit || "—"}</strong>
                </article>
                <article>
                  <span>{selectedResult.result.analysis_type === "pareto" ? "Categorias até 80%" : "Tipo de análise"}</span>
                  <strong>{selectedResult.result.analysis_type === "pareto"
                    ? (selectedBIData.categories_to_reach_80_percent ?? "—")
                    : selectedResult.result.analysis_type === "time" ? "Temporal" : "Ranking"}</strong>
                </article>
              </div>

              {selectedBIItems.length > 0 ? (
                <article className="glass-card kw-results-data-chart kw-results-bi-chart">
                  <span className="kw-kicker">
                    {selectedResult.result.analysis_type === "time" ? "SÉRIE TEMPORAL" : selectedResult.result.analysis_type === "pareto" ? "DISTRIBUIÇÃO ACUMULADA" : "ORDENAÇÃO POR VALOR"}
                  </span>
                  <h3>
                    {selectedResult.result.analysis_type === "time"
                      ? "Valores por período"
                      : selectedResult.result.analysis_type === "pareto"
                        ? "Contribuição por categoria"
                        : "Valores por categoria"}
                  </h3>
                  <p>Valores calculados a partir das linhas do arquivo importado.</p>
                  <div className="kw-results-bars">
                    {selectedBIItems.map((item, index) => {
                      const maximum = Math.max(1, ...selectedBIItems.map((entry) => Math.abs(entry.value)));
                      return (
                        <div className="kw-results-bar-row" key={item.label + ":" + index}>
                          <span title={item.label}>{item.label}</span>
                          <div className="kw-results-bar-track">
                            <i style={{ width: (Math.abs(item.value) / maximum) * 100 + "%" }} />
                          </div>
                          <strong>{formatResultsMetric(item.value, selectedBIData.unit || "number")}{item.secondary ? " · " + item.secondary : ""}</strong>
                        </div>
                      );
                    })}
                  </div>
                </article>
              ) : (
                <div className="kw-results-feedback">
                  <strong>A análise arquivada não possui pontos para exibir.</strong>
                  <p>Confira as colunas e os registros usados para gerar esta análise.</p>
                </div>
              )}

              {selectedBIData.total && (
                <div className="kw-results-bi-total">
                  <span>Total calculado na análise</span>
                  <strong>{formatResultsMetric(Number(selectedBIData.total), selectedBIData.unit || "number")}</strong>
                </div>
              )}

              {selectedBIData.notes && selectedBIData.notes.length > 0 && (
                <div className="kw-results-insights">
                  <span className="kw-kicker">CONTEXTO E LIMITAÇÕES</span>
                  {selectedBIData.notes.map((note, index) => <p key={index}>{note}</p>)}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {!loading && !error && selectedResult && (
        <p className="kw-data-note"><ShieldCheck size={14} /> {totalRecords.toLocaleString("pt-BR")} registros somados entre as fontes exibidas. Os gráficos e indicadores vêm das análises arquivadas.</p>
      )}
    </div>
  );
}

type LibraryDocument = {
  id: string;
  original_filename: string;
  file_format: string;
  size_bytes: number;
  status: string;
  created_at: string;
};

function formatLibraryFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "Tamanho indisponível";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

function formatLibraryFileDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Data indisponível";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function LibraryModule({ onNavigate, reduceMotion }: { onNavigate: (module: ModuleId) => void; reduceMotion: boolean }) {
  const [documents, setDocuments] = useState<LibraryDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function loadDocuments() {
      setLoading(true);
      setError("");

      try {
        const response = await fetch("/api/kael/documents?limit=100&offset=0", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });
        const payload = await response.json().catch(() => null) as {
          detail?: unknown;
          documents?: unknown;
        } | null;

        if (response.status === 401) {
          window.dispatchEvent(new Event("kael-auth-required"));
          throw new Error("Entre na sua conta para consultar os arquivos salvos.");
        }

        if (!response.ok) {
          throw new Error(
            typeof payload?.detail === "string"
              ? payload.detail
              : "Não foi possível carregar os arquivos da Biblioteca."
          );
        }

        const nextDocuments = Array.isArray(payload?.documents)
          ? payload.documents as LibraryDocument[]
          : [];

        if (!cancelled) setDocuments(nextDocuments);
      } catch (cause) {
        if (!cancelled) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Não foi possível carregar os arquivos da Biblioteca."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    const refreshAfterAuthentication = () => {
      void loadDocuments();
    };

    void loadDocuments();
    window.addEventListener("kael-session-ready", refreshAfterAuthentication);

    return () => {
      cancelled = true;
      window.removeEventListener("kael-session-ready", refreshAfterAuthentication);
    };
  }, [refreshToken]);

  return (
    <div className="kw-module">
      <ModuleHeading
        eyebrow="ARQUIVOS DA OPERAÇÃO"
        title={<>Biblioteca <em>inteligente.</em></>}
        description="Seu acervo conectado aos arquivos realmente armazenados na organização."
        action={<button className="kw-button kw-button-outline" type="button" onClick={() => setRefreshToken((value) => value + 1)}><Database size={15} /> Atualizar acervo</button>}
      />

      <section className="kw-library-hero glass-card">
        <div className="kw-library-hero-copy">
          <span className="kw-eyebrow"><span /> ACERVO DIGITAL</span>
          <h2>Seus arquivos,<br /><em>em um só lugar.</em></h2>
          <p>
            {loading
              ? "Consultando os arquivos salvos da sua organização..."
              : error
                ? error
                : documents.length
                  ? documents.length + (documents.length === 1 ? " arquivo está" : " arquivos estão") + " armazenado(s) no acervo da sua organização."
                  : "Ainda não há arquivos salvos. Importe uma planilha para iniciar seu acervo."}
          </p>
          <button className="kw-button kw-button-accent" type="button" onClick={() => onNavigate("sheets")}>
            {documents.length ? "Abrir planilhas" : "Adicionar primeiro arquivo"} <ArrowRight size={15} />
          </button>
        </div>
        <div className="kw-library-visual" aria-hidden="true">
          <div className="kw-library-halo" />
          <div className="kw-library-folder-back" />
          <div className="kw-library-folder">
            <div className="kw-library-folder-tab" />
            <div className="kw-library-file"><FileSpreadsheet size={23} /><span /><i /></div>
            <div className="kw-library-file file-second"><FileText size={22} /><span /><i /></div>
            <div className="kw-library-file file-third"><Presentation size={22} /><span /><i /></div>
          </div>
          <span className="kw-library-visual-caption">KAEL LIBRARY</span>
        </div>
        <div className="kw-library-hero-foot"><span><i /> ARQUIVOS DA ORGANIZAÇÃO</span><span>ACESSO PROTEGIDO</span></div>
      </section>

      <div className="kw-library-heading">
        <div>
          <span className="kw-kicker">ACERVO PERSISTENTE</span>
          <h2>Arquivos salvos</h2>
          <p>Os itens abaixo são carregados do armazenamento da sua organização.</p>
        </div>
        <span className="kw-library-empty-count">
          {loading ? "Carregando..." : error ? "Indisponível" : documents.length + (documents.length === 1 ? " arquivo" : " arquivos")}
        </span>
      </div>

      {error ? (
        <section className="kw-library-bottom glass-card">
          <span className="kw-library-bottom-icon"><LockKeyhole size={18} /></span>
          <div><strong>Não foi possível consultar o acervo</strong><p>{error}</p></div>
          <button className="kw-button kw-button-outline" type="button" onClick={() => setRefreshToken((value) => value + 1)}>Tentar novamente</button>
        </section>
      ) : loading ? (
        <section className="kw-library-bottom glass-card">
          <span className="kw-library-bottom-icon"><Database size={18} /></span>
          <div><strong>Carregando arquivos</strong><p>A KAEL está consultando os registros salvos no servidor.</p></div>
        </section>
      ) : documents.length ? (
        <div className="kw-library-grid">
          {documents.map((document, index) => (
            <motion.article
              className="kw-library-card glass-card"
              key={document.id}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(index, 6) * 0.04, duration: 0.3 }}
              whileHover={reduceMotion ? undefined : { y: -5 }}
              whileTap={reduceMotion ? undefined : { scale: 0.985, transition: { duration: 0.12 } }}
            >
              <div className="kw-library-card-top">
                <span className="kw-library-card-icon"><FileSpreadsheet size={19} /></span>
                <span>{document.file_format.toUpperCase()}</span>
              </div>
              <h3>{document.original_filename}</h3>
              <p>{formatLibraryFileSize(document.size_bytes)} · {formatLibraryFileDate(document.created_at)}</p>
              <div className="kw-library-card-status"><i /> Arquivo salvo</div>
              <button className="kw-text-link" type="button" onClick={() => onNavigate("sheets")}>
                Abrir em Planilhas <ChevronRight size={14} />
              </button>
            </motion.article>
          ))}
        </div>
      ) : (
        <section className="kw-library-bottom glass-card">
          <span className="kw-library-bottom-icon"><Folder size={18} /></span>
          <div><strong>Seu acervo ainda está vazio</strong><p>Quando você importar uma planilha em Planilhas, ela aparecerá aqui e continuará disponível após atualizar a página.</p></div>
          <button className="kw-button kw-button-outline" type="button" onClick={() => onNavigate("sheets")}>Importar arquivo <ArrowUpRight size={15} /></button>
        </section>
      )}

      <section className="kw-library-bottom glass-card">
        <span className="kw-library-bottom-icon"><LockKeyhole size={18} /></span>
        <div><strong>Origem e integridade preservadas</strong><p>A Biblioteca consulta os registros do servidor. Os arquivos originais permanecem no armazenamento privado e são verificados antes da restauração.</p></div>
        <button className="kw-button kw-button-outline" type="button" onClick={() => onNavigate("sheets")}>Ir para Planilhas <ArrowUpRight size={15} /></button>
      </section>
    </div>
  );
}

function TeamModule({
  onNavigate,
  ambientStyle,
  setAmbientStyle,
  ambientMotion,
  setAmbientMotion,
}: {
  onNavigate: (module: ModuleId) => void;
  ambientStyle: AmbientStyle;
  setAmbientStyle: (style: AmbientStyle) => void;
  ambientMotion: boolean;
  setAmbientMotion: (enabled: boolean) => void;
}) {
  return (
    <div className="kw-module">
      <ModuleHeading
        eyebrow="ESPAÇO DE TRABALHO"
        title={<>Perfil e <em>equipe.</em></>}
        description="Um centro de identidade, preferências e colaboração para administrar seu workspace."
        action={<button className="kw-button kw-button-outline" type="button" onClick={() => onNavigate("dashboard")}><LayoutDashboard size={15} /> Voltar ao dashboard</button>}
      />

      <div className="kw-team-layout">
        <section className="kw-profile-card glass-card">
          <div className="kw-profile-cover"><span className="kw-profile-cover-orb orb-one" /><span className="kw-profile-cover-orb orb-two" /><span className="kw-profile-cover-label">KAEL WORKSPACE</span></div>
          <div className="kw-profile-body">
            <div className="kw-profile-avatar"><UserRound size={27} /></div>
            <div className="kw-profile-title"><span className="kw-kicker">IDENTIDADE DA CONTA</span><h2>Seu espaço pessoal</h2><p>Os dados de identidade serão exibidos quando a conta autorizada estiver conectada a este módulo.</p></div>
            <div className="kw-profile-fields">
              <div><span>Nome de exibição</span><strong>Aguardando conexão</strong></div>
              <div><span>E-mail da conta</span><strong>Aguardando conexão</strong></div>
              <div><span>Organização</span><strong>Não configurada</strong></div>
            </div>
          </div>
        </section>

        <aside className="kw-access-card glass-card">
          <div className="kw-access-icon"><ShieldCheck size={20} /></div>
          <span className="kw-kicker">ACESSO E SEGURANÇA</span>
          <h2>Permissões sob controle.</h2>
          <p>Informações de acesso e níveis de permissão não são simulados nesta prévia. Esta área será preenchida a partir dos dados autorizados da conta.</p>
          <div className="kw-access-status"><i /> Dados de acesso não carregados</div>
          <div className="kw-access-divider" />
          <div className="kw-access-detail"><LockKeyhole size={16} /><span><strong>Controle de acesso</strong><small>Visibilidade condicionada às permissões da conta.</small></span></div>
        </aside>
      </div>

      <div className="kw-team-bottom-grid">
        <section className="kw-team-panel glass-card">
          <div className="kw-panel-heading"><div><span className="kw-kicker">COLABORAÇÃO</span><h2>Membros do workspace</h2><p>Perfis e participação na operação.</p></div><span className="kw-panel-icon"><Users size={18} /></span></div>
          <EmptyState icon={Users} title="Nenhum membro carregado" description="A lista será apresentada quando a gestão de equipe estiver conectada e houver membros disponíveis." />
        </section>
        <section className="kw-team-panel glass-card">
          <div className="kw-panel-heading"><div><span className="kw-kicker">PREFERÊNCIAS</span><h2>Ambiente de trabalho</h2><p>Configuração visual desta prévia.</p></div><span className="kw-panel-icon"><SlidersHorizontal size={18} /></span></div>
          <div className="kw-settings-group">
            <div className="kw-settings-group-heading"><div><strong>Atmosfera do workspace</strong><small>Escolha a variação do fundo. A identidade esmeralda permanece.</small></div><Sparkles size={16} /></div>
            <div className="kw-theme-options" role="group" aria-label="Estilo do fundo">
              <button type="button" className={ambientStyle === "forest" ? "is-active" : ""} aria-pressed={ambientStyle === "forest"} onClick={() => setAmbientStyle("forest")}>
                <i className="kw-theme-swatch swatch-forest" /><span><strong>Floresta</strong><small>Verde orgânico</small></span>{ambientStyle === "forest" && <Check size={14} />}
              </button>
              <button type="button" className={ambientStyle === "mist" ? "is-active" : ""} aria-pressed={ambientStyle === "mist"} onClick={() => setAmbientStyle("mist")}>
                <i className="kw-theme-swatch swatch-mist" /><span><strong>Neblina</strong><small>Musgo suave</small></span>{ambientStyle === "mist" && <Check size={14} />}
              </button>
              <button type="button" className={ambientStyle === "night" ? "is-active" : ""} aria-pressed={ambientStyle === "night"} onClick={() => setAmbientStyle("night")}>
                <i className="kw-theme-swatch swatch-night" /><span><strong>Noturno</strong><small>Profundo e discreto</small></span>{ambientStyle === "night" && <Check size={14} />}
              </button>
            </div>
          </div>
          <div className="kw-settings-toggle-row">
            <span className="kw-preference-icon"><Activity size={16} /></span>
            <div><strong>Movimento ambiental</strong><small>Movimento suave das luzes e formas do fundo.</small></div>
            <button type="button" role="switch" aria-checked={ambientMotion} aria-label="Ativar movimento ambiental" className={"kw-switch" + (ambientMotion ? " is-on" : "")} onClick={() => setAmbientMotion(!ambientMotion)}><span /></button>
          </div>
          <div className="kw-preference-row"><span className="kw-preference-icon"><Sparkles size={16} /></span><div><strong>Idioma da interface</strong><small>Português do Brasil</small></div><Check size={16} /></div>
          <div className="kw-preference-row"><span className="kw-preference-icon"><ShieldCheck size={16} /></span><div><strong>Dados demonstrativos</strong><small>Desativados por padrão</small></div><Check size={16} /></div>
          <p className="kw-settings-local-note">Estas preferências ficam salvas neste navegador nesta versão de prévia.</p>
        </section>
      </div>
      <p className="kw-data-note"><ShieldCheck size={14} /> Nenhum nome, e-mail ou membro fictício é exibido nesta área.</p>
    </div>
  );
}

function ReminderModal({
  open,
  date,
  onClose,
  onSave,
}: {
  open: boolean;
  date: string;
  onClose: () => void;
  onSave: (title: string, date: string, time: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("09:00");
  const [reminderDate, setReminderDate] = useState(date);


  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="kw-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
        >
          <motion.form
            className="kw-reminder-modal glass-card"
            onSubmit={(event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              const cleanTitle = title.trim();
              if (!cleanTitle || !reminderDate) return;
              onSave(cleanTitle, reminderDate, time);
            }}
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.22 }}
          >
            <div className="kw-modal-header">
              <div><span className="kw-kicker">NOVO AVISO</span><h2>Criar lembrete</h2></div>
              <button className="kw-icon-button" type="button" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
            </div>
            <label className="kw-field"><span>O que precisa ser lembrado?</span><input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Ex.: Revisar relatório mensal" maxLength={100} required /></label>
            <div className="kw-field-row">
              <label className="kw-field"><span>Data</span><input type="date" value={reminderDate} onChange={(event) => setReminderDate(event.target.value)} required /></label>
              <label className="kw-field"><span>Horário</span><input type="time" value={time} onChange={(event) => setTime(event.target.value)} required /></label>
            </div>
            <p className="kw-local-note">Este lembrete será salvo localmente neste navegador nesta versão de prévia.</p>
            <div className="kw-modal-actions">
              <button className="kw-button kw-button-outline" type="button" onClick={onClose}>Cancelar</button>
              <button className="kw-button kw-button-accent" type="submit" disabled={!title.trim()}>Salvar lembrete <Check size={15} /></button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default function KaelWorkspace() {
  const reduceMotion = useReducedMotion() ?? false;
  const preferencesSnapshot = useSyncExternalStore(subscribeToWorkspacePreferences, getWorkspacePreferencesSnapshot, getWorkspacePreferencesServerSnapshot);
  const preferences = useMemo(() => parseWorkspacePreferences(preferencesSnapshot), [preferencesSnapshot]);
  const ambientStyle = preferences.ambientStyle;
  const ambientMotion = preferences.ambientMotion;
  const [activeModule, setActiveModule] = useState<ModuleId>("dashboard");
  const [sheetsMounted, setSheetsMounted] = useState(false);
  const [intelligenceMounted, setIntelligenceMounted] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authConnected, setAuthConnected] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchWorkbookFile, setSearchWorkbookFile] = useState<File | null>(null);
  const [searchArchivedDocuments, setSearchArchivedDocuments] = useState<SearchArchiveDocument[]>([]);
  const [spreadsheetSearchFocus, setSpreadsheetSearchFocus] = useState<SpreadsheetSearchFocus | null>(null);
  const today = useSyncExternalStore(
    subscribeToLocalDate,
    getLocalDateSnapshot,
    getLocalDateServerSnapshot
  );
  const [selectedDate, setSelectedDate] = useState("");
  const [month, setMonth] = useState<Date | null>(null);
  const reminderSnapshot = useSyncExternalStore(
    subscribeToReminders,
    getRemindersSnapshot,
    getRemindersServerSnapshot
  );
  const reminders = useMemo(
    () => parseReminderSnapshot(reminderSnapshot),
    [reminderSnapshot]
  );
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    const openAuth = () => setAuthOpen(true);
    window.addEventListener("kael-auth-required", openAuth);
    return () => window.removeEventListener("kael-auth-required", openAuth);
  }, []);

  function updateAmbientStyle(style: AmbientStyle) {
    saveWorkspacePreferences({ ...preferences, ambientStyle: style });
  }
  function updateAmbientMotion(enabled: boolean) {
    saveWorkspacePreferences({ ...preferences, ambientMotion: enabled });
  }

  const focusDate = selectedDate || today;
  const visibleMonth = month ?? (
    focusDate
      ? new Date(fromIsoDate(focusDate).getFullYear(), fromIsoDate(focusDate).getMonth(), 1)
      : new Date(2000, 0, 1)
  );

  const activeNav = navItems.find((item) => item.id === activeModule) ?? navItems[0];
  const week = useMemo(() => {
    if (!today) return [];
    const base = fromIsoDate(today);
    const mondayOffset = (base.getDay() + 6) % 7;
    const monday = new Date(base);
    monday.setDate(base.getDate() - mondayOffset);
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(monday);
      date.setDate(monday.getDate() + index);
      return date;
    });
  }, [today]);

  function navigate(module: ModuleId, searchFocus?: SpreadsheetSearchFocus) {
    setSpreadsheetSearchFocus(searchFocus ?? null);
    if (module === "sheets") setSheetsMounted(true);
    if (module === "intelligence") setIntelligenceMounted(true);
    setActiveModule(module);
    setMobileMenuOpen(false);
  }

  function saveReminder(title: string, date: string, time: string) {
    saveRemindersToStorage([
      ...reminders,
      { id: String(Date.now()), title, date, time },
    ]);
    setSelectedDate(date);
    setMonth(new Date(fromIsoDate(date).getFullYear(), fromIsoDate(date).getMonth(), 1));
    setModalOpen(false);
    setActiveModule("notifications");
  }

  function removeReminder(id: string) {
    saveRemindersToStorage(reminders.filter((item) => item.id !== id));
  }

  return (
    <main className={"kw-root kw-theme-" + ambientStyle + (ambientMotion ? "" : " kw-ambient-paused")}>
      <div className="kw-backdrop" aria-hidden="true">
        <span className="kw-leaf kw-leaf-one" />
        <span className="kw-leaf kw-leaf-two" />
        <span className="kw-leaf kw-leaf-three" />
        <span className="kw-leaf kw-leaf-four" />
        <span className="kw-leaf kw-leaf-five" />
        <span className="kw-background-glow" />
        <span className="kw-backdrop-vignette" />
        <span className="kw-backdrop-grain" />
      </div>

      <div className="kw-app-frame">
        <aside className={"kw-sidebar" + (mobileMenuOpen ? " is-open" : "")}>
          <div className="kw-brand" aria-label="KAEL">
            <span className="kw-brand-mark">K</span>
            <span className="kw-brand-word">KAEL</span>
            <small>INTELLIGENCE</small>
          </div>
          <button className="kw-mobile-sidebar-close" type="button" aria-label="Fechar navegação" onClick={() => setMobileMenuOpen(false)}><X size={18} /></button>
          <nav className="kw-nav" aria-label="Módulos da KAEL">
            {navItems.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={"kw-nav-item" + (activeModule === id ? " is-active" : "")}
                onClick={() => navigate(id)}
                aria-label={label}
                aria-current={activeModule === id ? "page" : undefined}
              >
                {activeModule === id && (
                  <motion.span
                    layoutId="kw-nav-active-indicator"
                    className="kw-nav-active-indicator"
                    transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  />
                )}
                <span className="kw-nav-icon"><Icon size={19} strokeWidth={1.8} /></span>
                {id === "notifications" && reminders.length > 0 && <i className="kw-nav-count">{reminders.length}</i>}
              </button>
            ))}
          </nav>
          <div className="kw-sidebar-bottom">
            <span className="kw-sidebar-status"><ShieldCheck size={15} /> MODO DE PRÉVIA</span>
            <span className="kw-sidebar-version">KAEL 1.1</span>
          </div>
        </aside>

        {mobileMenuOpen && <button className="kw-mobile-scrim" type="button" aria-label="Fechar navegação" onClick={() => setMobileMenuOpen(false)} />}

        <section className="kw-main-area">
          <header className="kw-topbar">
            <button className="kw-mobile-menu-button" type="button" aria-label="Abrir navegação" onClick={() => setMobileMenuOpen(true)}><Menu size={20} /></button>
            <div className="kw-breadcrumb"><span>KAEL</span><ChevronRight size={14} /><strong>{activeNav.label}</strong></div>
            <div className="kw-topbar-actions">
              <GlobalSearch
                onNavigate={navigate}
                reminders={reminders}
                workbookFile={searchWorkbookFile}
                archivedDocuments={searchArchivedDocuments}
              />
              <span className="kw-live-chip"><i /> PRÉVIA INTERATIVA</span>
              <button className="kw-top-action" type="button" onClick={() => navigate("notifications")} aria-label="Abrir notificações">
                <Bell size={18} />{reminders.length > 0 && <i />}
              </button>
              <button className="kw-top-action kw-account-access" type="button" onClick={() => setAuthOpen(true)} aria-label={authConnected ? "Conta conectada" : "Acessar conta"} title={authConnected ? "Conta conectada" : "Acessar conta"}>
                <UserRound size={17} /><span>{authConnected ? "Conta conectada" : "Acessar conta"}</span>
              </button>
              <button className="kw-date-chip" type="button" onClick={() => navigate("calendar")}>
                <CalendarDays size={15} />{today ? formatDate(today, { day: "2-digit", month: "short" }) : "—"}
              </button>
            </div>
          </header>

          <div className="kw-content">
            <AnimatePresence mode="wait" initial={false}>
              <PageMotion key={activeModule} reduceMotion={reduceMotion}>
                {activeModule === "dashboard" && (
                  <DashboardModule
                    reminders={reminders}
                    today={today}
                    week={week}
                    reduceMotion={reduceMotion}
                    onNavigate={navigate}
                    onSelectDate={setSelectedDate}
                    onCreateReminder={() => setModalOpen(true)}
                  />
                )}
                {activeModule === "calendar" && (
                  <CalendarModule
                    today={today}
                    month={visibleMonth}
                    setMonth={setMonth}
                    selectedDate={focusDate}
                    setSelectedDate={setSelectedDate}
                    reminders={reminders}
                    onCreate={() => setModalOpen(true)}
                  />
                )}
                {activeModule === "notifications" && (
                  <NotificationsModule reminders={reminders} onDelete={removeReminder} onNavigate={navigate} />
                )}
                {activeModule === "results" && <ResultsModule onNavigate={navigate} reduceMotion={reduceMotion} />}
                {activeModule === "library" && <LibraryModule onNavigate={navigate} reduceMotion={reduceMotion} />}
                {activeModule === "team" && <TeamModule onNavigate={navigate} ambientStyle={ambientStyle} setAmbientStyle={updateAmbientStyle} ambientMotion={ambientMotion} setAmbientMotion={updateAmbientMotion} />}
              </PageMotion>
            </AnimatePresence>
            {sheetsMounted && (
              <div
                className="kw-kept-sheets-module"
                style={{ display: activeModule === "sheets" ? "block" : "none" }}
                aria-hidden={activeModule !== "sheets"}
              >
                <SheetsModule
                  onSearchFileChange={setSearchWorkbookFile}
                  onSearchDocumentsChange={setSearchArchivedDocuments}
                  searchFocus={spreadsheetSearchFocus}
                  onClearSearchFocus={() => setSpreadsheetSearchFocus(null)}
                />
              </div>
            )}
            {intelligenceMounted && (
              <div
                className="kw-kept-intelligence-module"
                style={{ display: activeModule === "intelligence" ? "block" : "none" }}
                aria-hidden={activeModule !== "intelligence"}
              >
                <BusinessIntelligence />
              </div>
            )}
            <footer className="kw-footer">
              <span><strong>KAEL</strong> INTELLIGENCE PLATFORM</span>
              <span>DADOS ARQUIVADOS · ACESSO PROTEGIDO POR ORGANIZAÇÃO</span>
            </footer>
          </div>
        </section>
      </div>

      <nav className="kw-mobile-nav" aria-label="Navegação móvel">
        {navItems.slice(0, 7).map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" className={activeModule === id ? "is-active" : ""} onClick={() => navigate(id)} aria-label={label} aria-current={activeModule === id ? "page" : undefined}>
            <Icon size={18} />
            <small>{label === "Notificações" ? "Avisos" : label === "Resultados" ? "Resultados" : label === "Biblioteca" ? "Arquivos" : label === "Perfil e equipe" ? "Equipe" : label}</small>
            {id === "notifications" && reminders.length > 0 && <i />}
          </button>
        ))}
      </nav>

      <ReminderModal
        key={String(modalOpen) + ":" + focusDate}
        open={modalOpen}
        date={selectedDate || today}
        onClose={() => setModalOpen(false)}
        onSave={saveReminder}
      />

      <AuthAccess
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={() => setAuthConnected(true)}
        onSessionChange={setAuthConnected}
      />
    </main>
  );
}
