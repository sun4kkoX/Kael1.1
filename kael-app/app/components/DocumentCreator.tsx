"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  FileSpreadsheet,
  FileText,
  Presentation,
  Plus,
  Trash2,
  CheckCircle2,
  Download,
  Sparkles,
  Maximize2,
  Minimize2,
} from "lucide-react";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import pptxgen from "pptxgenjs";
import "./document-creator.css";

type Sheet = {
  id: string;
  name: string;
  columns: string[];
  rows: string[][];
};

function makeSheet(name = "Planilha 1"): Sheet {
  return {
    id: `sheet-${Date.now()}-${Math.random()}`,
    name,
    columns: ["Empresa"],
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
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!isFullscreen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleFullscreenKey(event: KeyboardEvent) {
      if (event.key === "Escape") setIsFullscreen(false);
    }

    window.addEventListener("keydown", handleFullscreenKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleFullscreenKey);
    };
  }, [isFullscreen]);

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

  async function generatePreview() {
  const instruction = prompt.trim();

  if (!instruction) {
    setNotice("Escreva uma instrução antes de gerar a prévia.");
    return;
  }

  setIsGenerating(true);
  setNotice("A KAEL está interpretando seu pedido...");

  try {
    const response = await fetch("/api/kael/spreadsheets/plan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-KAEL-Plan-Intent": "kael-ui-v1",
      },
      body: JSON.stringify({ instruction }),
    });

    const responseText = await response.text();
    type PlanResponse = {
      detail?: string;
      status?: string;
      title?: string;
      sheets?: Array<{
        name: string;
        columns: Array<{ name: string }>;
        rows: Array<Array<string | null>>;
      }>;
      questions?: string[];
      notes?: string[];
    };

    let data: PlanResponse = {};

    if (!responseText.trim()) {
      throw new Error(
        `A API retornou uma resposta vazia (HTTP ${response.status}). Confira se as portas 3000 e 8000 estão ativas.`
      );
    }

    try {
      data = JSON.parse(responseText) as PlanResponse;
    } catch {
      const preview = responseText
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 180);

      throw new Error(
        response.ok
          ? "A API retornou uma resposta inválida, não foi possível ler o resultado."
          : `Falha na API (HTTP ${response.status}). ${preview}`
      );
    }

    if (!response.ok) {
      if (response.status === 401) {
        window.dispatchEvent(new Event("kael-auth-required"));
        throw new Error("Entre no painel de acesso que foi aberto e clique novamente em Gerar prévia.");
      }

      throw new Error(data.detail || `Erro HTTP ${response.status}`);
    }

    if (data.status === "needs_clarification") {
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
        rows,
      };
    });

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
    setIsGenerating(false);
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

  const editorPanel = (
        <article
    className={"dcEditorPanel" + (isFullscreen ? " dcEditorPanelFullscreen" : "")}
    role={isFullscreen ? "dialog" : undefined}
    aria-modal={isFullscreen ? true : undefined}
    aria-label={isFullscreen ? "Planilha em tela cheia" : undefined}
        >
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
        <div className="dcEditorControls">
          <button
            type="button"
            className="dcFullscreenButton"
            onClick={() => setIsFullscreen((current) => !current)}
            aria-label={isFullscreen ? "Sair da tela cheia" : "Abrir em tela cheia"}
            title={isFullscreen ? "Sair da tela cheia" : "Tela cheia"}
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            <span>{isFullscreen ? "Sair da tela cheia" : "Tela cheia"}</span>
          </button>
          <span className="dcEditableLabel">
            <CheckCircle2 size={14} /> Editável
          </span>
        </div>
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
      </div>
    </article>
  );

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
        <span className="dcDraftStatus">PRÉVIA EDITÁVEL</span>
      </header>

      <article className="dcPromptPanel">
        <label htmlFor="documentPrompt">O que deseja criar?</label>
        <textarea
          id="documentPrompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder={'Exemplo: Monte uma planilha com as empresas "A", "B" e "C".'}
          rows={3}
        />
        <div className="dcPromptFooter">
          <span>Os nomes informados serão usados. Nenhum valor será inventado.</span>
          <button type="button" onClick={generatePreview} disabled={isGenerating} aria-busy={isGenerating}>
            <Sparkles size={16} /> {isGenerating ? "Interpretando..." : "Gerar prévia"}
          </button>
        </div>
      </article>

      {isFullscreen ? createPortal(editorPanel, document.body) : editorPanel}

      <div className="dcNotice" role="status">{notice}</div>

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
