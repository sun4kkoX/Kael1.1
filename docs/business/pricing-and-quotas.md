# KAEL — planos e limites comerciais iniciais

**Estado:** proposta inicial aprovada para implementação no catálogo. Os valores não estão conectados a checkout ou gateway de pagamento.

| Plano | Mensalidade | Organizações | Usuários por organização | Operações de IA por ciclo |
|---|---:|---:|---:|---:|
| Essencial | R$ 97 | 1 | **1, incluindo o proprietário** | 50 |
| Profissional | R$ 247 | 1 | 5, incluindo o proprietário | 200 |
| Empresarial | R$ 597 | 3 | 15, incluindo o proprietário | 600 |

## O que conta como usuário

O limite inclui o proprietário da organização. Convites pendentes reservam uma vaga; usuários suspensos também continuam ocupando uma vaga até serem removidos. A regra impede que convites paralelos ultrapassem o limite do plano.

Assim, no Essencial, o proprietário ocupa a única vaga e não pode convidar outro usuário. No Profissional, são cinco pessoas no total, incluindo o proprietário. No Empresarial, são quinze pessoas por organização.

## O que conta como organização

O limite é por conta pagante e considera organizações cuja criação foi feita por essa conta. A criação é feita por endpoint de servidor autenticado e função transacional no banco. O identificador da conta vem da sessão validada pelo Supabase, nunca do payload enviado pelo navegador.

## Ciclo de cobrança e renovação da quota

A janela do plano é ancorada na data e hora de início da assinatura, não no primeiro e último dia do mês civil. Por exemplo, uma assinatura iniciada em **4 de dezembro às 12:00 (horário de Brasília)** tem período até **4 de janeiro às 12:00**, quando começa o próximo ciclo após a renovação.

O banco exige que todo entitlement ativo ou em trial tenha início e fim de período explícitos, e preserva os dois limites em `period_starts_at` e `period_ends_at`. A integração de pagamento deverá enviar os limites reais do ciclo confirmados pelo provedor; o backend não deve adivinhar datas de renovação nem deslocar a data-âncora.

## Operações de IA

Os números 50, 200 e 600 estão gravados como limites de catálogo, mas ainda não são consumidos pelo backend. Antes de apresentar esses números como limite operacional aos clientes, a KAEL precisa registrar cada operação e debitar o uso de forma atômica dentro do período de assinatura registrado.

## Pagamento e provisionamento

A KAEL ainda não possui gateway de pagamento ligado ao catálogo. Nenhuma conta recebe plano automaticamente no cadastro. Um entitlement só pode ser criado ou alterado pela função de banco acessível ao servidor. A integração futura deverá confirmar o pagamento por webhook assinado antes de provisionar ou alterar o plano.
