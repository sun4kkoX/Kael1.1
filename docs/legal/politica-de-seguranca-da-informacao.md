# Política de Segurança da Informação — KAEL

**Minuta interna — versão 0.1 — 06/12/2026**  
**Não publicar antes de completar os campos operacionais, validar os controles em produção e obter revisão jurídica.**

## 1. Objetivo e escopo

Esta minuta descreve princípios de segurança para o código, infraestrutura e operações próprias da plataforma KAEL. Ela não substitui contratos, a Política de Privacidade, o Acordo de Tratamento de Dados, controles dos fornecedores ou obrigações legais aplicáveis.

Aplica-se aos ambientes de desenvolvimento, teste e produção, aos colaboradores e prestadores autorizados e aos dados tratados pela KAEL.

## 2. Identidade, acesso e privilégio mínimo

- A autenticação deve ser realizada pelo Supabase Auth, com sessão validada no servidor.
- A presença de uma rota, parâmetro, URL ou item de interface não concede permissão.
- Ações administrativas devem exigir autorização conferida no servidor e no banco, nunca baseada em metadados editáveis pelo usuário.
- Os dois espaços de administrador da plataforma devem ser preenchidos somente com identidades previamente confirmadas pelos responsáveis da KAEL.
- Chaves secretas, credenciais de fornecedores e tokens devem permanecer em armazenamento de segredos do ambiente servidor.
- Nenhum segredo deve receber prefixo `NEXT_PUBLIC_`, ser enviado ao navegador ou incluído em logs.

**Status:** autenticação e estrutura de allowlist existem; o bloqueio de páginas, a autorização administrativa completa e a configuração dos dois administradores ainda exigem implantação e validação.

## 3. Proteção contra tentativas de senha

A implementação em preparação prevê dez falhas de senha por conta em uma janela de uma hora, seguidas de bloqueio temporário por uma hora. O contador usa HMAC do e-mail normalizado, sem armazenar o e-mail ou a senha na tabela de tentativas. O sucesso remove o contador.

O controle deve falhar de forma fechada quando a tabela, as RPCs ou as chaves obrigatórias estiverem indisponíveis. A limitação por conta pode ser abusada para provocar bloqueio temporário de terceiros; por isso, deve ser combinada com rate limiting por IP, CAPTCHA, monitoramento e meios de recuperação.

**Status:** código e migration preparados em branch de hardening; não considerar ativo até aplicação e testes no ambiente de desenvolvimento e posterior implantação.

## 4. Dados, arquivos e inteligência artificial

- Os dados do cliente devem ser tratados apenas para executar funções solicitadas e conforme instruções documentadas.
- O isolamento entre empresas deve ser imposto por políticas e verificações de autorização no servidor e no banco.
- Arquivos devem ter limites de tamanho, tipo e quantidade, ser validados no backend e não ser confiados apenas pela extensão ou pelo navegador.
- Respostas de IA devem ser tratadas como conteúdo não confiável, validadas por esquema e verificações determinísticas antes de serem apresentadas ou exportadas.
- Não se deve inventar empresas, valores, fórmulas ou resultados, nem afirmar que dados externos foram verificados quando não foram recebidos.

## 5. Desenvolvimento e cadeia de suprimentos

- Alterações devem ocorrer em branches de desenvolvimento, com commits pequenos e revisão por pull request.
- A branch principal não deve receber alterações sem verificações aprovadas.
- Dependências e actions devem ser monitoradas e atualizadas por processo controlado.
- Testes automatizados, revisão de código e análise de vulnerabilidades devem ser executados antes de cada lançamento.
- Mudanças de banco devem ser versionadas por migrations e testadas fora de produção antes de sua promoção.

## 6. Monitoramento e resposta a incidentes

A KAEL deve manter um processo para receber, classificar, investigar, conter, corrigir e documentar incidentes. O procedimento deve definir responsáveis, canal de contato, preservação proporcional de evidências, avaliação de impacto, comunicação a clientes/controladores e notificações legalmente exigidas.

**Responsáveis, canal de reporte, SLA interno e prazos de retenção:** [DEFINIR].

## 7. Retenção e descarte

Registros de autenticação, segurança, logs, backups e arquivos temporários devem ter finalidade, acesso restrito e prazo de retenção definidos. O prazo técnico de cada fornecedor precisa ser confirmado; nenhuma promessa de eliminação imediata deve ser feita sem teste e evidência.

**Matriz de retenção, eliminação e cópias de segurança:** [DEFINIR].

## 8. Revisão e publicação

Esta minuta deve ser revista após mudanças relevantes de arquitetura, fornecedores, tipos de dados, funcionalidades ou requisitos legais. Antes da publicação, preencher a identidade da operadora, canais de contato, responsáveis, inventário de fornecedores, retenção e processo de incidentes, e obter revisão jurídica e técnica.

**Última revisão:** 06/12/2026.
