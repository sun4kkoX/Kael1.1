"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertCircle, ArrowDownUp, BarChart3, Calculator, Check, ChevronRight,
  ClipboardCopy, FileCode2, FileSpreadsheet, Plus, ShieldCheck, Upload, X,
} from "lucide-react";
import "./business-intelligence.css";

type Tab = "data" | "excel" | "powerbi" | "finance";
type AnalysisType = "time" | "pareto" | "ranking";
type FormulaType = "procx" | "let_variation" | "lambda_variation" | "unique" | "sort" | "filter" | "sequence";
type Obj = Record<string, unknown>;
type Sheet = { name: string; columns: string[]; row_count: number };
type ImportInfo = { filename: string; document_id: string; organization_id: string; sheets: Sheet[] };

type FinancePeriod = {
  period: string;
  gross_revenue: string;
  sales_deductions: string;
  variable_costs: string;
  fixed_costs: string;
  depreciation: string;
  financial_expenses: string;
  income_taxes: string;
  change_in_receivables: string;
  change_in_payables: string;
  capex: string;
  financing_inflows: string;
  debt_amortization: string;
  dividends: string;
};

const financeFields: { key: keyof FinancePeriod; label: string; group: "dre" | "cash"; negative?: boolean }[] = [
  { key: "gross_revenue", label: "Receita bruta", group: "dre" },
  { key: "sales_deductions", label: "Deduções sobre vendas", group: "dre" },
  { key: "variable_costs", label: "Custos variáveis", group: "dre" },
  { key: "fixed_costs", label: "Custos fixos e despesas operacionais", group: "dre" },
  { key: "depreciation", label: "Depreciação e amortização", group: "dre" },
  { key: "financial_expenses", label: "Despesas financeiras", group: "dre" },
  { key: "income_taxes", label: "Tributos sobre o resultado", group: "dre" },
  { key: "change_in_receivables", label: "Variação de contas a receber", group: "cash", negative: true },
  { key: "change_in_payables", label: "Variação de contas a pagar", group: "cash", negative: true },
  { key: "capex", label: "Investimentos (CAPEX)", group: "cash" },
  { key: "financing_inflows", label: "Entradas de financiamento", group: "cash" },
  { key: "debt_amortization", label: "Amortização de dívidas", group: "cash" },
  { key: "dividends", label: "Dividendos distribuídos", group: "cash" },
];

function emptyPeriod(): FinancePeriod {
  return {
    period: "", gross_revenue: "", sales_deductions: "", variable_costs: "",
    fixed_costs: "", depreciation: "", financial_expenses: "", income_taxes: "",
    change_in_receivables: "", change_in_payables: "", capex: "",
    financing_inflows: "", debt_amortization: "", dividends: "",
  };
}

function record(value: unknown): Obj {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {};
}
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function display(value: unknown, fallback = "—"): string {
  return value === null || value === undefined || value === "" ? fallback : String(value);
}
function money(value: unknown, currency: string): string {
  const n = Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(n)) return "—";
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency, minimumFractionDigits: 2 }).format(n);
  } catch { return String(value); }
}

async function readResponse(response: Response): Promise<Obj> {
  const data = record(await response.json().catch(() => null));
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event("kael-auth-required"));
    const message = data.detail ? String(data.detail) : "Não foi possível concluir a solicitação (" + response.status + ").";
    throw new Error(message);
  }
  return data;
}

async function postJson(path: string, body: Obj): Promise<Obj> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    body: JSON.stringify(body),
  });
  return readResponse(response);
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="kw-bi-field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

function Status({ error, success }: { error?: string; success?: string }) {
  if (!error && !success) return null;
  return (
    <div className={"kw-bi-status" + (error ? " is-error" : " is-success")} role="status">
      {error ? <AlertCircle size={15} /> : <Check size={15} />}
      <span>{error || success}</span>
    </div>
  );
}

function Table({ headers, rows }: { headers: string[]; rows: (string | number)[][] }) {
  return (
    <div className="kw-bi-table-wrap">
      <table className="kw-bi-table">
        <thead><tr>{headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.length
            ? rows.map((row, i) => <tr key={String(i)}>{row.map((cell, j) => <td key={String(j)}>{cell}</td>)}</tr>)
            : <tr><td colSpan={headers.length}>Nenhum resultado retornado.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function Intro({ tag, title, description }: { tag: string; title: string; description: string }) {
  return <div className="kw-bi-intro"><span>{tag}</span><h2>{title}</h2><p>{description}</p></div>;
}

export default function BusinessIntelligence() {
  const [tab, setTab] = useState<Tab>("data");

  const [file, setFile] = useState<File | null>(null);
  const [importInfo, setImportInfo] = useState<ImportInfo | null>(null);
  const [sheetName, setSheetName] = useState("");
  const [analysisType, setAnalysisType] = useState<AnalysisType>("time");
  const [dateColumn, setDateColumn] = useState("");
  const [valueColumn, setValueColumn] = useState("");
  const [categoryColumn, setCategoryColumn] = useState("");
  const [rankingLimit, setRankingLimit] = useState("10");
  const [rankingDirection, setRankingDirection] = useState("desc");
  const [analysis, setAnalysis] = useState<Obj | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [dataError, setDataError] = useState("");
  const [dataNotice, setDataNotice] = useState("");

  const [dax, setDax] = useState({
    table_name: "", value_column: "", measure_name: "",
    date_table: "", date_column: "", category_column: "",
  });
  const [daxResult, setDaxResult] = useState<Obj | null>(null);
  const [daxBusy, setDaxBusy] = useState(false);
  const [daxError, setDaxError] = useState("");

  const [formulaType, setFormulaType] = useState<FormulaType>("procx");
  const [formula, setFormula] = useState({
    lookup_value: "", lookup_array: "", return_array: "",
    current_value: "", previous_value: "", array_reference: "",
    include_reference: "", criteria_value: "", sort_index: "1",
    sort_order: "-1", sequence_rows: "5", sequence_columns: "1",
    sequence_start: "1", sequence_step: "1",
  });
  const [formulaResult, setFormulaResult] = useState<Obj | null>(null);
  const [formulaBusy, setFormulaBusy] = useState(false);
  const [formulaError, setFormulaError] = useState("");
  const [copied, setCopied] = useState(false);

  const [currency, setCurrency] = useState("BRL");
  const [startingCash, setStartingCash] = useState("");
  const [periods, setPeriods] = useState<FinancePeriod[]>([emptyPeriod()]);
  const [scenarioEnabled, setScenarioEnabled] = useState(false);
  const [scenarioName, setScenarioName] = useState("");
  const [scenarioRevenue, setScenarioRevenue] = useState("");
  const [scenarioVariable, setScenarioVariable] = useState("");
  const [scenarioFixed, setScenarioFixed] = useState("");
  const [financeResult, setFinanceResult] = useState<Obj | null>(null);
  const [financeBusy, setFinanceBusy] = useState(false);
  const [financeError, setFinanceError] = useState("");

  const selectedSheet = useMemo(
    () => importInfo?.sheets.find((sheet) => sheet.name === sheetName) ?? null,
    [importInfo, sheetName],
  );
  const columns = selectedSheet?.columns ?? [];
  const analysisResult = record(analysis?.result);
  const measures = array(daxResult?.measures).map(record);
  const financeTotals = record(financeResult?.totals);
  const financeRows = array(financeResult?.periods).map(record);
  const scenarios = array(financeResult?.scenarios).map(record);

  async function importFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || importBusy) return;
    setImportBusy(true);
    setDataError("");
    setDataNotice("");
    setAnalysis(null);
    setImportInfo(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/kael/spreadsheets/import", {
        method: "POST",
        headers: { "X-KAEL-Upload-Intent": "kael-ui-v1" },
        credentials: "same-origin",
        cache: "no-store",
        body,
      });
      const data = await readResponse(response);
      const sheets = array(data.sheets).map((item) => {
        const sheet = record(item);
        return {
          name: display(sheet.name, ""),
          columns: array(sheet.columns).map(String),
          row_count: Number(sheet.row_count ?? 0),
        };
      }).filter((sheet) => sheet.name && sheet.columns.length > 0);
      if (!sheets.length) throw new Error("O arquivo não trouxe abas com cabeçalhos válidos.");
      const info: ImportInfo = {
        filename: display(data.filename, file.name),
        document_id: display(data.document_id, ""),
        organization_id: display(data.organization_id, ""),
        sheets,
      };
      setImportInfo(info);
      setSheetName(sheets[0].name);
      setDataNotice("Arquivo validado e arquivado. Agora selecione as colunas.");
    } catch (cause) {
      setDataError(cause instanceof Error ? cause.message : "Falha ao importar o arquivo.");
    } finally {
      setImportBusy(false);
    }
  }

  async function analyzeFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !importInfo || !selectedSheet || analysisBusy) return;
    if (analysisType === "time" && (!dateColumn || !valueColumn)) {
      setDataError("Selecione a coluna de data e a coluna numérica.");
      return;
    }
    if (analysisType !== "time" && (!categoryColumn || !valueColumn)) {
      setDataError("Selecione a coluna de categoria e a coluna numérica.");
      return;
    }
    setAnalysisBusy(true);
    setAnalysis(null);
    setDataError("");
    setDataNotice("");
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("analysis_type", analysisType);
      body.append("sheet_name", sheetName);
      body.append("value_column", valueColumn);
      if (analysisType === "time") body.append("date_column", dateColumn);
      else body.append("category_column", categoryColumn);
      if (analysisType === "ranking") {
        body.append("ranking_limit", rankingLimit);
        body.append("ranking_direction", rankingDirection);
      }
      if (importInfo.organization_id) body.append("organization_id", importInfo.organization_id);
      const response = await fetch("/api/kael/intelligence/file/analyze", {
        method: "POST",
        headers: { "X-KAEL-Upload-Intent": "kael-ui-v1" },
        credentials: "same-origin",
        cache: "no-store",
        body,
      });
      const data = await readResponse(response);
      setAnalysis(data);
      setDataNotice("Análise concluída e registrada no histórico do documento.");
    } catch (cause) {
      setDataError(cause instanceof Error ? cause.message : "Não foi possível analisar o arquivo.");
    } finally {
      setAnalysisBusy(false);
    }
  }

  async function makeDax(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDaxBusy(true);
    setDaxError("");
    setDaxResult(null);
    try {
      const data = await postJson("/api/kael/intelligence/powerbi/dax", {
        table_name: dax.table_name.trim(),
        value_column: dax.value_column.trim(),
        measure_name: dax.measure_name.trim(),
        date_table: dax.date_table.trim() || null,
        date_column: dax.date_column.trim() || null,
        category_column: dax.category_column.trim() || null,
      });
      setDaxResult(data);
    } catch (cause) {
      setDaxError(cause instanceof Error ? cause.message : "Não foi possível gerar as medidas DAX.");
    } finally {
      setDaxBusy(false);
    }
  }

  async function makeFormula(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormulaBusy(true);
    setFormulaError("");
    setFormulaResult(null);
    setCopied(false);
    const body: Obj = { formula_type: formulaType };
    const include = (key: keyof typeof formula) => {
      const value = formula[key].trim();
      if (value) body[key] = value;
    };
    if (formulaType === "procx") {
      include("lookup_value"); include("lookup_array"); include("return_array");
    } else if (formulaType === "let_variation" || formulaType === "lambda_variation") {
      include("current_value"); include("previous_value");
    } else if (formulaType === "filter") {
      include("array_reference"); include("include_reference"); include("criteria_value");
    } else if (formulaType === "sort") {
      include("array_reference");
      body.sort_index = Number(formula.sort_index);
      body.sort_order = Number(formula.sort_order);
    } else if (formulaType === "sequence") {
      body.sequence_rows = Number(formula.sequence_rows);
      body.sequence_columns = Number(formula.sequence_columns);
      body.sequence_start = Number(formula.sequence_start);
      body.sequence_step = Number(formula.sequence_step);
    } else {
      include("array_reference");
    }
    try {
      const data = await postJson("/api/kael/intelligence/excel/formula", body);
      setFormulaResult(data);
    } catch (cause) {
      setFormulaError(cause instanceof Error ? cause.message : "Não foi possível gerar a fórmula.");
    } finally {
      setFormulaBusy(false);
    }
  }

  async function copyFormula() {
    const value = display(formulaResult?.formula, "");
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setFormulaError("O navegador não permitiu copiar. Selecione a fórmula e copie manualmente.");
    }
  }

  function updateFormula(key: keyof typeof formula, value: string) {
    setFormula((current) => ({ ...current, [key]: value }));
  }
  function updatePeriod(index: number, key: keyof FinancePeriod, value: string) {
    setPeriods((current) => current.map((period, i) => i === index ? { ...period, [key]: value } : period));
  }

  async function makeFinancialModel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFinanceError("");
    setFinanceResult(null);
    if (!/^[A-Z]{3}$/.test(currency.trim())) {
      setFinanceError("Informe a moeda com três letras, por exemplo BRL.");
      return;
    }
    if (!startingCash.trim()) {
      setFinanceError("Informe o caixa inicial real.");
      return;
    }
    for (const [index, period] of periods.entries()) {
      const missing = financeFields.find((field) => !period[field.key].trim());
      if (!period.period || missing) {
        setFinanceError(
          "Complete o período " + (index + 1) + ": " +
          (!period.period ? "selecione o mês." : "informe " + missing?.label + "."),
        );
        return;
      }
    }
    const scenarios: Obj[] = [];
    if (scenarioEnabled) {
      if (!scenarioName.trim() || !scenarioRevenue.trim() || !scenarioVariable.trim() || !scenarioFixed.trim()) {
        setFinanceError("Preencha o nome e as três premissas do cenário.");
        return;
      }
      scenarios.push({
        name: scenarioName.trim(),
        revenue_change_percent: scenarioRevenue,
        variable_cost_change_percent: scenarioVariable,
        fixed_cost_change_percent: scenarioFixed,
      });
    }
    const payload: Obj = {
      currency: currency.trim(),
      starting_cash: startingCash.trim(),
      periods: periods.map((period) => {
        const values: Obj = { period: period.period };
        financeFields.forEach((field) => { values[field.key] = period[field.key].trim(); });
        return values;
      }),
      scenarios,
    };
    setFinanceBusy(true);
    try {
      const data = await postJson("/api/kael/intelligence/financial/model", payload);
      setFinanceResult(data);
    } catch (cause) {
      setFinanceError(cause instanceof Error ? cause.message : "Não foi possível calcular o modelo.");
    } finally {
      setFinanceBusy(false);
    }
  }

  const tabs: { id: Tab; label: string; icon: typeof BarChart3 }[] = [
    { id: "data", label: "Dados e análises", icon: BarChart3 },
    { id: "excel", label: "Excel", icon: FileSpreadsheet },
    { id: "powerbi", label: "Power BI / DAX", icon: FileCode2 },
    { id: "finance", label: "Financeiro", icon: Calculator },
  ];

  const timeRows = array(analysisResult.periods).map(record);
  const categoryRows = array(analysisResult.data).map(record);
  const notes = array(analysisResult.notes).map(String);

  return (
    <section className="kw-module kw-bi-module">
      <div className="kw-module-heading">
        <div>
          <div className="kw-eyebrow"><span /> INTELIGÊNCIA EMPRESARIAL</div>
          <h1>Mais profundidade para <em>decidir melhor.</em></h1>
          <p>Análises rastreáveis, fórmulas e modelos construídos a partir dos dados e das premissas que você informar.</p>
        </div>
        <span className="kw-bi-engine-chip"><ShieldCheck size={14} /> CÁLCULO DETERMINÍSTICO</span>
      </div>

      <nav className="kw-bi-tabs" aria-label="Ferramentas de inteligência">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" className={tab === id ? "is-active" : ""} onClick={() => setTab(id)} aria-current={tab === id ? "page" : undefined}>
            <Icon size={16} /><span>{label}</span>
          </button>
        ))}
      </nav>

      {tab === "data" && (
        <div className="kw-bi-grid">
          <section className="glass-card kw-bi-card">
            <div className="kw-bi-intro"><span>01 / FONTE DE DADOS</span><h2>Importe uma planilha</h2><p>Use um XLSX ou CSV existente. A KAEL arquiva o original e não altera os valores.</p></div>
            <form onSubmit={importFile} className="kw-bi-form">
              <label className="kw-bi-file-picker">
                <Upload size={19} />
                <span>{file ? file.name : "Escolher arquivo XLS, XLSX, XLSM ou CSV"}</span>
                <small>Limite de 10 MB</small>
                <input type="file" accept=".xls,.xlsx,.xlsm,.csv" disabled={importBusy || analysisBusy} onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setImportInfo(null); setAnalysis(null); setDataError(""); setDataNotice("");
                }} />
              </label>
              <button className="kw-button kw-button-accent" type="submit" disabled={!file || importBusy}>
                {importBusy ? "Importando..." : "Importar e validar arquivo"} <ChevronRight size={15} />
              </button>
            </form>
            <Status error={dataError} success={dataNotice} />
            {importInfo && selectedSheet && (
              <div className="kw-bi-import-summary">
                <span className="kw-bi-summary-icon"><FileSpreadsheet size={18} /></span>
                <div><strong>{importInfo.filename}</strong><small>{selectedSheet.row_count.toLocaleString("pt-BR")} registros · {selectedSheet.columns.length} colunas · Arquivo arquivado</small></div>
                <span className="kw-bi-safe-tag"><Check size={12} /> VALIDADO</span>
              </div>
            )}
          </section>

          <section className="glass-card kw-bi-card">
            <div className="kw-bi-intro"><span>02 / MÉTODO</span><h2>Configure a análise</h2><p>Escolha as colunas pelo nome exato. A KAEL não presume qual campo representa datas, valores ou categorias.</p></div>
            {importInfo && selectedSheet ? (
              <form className="kw-bi-form" onSubmit={analyzeFile}>
                {importInfo.sheets.length > 1 && (
                  <Field label="Aba do arquivo">
                    <select value={sheetName} onChange={(event) => { setSheetName(event.target.value); setAnalysis(null); }}>
                      {importInfo.sheets.map((sheet) => <option key={sheet.name} value={sheet.name}>{sheet.name}</option>)}
                    </select>
                  </Field>
                )}
                <div className="kw-bi-choice-row">
                  {([
                    ["time", "YoY · MoM · YTD"],
                    ["pareto", "Pareto 80/20"],
                    ["ranking", "Ranking"],
                  ] as [AnalysisType, string][]).map(([id, label]) => (
                    <button type="button" key={id} className={analysisType === id ? "is-active" : ""} onClick={() => { setAnalysisType(id); setAnalysis(null); }}>{label}</button>
                  ))}
                </div>
                {analysisType === "time" ? (
                  <>
                    <Field label="Coluna de data">
                      <select required value={dateColumn} onChange={(event) => setDateColumn(event.target.value)}>
                        <option value="">Selecione a coluna de data</option>
                        {selectedSheet.columns.map((column) => <option key={column}>{column}</option>)}
                      </select>
                    </Field>
                    <Field label="Coluna numérica">
                      <select required value={valueColumn} onChange={(event) => setValueColumn(event.target.value)}>
                        <option value="">Selecione a métrica</option>
                        {selectedSheet.columns.map((column) => <option key={column}>{column}</option>)}
                      </select>
                    </Field>
                  </>
                ) : (
                  <>
                    <Field label="Coluna de categoria">
                      <select required value={categoryColumn} onChange={(event) => setCategoryColumn(event.target.value)}>
                        <option value="">Selecione a categoria</option>
                        {selectedSheet.columns.map((column) => <option key={column}>{column}</option>)}
                      </select>
                    </Field>
                    <Field label="Coluna numérica">
                      <select required value={valueColumn} onChange={(event) => setValueColumn(event.target.value)}>
                        <option value="">Selecione a métrica</option>
                        {selectedSheet.columns.map((column) => <option key={column}>{column}</option>)}
                      </select>
                    </Field>
                  </>
                )}
                {analysisType === "ranking" && (
                  <div className="kw-bi-inline-fields">
                    <Field label="Quantidade"><input type="number" min="1" max="100" value={rankingLimit} onChange={(event) => setRankingLimit(event.target.value)} /></Field>
                    <Field label="Ordenação">
                      <select value={rankingDirection} onChange={(event) => setRankingDirection(event.target.value)}><option value="desc">Maior para menor</option><option value="asc">Menor para maior</option></select>
                    </Field>
                  </div>
                )}
                <button className="kw-button kw-button-accent" type="submit" disabled={analysisBusy}>{analysisBusy ? "Calculando..." : "Executar análise"} <ArrowDownUp size={15} /></button>
              </form>
            ) : (
              <div className="kw-bi-empty"><BarChart3 size={22} /><strong>Importe uma fonte para continuar</strong><p>Os seletores serão preenchidos pelos cabeçalhos encontrados no arquivo.</p></div>
            )}
          </section>

          {analysis && (
            <section className="glass-card kw-bi-card kw-bi-result-card">
              <div className="kw-bi-result-heading">
                <div><span>03 / RESULTADO ARQUIVADO</span><h2>{analysisType === "time" ? "Inteligência de tempo" : analysisType === "pareto" ? "Análise de Pareto" : "Ranking por categoria"}</h2><p>{display(analysis.sheet_name)} · {Number(analysis.row_count ?? 0).toLocaleString("pt-BR")} registros</p></div>
                <span className="kw-bi-safe-tag"><ShieldCheck size={13} /> RASTREÁVEL</span>
              </div>
              {analysisType === "time" ? (
                <Table
                  headers={["Período", "Valor", "MoM %", "YoY %", "Acumulado no ano"]}
                  rows={timeRows.map((row) => [
                    display(row.period), display(row.value),
                    row.mom_change_percent === null ? "N/D" : display(row.mom_change_percent) + "%",
                    row.yoy_change_percent === null ? "N/D" : display(row.yoy_change_percent) + "%",
                    display(row.ytd),
                  ])}
                />
              ) : (
                <Table
                  headers={analysisType === "pareto" ? ["Categoria", "Valor", "Participação", "Acumulado"] : ["Posição", "Categoria", "Valor"]}
                  rows={categoryRows.map((row) => analysisType === "pareto"
                    ? [display(row.category), display(row.value), display(row.share_percent) + "%", display(row.cumulative_percent) + "%"]
                    : [display(row.rank), display(row.category), display(row.value)])}
                />
              )}
              {notes.length > 0 && <div className="kw-bi-notes">{notes.map((note) => <p key={note}><ShieldCheck size={13} />{note}</p>)}</div>}
              <small className="kw-bi-audit-id">ID da análise: {display(analysis.analysis_id)}</small>
            </section>
          )}
        </div>
      )}

      {tab === "excel" && (
        <div className="kw-bi-single">
          <section className="glass-card kw-bi-card">
            <div className="kw-bi-intro"><span>EXCEL INTELLIGENCE</span><h2>Construtor de fórmulas</h2><p>Gere fórmulas em português com referências explícitas. O cálculo acontece em uma versão compatível do Excel.</p></div>
            <form className="kw-bi-form" onSubmit={makeFormula}>
              <Field label="Função">
                <select value={formulaType} onChange={(event) => { setFormulaType(event.target.value as FormulaType); setFormulaResult(null); setFormulaError(""); }}>
                  <option value="procx">PROCX — busca exata</option>
                  <option value="let_variation">LET — variação percentual</option>
                  <option value="lambda_variation">LAMBDA — função reutilizável</option>
                  <option value="unique">ÚNICO — valores distintos</option>
                  <option value="sort">CLASSIFICAR — ordenar matriz</option>
                  <option value="filter">FILTRO — filtrar registros</option>
                  <option value="sequence">SEQUÊNCIA — matriz numérica</option>
                </select>
              </Field>
              {formulaType === "procx" && (
                <div className="kw-bi-form-grid">
                  <Field label="Valor procurado"><input value={formula.lookup_value} onChange={(event) => updateFormula("lookup_value", event.target.value)} placeholder="Ex.: A2" required /></Field>
                  <Field label="Matriz de pesquisa"><input value={formula.lookup_array} onChange={(event) => updateFormula("lookup_array", event.target.value)} placeholder="Ex.: Tabela[SKU]" required /></Field>
                  <Field label="Matriz de retorno"><input value={formula.return_array} onChange={(event) => updateFormula("return_array", event.target.value)} placeholder="Ex.: Tabela[Preço]" required /></Field>
                </div>
              )}
              {(formulaType === "let_variation" || formulaType === "lambda_variation") && (
                <div className="kw-bi-form-grid">
                  <Field label="Valor atual"><input value={formula.current_value} onChange={(event) => updateFormula("current_value", event.target.value)} placeholder="Ex.: B2" required /></Field>
                  <Field label="Valor anterior"><input value={formula.previous_value} onChange={(event) => updateFormula("previous_value", event.target.value)} placeholder="Ex.: C2" required /></Field>
                </div>
              )}
              {["unique", "sort", "filter"].includes(formulaType) && (
                <Field label="Referência da matriz"><input value={formula.array_reference} onChange={(event) => updateFormula("array_reference", event.target.value)} placeholder="Ex.: A2:C20 ou Tabela[Produto]" required /></Field>
              )}
              {formulaType === "sort" && (
                <div className="kw-bi-inline-fields">
                  <Field label="Índice da coluna"><input type="number" min="1" max="100" value={formula.sort_index} onChange={(event) => updateFormula("sort_index", event.target.value)} /></Field>
                  <Field label="Ordem"><select value={formula.sort_order} onChange={(event) => updateFormula("sort_order", event.target.value)}><option value="1">Crescente</option><option value="-1">Decrescente</option></select></Field>
                </div>
              )}
              {formulaType === "filter" && (
                <div className="kw-bi-form-grid">
                  <Field label="Matriz de condição"><input value={formula.include_reference} onChange={(event) => updateFormula("include_reference", event.target.value)} placeholder="Ex.: Tabela[Status]" required /></Field>
                  <Field label="Critério"><input value={formula.criteria_value} onChange={(event) => updateFormula("criteria_value", event.target.value)} placeholder="Ex.: Ativo" required /></Field>
                </div>
              )}
              {formulaType === "sequence" && (
                <div className="kw-bi-form-grid kw-bi-four-fields">
                  {([
                    ["sequence_rows", "Linhas"], ["sequence_columns", "Colunas"],
                    ["sequence_start", "Início"], ["sequence_step", "Etapa"],
                  ] as [keyof typeof formula, string][]).map(([key, label]) => (
                    <Field key={key} label={label}><input type="number" value={formula[key]} onChange={(event) => updateFormula(key, event.target.value)} /></Field>
                  ))}
                </div>
              )}
              <button className="kw-button kw-button-accent" type="submit" disabled={formulaBusy}>{formulaBusy ? "Gerando..." : "Gerar fórmula"} <Calculator size={15} /></button>
            </form>
            <Status error={formulaError} />
            {formulaResult && (
              <div className="kw-bi-code-result">
                <div><span>{display(formulaResult.function)} · EXCEL PT-BR</span><button type="button" onClick={copyFormula}><ClipboardCopy size={14} />{copied ? "Copiada" : "Copiar"}</button></div>
                <code>{display(formulaResult.formula)}</code>
                <p>{display(formulaResult.note)}</p><small>{display(formulaResult.execution)}</small>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "powerbi" && (
        <div className="kw-bi-single">
          <section className="glass-card kw-bi-card">
            <div className="kw-bi-intro"><span>POWER BI INTELLIGENCE</span><h2>Gerador de medidas DAX</h2><p>Informe os nomes reais da tabela, métrica, calendário e categoria. Revise as medidas no seu modelo antes de publicar.</p></div>
            <form className="kw-bi-form" onSubmit={makeDax}>
              <div className="kw-bi-form-grid">
                <Field label="Tabela de fatos"><input value={dax.table_name} onChange={(event) => setDax({ ...dax, table_name: event.target.value })} placeholder="Ex.: Vendas" required /></Field>
                <Field label="Coluna numérica"><input value={dax.value_column} onChange={(event) => setDax({ ...dax, value_column: event.target.value })} placeholder="Ex.: Valor" required /></Field>
                <Field label="Nome da métrica"><input value={dax.measure_name} onChange={(event) => setDax({ ...dax, measure_name: event.target.value })} placeholder="Ex.: Receita" required /></Field>
                <Field label="Coluna de categoria (opcional)"><input value={dax.category_column} onChange={(event) => setDax({ ...dax, category_column: event.target.value })} placeholder="Ex.: Produto" /></Field>
                <Field label="Tabela calendário (opcional)"><input value={dax.date_table} onChange={(event) => setDax({ ...dax, date_table: event.target.value })} placeholder="Ex.: Calendario" /></Field>
                <Field label="Coluna de data (opcional)"><input value={dax.date_column} onChange={(event) => setDax({ ...dax, date_column: event.target.value })} placeholder="Ex.: Data" /></Field>
              </div>
              <div className="kw-bi-info-line"><ShieldCheck size={15} /> Para YoY, MoM e YTD, use uma tabela calendário contínua, marcada como tabela de datas e relacionada à tabela de fatos.</div>
              <button className="kw-button kw-button-accent" type="submit" disabled={daxBusy}>{daxBusy ? "Gerando..." : "Gerar medidas DAX"} <FileCode2 size={15} /></button>
            </form>
            <Status error={daxError} />
            {measures.length > 0 && (
              <div className="kw-bi-measures">
                <div className="kw-bi-result-heading"><div><span>MEDIDAS GERADAS</span><h2>{measures.length} medidas para revisão</h2></div><span className="kw-bi-safe-tag">DAX · TEXTO</span></div>
                {measures.map((measure, index) => (
                  <article className="kw-bi-measure" key={display(measure.name) + String(index)}>
                    <div><strong>{display(measure.name)}</strong><small>{display(measure.purpose)}</small></div>
                    <code>{display(measure.formula)}</code>
                  </article>
                ))}
                <div className="kw-bi-notes">{array(daxResult?.prerequisites).map((note) => <p key={String(note)}><ShieldCheck size={13} />{String(note)}</p>)}</div>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "finance" && (
        <div className="kw-bi-single">
          <section className="glass-card kw-bi-card">
            <div className="kw-bi-intro"><span>FINANCIAL INTELLIGENCE</span><h2>DRE, caixa e cenários</h2><p>Modelo gerencial determinístico. Todo campo precisa vir dos seus dados; valores ausentes não são tratados como zero.</p></div>
            <form className="kw-bi-form" onSubmit={makeFinancialModel}>
              <div className="kw-bi-inline-fields">
                <Field label="Moeda (código ISO)"><input maxLength={3} value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} placeholder="BRL" required /></Field>
                <Field label="Caixa inicial"><input type="number" min="0" step="0.01" value={startingCash} onChange={(event) => setStartingCash(event.target.value)} placeholder="Saldo real inicial" required /></Field>
              </div>
              {periods.map((period, index) => (
                <section className="kw-bi-period-card" key={"period-" + index}>
                  <div className="kw-bi-period-heading">
                    <div><span>PERÍODO {String(index + 1).padStart(2, "0")}</span><strong>{period.period || "Selecione o mês"}</strong></div>
                    {periods.length > 1 && <button className="kw-bi-icon-button" type="button" onClick={() => setPeriods((items) => items.filter((_, i) => i !== index))} aria-label="Remover período"><X size={15} /></button>}
                  </div>
                  <Field label="Mês de referência"><input type="month" value={period.period} onChange={(event) => updatePeriod(index, "period", event.target.value)} required /></Field>
                  <div className="kw-bi-subgroup">
                    <strong>Demonstração de resultado</strong>
                    <div className="kw-bi-finance-grid">
                      {financeFields.filter((field) => field.group === "dre").map((field) => (
                        <Field key={field.key} label={field.label}><input type="number" min="0" step="0.01" value={period[field.key]} onChange={(event) => updatePeriod(index, field.key, event.target.value)} required /></Field>
                      ))}
                    </div>
                  </div>
                  <div className="kw-bi-subgroup">
                    <strong>Fluxo de caixa e capital de giro</strong>
                    <div className="kw-bi-finance-grid">
                      {financeFields.filter((field) => field.group === "cash").map((field) => (
                        <Field key={field.key} label={field.label} hint={field.negative ? "Use valores negativos quando houver redução do saldo." : undefined}>
                          <input type="number" min={field.negative ? undefined : "0"} step="0.01" value={period[field.key]} onChange={(event) => updatePeriod(index, field.key, event.target.value)} required />
                        </Field>
                      ))}
                    </div>
                  </div>
                </section>
              ))}
              <button className="kw-button kw-button-outline" type="button" onClick={() => setPeriods((items) => items.length < 500 ? [...items, emptyPeriod()] : items)} disabled={periods.length >= 500}><Plus size={15} /> Adicionar mês</button>
              <section className="kw-bi-scenario-box">
                <label className="kw-bi-checkbox"><input type="checkbox" checked={scenarioEnabled} onChange={(event) => setScenarioEnabled(event.target.checked)} /><span>Simular cenário de sensibilidade</span></label>
                {scenarioEnabled && (
                  <div className="kw-bi-form-grid">
                    <Field label="Nome do cenário"><input value={scenarioName} onChange={(event) => setScenarioName(event.target.value)} placeholder="Ex.: Crescimento" required /></Field>
                    <Field label="Variação da receita (%)"><input type="number" step="0.01" min="-100" max="1000" value={scenarioRevenue} onChange={(event) => setScenarioRevenue(event.target.value)} required /></Field>
                    <Field label="Variação dos custos variáveis (%)"><input type="number" step="0.01" min="-100" max="1000" value={scenarioVariable} onChange={(event) => setScenarioVariable(event.target.value)} required /></Field>
                    <Field label="Variação dos custos fixos (%)"><input type="number" step="0.01" min="-100" max="1000" value={scenarioFixed} onChange={(event) => setScenarioFixed(event.target.value)} required /></Field>
                  </div>
                )}
                {scenarioEnabled && <p>O cenário altera apenas receita bruta, custos variáveis e custos fixos. As demais premissas permanecem iguais às informações-base.</p>}
              </section>
              <Status error={financeError} />
              <button className="kw-button kw-button-accent" type="submit" disabled={financeBusy}>{financeBusy ? "Calculando..." : "Calcular DRE e fluxo de caixa"} <Calculator size={15} /></button>
            </form>
            {financeResult && (
              <div className="kw-bi-finance-results">
                <div className="kw-bi-result-heading"><div><span>MODELO CALCULADO · {display(financeResult.currency)}</span><h2>Resultado financeiro</h2></div><span className="kw-bi-safe-tag"><Check size={13} /> CALCULADO</span></div>
                <div className="kw-bi-kpis">
                  {[
                    { label: "Receita líquida", value: financeTotals.net_revenue },
                    { label: "EBITDA", value: financeTotals.ebitda },
                    { label: "Resultado líquido", value: financeTotals.net_income },
                    { label: "Caixa final", value: financeTotals.ending_cash },
                  ].map((item) => <article key={item.label}><span>{item.label}</span><strong>{money(item.value, display(financeResult.currency, "BRL"))}</strong></article>)}
                </div>
                <Table
                  headers={["Período", "Receita líquida", "EBITDA", "Resultado líquido", "Variação de caixa", "Caixa final"]}
                  rows={financeRows.map((row) => [
                    display(row.period),
                    money(row.net_revenue, display(financeResult.currency, "BRL")),
                    money(row.ebitda, display(financeResult.currency, "BRL")),
                    money(row.net_income, display(financeResult.currency, "BRL")),
                    money(row.net_cash_change, display(financeResult.currency, "BRL")),
                    money(row.ending_cash, display(financeResult.currency, "BRL")),
                  ])}
                />
                {scenarios.map((scenario) => (
                  <div className="kw-bi-scenario-result" key={display(scenario.name)}>
                    <strong>Cenário: {display(scenario.name)}</strong>
                    <span>Resultado líquido: {money(scenario.net_income_total, display(financeResult.currency, "BRL"))}</span>
                    <span>Caixa final: {money(scenario.ending_cash, display(financeResult.currency, "BRL"))}</span>
                  </div>
                ))}
                <div className="kw-bi-info-line"><ShieldCheck size={15} /> Modelo gerencial. Classificações, critérios contábeis e tributos devem ser revisados pelo responsável financeiro.</div>
              </div>
            )}
          </section>
        </div>
      )}

      <footer className="kw-bi-footer"><ShieldCheck size={14} /><span>Cálculos baseados nas entradas fornecidas. DAX e fórmulas Excel são gerados como texto e precisam ser validados no aplicativo de destino.</span></footer>
    </section>
  );
}
