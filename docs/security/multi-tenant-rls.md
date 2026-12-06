# KAEL — isolamento multiempresa e RLS

**Estado:** fundação de multi-tenancy preparada em `supabase/migrations/20261206230000_create_multi_tenant_rls_foundation.sql`. A migration ainda não foi aplicada ao banco conectado. A leitura do esquema atual encontrou zero tabelas públicas de dados empresariais; portanto, esta etapa cria a camada organizacional sem mover dados inexistentes.

## Modelo

- `public.organizations`: uma empresa/tenant por registro.
- `public.organization_memberships`: vínculo do usuário à empresa, papel e estado.
- Papéis: `owner`, `admin`, `manager`, `member`.
- Estados: `invited`, `active`, `suspended`. Apenas `active` concede acesso aos dados da empresa.
- O papel `owner` é atribuído somente por uma função transacional confiável; a criação está temporariamente desativada para todos os papéis de aplicação até a definição e validação de cotas.
- O slot de administrador global da KAEL não concede acesso automático aos dados dos clientes. A autorização de plataforma e a autorização de tenant são independentes.

## Regras de segurança

1. RLS é habilitada nas duas tabelas.
2. Um usuário só consulta organizações das quais seja membro ativo ou para as quais tenha um convite pendente.
3. O usuário sempre pode consultar o próprio registro de membership; owner/admin/manager podem consultar membros da própria organização.
4. Clientes não recebem permissão direta para inserir, alterar ou excluir memberships.
5. Criação da organização, convite, aceite e remoção são operações RPC validadas no servidor/banco.
6. Hierarquia de convites: owner pode convidar admin/manager/member; admin pode convidar manager/member; manager pode convidar member.
7. Não é possível convidar ou remover outro owner nesta primeira versão. Transferência de propriedade precisa de fluxo específico.
8. A função `private.has_org_role` é uma função auxiliar `SECURITY DEFINER` estreita, com `search_path` vazio, validação por `auth.uid()` e execução concedida somente a `authenticated`. Ela consulta apenas memberships ativos.
9. Nenhuma política usa `user_metadata` ou campos enviados pelo cliente como fonte de autorização.
10. Administrador da plataforma não atravessa o isolamento dos tenants.

## Regra obrigatória para tabelas de dados futuras

Toda nova tabela que armazene dados de clientes deve:

- possuir `organization_id uuid NOT NULL REFERENCES public.organizations(id)`;
- ter RLS habilitada antes de ser exposta pela Data API;
- definir SELECT/INSERT/UPDATE/DELETE apenas conforme as operações necessárias;
- verificar `private.has_org_role(organization_id, ...)` nas políticas;
- incluir `USING` e `WITH CHECK` para UPDATE;
- ter índices nas colunas usadas em políticas e relacionamentos;
- impedir que usuário altere `organization_id`, `created_by`, owner ou papel via payload;
- usar views com `security_invoker = true` quando expostas ao cliente, ou manter views internas fora dos schemas expostos.

Exemplo de política para uma futura tabela chamada `business_records`:

```sql
alter table public.business_records enable row level security;

create policy business_records_select_member
  on public.business_records
  for select to authenticated
  using (private.has_org_role(organization_id, null));

create policy business_records_insert_manager
  on public.business_records
  for insert to authenticated
  with check (
    private.has_org_role(
      organization_id,
      array['owner', 'admin', 'manager']::text[]
    )
  );

create policy business_records_update_manager
  on public.business_records
  for update to authenticated
  using (
    private.has_org_role(
      organization_id,
      array['owner', 'admin', 'manager']::text[]
    )
  )
  with check (
    private.has_org_role(
      organization_id,
      array['owner', 'admin', 'manager']::text[]
    )
  );
```

O exemplo é um padrão de implementação, não uma migration executada: não existe atualmente uma tabela `business_records` no projeto.

## RPCs desta fundação

- `create_organization(name, slug)`: implementação preparada, mas com `EXECUTE` revogado de `PUBLIC`, `anon`, `authenticated` e `service_role` até existir uma política de cotas e um endpoint servidor validado.
- `invite_organization_member(organization_id, user_id, role)`: cria convite pendente segundo a hierarquia de papéis.
- `accept_organization_invitation(organization_id)`: ativa somente o convite do próprio usuário autenticado.
- `remove_organization_member(organization_id, user_id)`: permite saída própria ou remoção segundo hierarquia, preservando o owner.
- `private.has_org_role(organization_id, allowed_roles)`: helper de RLS; não é uma função pública de consulta de dados.

## Validação antes de ativar

Aplicar somente em Supabase de desenvolvimento/preview depois de confirmar o ambiente e o custo. Em seguida, testar com dois usuários e duas organizações:

1. Usuário A cria a organização A; usuário B cria a organização B.
2. A não vê B e B não vê A.
3. Um membro convidado não vê dados da organização até aceitar o convite.
4. Após aceitar, o membro só vê os dados dos tenants em que tem vínculo ativo.
5. Chamada direta às tabelas não permite INSERT/UPDATE/DELETE de memberships.
6. Usuário comum não consegue promover a si mesmo ou outro membro a owner/admin.
7. Usuário suspenso perde o acesso imediatamente nas próximas consultas ao banco.
8. O administrador global KAEL não consegue consultar dados empresariais sem membership no tenant.

## Limitação adicional antes de expor a criação de organizações

A criação de organizações está fechada para todos os papéis de aplicação. Não existe atualmente uma regra de quota aprovada por conta/plano ou janela de tempo, nem um endpoint servidor que a imponha. A RPC permanece sem `EXECUTE` para `PUBLIC`, `anon`, `authenticated` e `service_role`.

**Bloqueador antes de ativar:** definir a regra de negócio, implementar a quota no servidor e no banco, testar chamadas diretas e paralelas à RPC e só então conceder o privilégio mínimo ao endpoint confiável. Não presumir que esconder o botão da interface seja controle de segurança.

## Limite desta etapa

Esta migration protege a camada organizacional. Os endpoints que futuramente persistirem planilhas, PDFs, dashboards, resultados ou histórico deverão também receber e validar o tenant ativo; uma sessão autenticada isoladamente não basta. O processamento atual de arquivos é stateless e ainda não persiste registros empresariais no banco.
