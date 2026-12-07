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
9. As RPCs de convite e remoção bloqueiam a linha da membership do solicitante com `FOR UPDATE`; a remoção também bloqueia a linha do alvo antes de avaliar seu papel. Isso serializa operações concorrentes com saída própria ou remoção por outro administrador.
10. Nenhuma política usa `user_metadata` ou campos enviados pelo cliente como fonte de autorização.
11. Administrador da plataforma não atravessa o isolamento dos tenants.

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

### Integridade de relações entre tenants

Ao criar tabelas que se relacionem com outras tabelas empresariais, não basta ter FKs independentes para `organization_id` e para o ID do registro pai. Isso permite que uma linha da empresa A referencie um registro da empresa B, mesmo que as consultas tenham RLS.

Use uma chave estrangeira composta que inclua o tenant. A tabela pai precisa ter uma constraint `UNIQUE (organization_id, id)`, e a tabela filha referencia o par:

```sql
create table public.business_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  unique (organization_id, id)
);

create table public.business_record_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  record_id uuid not null,
  constraint business_record_lines_tenant_record_fkey
    foreign key (organization_id, record_id)
    references public.business_records (organization_id, id)
);
```

Assim, o próprio PostgreSQL rejeita uma relação que cruze empresas, mesmo quando uma operação privilegiada ou um bug de aplicação tente gravá-la. A RLS continua necessária para controlar leitura e alteração; a FK composta protege a integridade referencial.


## Planos, quotas e criação confiável

O catálogo comercial inicial está definido em código em `kael-app/lib/billing/plans.ts` e espelhado em `private.kael_plan_catalog` pela migration de quotas. A tabela é interna, sem grants para clientes ou para chamadas diretas do `service_role`.

| Plano | Preço de referência | Organizações por conta | Usuários por organização | Operações de IA/mês |
|---|---:|---:|---:|---:|
| Essencial | R$ 97 | 1 | **1, incluindo o owner** | 50 |
| Profissional | R$ 247 | 1 | 5, incluindo o owner | 200 |
| Empresarial | R$ 597 | 3 | 15, incluindo o owner | 600 |

Regras de enforcement já implementadas na migration:

1. A conta precisa de entitlement ativo ou em período de teste válido para criar organizações ou enviar novos convites.
2. Criação de organizações ocorre somente por `POST /api/organizations`. A rota valida a sessão com `auth.getUser()`, rejeita sessões anônimas e nunca aceita o ID da conta no corpo da requisição.
3. O endpoint usa `SUPABASE_SECRET_KEY` apenas no servidor e chama `public.create_kael_organization_for_account`, cuja execução é concedida somente a `service_role`.
4. A função do banco bloqueia a conta durante a contagem e inserção, impedindo que solicitações simultâneas ultrapassem o número de organizações.
5. Convites contam como vagas reservadas. Memberships ativas, convidadas e suspensas ocupam assentos; o owner também ocupa um. A RPC bloqueia a linha da organização antes de contar e inserir, serializando convites concorrentes.
6. O plano e o entitlement ficam em schema privado. A função de provisionamento de plano também é restrita a `service_role`; nenhum usuário pode escolher ou aumentar o próprio plano.
7. Nenhum plano é atribuído automaticamente no cadastro. A atribuição deverá vir de um webhook de pagamento validado ou de um processo administrativo confiável.

**Limite não implementado ainda:** os números de operações mensais de IA já fazem parte do catálogo, mas o backend ainda não registra nem consome uso mensal. Não anunciar isso como enforcement ativo até integrar um contador transacional às operações de IA. A situação de pagamento também ainda não tem integração com gateway; portanto, a criação fica bloqueada para contas sem entitlement provisionado.

## RPCs desta fundação

- `create_organization(name, slug)`: implementação preparada, mas com `EXECUTE` revogado de `PUBLIC`, `anon`, `authenticated` e `service_role` até existir uma política de cotas e um endpoint servidor validado.
- `invite_organization_member(organization_id, user_id, role)`: cria convite pendente segundo a hierarquia de papéis.
- `accept_organization_invitation(organization_id)`: ativa somente o convite do próprio usuário autenticado.
- `remove_organization_member(organization_id, user_id)`: permite saída própria ou remoção segundo hierarquia, preservando o owner e bloqueando as linhas envolvidas para serializar operações concorrentes.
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
