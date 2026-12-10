"use client";

import { useRef, useState } from "react";
import {
  FileSpreadsheet,
  Upload,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  BarChart3,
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

type ImportResult = {
  filename: string;
  format: string;
  sheet_count: number;
  sheets: ImportedSheet[];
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

export default function SpreadsheetImport() {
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


  function selectFile(selected: File | null) {
    setError("");
    setImportResult(null);
    setAnalysisResult(null);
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

      setImportResult(result);
      setActiveSheet(0);
      setNotice("Leitura concluída com sucesso.");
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
      setActiveSheet(0);
      setNotice("Análise concluída com sucesso.");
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


  const preview = importResult?.sheets[activeSheet];
  const analysis = analysisResult?.sheets[activeSheet];
  const dashboard = analysis?.dashboard;
  const kpis = dashboard?.kpis;


  return (
    <section className="spreadsheetImport">
      <header className="siHeading">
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
          disabled={!file || busy}
          onClick={importFile}
        >
          {busy ? <RefreshCw size={16} /> : <FileSpreadsheet size={16} />}
          {busy ? "Lendo..." : "Ler arquivo"}
        </button>

        <button
          type="button"
          className="siAnalyzeButton"
          disabled={!file || !importResult || busy}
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
            {preview.row_count} registros · {preview.column_count} colunas
          </p>

          {importResult.sheets.length > 1 && (
            <div className="siSheetTabs">
              {importResult.sheets.map((sheet, index) => (
                <button
                  type="button"
                  key={`${sheet.name}-${index}`}
                  className={activeSheet === index ? "siTabActive" : ""}
                  onClick={() => setActiveSheet(index)}
                >
                  {sheet.name}
                </button>
              ))}
            </div>
          )}

          <div className="siTableWrap">
            <table className="siTable">
              <thead>
                <tr>
                  {preview.columns.map((column, index) => (
                    <th key={index}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.preview.slice(0, 8).map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {preview.columns.map((_, columnIndex) => (
                      <td key={columnIndex}>
                        {row[columnIndex] == null || row[columnIndex] === ""
                          ? "—"
                          : String(row[columnIndex])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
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

</section>
  );

}
