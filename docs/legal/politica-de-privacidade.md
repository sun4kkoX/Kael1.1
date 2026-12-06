# Política de Privacidade — KAEL

**Minuta interna — versão 0.2 — 06/12/2026**
**Não publicar antes de preencher os campos marcados e obter revisão jurídica.**

> Esta minuta descreve o fluxo técnico confirmado no projeto e as mudanças preparadas em branch isolada em 06/12/2026. Não representa, por si só, o comportamento do ambiente publicado. A identidade jurídica da responsável, os fornecedores de hospedagem, a retenção de logs e o mecanismo de transferência internacional ainda precisam ser confirmados.

## 1. Quem é responsável pelo tratamento

A plataforma KAEL é operada por **[RAZÃO SOCIAL A CONFIRMAR]**, inscrita no CNPJ sob nº **[CNPJ]**, com sede em **[ENDEREÇO COMPLETO]** ("KAEL", "nós" ou "Controladora", conforme a operação).

Canal de privacidade e exercício de direitos: **[E-MAIL DE PRIVACIDADE]**.
Encarregado pelo tratamento de dados, quando aplicável: **[NOME OU IDENTIFICAÇÃO E CONTATO / OU FUNDAMENTO DOCUMENTADO DE DISPENSA]**.

A definição dos papéis deve considerar cada atividade. Em geral, o cliente empresarial decide por que dados de seus funcionários, consumidores, fornecedores ou contatos são incluídos em arquivos; nessa operação, o cliente tende a ser controlador e a KAEL pode atuar como operadora, seguindo instruções documentadas. Para cadastro, segurança da própria plataforma e relacionamento comercial, a KAEL poderá atuar como controladora. Essa divisão precisa constar nos contratos e ser validada juridicamente.

## 2. Dados que podemos tratar

Conforme os recursos efetivamente utilizados, as categorias podem incluir:

- **Cadastro e autenticação:** nome completo, nome da empresa, endereço de e-mail, identificador da conta e dados técnicos de autenticação. A senha é enviada ao serviço de autenticação do Supabase; a aplicação não deve armazená-la em texto simples.
- **Conteúdo fornecido pelo usuário:** instruções digitadas para planejar planilhas e conteúdo de arquivos CSV, XLSX e PDF enviados para importação, leitura ou análise. Esses arquivos podem conter dados pessoais de terceiros; o cliente deve ter autorização e base legal para fornecê-los.
- **Dados técnicos e de segurança:** informações necessárias para manter sessão, proteger contas, detectar falhas e operar a infraestrutura, como registros técnicos e dados de conexão. Os campos exatos e os prazos de retenção dos logs ainda precisam ser inventariados com os provedores de hospedagem.
- **Preferências locais:** a interface grava a preferência de tema claro/escuro no armazenamento local do navegador (`localStorage`, chave `kael-v2-theme`), não em cookie.

Não solicitamos deliberadamente dados pessoais sensíveis para a experiência atualmente revisada. Não envie dados de saúde, biométricos, dados de crianças/adolescentes, documentos de identificação ou outras informações sensíveis/confidenciais até que a KAEL publique instruções específicas e confirme os controles contratuais, técnicos e jurídicos aplicáveis.

## 3. Como os dados são obtidos e utilizados

Os dados podem ser fornecidos diretamente quando a pessoa cria uma conta, entra na plataforma, solicita recuperação de senha, digita uma instrução ou envia um arquivo.

As finalidades observadas ou previstas para a operação atual são:

1. criar e administrar contas e autenticar usuários;
2. receber instruções e arquivos solicitados pelo próprio usuário;
3. interpretar instruções e preparar rascunhos de planilhas;
4. importar, ler e analisar arquivos enviados;
5. apresentar resultados e permitir a exportação local de documentos;
6. proteger a plataforma, prevenir abuso, diagnosticar erros e atender solicitações;
7. cumprir obrigações legais e exercer direitos em procedimentos administrativos ou judiciais, quando aplicável.

A base legal deve ser definida por finalidade e contexto, conforme os arts. 7º e 11 da LGPD. O aceite dos Termos de Uso não será tratado como consentimento genérico para todo e qualquer tratamento. Quando a base for consentimento, ele deverá ser específico, informado, demonstrável e revogável.

## 4. Uso de inteligência artificial

O fluxo de planejamento de planilhas encaminha o texto da instrução digitada pelo usuário à API Gemini, da Google, para produzir uma estrutura de rascunho. O código envia a instrução textual e usa `store=False`; esse parâmetro controla o armazenamento do recurso de interação, mas não substitui os termos de tratamento de dados do fornecedor nem comprova ausência de retenção ou uso para melhoria do serviço.

**Condição de lançamento:** a KAEL deve confirmar e documentar o tipo de serviço associado ao projeto Google Cloud antes de permitir conteúdo real de clientes. Os termos adicionais da Gemini API, vigentes desde 23/03/2026, diferenciam:
- **Serviços não pagos:** a Google pode usar prompts e respostas para fornecer, melhorar e desenvolver produtos e tecnologias de aprendizado de máquina; revisores humanos podem ler, anotar e processar entradas e saídas. A própria Google orienta a não enviar informações pessoais, sensíveis ou confidenciais nessa modalidade.
- **Serviços pagos:** prompts e respostas não são usados para melhoria dos produtos; podem ser registrados por período limitado para segurança, prevenção de abuso e divulgações legais/regulatórias, e armazenados transitoriamente ou em cache em países onde a Google ou seus agentes mantenham instalações.

O uso pago depende de projeto Google Cloud com faturamento ativo, conforme os termos. A KAEL deve confirmar essa condição por evidência administrativa; não basta configurar `store=False`. Até que isso seja confirmado, a integração não deve processar informações pessoais, sensíveis, sigilosas ou confidenciais de clientes. A IA pode errar; resultados devem ser revisados por pessoas antes de decisões empresariais. A KAEL não deve inventar dados ou afirmar que verificou informações que não recebeu.

## 5. Compartilhamento e fornecedores

Os dados podem ser tratados por fornecedores necessários à operação, sob contratos e instruções compatíveis com as finalidades informadas. No código e nas configurações atualmente confirmadas:

- **Supabase:** autenticação e infraestrutura de banco de dados. O projeto KAEL está na região `us-east-2`, Ohio, Estados Unidos.
- **Google Gemini API:** recebe o texto da instrução usado para elaborar o plano de planilha.
- **Hospedagem do frontend, backend, envio de e-mails de autenticação, monitoramento e logs:** **[IDENTIFICAR FORNECEDORES, ENTIDADES, FINALIDADES E PAÍSES ANTES DA PUBLICAÇÃO]**.

A lista deve ser atualizada sempre que houver integração, novo suboperador, analytics, pagamento, suporte, armazenamento ou serviço de terceiros.

## 6. Transferências internacionais

A base principal do projeto Supabase está localizada em Ohio, Estados Unidos (`us-east-2`). A transferência e os acessos internacionais relacionados à Google Gemini API e aos demais fornecedores dependem das regiões e contratos efetivamente usados. A localização da base principal não significa que todos os logs, suporte, telemetria, backups e serviços de fornecedores permaneçam nesse país ou região.

Antes da operação com dados reais, a KAEL deve identificar os países de destino, os destinatários, a duração, as finalidades, as responsabilidades e as medidas de segurança, além de adotar um mecanismo válido do art. 33 da LGPD e da Resolução CD/ANPD nº 19/2024 quando aplicável. A existência de um DPA estrangeiro do fornecedor, por si só, não deve ser apresentada como prova de que o mecanismo brasileiro exigido foi cumprido.

## 7. Armazenamento e retenção

O código revisado não mostrou persistência dos arquivos enviados em tabela própria ou bucket de Storage da KAEL. Os arquivos são encaminhados ao backend para processamento e os resultados retornam à aplicação; os handlers fecham os arquivos temporários ao concluir a requisição. Isso não permite afirmar que todo dado desaparece imediatamente: o framework pode manter o conteúdo temporariamente em memória ou arquivo temporário, e logs, backups, telemetria, caches e retenção dos provedores dependem da infraestrutura de produção e ainda precisam de auditoria.

Prazos definitivos por categoria: **[DEFINIR E VALIDAR: conta, registros de autenticação, solicitações, logs, arquivos temporários, backups, suporte, documentos fiscais e registros de consentimento]**.

Os dados devem ser eliminados ou anonimizados quando deixarem de ser necessários, ressalvadas as hipóteses legais de conservação. A eliminação precisa ser implementada e testada em cada fornecedor antes de ser prometida publicamente.

## 8. Segurança

Na branch isolada de revisão foram preparados autenticação antes do processamento de solicitações protegidas, validação de sessão, limites de requisição no Next.js e no FastAPI, pré-validação de XLSX/CSV/PDF, restrições de conteúdo XLSX e encaminhamento ao backend com token de autenticação. Também foi preparada uma fundação multiempresa com RLS e memberships por organização.

**Limite importante:** as mudanças desta branch ainda não foram mescladas nem implantadas. A migration multiempresa ainda não foi aplicada ao banco e a segregação efetiva de dados empresariais somente poderá ser afirmada depois de migrar as tabelas de negócio para `organization_id`, aplicar RLS e passar nos testes com dois ou mais tenants. Não há bucket próprio de arquivos; os uploads atualmente são processados sem persistência do produto.

Esses controles reduzem riscos, mas não significam segurança absoluta nem substituem auditoria de infraestrutura, gestão de segredos, permissões, backups, monitoramento, testes de invasão, resposta a incidentes e segregação dos dados por cliente. Não inserir segredos ou chaves privadas em arquivos enviados, prompts ou campos de cadastro.

### Controle de tentativas de autenticação — preparado em branch, ainda não ativado

A branch `kael/security-hardening-phase1` contém um controle temporário para reduzir tentativas automatizadas de descoberta de senhas. Na versão planejada, o sistema registrará um identificador HMAC derivado do e-mail normalizado (sem armazenar a senha ou o e-mail nessa tabela), bloqueará novas tentativas de senha após dez falhas no período de uma hora e manterá o bloqueio por até uma hora. Um login válido removerá o contador.

**Este controle ainda não deve ser apresentado como ativo:** depende da aplicação e validação da migration, da configuração das chaves exclusivamente no servidor e da implantação da versão correspondente. O prazo efetivo de retenção dos registros e dos logs de infraestrutura ainda precisa ser confirmado antes da publicação desta Política.

## 9. Direitos dos titulares

Nos termos da LGPD, o titular poderá solicitar, conforme aplicável: confirmação e acesso ao tratamento, correção, anonimização, bloqueio ou eliminação de dados, informação sobre compartilhamentos, portabilidade quando regulamentada e aplicável, revogação do consentimento e demais direitos previstos em lei.

As solicitações deverão ser encaminhadas a **[E-MAIL DE PRIVACIDADE]**. Poderemos solicitar informações proporcionais para confirmar a identidade e localizar os dados, sem exigir dados excessivos. Quando o cliente empresarial for o controlador dos dados presentes em arquivos, a solicitação poderá ser encaminhada ao cliente, com assistência da KAEL nos limites do contrato e da lei.

## 10. Cookies e tecnologias locais

A autenticação usa cookies necessários para manter e atualizar a sessão, gerenciados pela integração Supabase SSR. Os nomes e atributos finais devem ser conferidos no domínio de produção. A preferência de tema fica no `localStorage` do navegador. Não foi identificado, nos arquivos de frontend revisados, script de analytics ou publicidade; isso deverá ser revalidado após cada nova integração.

Mais detalhes devem constar na Política de Cookies.

## 11. Crianças e adolescentes

A plataforma é destinada a uso empresarial por pessoas adultas. A integração de desenvolvimento com Gemini API possui requisitos de idade e restrições relativas a aplicações direcionadas ou provavelmente acessadas por menores; a KAEL deverá implementar e comunicar a restrição compatível antes de disponibilizar essa função. Não envie dados de crianças ou adolescentes sem avaliação jurídica e controles específicos.

## 12. Atualizações

Esta política deverá ser atualizada quando houver mudança de finalidade, dados coletados, fornecedores, regiões, cookies, retenção, produto ou legislação. Alterações relevantes serão comunicadas de forma adequada, com destaque quando exigido.

**Campos que impedem publicação:** razão social, CNPJ, endereço, canal de privacidade, encarregado ou fundamento de dispensa, fornecedores de hospedagem/e-mail/logs, prazos de retenção, mecanismo de transferência internacional e revisão jurídica.
