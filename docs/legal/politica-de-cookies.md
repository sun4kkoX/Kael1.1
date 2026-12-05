# Política de Cookies — KAEL

**Minuta interna — versão 0.1 — 03/12/2026**
**Não publicar antes da auditoria no domínio de produção.**

## 1. O que são cookies

Cookies são pequenos arquivos gravados pelo navegador que podem permitir o funcionamento de uma sessão, lembrar preferências ou apoiar medição e publicidade. Tecnologias como `localStorage` são mecanismos diferentes de cookies e devem ser descritas separadamente.

## 2. O que foi encontrado no código revisado

### Cookies necessários de autenticação

O fluxo de autenticação utiliza `@supabase/ssr` e a API de cookies do Next.js para manter e atualizar a sessão autenticada. Esses cookies são necessários para que o usuário permaneça conectado e para que rotas protegidas consigam validar a sessão.

Os nomes, atributos (`Secure`, `HttpOnly`, `SameSite`), duração e eventual fragmentação dos cookies devem ser confirmados por inspeção do navegador no domínio de produção, após login, renovação e logout. A implementação usa as opções fornecidas pela biblioteca; esta minuta não inventa nomes ou prazos exatos.

### Preferência de tema — não é cookie

A interface guarda a preferência de tema claro/escuro em `localStorage` com a chave `kael-v2-theme`. Esse dado permanece no armazenamento local do navegador e não é, por si só, um cookie.

## 3. Analytics, publicidade e terceiros

Na revisão dos arquivos de frontend em 03/12/2026, não foram encontrados scripts de analytics, publicidade comportamental ou widgets incorporados de terceiros. Isso não garante que nenhum cookie adicional seja definido por infraestrutura, ferramentas adicionadas posteriormente ou configurações de produção.

Antes de instalar analytics, pixels publicitários, chat externo, mapas, vídeos incorporados ou outros fornecedores, a KAEL deverá:
1. identificar a finalidade, os dados, o fornecedor, a duração e os destinatários;
2. avaliar a base legal adequada;
3. atualizar esta política e o inventário de cookies;
4. quando aplicável, obter consentimento antes de ativar cookies não necessários;
5. oferecer rejeição de cookies não necessários com facilidade equivalente à opção de aceitar, além de gerenciamento e revogação de preferências.

## 4. Gerenciamento

Os cookies necessários à autenticação são utilizados para prestar a funcionalidade solicitada. O bloqueio deles pode impedir o login ou o funcionamento de áreas autenticadas.

O navegador permite visualizar e apagar cookies e dados locais. A exclusão dos cookies de autenticação normalmente encerra a sessão neste navegador. A preferência de tema poderá ser apagada nas configurações de dados do site do próprio navegador.

## 5. Banner de cookies

Com base no código atualmente revisado, não há evidência de cookies não necessários que justifique apresentar um banner de consentimento para analytics ou publicidade. Um banner genérico não será adicionado apenas por aparência.

Se a KAEL passar a utilizar cookies não necessários, a interface de consentimento deverá permitir aceitar, rejeitar e personalizar categorias, sem escolhas pré-marcadas, com opção de alterar a decisão depois.

## 6. Contato

Dúvidas sobre cookies e privacidade: **[E-MAIL DE PRIVACIDADE]**.

## 7. Referência

A redação final deve considerar o Guia Orientativo Cookies e Proteção de Dados Pessoais da ANPD:
https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/guia_orientativo_cookies_e_protecao_de_dados_pessoais

**Pendências de publicação:** auditoria de cookies no domínio real, inventário de atributos e duração, revisão de infraestrutura/CDN, confirmação de fornecedores e inclusão do contato oficial.
