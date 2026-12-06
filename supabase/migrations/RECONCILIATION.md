# KAEL — reconciliação das migrações legais

Data da revisão: 2026-12-06  
Projeto Supabase: `Kael1.1` (`sccyynkgwooawmfsuwcx`)  
Branch Git de destino: `kael/reconcile-legal-migrations`  
Base: `kael-v2-preview` (`b15ed48c5f2532c4eccdabbe30e7d500ac024c6e`)

## Arquivos incluídos

| Versão | Migração | SHA-256 do SQL |
|---|---|---|
| `20261205123804` | `create_kael_legal_acknowledgement_registry` | `4509ad3e98fd04e894f92ccaeec42bd912472f8a6006fed456ee510e4c33d548` |
| `20261205124019` | `enforce_kael_legal_acknowledgement_on_signup` | `ce1635392bac6160aedf1cb1ef255eec4d9a17f7b5f4cbd1df5a8a18e74885fd` |

Os SQLs foram recuperados por consulta somente leitura a `supabase_migrations.schema_migrations.statements` e reconstruídos juntando os elementos de `statements` por newline. Os hashes acima coincidem com os SHA-256 calculados no banco remoto para o mesmo conteúdo.

## Evidência remota

- `list_migrations` antes e depois mostrou exatamente quatro versões aplicadas: `20261201132820`, `20261201132908`, `20261205123804`, `20261205124019`.
- Projeto permaneceu `ACTIVE_HEALTHY`, PostgreSQL `17.12.0.002`.
- A conexão consultada reportou `default_transaction_read_only = off`. Foi testado um `BEGIN READ ONLY`; a tentativa de DDL foi negada com SQLSTATE `25006` (`cannot execute CREATE TABLE in a read-only transaction`).
- `to_regclass('public.kael_readonly_probe_20261206')` retornou `NULL` depois do teste. Nenhuma tabela de prova foi criada.
- Não foram executados `db push`, `migration up`, `migration repair`, `db reset --remote`, `db pull` ou qualquer escrita remota.
- A recuperação SQL usou o conector Supabase com consultas `SELECT`, como alternativa ao `supabase migration fetch --remote`, que não foi executado.

## Replay local

- Supabase CLI `3.5.0`; Docker `29.1.3`.
- As quatro migrações recuperadas do histórico remoto foram aplicadas em um PostgreSQL local descartável.
- `supabase db reset --version 20261205124019 --no-seed`: exit code `0`.
- `supabase migration list` local mostrou as quatro versões aplicadas.
- `supabase db diff --from migrations --to local --schema public,private --output ...`: exit code `0`, arquivo de diff com `0 bytes`.
- Dump local `public,private`: `11,175 bytes`; SHA-256 `22e47dce34281b6b0d4b3f58b13b86793bf1ec0e65203b5fdbea1ef1d04b398f`.
- A sandbox temporário terminou pelo limite de 45 minutos antes de `supabase stop --no-backup`; o encerramento da sessão Vercel finalizou o ambiente local. Nenhum container permaneceu ligado ao projeto Supabase remoto.

## Limitação de comparação

O `supabase db dump --remote` não foi executado. A variável `SUPABASE_ACCESS_TOKEN` foi armazenada no Vercel como `Secret`, e a Vercel não permite recuperar o valor de um Secret depois de salvo. Por isso não foi possível fazer o dump remoto via CLI nem calcular um hash de dump remoto. Em compensação, foram consultados, em modo somente leitura, os metadados do catálogo remoto: três tabelas no schema `private`, RLS, `FORCE RLS`, funções, triggers, política e permissões. Esses metadados foram comparados com o replay/dump local para os objetos KAEL conhecidos; isso não substitui um dump remoto completo. O teste de transação `BEGIN READ ONLY` foi uma barreira alternativa confirmada; não foi demonstrado `PGOPTIONS` via CLI porque a variável Vercel `Secret` não pode ser lida de volta após o salvamento.

## Divergência adicional encontrada — não corrigida

Os arquivos administrativos atualmente presentes no branch `kael/security-hardening-phase1` não são idênticos ao SQL aplicado no histórico remoto:

| Versão | SHA-256 local | SHA-256 remoto |
|---|---|---|
| `20261201132820` | `63f70f8c4ada361f50f0a73eacc51b65d10407f43a8d9086a3c2b4476128d4f5` | `592be63506ff347aaef4bdb899e1267fcc406a12f4f9f7b06dfe937157a2aba8` |
| `20261201132908` | `4c0a9b526e91587f0bd2af43536bf72191443eeea793fff146edac3224edbc4b` | `9a19360dd1290c02ec5969d1f0585744db643a668b7b26a5d5b0ddf73cbe42fe` |

Diferença de segurança confirmada: no banco remoto, `private.platform_admins` tem RLS habilitado **e FORCE RLS habilitado**. A versão local `20261201132820` atualmente no branch de segurança não contém `FORCE ROW LEVEL SECURITY`. Os arquivos existentes foram deixados intactos, conforme a regra de imutabilidade. Isso deve ser tratado separadamente por uma nova migração corretiva, se aprovado.

Também foi observada uma diferença no catálogo de privilégios: no replay Supabase local, `service_role` aparece com `EXECUTE` em `public.is_platform_admin`; na consulta equivalente ao banco remoto, esse privilégio não apareceu (o grant remoto identificado foi para `authenticated`). Isso pode decorrer dos privilégios padrão criados pelo ambiente local Supabase; deve ser validado como diferença de baseline/default privileges na etapa de segurança. Não foi alterado.

As migrações locais `20261206200000` e `20261206230000` não aparecem no histórico remoto e não foram aplicadas.

## Estado Git e próximo passo

- Branch `kael/reconcile-legal-migrations` criada a partir de `kael-v2-preview` em `b15ed48c5f2532c4eccdabbe30e7d500ac024c6e`.
- Nenhum commit criado antes desta reconciliação.
- Nenhum arquivo do branch `kael-v2-preview` ou `main` foi alterado.
- Este commit adiciona apenas os dois SQLs recuperados e este relatório. Ele não altera as migrações administrativas divergentes, não executa migrações remotas e não modifica o histórico do Supabase.

Commit:

`chore(db): reconcilia migrations legais do histórico remoto (20261205123804, 20261205124019)`
