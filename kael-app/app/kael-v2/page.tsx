"use client";

import { useLayoutEffect, useMemo, useState, type FormEvent } from "react";
import {
  Activity, ArrowUpRight, Bell, CalendarDays, Check, ChevronDown, ChevronRight,
  Database, Download, FileSpreadsheet, LayoutDashboard, Menu, MessageCircle, MoreHorizontal,
  Search, Send, ShieldCheck, Sparkles, Table2, TrendingUp, X, Zap, Moon, Sun,
} from "lucide-react";
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import "./kael-v2.css";

type Section = "overview" | "sheets" | "results";
type Range = "7 dias" | "30 dias" | "90 dias";
type ChatMessage = { role: "assistant" | "user"; text: string };

const chartSeries: Record<Range, { label: string; volume: number; previous: number }[]> = {
  "7 dias": [
    { label: "Seg", volume: 420, previous: 360 }, { label: "Ter", volume: 510, previous: 390 },
    { label: "Qua", volume: 470, previous: 430 }, { label: "Qui", volume: 650, previous: 490 },
    { label: "Sex", volume: 590, previous: 520 }, { label: "Sáb", volume: 760, previous: 580 },
    { label: "Dom", volume: 690, previous: 610 },
  ],
  "30 dias": [
    { label: "01", volume: 310, previous: 280 }, { label: "05", volume: 430, previous: 350 },
    { label: "10", volume: 390, previous: 370 }, { label: "15", volume: 570, previous: 440 },
    { label: "20", volume: 520, previous: 490 }, { label: "25", volume: 710, previous: 550 },
    { label: "30", volume: 680, previous: 590 },
  ],
  "90 dias": [
    { label: "Set", volume: 380, previous: 320 }, { label: "Set+", volume: 450, previous: 360 },
    { label: "Out", volume: 490, previous: 410 }, { label: "Out+", volume: 560, previous: 450 },
    { label: "Nov", volume: 690, previous: 520 }, { label: "Nov+", volume: 740, previous: 570 },
  ],
};

const sourceRows = [
  { name: "Pedidos", type: "Operação", records: "4.820", updated: "Hoje, 09:42" },
  { name: "Controle de estoque", type: "Inventário", records: "1.240", updated: "Hoje, 09:18" },
  { name: "Financeiro", type: "Financeiro", records: "860", updated: "Ontem, 18:06" },
  { name: "Atendimento", type: "Relacionamento", records: "2.410", updated: "Ontem, 16:30" },
  { name: "Entregas", type: "Logística", records: "735", updated: "24 nov, 14:12" },
];

function exportCsv(rows: typeof sourceRows) {
  const header = ["Fonte", "Categoria", "Registros", "Atualização"];
  const content = [header, ...rows.map((r) => [r.name, r.type, r.records, r.updated])]
    .map((line) => line.map((cell) => '"' + cell.replaceAll('"', '""') + '"').join(";"))
    .join("\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF" + content], { type: "text/csv;charset=utf-8;" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "kael-amostra-demonstrativa.csv";
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function KaelV2Preview() {
  const [section, setSection] = useState<Section>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useLayoutEffect(() => {
    const savedTheme = window.localStorage.getItem("kael-v2-theme");
    if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
  }, []);

  function toggleTheme() {
    setTheme((current) => {
      const next = current === "light" ? "dark" : "light";
      window.localStorage.setItem("kael-v2-theme", next);
      if (next === "dark") {
        document.documentElement.setAttribute("data-kael-theme", "dark");
      } else {
        document.documentElement.removeAttribute("data-kael-theme");
      }

      return next;
    });
  }
  const [range, setRange] = useState<Range>("7 dias");
  const [search, setSearch] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: "assistant", text: "Olá. Sou a KAEL nesta prévia demonstrativa. Posso explicar os componentes e os dados de exemplo exibidos nesta tela." },
  ]);
  const rows = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    return term ? sourceRows.filter((r) => [r.name, r.type, r.records, r.updated].some((v) => v.toLocaleLowerCase("pt-BR").includes(term))) : sourceRows;
  }, [search]);
  const title = section === "overview" ? "Visão geral" : section === "sheets" ? "Planilhas inteligentes" : "Resultados";

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = draft.trim();
    if (!question) return;
    setMessages((current) => [...current, { role: "user", text: question }, { role: "assistant", text: "Esta é uma prévia visual: ainda não estou conectada a um modelo de IA nem a fontes reais. Posso explicar a navegação e os dados ilustrativos, mas não vou afirmar que analisei sua operação." }]);
    setDraft("");
  }

  return (
    <main className="kael-v2-root shell" data-theme={theme}>
      {mobileMenuOpen && (
        <button
          type="button"
          className="mobileMenuBackdrop"
          aria-label="Fechar menu"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}
      <aside className={mobileMenuOpen ? "sidebar mobileSidebarOpen" : "sidebar"}>
<div className="mobileSidebarHeader">
  <span>NAVEGAÇÃO</span>
  <button type="button" className="mobileSidebarClose"
    aria-label="Fechar menu" onClick={() => setMobileMenuOpen(false)}>
    <X size={19} />
  </button>
</div>

        <div className={"brand"}>
          <div className={"brandMark"}>K<i /></div>
          <div><strong>KAEL<span>1.1</span></strong><small>INTELIGÊNCIA OPERACIONAL</small></div>
        </div>
        <div className={"workspace"}><div><Activity size={17} /></div><span><small>ESPAÇO DE TRABALHO</small><strong>Ambiente de demonstração</strong></span><ChevronDown size={15} /></div>
        <div className={"navCaption"}>MENU PRINCIPAL</div>
        <nav className={"nav"} aria-label="Navegação principal">
          {([ ["overview", "Visão geral", LayoutDashboard], ["sheets", "Planilhas inteligentes", Table2], ["results", "Resultados", TrendingUp] ] as const).map(([id, label, Icon]) => (
            <button type="button" key={id} className={section === id ? "navActive" : "navItem"} onClick={() => { setSection(id); setMobileMenuOpen(false); }}>
              <Icon size={18} /><span>{label}</span>{section === id && <i />}
            </button>
          ))}
        </nav>
        <div className={"sidebarSpacer"} />
        <div className={"integrity"}><ShieldCheck size={17} /><div><strong>Precisão antes de tudo</strong><small>Dados reais só após conectar uma fonte.</small></div></div>
        <button type="button" className={"utility"} onClick={() => setChatOpen(true)}><MessageCircle size={17} /> Conversar com a KAEL</button>
        <div className={"profile"}><span>K</span><div><strong>Prévia KAEL</strong><small>Experiência demonstrativa</small></div><MoreHorizontal size={17} /></div>
      </aside>

      <div className={"main"}>
        <header className={"topbar"}>
<button type="button" className="mobileMenuToggle"
  aria-label="Abrir menu" aria-expanded={mobileMenuOpen}
  onClick={() => setMobileMenuOpen(true)}>
  <Menu size={20} />
</button>

          <div className={"crumb"}><span>KAEL</span><ChevronRight size={14} /><strong>{title}</strong></div>
          <div className={"topActions"}><span className={"demo"}><i /> MODO DEMONSTRAÇÃO</span><button type="button" className={"themeToggle"} onClick={toggleTheme} aria-label={theme === "light" ? "Ativar modo escuro" : "Ativar modo claro"} aria-pressed={theme === "dark"} title={theme === "light" ? "Ativar modo escuro" : "Ativar modo claro"}>{theme === "light" ? <Moon size={15} /> : <Sun size={15} />}<span>{theme === "light" ? "Modo escuro" : "Modo claro"}</span></button><button type="button" className={"iconBtn"} aria-label="Conversar com a KAEL" onClick={() => setChatOpen(true)}><MessageCircle size={18} /></button><button type="button" className={"iconBtn"} aria-label="Notificações demonstrativas" onClick={() => setChatOpen(true)}><Bell size={18} /></button><span className={"avatar"}>K</span></div>
        </header>

        <div className={"content"}>
          {section === "overview" && <>
            <div className={"headingRow"}>
              <div><div className={"eyebrow"}><Sparkles size={14} /> INTELIGÊNCIA OPERACIONAL</div><h1>Clareza para <em>decidir melhor.</em></h1><p>Uma leitura organizada da operação, com contexto para transformar dados em decisões.</p></div>
              <button type="button" className={"dateButton"} onClick={() => setRange(range === "7 dias" ? "30 dias" : range === "30 dias" ? "90 dias" : "7 dias")}><CalendarDays size={16} /> {range} <ChevronDown size={14} /></button>
            </div>

            <section className={"hero"}>
              <div className={"heroText"}><div className={"heroEyebrow"}><i /> KAEL INSIGHT <span>· PRÉVIA</span></div><h2>Os dados ganham<br /><em>uma nova perspectiva.</em></h2><p>A KAEL organiza sinais, revela relações e apresenta o que merece sua atenção. Aqui, a experiência está ilustrada com dados de demonstração.</p><button type="button" onClick={() => setChatOpen(true)}>Conversar com a KAEL <ChevronRight size={16} /></button></div>
              <div className={"orbit"} aria-hidden="true"><div className={"ringOne"} /><div className={"ringTwo"} /><div className={"ringThree"} /><div className={"core"}>K<i /></div><small>LEITURA CONTEXTUAL</small><b>DADOS · PADRÕES · DECISÕES</b></div>
              
<div className="heroNetwork" aria-hidden="true">
  <svg viewBox="0 0 520 280" focusable="false">
    <defs>
      <linearGradient id="kaelNetworkStroke">
        <stop offset="0%" stopColor="#8fac52" stopOpacity=".1"/>
        <stop offset="50%" stopColor="#c5ed76"/>
        <stop offset="100%" stopColor="#d9ffad" stopOpacity=".2"/>
      </linearGradient>
    </defs>
    <g className="kaelNetworkLinks" fill="none" stroke="#d5f395" strokeWidth={2.4} strokeOpacity={1} strokeLinecap="round">
      <path d="M65 82 L155 43 L265 87 L390 43 L455 112"/>
      <path d="M65 82 L125 181 L265 137 L390 203 L455 112"/>
      <path d="M155 43 L265 137 L390 43"/>
      <path d="M125 181 L230 238 L390 203"/>
      <path d="M265 87 L265 137 L230 238"/>
      <path d="M265 137 L455 112"/>
    </g>
    <g>
      <circle className="kaelNetworkRing" cx="265" cy="137" r="43"/>
      <circle className="kaelNetworkRing ringSecond" cx="265" cy="137" r="61"/>
      <circle className="kaelNetworkPulse" cx="265" cy="137" r="20"/>
    </g>
    <g>
      <circle className="kaelNetworkNode" cx="65" cy="82" r="5"/>
      <circle className="kaelNetworkNode" cx="155" cy="43" r="4"/>
      <circle className="kaelNetworkNode" cx="390" cy="43" r="5"/>
      <circle className="kaelNetworkNode" cx="455" cy="112" r="5"/>
      <circle className="kaelNetworkNode" cx="390" cy="203" r="5"/>
      <circle className="kaelNetworkNode" cx="230" cy="238" r="4"/>
      <circle className="kaelNetworkNode" cx="125" cy="181" r="5"/>
      <circle className="kaelNetworkCore" cx="265" cy="137" r="9"/>
    </g>
  </svg>
</div>
<div className={"heroFoot"}><span><i /> AMOSTRA ILUSTRATIVA</span><span>INTERFACE V2</span></div>
            </section>

            <div className={"sectionTitle"}><div><small>01 / INDICADORES</small><h2>Estado da operação</h2></div><span className={"sample"}>DADOS DE EXEMPLO</span></div>
            <section className={"metrics"}>
              <article className={"metric"}><div className={"metricHead"}>Registros processados <span><Database size={17} /></span></div><strong>1.284</strong><small><b><ArrowUpRight size={13} /> 12,8%</b> variação ilustrativa</small><div className={"spark"}><i /><i /><i /><i /><i /><i /><i /></div></article>
              <article className={"metric"}><div className={"metricHead"}>Fontes mapeadas <span><Zap size={17} /></span></div><strong>08</strong><small><b><Check size={12} /> Exemplo</b> sem conexão real</small><div className={"progress"}><i style={{ width: "68%" }} /></div></article>
              <article className={"metric"}><div className={"metricHead"}>Integridade dos dados <span><ShieldCheck size={17} /></span></div><strong>98,4<small>%</small></strong><small><b><ArrowUpRight size={13} /> 2,4%</b> valor de demonstração</small><div className={"progress"}><i style={{ width: "98.4%" }} /></div></article>
              <article className={"metric"}><div className={"metricHead"}>Tempo de processamento <span><Activity size={17} /></span></div><strong>1,8<small>s</small></strong><small><b>Referência visual</b> não medido ao vivo</small><div className={"progress"}><i style={{ width: "76%" }} /></div></article>
            </section>

            <section className={"dashGrid"}>
              <article className={"panel"}>
                <div className={"panelHead"}><div><small>02 / MOVIMENTAÇÃO</small><h2>Atividade ao longo do período</h2><p>Volume de registros · valores ilustrativos</p></div><div className={"ranges"}>{(["7 dias", "30 dias", "90 dias"] as Range[]).map((value) => <button type="button" key={value} className={range === value ? "rangeActive" : ""} onClick={() => setRange(value)}>{value}</button>)}</div></div>
                <div className={"legend"}><span><i /> Período atual</span><span><i /> Período anterior</span></div>
                <div className={"chart"}><ResponsiveContainer width="100%" height="100%"><AreaChart data={chartSeries[range]} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}><defs><linearGradient id="kaelFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#92b94e" stopOpacity={0.25} /><stop offset="95%" stopColor="#92b94e" stopOpacity={0.01} /></linearGradient></defs><CartesianGrid stroke={theme === "dark" ? "#2b382b" : "#edf0e9"} strokeDasharray="3 5" vertical={false} /><XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: theme === "dark" ? "#a6b39f" : "#8b9589", fontSize: 11 }} dy={9} /><YAxis tickLine={false} axisLine={false} tick={{ fill: theme === "dark" ? "#84927d" : "#a0a99f", fontSize: 10 }} /><Tooltip contentStyle={{ border: theme === "dark" ? "1px solid #344331" : "1px solid #e6eadf", borderRadius: 12, fontSize: 12, background: theme === "dark" ? "#172117" : "#ffffff", color: theme === "dark" ? "#edf4e8" : "#34412f" }} formatter={(value) => [Number(value).toLocaleString("pt-BR"), "Registros"]} labelFormatter={(label) => "Período: " + label} /><Area type="monotone" dataKey="previous" stroke="#c8d0c3" strokeWidth={2} strokeDasharray="5 5" fill="transparent" /><Area type="monotone" dataKey="volume" stroke="#789b3c" strokeWidth={2.5} fill="url(#kaelFill)" activeDot={{ r: 5, fill: "#789b3c", stroke: "#fff", strokeWidth: 3 }} /></AreaChart></ResponsiveContainer></div>
                <div className={"chartFoot"}><span>Visualização demonstrativa</span><span>Sem fonte de dados conectada.</span></div>
              </article>

              <article className={"panel" + " " + "insightPanel"}>
                <div className={"panelHead"}><div><small>03 / LEITURA DA KAEL</small><h2>O que merece atenção</h2></div><span className={"insightIcon"}><Sparkles size={17} /></span></div>
                <div className={"insightBody"}><span className={"insightSymbol"}><TrendingUp size={17} /></span><div><small>PADRÃO ILUSTRATIVO</small><h3>Atividade em evolução</h3><p>Na amostra, o volume cresce no fim do período selecionado. Em uma operação conectada, a KAEL verificaria a origem e a consistência desse movimento antes de recomendar uma ação.</p></div></div>
                <div className={"insightBottom"}><span>Quer explorar esta leitura?</span><button type="button" onClick={() => setChatOpen(true)}>Perguntar à KAEL <ChevronRight size={14} /></button></div>
                <div className={"disclaimer"}><ShieldCheck size={14} /> Leitura ilustrativa, não uma análise real.</div>
              </article>
            </section>

            <section className={"activityPanel"}><div className={"panelHead"}><div><small>04 / HISTÓRICO</small><h2>Atividade recente</h2></div><button className={"linkButton"} type="button" onClick={() => setSection("sheets")}>Ver fontes demonstrativas <ChevronRight size={14} /></button></div><div className={"activityRow"}><span><FileSpreadsheet size={16} /></span><div><strong>Planilha de pedidos</strong><small>Exemplo de importação · Dados ilustrativos</small></div><time>09:42</time><b>DEMO</b></div><div className={"activityRow"}><span><ShieldCheck size={16} /></span><div><strong>Verificação de consistência</strong><small>Exemplo de validação · Não executada</small></div><time>09:18</time><b>DEMO</b></div><div className={"activityRow"}><span><TrendingUp size={16} /></span><div><strong>Resumo operacional</strong><small>Exemplo de relatório · Dados ilustrativos</small></div><time>Ontem</time><b>DEMO</b></div></section>
          </>}

          {section === "sheets" && <section className={"sectionPage"}><div className={"headingRow"}><div><div className={"eyebrow"}><Table2 size={14} /> ORGANIZAÇÃO DE DADOS</div><h1>Seus dados, <em>em ordem.</em></h1><p>Uma visão estruturada das fontes e tabelas nesta demonstração.</p></div><button type="button" className={"exportButton"} onClick={() => exportCsv(rows)}><Download size={16} /> Exportar CSV</button></div><div className={"summaryCards"}><div><small>FONTES VISÍVEIS</small><strong>{String(rows.length).padStart(2, "0")}</strong><span>itens na amostra</span></div><div><small>ESTADO</small><strong>Demonstrativo</strong><span>nenhuma fonte conectada</span></div><div><small>INTEGRIDADE</small><strong>Não verificada</strong><span>aguardando dados reais</span></div></div><article className={"tablePanel"}><div className={"tableHead"}><div><h2>Fontes de dados</h2><p>Todos os registros abaixo são exemplos criados para esta prévia.</p></div><label className={"search"}><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar fonte ou categoria..." /><button type="button" onClick={() => setSearch("")} aria-label="Limpar busca"><X size={13} /></button></label></div><div className={"tableScroll"}><table><thead><tr><th>FONTE</th><th>CATEGORIA</th><th>REGISTROS</th><th>ATUALIZAÇÃO</th><th>ESTADO</th></tr></thead><tbody>{rows.map((row) => <tr key={row.name}><td><strong><Database size={14} /> {row.name}</strong></td><td>{row.type}</td><td>{row.records}</td><td>{row.updated}</td><td><span className={"status"}>DEMONSTRATIVO</span></td></tr>)}{rows.length === 0 && <tr><td colSpan={5} className={"noResults"}>Nenhuma fonte corresponde à busca.</td></tr>}</tbody></table></div><div className={"tableFoot"}>Exibindo {rows.length} de {sourceRows.length} registros demonstrativos · Exportação local CSV</div></article></section>}

          {section === "results" && <section className={"sectionPage"}><div className={"headingRow"}><div><div className={"eyebrow"}><TrendingUp size={14} /> INTELIGÊNCIA E ANÁLISE</div><h1>Entenda o cenário.<br /><em>Escolha o próximo passo.</em></h1><p>Resultados de exemplo para apresentar como a KAEL organiza conclusões e contexto.</p></div><span className={"sample"}>DADOS ILUSTRATIVOS</span></div><div className={"resultCards"}><article><span><Activity size={18} /></span><small>VARIAÇÃO DO VOLUME</small><strong>+12,8%</strong><p>Variação presente apenas na amostra demonstrativa.</p></article><article><span><ShieldCheck size={18} /></span><small>QUALIDADE DOS DADOS</small><strong>98,4%</strong><p>Indicador ilustrativo; nenhuma validação real foi executada.</p></article><article><span><Database size={18} /></span><small>BASE DE ANÁLISE</small><strong>1.284</strong><p>Registros fictícios usados apenas na interface.</p></article></div><article className={"explanation"}><span><Sparkles size={20} /></span><div><small>COMO A KAEL DEVE TRABALHAR</small><h2>Conclusões sempre acompanhadas de contexto.</h2><p>Na versão conectada, cada resultado deverá indicar quais dados foram usados, qual período foi analisado, como o cálculo foi realizado e quais limitações existem. Esta prévia não executa análises reais.</p><button type="button" className={"linkButton"} onClick={() => setChatOpen(true)}>Conversar sobre esta experiência <ChevronRight size={14} /></button></div></article></section>}

          <footer className={"footer"}><strong>KAEL 1.1</strong><span>Inteligência operacional com precisão e rastreabilidade.</span><span>PRÉVIA V2 · DADOS DEMONSTRATIVOS</span></footer>
        </div>
      </div>

      {chatOpen && <div className={"overlay"} onMouseDown={(e) => { if (e.target === e.currentTarget) setChatOpen(false); }}><section className={"drawer"} role="dialog" aria-modal="true" aria-label="Conversa com a KAEL"><header><div><span><Sparkles size={17} /></span><div><strong>KAEL</strong><small>ASSISTENTE · MODO DEMONSTRAÇÃO</small></div></div><button type="button" onClick={() => setChatOpen(false)} aria-label="Fechar conversa"><X size={18} /></button></header><div className={"chatNotice"}><ShieldCheck size={14} /> Conversa local e ilustrativa. Sem conexão com IA ou dados externos.</div><div className={"messages"}>{messages.map((message, index) => <div key={index} className={message.role === "assistant" ? "assistantMessage" : "userMessage"}><span>{message.role === "assistant" ? <Sparkles size={13} /> : "Você"}</span><p>{message.text}</p></div>)}</div><form className={"composer"} onSubmit={sendMessage}><input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Pergunte sobre esta prévia..." /><button type="submit" disabled={!draft.trim()} aria-label="Enviar mensagem"><Send size={17} /></button></form><small className={"chatFoot"}>As respostas são demonstrativas. A inteligência real será conectada numa etapa própria.</small></section></div>}
        </main>
  );
}
