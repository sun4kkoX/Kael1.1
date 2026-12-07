# KAEL — medição de operações de IA

**Estado:** migrations, ledger, funções de reserva/finalização e disjuntor persistente estão nesta branch de desenvolvimento. A integração com o endpoint FastAPI e a aprovação da CI ainda são etapas separadas. Nada desta branch foi aplicado ao Supabase remoto.

## Identidade e isolamento

- A conta pagante é derivada de `organizations.created_by`; o cliente não envia `account_id`.
- O ator é o usuário cuja sessão foi verificada pelo backend e que possui membership ativa na organização.
- A reserva armazena organização, ator, conta, ciclo da assinatura, operação e fingerprint SHA-256.
- O corpo da solicitação não é copiado para o ledger. O fingerprint permite detectar reutilização de `request_id` com conteúdo diferente sem duplicar os dados comerciais no ledger.
- As tabelas ficam no schema privado, com RLS e sem grants diretos. As funções RPC de gestão de uso são executáveis somente pelo servidor confiável.

## Ciclo e contagem

A reserva usa `period_starts_at` e `period_ends_at` da assinatura, já ancorados à data de compra/renovação. O bloqueio da linha de entitlement serializa reservas entre organizações pagas pela mesma conta.

Os estados que contam no limite são:

- `reserved`: conta imediatamente, antes da chamada ao provedor.
- `committed`: continua contando após uma resposta válida.
- `refunded`: deixa de contar e conserva o motivo de auditoria.

O limite é registrado como snapshot no evento, junto com o período exato usado para a decisão.

## Idempotência e tentativas

Cada operação lógica usa um UUID `request_id` único por conta. O cliente deve gerar esse UUID uma vez e reutilizá-lo em repetições de transporte da mesma solicitação. O banco também guarda o fingerprint SHA-256: reutilizar o mesmo ID com outra organização, ator, operação ou conteúdo é rejeitado.

Uma repetição com o mesmo ID retorna o evento existente e **não cria nova reserva nem inicia outra chamada ao provedor**. Nesta etapa, a resposta gerada não é guardada no ledger; o endpoint deve informar que o pedido já existe, em vez de executar novamente. A recuperação do resultado anterior depende da futura persistência da versão/documento.

Quando o backend confirma um estorno por falha de provedor ou saída inválida, a interface descarta o ID daquela operação encerrada. Uma tentativa manual posterior recebe um novo ID e uma nova reserva; como o primeiro evento foi estornado, ele não consumiu quota. Quando o resultado anterior pode ter sido confirmado, o mesmo ID é mantido e a repetição não chama o provedor novamente.

Cada reserva permite no máximo **duas tentativas totais** ao provedor (a original e uma repetição). Cada tentativa registra provedor, modelo, resultado, motivo e HTTP status quando disponível. A reserva única cobre ambas as tentativas.

## Retentativas e disjuntor

A política inicial configurada para `google_gemini` é explícita e ajustável na tabela privada de política:

- 2 tentativas totais por reserva;
- 5 falhas consecutivas abrem o disjuntor;
- o disjuntor permanece aberto por 180 segundos;
- uma resposta bem-sucedida zera a sequência de falhas.

O SDK Gemini será configurado para não fazer retentativas internas; o backend controla e registra as tentativas. Erros transitórios podem consumir a segunda tentativa com espera exponencial e jitter. Erros de entrada/saída inválida não devem gerar novas chamadas.

**Fallback ainda não está ativado.** Hoje só existe configuração confirmada para Gemini neste backend. Outro provedor só poderá ser adicionado ao roteador depois de definir modelo, credencial, limites e testes desse provedor; a integração atual não será redirecionada implicitamente.

## Reservas órfãs

Cada reserva expira após 5 minutos. Supabase Cron executa a limpeza a cada minuto, em lotes limitados e com `FOR UPDATE SKIP LOCKED`. Reservas vencidas são estornadas com `reservation_expired`, sem depender do navegador ou do servidor que iniciou a operação.

## Motivos de auditoria

O ledger reconhece motivos controlados, incluindo `provider_error`, `provider_timeout`, `provider_rate_limited`, `provider_circuit_open`, `invalid_output`, `grounding_rejected`, `request_cancelled`, `internal_error` e `reservation_expired`.

Uma resposta válida `needs_clarification` continua sendo uma resposta do planejador e consome uma operação; uma saída que falha na validação de grounding é estornada. Essa distinção evita classificar uma pergunta válida de esclarecimento como falha de provedor.

## Fora do escopo desta etapa

- Checkout, gateway e webhook de pagamento.
- Persistência da resposta completa para replay do resultado idempotente.
- Um segundo provedor de IA: não há credenciais nem modelo alternativo confirmados.
- Aplicação das migrations no Supabase remoto.
