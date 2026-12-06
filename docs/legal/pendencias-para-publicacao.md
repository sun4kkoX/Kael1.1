# Pendências legais e técnicas — KAEL

**Atualizado em:** 06/12/2026
Este checklist diferencia fatos observados em código de decisões que ainda dependem dos responsáveis pela KAEL.

## A. Identidade e governança — bloqueia publicação das políticas

- [ ] Razão social que efetivamente opera a KAEL.
- [ ] CNPJ, endereço da sede e país de estabelecimento.
- [ ] E-mail oficial de contato e canal dedicado a privacidade.
- [ ] Definir encarregado (DPO) ou documentar se a empresa pode se valer de dispensa prevista na regulamentação aplicável a agentes de pequeno porte.
- [ ] Definir quem responde a solicitações de titulares e quem responde a incidentes.
- [ ] Definir foro e dados de contato para suporte e reclamações.
- [ ] Revisão por advogado de privacidade, contratos empresariais e consumidor.

## B. Inventário técnico de fornecedores e fluxos

- [x] Supabase Auth está no fluxo de cadastro, login e recuperação de senha.
- [x] Projeto Supabase identificado na região `us-east-2` (Ohio, Estados Unidos).
- [x] A API Gemini recebe a instrução textual enviada para planejamento de planilha.
- [x] Frontend usa cookies da integração Supabase SSR para sessão.
- [x] Preferência de tema fica em `localStorage`, chave `kael-v2-theme`.
- [x] Endpoints revisados exigem sessão e têm limites de corpo/arquivo na branch de hardening.
- [x] Pré-validação de estrutura XLSX, bloqueio de macros/links externos/objetos incorporados, limite de expansão ZIP e proteção XML foram adicionados na branch.
- [x] PDF tem assinatura obrigatória, parsing estrito e limite de objetos no código da branch.
- [ ] Confirmar os novos controles após implantação controlada; não afirmar que já estão ativos em produção.
- [ ] Identificar hospedagem efetiva do frontend e região.
- [ ] Identificar hospedagem efetiva do backend e região.
- [ ] Identificar serviço de e-mail transacional e região.
- [ ] Confirmar plano/quota Gemini usado em produção: pago com Cloud Billing ativo ou gratuito. Não liberar dados de clientes enquanto não houver evidência da modalidade paga.
- [ ] Revisar DPA e lista de suboperadores da Supabase e Google.
- [ ] Confirmar logs, telemetria, suporte, caches, arquivos temporários e backups de todos os fornecedores.
- [ ] Mapear todos os domínios, subdomínios, cookies, localStorage, IndexedDB, pixels e requisições a terceiros no ambiente publicado.
- [ ] Atualizar este inventário sempre que um fornecedor ou integração for adicionado.

## C. Privacidade, LGPD e transferências

- [ ] Mapear finalidades e bases legais por operação; não usar aceite dos Termos como consentimento genérico.
- [ ] Definir quais dados podem ser enviados, inclusive se serão aceitos dados sensíveis.
- [ ] Estabelecer prazo de retenção e descarte para contas, arquivos temporários, logs e backups.
- [ ] Criar fluxo para confirmação, acesso, correção, eliminação, oposição/revogação e demais direitos aplicáveis.
- [ ] Definir processo de resposta a incidentes e comunicação ao cliente/controlador.
- [ ] Identificar países de destino e mecanismo válido para cada transferência internacional, conforme LGPD e Resolução CD/ANPD nº 19/2024.
- [ ] Verificar se e como incorporar as cláusulas-padrão da ANPD quando esse for o mecanismo escolhido. Não presumir que um DPA estrangeiro substitui as cláusulas brasileiras.
- [ ] Confirmar condições da Gemini API. O uso gratuito pode permitir uso de prompts/respostas para melhoria do serviço e revisão humana; não liberar conteúdo confidencial, pessoal ou sensível nessa modalidade.
- [ ] Confirmar a restrição de idade aplicável à integração Gemini e implementar uma barreira adequada antes do lançamento.
- [ ] Fazer avaliação de risco de privacidade e documentar decisões.

## D. Formulário e prova de aceite

- [ ] Publicar Termos e Política de Privacidade em páginas estáveis, acessíveis antes do envio do cadastro.
- [ ] Implementar checkbox obrigatório para aceite dos Termos, desmarcado por padrão, com links claros.
- [ ] Validar end-to-end o registro no servidor do usuário, versão exata dos Termos/Política, data/hora e evento de ciência das minutas. A tabela privada/trigger de registro de ciência já existe, mas a versão final de aceite jurídico ainda precisa ser implementada. Não usar somente `user_metadata` editável pelo usuário como prova confiável.
- [ ] Separar consentimento opcional de marketing de aceite contratual; nunca condicionar o serviço a marketing.
- [ ] Exibir informação clara sobre fornecedores e transferência internacional no aviso de privacidade.
- [ ] Não coletar nome da empresa ou outros campos sem finalidade documentada.
- [ ] Não afirmar que um checkbox resolve toda a base legal do tratamento.

## E. Cookies e analytics

- [ ] Inspecionar cookies após cadastro, login, renovação, logout e recuperação de senha no domínio de produção.
- [ ] Registrar nomes, finalidade, provedor, duração, atributos e categorias de cada cookie.
- [ ] Revalidar se ainda não há analytics, publicidade, embeds ou scripts externos.
- [ ] Não adicionar banner de cookies para simular rastreamento inexistente.
- [ ] Se forem adicionados cookies não necessários, implementar aceitar, rejeitar e personalizar com facilidade equivalente, sem categorias pré-marcadas, e permitir alteração posterior.

## F. Acessibilidade e conteúdo

- [ ] Incluir símbolo de acessibilidade em destaque na publicação, conforme art. 63 da Lei Brasileira de Inclusão.
- [ ] Testar navegação integral por teclado, foco visível, ordem de foco, formulários, mensagens de erro e leitor de tela.
- [ ] Auditar contraste WCAG 2.2 AA: 4,5:1 para texto comum e 3:1 para texto grande.
- [ ] Testar zoom, reflow e telas pequenas.
- [ ] Adicionar texto alternativo a imagens informativas; ocultar elementos puramente decorativos de tecnologias assistivas.
- [ ] Confirmar licença, autoria e autorização de todos os arquivos visuais, fontes, ícones, vídeos e imagens promocionais.

## G. Produto e contratos

- [ ] Confirmar política comercial, preço, renovação, cancelamento e reembolso antes de habilitar cobrança.
- [ ] Publicar DPA e contrato B2B final, quando aplicável.
- [ ] Definir SLA, suporte, disponibilidade, continuidade, exportação e processo de encerramento.
- [ ] Aplicar e validar a migration multiempresa `20261206230000_create_multi_tenant_rls_foundation.sql` em ambiente de desenvolvimento.
- [ ] Migrar cada futura tabela de dados operacionais para `organization_id` e políticas RLS por tenant antes de armazenar dados de clientes.
- [ ] Executar os testes de isolamento com duas organizações; a migration e os testes estão preparados na branch, mas ainda não foram executados nem aplicados.
- [ ] Auditar autorização server-side antes de aceitar dados empresariais.
- [ ] Testar exclusão de conta e dados associados.
- [ ] Confirmar que os indicadores demonstrativos permanecem identificados e não são apresentados como resultados reais.

## H. Evidências já observadas no repositório

- Cadastro coleta nome, empresa, e-mail e senha; o cadastro envia nome e empresa como metadados do usuário no Supabase.
- Login usa Supabase Auth; recuperação de senha usa o serviço de autenticação.
- As rotas de planilha e upload conferem sessão antes de encaminhar solicitações ao backend.
- O backend limita os arquivos de planilha a 10 MB; PDFs têm limite próprio definido no serviço.
- O fluxo Gemini recebe o texto de instrução de planejamento, não o arquivo CSV/XLSX/PDF enviado pelas rotas de análise.
- O dashboard rotula indicadores e conversas como demonstração.
- Os arquivos de frontend revisados não mostraram scripts de analytics/marketing, checkout de pagamento ou widgets incorporados.
- A tabela privada `private.platform_admins` é estrutura de autorização da plataforma, não um cadastro público de clientes.

## I. Controles técnicos de autenticação — preparados na branch, ainda não ativados

- [ ] Aplicar e validar a migration `20261206200000_kael_login_lockout.sql` em ambiente de desenvolvimento. A migration não foi aplicada no projeto Supabase conectado.
- [ ] Configurar `SUPABASE_SECRET_KEY` e `KAEL_LOGIN_RATE_LIMIT_SECRET` somente no ambiente servidor (não versionar).
- [ ] Validar dez falhas, resposta 429, duração de uma hora, recuperação após sucesso e tratamento de indisponibilidade do banco.
- [ ] Configurar proteção contra abuso por IP e CAPTCHA no provedor de autenticação.
- [ ] Definir retenção final dos contadores, logs e registros de segurança.
- [ ] Revisar e aprovar esta descrição com o responsável jurídico antes de publicar a Política de Privacidade.


## K. Estado das mudanças de segurança em 06/12/2026

- [x] Primeiro slot da allowlist `private.platform_admins` associado à conta Criador indicada pelo proprietário; slot 2 continua vazio.
- [x] Migrations originais da allowlist de dois administradores preservadas como fonte no repositório; nenhuma segunda tabela de administradores deve ser criada.
- [x] Correções de dependências aplicadas no lockfile da branch: a verificação `npm audit` do workflow temporário retornou zero vulnerabilidades.
- [x] Workflow temporário de regeneração do lockfile removido após a execução.
- [ ] Confirmar CI, CodeQL e testes de segurança para o HEAD final da branch.
- [ ] Não mesclar nem publicar a branch enquanto migrations, segredos, testes com Supabase de desenvolvimento e revisão jurídica não estiverem concluídos.

## J. Condição mínima para publicar

Publicar os documentos somente depois de preencher A, fechar os itens críticos de B e C, validar o fluxo de aceite de D, auditar o domínio de produção em E e obter revisão jurídica. Itens técnicos e contratuais não devem ser marcados como concluídos sem evidência/teste.
