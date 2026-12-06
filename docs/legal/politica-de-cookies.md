# Política de Cookies — KAEL

**Minuta interna — versão 0.2 — 06/12/2026**
**Não publicar antes da auditoria no domínio de produção e revisão jurídica.**

## 1. O que são cookies

Cookies são pequenos arquivos gravados pelo navegador que podem permitir o funcionamento de uma sessão, lembrar preferências ou apoiar medição e publicidade. Tecnologias como `localStorage` são mecanismos diferentes de cookies e devem ser descritas separadamente.

## 2. O que foi encontrado no código revisado

### Cookies necessários de autenticação

O fluxo de autenticação utiliza `@supabase/ssr` e a API de cookies do Next.js para manter e atualizar a sessão. A sessão inclui tokens de acesso e renovação, necessários para manter o usuário autenticado e renovar a sessão.

A documentação atual do Supabase indica que o nome padrão é `sb-<project_ref>-auth-token`, podendo a sessão ser dividida em cookies numerados quando necessário. O nome efetivo deste projeto, a fragmentação e os atributos (`Secure`, `HttpOnly`, `SameSite`, `Path`, expiração e domínio) ainda devem ser inspecionados no navegador no domínio de produção, após cadastro, login, renovação, logout e recuperação. A KAEL não deve presumir atributos que não foram verificados.

### Preferência de tema — não é cookie

A interface guarda a preferência de tema claro/escuro em `localStorage` com a chave `kael-v2-theme`. Esse dado permanece no armazenamento local do navegador e não é, por si só, um cookie.

## 3. Analytics, publicidade e terceiros

Na revisão dos arquivos de frontend desta branch em 06/12/2026, não foram encontrados scripts de analytics, publicidade comportamental ou widgets incorporados de terceiros. Isso não garante que nenhuma outra tecnologia seja ativada pela hospedagem, CDN, domínio de produção ou integrações posteriores.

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

**Pendências de publicação:** auditoria de cookies no domínio real, registro dos atributos e duração efetivamente observados, revisão de infraestrutura/CDN, confirmação de fornecedores e inclusão do contato oficial. A sessão de autenticação depende desses cookies; bloqueá-los pode impedir o login.


## Referência técnica adicional

A documentação do Supabase SSR descreve o armazenamento em cookies e a nomenclatura padrão da sessão: https://supabase.com/docs/guides/auth/server-side/advanced-guide. A confirmação final deve ser feita no domínio efetivamente publicado.
