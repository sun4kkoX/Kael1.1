# KAEL — allowlist dos dois administradores da plataforma

**Estado confirmado no Supabase `Kael1.1` em 6 de dezembro de 2026:** a tabela existente `private.platform_admins` foi preservada. O slot 1 está associado à conta Criador informada pelo proprietário. O slot 2 permanece livre. Nenhum UUID de administrador é armazenado no repositório.

## Modelo de autorização

- A tabela `private.platform_admins` admite somente os slots `1` e `2`.
- RLS está habilitado e a política SELECT permite que cada usuário consulte somente a própria linha.
- `public.is_platform_admin()` é `SECURITY INVOKER`, usa `auth.uid()` e respeita a RLS da tabela.
- Usuário comum não pode inserir, atualizar ou excluir a própria permissão.
- O proxy do Next.js exige esta RPC em qualquer rota `/admin` ou `/api/admin`.
- O FastAPI verifica novamente o token e consulta a mesma RPC.
- Falha de rede, resposta inválida ou falta de configuração não concede acesso.

## Slots

| Slot | Estado |
|---|---|
| 1 | Associado à conta Criador indicada pelo proprietário |
| 2 | Livre — não atribuir sem a indicação e aprovação do proprietário |

Para cadastrar o segundo administrador, confirme primeiro o e-mail e o UUID da conta autenticada no Supabase Auth. A alteração deve ser feita no banco, por uma sessão administrativa confiável, sem inserir o UUID no código-fonte:

```sql
insert into private.platform_admins (slot, user_id)
values (2, '<UUID-CONFIRMADO-DO-SEGUNDO-ADMIN>');
```

Antes de executar a inserção, valide que o slot 2 está livre e que o UUID corresponde exatamente à conta aprovada. A constraint UNIQUE impede que a mesma pessoa ocupe os dois slots.

## Migrations de origem

As migrations originais aplicadas ao projeto foram restauradas ao repositório:
- `20261201132820_create_two_slot_platform_admin_allowlist.sql`
- `20261201132908_harden_platform_admin_check_with_invoker_rls.sql`

Não criar uma segunda tabela nem substituir a função existente por `SECURITY DEFINER`. A migration de login deve preservar os privilégios do schema `private` e limitar privilégios diretamente nas tabelas/RPCs que ela própria cria.
