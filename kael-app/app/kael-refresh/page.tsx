"use client";

import { useState } from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Command,
  Database,
  FileSpreadsheet,
  LayoutDashboard,
  Menu,
  MessageCircle,
  Moon,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Upload,
  X,
} from "lucide-react";
import SpreadsheetImport from "../kael-v2/SpreadsheetImport";
import DocumentCreator from "../kael-v2/DocumentCreator";
import "./kael-refresh.css";

type Section = "overview" | "sheets" | "results";

const navigation: Array<{
  id: Section;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: "overview", label: "Visão geral", icon: LayoutDashboard },
  { id: "sheets", label: "Planilhas inteligentes", icon: FileSpreadsheet },
  { id: "results", label: "Resultados", icon: BarChart3 },
];

function Brand() {
  return (
    <div className="krBrand">
      <span className="krBrandMark">K<i /></span>
      <span className="krBrandCopy">
        <strong>KAEL<span>1.1</span></strong>
        <small>INTELLIGENCE PLATFORM</small>
      </span>
    </div>
  );
}

function EmptyMetric({
  icon: Icon,
  label,
  foot,
}: {
  icon: typeof Database;
  label: string;
  foot: string;
}) {
  return (
    <article className="krMetric krGlass">
      <div className="krMetricTop">
        <span>{label}</span>
        <i><Icon size={17} strokeWidth={1.7} /></i>
      </div>
      <strong className="krMetricValue">—</strong>
      <small className="krMetricFoot"><span />{foot}</small>
    </article>
  );
}

export default function KaelRefreshPreview() {
  const [active, setActive] = useState<Section>("overview");
  const [menuOpen, setMenuOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  const activeLabel = navigation.find((item) => item.id === active)?.label ?? "Visão geral";

  function changeSection(section: Section) {
    setActive(section);
    setMenuOpen(false);
    setChatOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <main className="krShell" data-theme={theme}>
      <div className="krAtmosphere krAtmosphereOne" aria-hidden="true" />
      <div className="krAtmosphere krAtmosphereTwo" aria-hidden="true" />

      {menuOpen && (
        <button
          className="krBackdrop"
          type="button"
          aria-label="Fechar navegação"
          onClick={() => setMenuOpen(false)}
        />
      )}

      <aside className={menuOpen ? "krSidebar krSidebarOpen" : "krSidebar"}>
        <div className="krSidebarTop">
          <Brand />
          <button
            type="button"
            className="krIconButton krCloseMenu"
            aria-label="Fechar navegação"
            onClick={() => setMenuOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        <div className="krWorkspace">
          <span className="krWorkspaceIcon"><Command size={16} /></span>
          <span><small>ESPAÇO DE TRABALHO</small><strong>Minha organização</strong></span>
          <span className="krWorkspaceDot" />
        </div>

        <div className="krNavLabel">PLATAFORMA</div>
        <nav className="krNav" aria-label="Navegação principal">
          {navigation.map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              className={active === id ? "krNavItem krNavActive" : "krNavItem"}
              onClick={() => changeSection(id)}
              aria-current={active === id ? "page" : undefined}
            >
              <Icon size={18} strokeWidth={1.8} />
              <span>{label}</span>
              {active === id && <i />}
            </button>
          ))}
        </nav>

        <div className="krSidebarSpacer" />

        <div className="krSecurityCard">
          <span className="krSecurityIcon"><ShieldCheck size={17} /></span>
          <div>
            <strong>Precisão em primeiro lugar</strong>
            <small>A KAEL só apresenta dados que foram fornecidos ou calculados.</small>
          </div>
        </div>

        <button type="button" className="krChatLink" onClick={() => setChatOpen(true)}>
          <MessageCircle size={17} />
          Conversar com a KAEL
          <ArrowUpRight size={14} />
        </button>

        <div className="krProfile">
          <span className="krAvatar">K</span>
          <div><strong>Ambiente KAEL</strong><small>Prévia da interface</small></div>
          <span className="krProfileStatus" />
        </div>
      </aside>

      <div className="krMain">
        <header className="krTopbar">
          <div className="krTopLeft">
            <button
              type="button"
              className="krIconButton krMenuButton"
              aria-label="Abrir navegação"
              onClick={() => setMenuOpen(true)}
            >
              <Menu size={20} />
            </button>
            <div className="krBreadcrumb"><span>KAEL</span><ChevronRight size={14} /><strong>{activeLabel}</strong></div>
          </div>
          <div className="krTopActions">
            <span className="krPreviewTag"><i /> PRÉVIA VISUAL</span>
            <button
              type="button"
              className="krThemeButton"
              onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}
              aria-label={theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"}
            >
              {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
              <span>{theme === "dark" ? "Tema claro" : "Tema escuro"}</span>
            </button>
            <button
              type="button"
              className="krIconButton krChatButton"
              aria-label="Abrir conversa com a KAEL"
              onClick={() => setChatOpen(true)}
            >
              <MessageCircle size={18} />
            </button>
          </div>
        </header>

        <div className="krContent">
          {active === "overview" && (
            <>
              <section className="krWelcome">
                <div className="krWelcomeCopy">
                  <div className="krEyebrow"><span /> INTELIGÊNCIA OPERACIONAL</div>
                  <h1>Dados organizados.<br /><em>Decisões com clareza.</em></h1>
                  <p>
                    Um espaço para transformar planilhas e informações da sua operação
                    em uma visão confiável, organizada e fácil de entender.
                  </p>
                  <div className="krWelcomeActions">
                    <button type="button" className="krPrimaryButton" onClick={() => changeSection("sheets")}>
                      <Upload size={16} /> Importar primeira fonte <ArrowRight size={16} />
                    </button>
                    <span className="krActionHint"><ShieldCheck size={15} /> Sem inventar dados</span>
                  </div>
                </div>
                <div className="krCoreVisual" aria-label="Símbolo visual da plataforma KAEL">
                  <div className="krVisualGrid" />
                  <div className="krVisualOrbit krOrbitOne" />
                  <div className="krVisualOrbit krOrbitTwo" />
                  <div className="krVisualOrbit krOrbitThree" />
                  <span className="krOrbitPoint krPointOne" />
                  <span className="krOrbitPoint krPointTwo" />
                  <span className="krOrbitPoint krPointThree" />
                  <div className="krCoreHalo"><div className="krCoreMark">K</div></div>
                  <span className="krVisualCoordinate krCoordinateTop">KAEL / CORE 01</span>
                  <span className="krVisualCoordinate krCoordinateBottom">DADOS · CONTEXTO · DECISÕES</span>
                  <div className="krVisualFoot"><span><i /> SISTEMA PRONTO</span><span>V 1.1</span></div>
                </div>
              </section>

              <section className="krMetricSection">
                <div className="krSectionHeading">
                  <div><span>VISÃO DO AMBIENTE</span><h2>Seu espaço de trabalho</h2></div>
                  <span className="krAwaiting"><i /> AGUARDANDO DADOS</span>
                </div>
                <div className="krMetrics">
                  <EmptyMetric icon={Database} label="Fontes conectadas" foot="Nenhum arquivo nesta sessão" />
                  <EmptyMetric icon={Activity} label="Registros analisados" foot="Aguardando importação" />
                  <EmptyMetric icon={ShieldCheck} label="Qualidade dos dados" foot="Será calculada após a análise" />
                </div>
              </section>

              <section className="krDashboardGrid">
                <article className="krPanel krGlass krChartPanel">
                  <div className="krPanelHeader">
                    <div><span>01 / MOVIMENTAÇÃO</span><h2>Atividade da operação</h2><p>Os gráficos aparecem depois que uma fonte for importada e analisada.</p></div>
                    <span className="krPanelIcon"><BarChart3 size={18} /></span>
                  </div>
                  <div className="krChartEmpty">
                    <div className="krChartGrid">
                      <i /><i /><i /><i />
                    </div>
                    <div className="krChartGhost" aria-hidden="true">
                      <svg viewBox="0 0 600 150" preserveAspectRatio="none">
                        <path d="M0 120 C55 115 65 90 112 100 S185 65 230 78 S300 45 340 62 S405 28 450 48 S535 10 600 22" />
                      </svg>
                    </div>
                    <div className="krChartEmptyMessage">
                      <span><Activity size={17} /></span>
                      <strong>Nenhuma análise disponível</strong>
                      <small>Importe um arquivo para gerar visualizações baseadas nos seus próprios dados.</small>
                      <button type="button" onClick={() => changeSection("sheets")}>Adicionar uma fonte <ArrowRight size={14} /></button>
                    </div>
                  </div>
                  <div className="krPanelFoot"><span>FONTE: NÃO CONECTADA</span><span>SEM DADOS SIMULADOS</span></div>
                </article>

                <article className="krPanel krGlass krNextPanel">
                  <div className="krPanelHeader">
                    <div><span>02 / PRIMEIROS PASSOS</span><h2>Comece por aqui</h2><p>Três etapas para gerar sua primeira leitura.</p></div>
                    <span className="krPanelIcon"><Sparkles size={18} /></span>
                  </div>
                  <div className="krSteps">
                    <div className="krStep"><span>01</span><div><strong>Importe seus dados</strong><small>Envie uma planilha XLSX ou CSV.</small></div><ArrowUpRight size={15} /></div>
                    <div className="krStep"><span>02</span><div><strong>Revise a estrutura</strong><small>Confira colunas, linhas e valores.</small></div><ArrowUpRight size={15} /></div>
                    <div className="krStep"><span>03</span><div><strong>Gere uma análise</strong><small>Veja indicadores calculados do arquivo.</small></div><ArrowUpRight size={15} /></div>
                  </div>
                  <button type="button" className="krOutlineButton" onClick={() => changeSection("sheets")}>Ir para planilhas <ChevronRight size={15} /></button>
                </article>
              </section>

              <section className="krTrustStrip">
                <span className="krTrustIcon"><ShieldCheck size={18} /></span>
                <div><strong>Modo de precisão ativado</strong><small>Sem fonte, não há indicador. Sem evidência, não há conclusão.</small></div>
                <span className="krTrustCode">KAEL / TRUST LAYER</span>
              </section>
            </>
          )}

          {active === "sheets" && (
            <section className="krToolsSection">
              <div className="krSectionIntro">
                <div className="krEyebrow"><span /> DADOS E DOCUMENTOS</div>
                <h1>Suas planilhas,<br /><em>com mais inteligência.</em></h1>
                <p>Importe um arquivo para conferir a estrutura e calcular indicadores reais. Ou crie um documento a partir de instruções explícitas.</p>
              </div>
              <div className="krToolGlass krGlass">
                <SpreadsheetImport />
              </div>
              <div className="krToolGlass krGlass">
                <DocumentCreator />
              </div>
            </section>
          )}

          {active === "results" && (
            <section className="krResultsPage">
              <div className="krEyebrow"><span /> RESULTADOS E CONTEXTO</div>
              <h1>Resultados que partem<br /><em>dos seus dados.</em></h1>
              <p>Os resultados serão exibidos aqui depois que uma planilha for importada e analisada.</p>
              <div className="krResultsEmpty krGlass">
                <span><BarChart3 size={23} /></span>
                <strong>Ainda não existem análises</strong>
                <small>Esta área não usa números de demonstração. Conecte uma fonte para começar.</small>
                <button type="button" className="krPrimaryButton" onClick={() => changeSection("sheets")}>Importar uma planilha <ArrowRight size={16} /></button>
              </div>
            </section>
          )}

          <footer className="krFooter">
            <span><Brand /> <small>© 2026 KAEL INTELLIGENCE PLATFORM</small></span>
            <span>PRÉVIA DE INTERFACE · DADOS NÃO SIMULADOS</span>
          </footer>
        </div>
      </div>

      {chatOpen && (
        <>
          <button type="button" className="krChatBackdrop" aria-label="Fechar conversa" onClick={() => setChatOpen(false)} />
          <aside className="krChatDrawer" aria-label="Painel de conversa">
            <div className="krChatHeader">
              <span className="krChatAvatar"><Sparkles size={18} /></span>
              <div><strong>KAEL Assistente</strong><small>PRÉVIA DA EXPERIÊNCIA</small></div>
              <button type="button" className="krIconButton" aria-label="Fechar conversa" onClick={() => setChatOpen(false)}><X size={18} /></button>
            </div>
            <div className="krChatBody">
              <div className="krChatMessage"><span>KAEL</span><p>Olá. Esta é uma prévia visual da experiência conversacional. A análise de dados e as respostas com IA serão habilitadas quando os serviços correspondentes estiverem conectados.</p></div>
              <div className="krChatNotice"><ShieldCheck size={15} /> Não vou afirmar que analisei dados que ainda não foram enviados.</div>
            </div>
            <div className="krChatComposer"><span>Assistente indisponível nesta prévia</span><button type="button" disabled aria-label="Enviar mensagem"><ArrowRight size={17} /></button></div>
          </aside>
        </>
      )}
    </main>
  );
}
