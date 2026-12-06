# KAEL — allowlist dos dois administradores da plataforma

**Status:** estrutura criada na branch `kael/security-hardening-phase1`. Os dois slots permanecem vazios. Nenhuma pessoa foi cadastrada.

## Como a autorização funciona

- Existem exatamente dois slots, identificados por `slot = 1` e `slot = 2`.
- A tabela fica no schema privado `private`, com RLS habilitado e sem permissões diretas para usuários da aplicação.
- A função `public.is_platform_admin()` compara o UUID autenticado pelo Supabase (`auth.uid()`) com os dois slots.
- O cliente não envia um e-mail, UUID ou campo `is_admin` para decidir sua própria permissão.
- O proxy do Next.js também exige a RPC para qualquer rota `/admin` ou `/api/admin`; sessão válida, sozinha, não basta.
- A API FastAPI valida primeiro o token do Supabase e depois chama a função RPC com o JWT do próprio usuário.
- Falha de rede, resposta inválida ou falta de configuração não concede acesso.

## Ativação — exige aprovação expressa do proprietário

1. Aplicar a migration `20261206210000_kael_platform_admin_allowlist.sql` em Supabase de desenvolvimento.
2. Criar/confirmar as duas contas administrativas no Supabase Auth usando os e-mails aprovados.
3. Confirmar os UUIDs dessas duas contas dentro do painel Supabase.
4. Somente depois da aprovação expressa do proprietário, preencher os slots pelo SQL Editor administrativo:

```sql
update private.kael_platform_admin_slots
set user_id = '<UUID-DO-ADMIN-1>'
where slot = 1;

update private.kael_platform_admin_slots
set user_id = '<UUID-DO-ADMIN-2>'
where slot = 2;
```

5. Validar que os dois administradores recebem `true` e qualquer outra conta recebe `false` pela RPC.
6. Não inserir e-mails ou UUIDs em código-fonte, frontend, documentação pública ou variáveis `NEXT_PUBLIC_*`.

**Não preencher os slots sem confirmar as duas identidades com o proprietário.** Não aplicar a migration em produção antes da validação no projeto de desenvolvimento.
