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
  FolderOpen,
  FileText,
  Presentation,
  LockKeyhole,
  Sparkles,
  SlidersHorizontal,
  UserRound,
  LayoutDashboard,
  Library,
  Menu,
  MessageCircle,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
  X,
  BarChart3,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import SpreadsheetImport from "./SpreadsheetImport";
import DocumentCreator from "./DocumentCreator";
import "./kael-workspace.css";

type ModuleId =
  | "dashboard"
  | "sheets"
  | "calendar"
  | "notifications"
  | "results"
  | "library"
  | "team";

type AmbientStyle = "forest" | "mist" | "night";

const preferencesStorageKey = "kael-workspace-preferences-v1";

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
      initial={reduceMotion ? false : { opacity: 0, y: 16, filter: "blur(8px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      exit={reduceMotion ? undefined : { opacity: 0, y: -8, filter: "blur(5px)" }}
      transition={{ duration: reduceMotion ? 0 : 0.42, ease: [0.22, 1, 0.36, 1] }}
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
  reminders,
  today,
  week,
  onNavigate,
  onSelectDate,
}: {
  reminders: Reminder[];
  today: string;
  week: Date[];
  onNavigate: (module: ModuleId) => void;
  onSelectDate: (date: string) => void;
}) {
  const upcoming = sortReminders(reminders).slice(0, 3);
  const [statisticsRange, setStatisticsRange] = useState<"week" | "month">("week");
  const [notificationTab, setNotificationTab] = useState<"overview" | "shared" | "comments">("overview");
  const todayLabel = today
    ? formatDate(today, { weekday: "long", day: "numeric", month: "long" })
    : "Carregando data";

  return (
    <div className="kw-module">
      <ModuleHeading
        eyebrow="INTELIGÊNCIA OPERACIONAL"
        title={<>Seu negócio, em <em>perspectiva.</em></>}
        description="Uma visão organizada das informações, tarefas e decisões da sua operação."
        action={
          <button className="kw-button kw-button-outline" type="button" onClick={() => onNavigate("calendar")}>
            <CalendarDays size={16} /> Abrir calendário
          </button>
        }
      />

      <div className="kw-dashboard-top">
        <motion.section
          className="kw-welcome glass-card"
          initial={{ opacity: 0, y: 18, filter: "blur(8px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="kw-welcome-copy">
            <div className="kw-eyebrow kw-eyebrow-light"><span /> KAEL WORKSPACE</div>
            <h2>Informação organizada.<br /><em>Decisões mais claras.</em></h2>
            <p>Conecte planilhas e documentos para começar a construir uma visão confiável da operação.</p>
            <button className="kw-button kw-button-accent" type="button" onClick={() => onNavigate("sheets")}>
              Abrir planilhas <ArrowRight size={16} />
            </button>
          </div>
          <div className="kw-welcome-orbit" aria-hidden="true">
            <div className="kw-orbit-ring ring-a" />
            <div className="kw-orbit-ring ring-b" />
            <div className="kw-orbit-ring ring-c" />
            <div className="kw-orbit-core">K</div>
            <span className="kw-orbit-caption">DATA INTELLIGENCE</span>
          </div>
          <div className="kw-welcome-foot"><span><i /> ESPAÇO DE TRABALHO</span><span>KAEL 1.1</span></div>
        </motion.section>

        <motion.section
          className="glass-card kw-panel kw-mini-calendar kw-top-calendar"
          initial={{ opacity: 0, y: 18, filter: "blur(8px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          transition={{ delay: 0.12, duration: 0.5 }}
          whileHover={{ y: -4, transition: { duration: 0.2 } }}
        >
          <div className="kw-panel-heading">
            <div>
              <span className="kw-kicker">AGENDA</span>
              <h2>Esta semana</h2>
              <p>{todayLabel}</p>
            </div>
            <button className="kw-icon-button" type="button" onClick={() => onNavigate("calendar")} aria-label="Abrir calendário">
              <ArrowRight size={17} />
            </button>
          </div>
          <div className="kw-week-strip">
            {week.map((date) => {
              const iso = toIsoDate(date);
              const hasReminder = reminders.some((reminder) => reminder.date === iso);
              return (
                <button
                  key={iso}
                  type="button"
                  className={"kw-week-day" + (iso === today ? " is-today" : "")}
                  onClick={() => {
                    onSelectDate(iso);
                    onNavigate("calendar");
                  }}
                >
                  <small>{weekdayLabels[(date.getDay() + 6) % 7]}</small>
                  <strong>{date.getDate()}</strong>
                  <i className={hasReminder ? "has-reminder" : ""} />
                </button>
              );
            })}
          </div>
          <div className="kw-mini-calendar-foot">
            <span><i /> Hoje</span>
            <span><i className="is-event" /> Com lembrete</span>
          </div>
          <button className="kw-text-link" type="button" onClick={() => onNavigate("calendar")}>
            Abrir calendário completo <ChevronRight size={14} />
          </button>
        </motion.section>
      </div>

      <section className="kw-stat-grid" aria-label="Indicadores da operação">
        {[
          { label: "Fontes conectadas", value: "—", note: "Nenhuma fonte vinculada", icon: FileSpreadsheet },
          { label: "Análises realizadas", value: "—", note: "Aguardando os primeiros dados", icon: Activity },
          { label: "Avisos cadastrados", value: String(reminders.length), note: "Lembretes neste navegador", icon: Bell },
        ].map((item, index) => {
          const Icon = item.icon;
          return (
            <motion.article
              className="kw-stat glass-card"
              key={item.label}
              initial={{ opacity: 0, y: 18, filter: "blur(7px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ delay: 0.2 + 0.08 * index, duration: 0.45 }}
              whileHover={{ y: -5, transition: { duration: 0.2 } }}
            >
              <div className="kw-stat-top">
                <span>{item.label}</span>
                <i><Icon size={17} /></i>
              </div>
              <strong>{item.value}</strong>
              <small>{item.note}</small>
            </motion.article>
          );
        })}
      </section>

      <div className="kw-dashboard-grid kw-dashboard-summary">
        <motion.section className="glass-card kw-panel kw-members-panel" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.42, duration: 0.45 }} whileHover={{ y: -5 }}>
          <div className="kw-panel-heading">
            <div><span className="kw-kicker">EQUIPE</span><h2>Pessoas no workspace</h2><p>Membros e colaboração</p></div>
            <span className="kw-panel-icon"><Users size={18} /></span>
          </div>
          <EmptyState icon={Users} title="Equipe ainda não configurada" description="Quando os membros forem cadastrados, seus perfis e atividades aparecerão aqui." action="Ver equipe" onAction={() => onNavigate("team")} />
        </motion.section>

        <motion.section className="glass-card kw-panel kw-data-panel" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.49, duration: 0.45 }} whileHover={{ y: -5 }}>
          <div className="kw-panel-heading">
            <div><span className="kw-kicker">DADOS</span><h2>Fontes da operação</h2><p>Planilhas e documentos conectados</p></div>
            <span className="kw-panel-icon"><Database size={18} /></span>
          </div>
          <div className="kw-data-empty">
            <strong>—</strong>
            <span>Nenhum conjunto de dados carregado</span>
          </div>
          <button className="kw-text-link" type="button" onClick={() => onNavigate("sheets")}>Conectar uma planilha <ChevronRight size={14} /></button>
        </motion.section>

        <motion.section className="glass-card kw-panel kw-impact-panel" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.56, duration: 0.45 }} whileHover={{ y: -5 }}>
          <div className="kw-panel-heading">
            <div><span className="kw-kicker">IMPACTO</span><h2>Visão de desempenho</h2><p>Indicadores calculados com dados reais</p></div>
            <span className="kw-panel-icon"><Activity size={18} /></span>
          </div>
          <EmptyState icon={BarChart3} title="Sem dados para medir impacto" description="Os indicadores serão apresentados quando houver uma fonte válida." action="Ver resultados" onAction={() => onNavigate("results")} />
        </motion.section>

        <motion.section className="glass-card kw-panel kw-recent-panel" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.63, duration: 0.45 }} whileHover={{ y: -5 }}>
          <div className="kw-panel-heading">
            <div><span className="kw-kicker">BIBLIOTECA</span><h2>Arquivos recentes</h2><p>Documentos e relatórios</p></div>
            <button className="kw-icon-button" type="button" aria-label="Abrir biblioteca" onClick={() => onNavigate("library")}><ArrowRight size={17} /></button>
          </div>
          <EmptyState icon={FolderOpen} title="Nenhum arquivo recente" description="Os arquivos gerados e salvos serão organizados nesta área." action="Abrir biblioteca" onAction={() => onNavigate("library")} />
        </motion.section>
      </div>

      <div className="kw-dashboard-lower">
        <motion.section className="glass-card kw-panel kw-statistics-panel" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.68, duration: 0.45 }} whileHover={{ y: -4 }}>
          <div className="kw-panel-heading">
            <div><span className="kw-kicker">ESTATÍSTICAS</span><h2>Atividade registrada</h2><p>Resumo semanal ou mensal</p></div>
            <div className="kw-segmented" role="group" aria-label="Período das estatísticas">
              <button type="button" className={statisticsRange === "week" ? "is-active" : ""} onClick={() => setStatisticsRange("week")}>Semana</button>
              <button type="button" className={statisticsRange === "month" ? "is-active" : ""} onClick={() => setStatisticsRange("month")}>Mês</button>
            </div>
          </div>
          <div className="kw-statistics-empty">
            <span>{statisticsRange === "week" ? "VISÃO SEMANAL" : "VISÃO MENSAL"}</span>
            <strong>—</strong>
            <p>A atividade aparecerá aqui quando houver registros processados pela KAEL.</p>
          </div>
          <div className="kw-statistics-legend"><span><i /> Registros confirmados</span><span><i className="is-muted" /> Sem dados conectados</span></div>
        </motion.section>

        <motion.section className="glass-card kw-panel kw-focus-panel" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.75, duration: 0.45 }} whileHover={{ y: -4 }}>
          <div className="kw-panel-heading">
            <div><span className="kw-kicker">FOCO DA SEMANA</span><h2>Próximo compromisso</h2><p>Organização pessoal e prazos</p></div>
            <span className="kw-panel-icon"><Clock3 size={18} /></span>
          </div>
          {upcoming[0] ? (
            <div className="kw-next-reminder">
              <span className="kw-reminder-dot" />
              <div><strong>{upcoming[0].title}</strong><small>{formatDate(upcoming[0].date)} · {upcoming[0].time}</small></div>
            </div>
          ) : (
            <EmptyState icon={CalendarDays} title="Nenhum compromisso próximo" description="Adicione um lembrete para acompanhar sua próxima atividade." action="Criar lembrete" onAction={() => onNavigate("calendar")} />
          )}
          <button className="kw-text-link" type="button" onClick={() => onNavigate("calendar")}>Ver agenda completa <ChevronRight size={14} /></button>
        </motion.section>

        <motion.section className="glass-card kw-panel kw-notification-preview" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.82, duration: 0.45 }} whileHover={{ y: -4 }}>
          <div className="kw-panel-heading">
            <div><span className="kw-kicker">CENTRAL DE AVISOS</span><h2>Notificações</h2></div>
            <button className="kw-icon-button" type="button" aria-label="Abrir todas as notificações" onClick={() => onNavigate("notifications")}><ArrowRight size={17} /></button>
          </div>
          <div className="kw-notification-tabs" role="tablist" aria-label="Categorias de notificações">
            {([
              ["overview", "Visão geral"],
              ["shared", "Compartilhadas"],
              ["comments", "Comentários"],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={notificationTab === id} className={notificationTab === id ? "is-active" : ""} onClick={() => setNotificationTab(id)}>{label}</button>
            ))}
          </div>
          {notificationTab === "overview" ? (
            upcoming.length ? (
              <div className="kw-reminder-list kw-notification-compact">
                {upcoming.map((reminder) => (
                  <div className="kw-reminder-row" key={reminder.id}>
                    <span className="kw-reminder-dot" />
                    <div><strong>{reminder.title}</strong><small>{formatDate(reminder.date, { day: "2-digit", month: "short" })} · {reminder.time}</small></div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState icon={Bell} title="Nenhum aviso por enquanto" description="Seus lembretes aparecerão nesta aba." action="Criar lembrete" onAction={() => onNavigate("calendar")} />
            )
          ) : (
            <EmptyState
              icon={notificationTab === "shared" ? Users : MessageCircle}
              title={notificationTab === "shared" ? "Sem avisos compartilhados" : "Sem comentários"}
              description="Esta categoria ficará disponível quando a colaboração da equipe estiver conectada."
            />
          )}
        </motion.section>
      </div>

      <div className="kw-data-note"><ShieldCheck size={14} /> Nenhum indicador é inventado. Os dados aparecem somente quando houver uma fonte real.</div>
    </div>
  );
}

function SheetsModule() {
  return (
    <div className="kw-module">
      <ModuleHeading
        eyebrow="DADOS E ARQUIVOS"
        title={<>Planilhas <em>inteligentes.</em></>}
        description="Importe, organize, analise e exporte suas planilhas em um espaço separado do Dashboard."
      />
      <div className="kw-sheet-intro glass-card">
        <span className="kw-sheet-intro-icon"><FileSpreadsheet size={22} /></span>
        <div><strong>Seu espaço de planilhas</strong><p>Os dados importados serão apresentados sem completar lacunas ou criar valores que não existam no arquivo.</p></div>
      </div>
      <div className="kw-existing-tool"><SpreadsheetImport /></div>
      <div className="kw-existing-tool"><DocumentCreator /></div>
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

function ResultsModule({ onNavigate }: { onNavigate: (module: ModuleId) => void }) {
  const indicators = [
    { label: "Fontes analisadas", icon: Database },
    { label: "Relatórios gerados", icon: FileText },
    { label: "Indicadores calculados", icon: BarChart3 },
  ];

  return (
    <div className="kw-module">
      <ModuleHeading
        eyebrow="ANÁLISES E DESEMPENHO"
        title={<>Resultados com <em>contexto.</em></>}
        description="Transforme fontes verificadas em relatórios, tendências e indicadores que podem ser rastreados até sua origem."
        action={<button className="kw-button kw-button-accent" type="button" onClick={() => onNavigate("sheets")}><Plus size={16} /> Adicionar dados</button>}
      />

      <div className="kw-result-metrics">
        {indicators.map(({ label, icon: Icon }, index) => (
          <motion.article
            className="kw-result-metric glass-card"
            key={label}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.07, duration: 0.35 }}
            whileHover={{ y: -4 }}
          >
            <span className="kw-result-metric-icon"><Icon size={17} /></span>
            <div><strong>—</strong><small>{label}</small></div>
            <span className="kw-result-awaiting">Aguardando dados</span>
          </motion.article>
        ))}
      </div>

      <div className="kw-results-layout">
        <section className="glass-card kw-results-chart">
          <div className="kw-panel-heading">
            <div><span className="kw-kicker">VISÃO ANALÍTICA</span><h2>Evolução da operação</h2><p>Visualização gerada somente após a validação das fontes.</p></div>
            <span className="kw-result-status"><i /> Sem dados</span>
          </div>
          <div className="kw-chart-placeholder" aria-label="Área reservada para o gráfico de resultados">
            <div className="kw-chart-y-labels"><span>—</span><span>—</span><span>—</span><span>—</span></div>
            <div className="kw-chart-grid">
              <i /><i /><i /><i />
              <svg viewBox="0 0 720 220" preserveAspectRatio="none" aria-hidden="true">
                <path d="M0 170 C90 170 95 130 180 130 S270 165 360 105 S455 130 540 72 S640 90 720 36" />
              </svg>
              <div className="kw-chart-empty-message"><span><BarChart3 size={20} /></span><strong>Seu gráfico começa com dados confiáveis</strong><small>Não há pontos suficientes para montar uma visualização.</small></div>
            </div>
            <div className="kw-chart-x-labels"><span>Início do período</span><span>Fim do período</span></div>
          </div>
          <div className="kw-chart-foot"><span><i /> Dados verificados</span><span>Sem séries disponíveis</span></div>
        </section>

        <aside className="glass-card kw-results-next">
          <span className="kw-kicker">PRÓXIMO PASSO</span>
          <div className="kw-results-next-icon"><Sparkles size={21} /></div>
          <h2>Comece por uma fonte.</h2>
          <p>Importe uma planilha. A KAEL poderá identificar a estrutura, validar os campos e preparar análises sem completar lacunas por conta própria.</p>
          <ol className="kw-result-steps">
            <li><span>01</span><div><strong>Importar</strong><small>Selecione um arquivo existente.</small></div></li>
            <li><span>02</span><div><strong>Validar</strong><small>Confira colunas e valores de origem.</small></div></li>
            <li><span>03</span><div><strong>Analisar</strong><small>Gere resultados rastreáveis.</small></div></li>
          </ol>
          <button className="kw-button kw-button-accent" type="button" onClick={() => onNavigate("sheets")}>Ir para planilhas <ArrowRight size={15} /></button>
        </aside>
      </div>
      <p className="kw-data-note"><ShieldCheck size={14} /> Os espaços vazios são intencionais: nenhum número, tendência ou resultado foi simulado.</p>
    </div>
  );
}

function LibraryModule({ onNavigate }: { onNavigate: (module: ModuleId) => void }) {
  const collections = [
    { title: "Planilhas e bases", description: "Arquivos de origem, tabelas e conjuntos de dados.", icon: FileSpreadsheet, action: "Abrir planilhas", target: "sheets" as const, tag: "DADOS" },
    { title: "Relatórios", description: "Análises exportadas e documentos de acompanhamento.", icon: FileText, action: "Ver resultados", target: "results" as const, tag: "ANÁLISES" },
    { title: "Apresentações", description: "Materiais preparados para compartilhar decisões.", icon: Presentation, action: "Criar apresentação", target: "sheets" as const, tag: "APRESENTAÇÕES" },
    { title: "Documentos", description: "PDFs e outros materiais produzidos no workspace.", icon: Folder, action: "Criar documento", target: "sheets" as const, tag: "ARQUIVOS" },
  ];

  return (
    <div className="kw-module">
      <ModuleHeading
        eyebrow="ARQUIVOS DA OPERAÇÃO"
        title={<>Biblioteca <em>inteligente.</em></>}
        description="Um acervo organizado para encontrar rapidamente planilhas, documentos e materiais da sua operação."
        action={<button className="kw-button kw-button-outline" type="button" onClick={() => onNavigate("sheets")}><Plus size={16} /> Criar arquivo</button>}
      />

      <section className="kw-library-hero glass-card">
        <div className="kw-library-hero-copy">
          <span className="kw-eyebrow"><span /> ACERVO DIGITAL</span>
          <h2>Seus arquivos,<br /><em>em um só lugar.</em></h2>
          <p>A biblioteca ainda não recebeu arquivos nesta prévia. Comece importando uma planilha ou criando um documento para preparar seu acervo.</p>
          <button className="kw-button kw-button-accent" type="button" onClick={() => onNavigate("sheets")}>Adicionar primeiro arquivo <ArrowRight size={15} /></button>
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
        <div className="kw-library-hero-foot"><span><i /> ORGANIZAÇÃO POR TIPO</span><span>ACERVO DA OPERAÇÃO</span></div>
      </section>

      <div className="kw-library-heading">
        <div><span className="kw-kicker">COLEÇÕES</span><h2>Explore seu acervo</h2><p>Cada tipo de arquivo terá seu espaço e seus próprios filtros.</p></div>
        <span className="kw-library-empty-count">Nenhum arquivo adicionado</span>
      </div>

      <div className="kw-library-grid">
        {collections.map(({ title, description, icon: Icon, action, target, tag }, index) => (
          <motion.article
            className="kw-library-card glass-card"
            key={title}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.06, duration: 0.35 }}
            whileHover={{ y: -5 }}
          >
            <div className="kw-library-card-top"><span className="kw-library-card-icon"><Icon size={19} /></span><span>{tag}</span></div>
            <h3>{title}</h3>
            <p>{description}</p>
            <div className="kw-library-card-status"><i /> Aguardando arquivos</div>
            <button className="kw-text-link" type="button" onClick={() => onNavigate(target)}>{action} <ChevronRight size={14} /></button>
          </motion.article>
        ))}
      </div>

      <section className="kw-library-bottom glass-card">
        <span className="kw-library-bottom-icon"><LockKeyhole size={18} /></span>
        <div><strong>Arquivos com contexto e origem</strong><p>Quando o acervo estiver conectado, cada item poderá apresentar formato, data, origem e histórico. Esta prévia não finge armazenar arquivos que ainda não foram salvos.</p></div>
        <button className="kw-button kw-button-outline" type="button" onClick={() => onNavigate("sheets")}>Ir para ferramentas <ArrowUpRight size={15} /></button>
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
  const [ambientStyle, setAmbientStyle] = useState<AmbientStyle>("forest");
  const [ambientMotion, setAmbientMotion] = useState(true);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [activeModule, setActiveModule] = useState<ModuleId>("dashboard");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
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
    try {
      const saved = window.localStorage.getItem(preferencesStorageKey);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (parsed && typeof parsed === "object") {
          const preferences = parsed as { ambientStyle?: unknown; ambientMotion?: unknown };
          if (preferences.ambientStyle === "forest" || preferences.ambientStyle === "mist" || preferences.ambientStyle === "night") {
            setAmbientStyle(preferences.ambientStyle);
          }
          if (typeof preferences.ambientMotion === "boolean") {
            setAmbientMotion(preferences.ambientMotion);
          }
        }
      }
    } catch {
      // Preferências padrão permanecem disponíveis se o armazenamento estiver bloqueado.
    } finally {
      setPreferencesLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!preferencesLoaded) return;
    try {
      window.localStorage.setItem(preferencesStorageKey, JSON.stringify({ ambientStyle, ambientMotion }));
    } catch {
      // A interface continua funcional mesmo sem persistência local.
    }
  }, [ambientStyle, ambientMotion, preferencesLoaded]);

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

  function navigate(module: ModuleId) {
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
                title={label}
              >
                {activeModule === id && (
                  <motion.span
                    layoutId="kw-nav-active-indicator"
                    className="kw-nav-active-indicator"
                    transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  />
                )}
                <span className="kw-nav-icon"><Icon size={19} strokeWidth={1.8} /></span>
                <span className="kw-nav-label">{label}</span>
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
              <span className="kw-live-chip"><i /> PRÉVIA INTERATIVA</span>
              <button className="kw-top-action" type="button" onClick={() => navigate("notifications")} aria-label="Abrir notificações">
                <Bell size={18} />{reminders.length > 0 && <i />}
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
                    onNavigate={navigate}
                    onSelectDate={setSelectedDate}
                  />
                )}
                {activeModule === "sheets" && <SheetsModule />}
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
                {activeModule === "results" && <ResultsModule onNavigate={navigate} />}
                {activeModule === "library" && <LibraryModule onNavigate={navigate} />}
                {activeModule === "team" && <TeamModule onNavigate={navigate} ambientStyle={ambientStyle} setAmbientStyle={setAmbientStyle} ambientMotion={ambientMotion} setAmbientMotion={setAmbientMotion} />}
              </PageMotion>
            </AnimatePresence>
            <footer className="kw-footer">
              <span><strong>KAEL</strong> INTELLIGENCE PLATFORM</span>
              <span>PRÉVIA VISUAL · DADOS REAIS NÃO CONECTADOS</span>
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
    </main>
  );
}
