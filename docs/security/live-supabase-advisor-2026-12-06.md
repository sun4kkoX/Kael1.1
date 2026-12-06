# KAEL — observações do Supabase Security Advisor

**Consultado em:** 06/12/2026  
**Escopo:** leitura do projeto Supabase principal. Nenhuma configuração ou dado remoto foi alterado.

## 1. Proteção contra senhas vazadas desativada

O Security Advisor reportou `auth_leaked_password_protection` como `WARN`. O controle que verifica senhas comprometidas via Have I Been Pwned está desativado no projeto.

**Ação antes de produção:** habilitar a proteção contra senhas vazadas nas configurações de segurança de senha do Supabase Auth, após avaliar compatibilidade com o fluxo de cadastro e recuperação. Validar o comportamento com senha comprometida e senha segura em um ambiente de teste.

Referência oficial indicada pelo Advisor:
https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection

## 2. Tabelas privadas com RLS e sem políticas

O Advisor reportou como `INFO` duas tabelas:

- `private.legal_acceptance_events`
- `private.legal_document_versions`

Ambas têm RLS habilitado e não têm políticas. Isso é intencional para o modelo atual: as tabelas ficam no schema `private`, sem permissões diretas para `anon`, `authenticated` ou `service_role`; os registros são geridos exclusivamente pelas funções de trigger internas.

**Não adicionar políticas permissivas apenas para silenciar o aviso.** Se surgir necessidade de leitura administrativa, criar uma RPC estreita com validação de autorização explícita e testar os privilégios.

## 3. Limite desta observação

O Advisor representa o estado do projeto remoto no momento da consulta. Ele não valida as migrações ainda não aplicadas da branch de remediação, nem substitui testes de RLS, revisão de código ou teste de invasão.

Nenhuma ação remota foi realizada nesta consulta.
