# Backend do Calendário KAEL

## Escopo desta etapa

Esta entrega implementa o backend do calendário sem criar ou alterar componentes de interface. A camada visual poderá ser desenvolvida depois, consumindo as rotas abaixo.

### Dados persistidos

- Eventos por organização: tarefa, prazo, reunião ou lembrete.
- Datas de início e término como timestamps com fuso horário explícito.
- Fuso horário IANA validado no backend e no banco.
- Prioridade, estado, descrição e responsável que precisa pertencer à organização.
- Lembretes individuais do usuário autenticado.
- Caixa persistente de notificações, com estado de leitura.

### Isolamento e permissões

Todas as consultas usam o token Supabase do usuário. O banco aplica RLS e valida a membership ativa da organização. A API não aceita `created_by`, `recipient_user_id` ou identidade administrativa enviados pelo cliente.

Membros ativos podem consultar e criar eventos. O autor pode editar ou excluir seus próprios eventos; owner, admin e manager também podem administrar eventos da organização. Um usuário só consulta seus próprios lembretes e notificações. Os clientes não podem inserir lembretes nem forjar notificações diretamente: a criação passa por RPCs validadas no banco.

### API FastAPI

| Método | Rota | Função |
|---|---|---|
| GET | `/api/calendar/events` | Lista eventos por organização e intervalo |
| POST | `/api/calendar/events` | Cria evento |
| PATCH | `/api/calendar/events/{event_id}` | Atualiza evento |
| DELETE | `/api/calendar/events/{event_id}` | Exclui evento |
| GET | `/api/calendar/reminders` | Lista lembretes do usuário |
| POST | `/api/calendar/reminders` | Cria lembrete para si próprio |
| DELETE | `/api/calendar/reminders/{reminder_id}` | Cancela lembrete pendente |
| GET | `/api/calendar/notifications` | Lista notificações do usuário |
| POST | `/api/calendar/notifications/{notification_id}/read` | Marca notificação como lida |

As rotas exigem `Authorization: Bearer <supabase_access_token>`. A janela de consulta dos eventos é limitada a 93 dias e cada listagem retorna no máximo 500 eventos.

### Agendamento persistente

A migration habilita Supabase Cron e agenda `public.dispatch_due_calendar_reminders(100)` a cada minuto. O processo usa bloqueios de linha com `SKIP LOCKED`, grava uma notificação por lembrete e marca o lembrete como entregue na mesma transação. Reexecutar o job não duplica a notificação. Lembretes de eventos concluídos/cancelados ou de membros removidos são cancelados.

O navegador não participa do agendamento. Assim que a migration estiver aplicada no projeto de destino, o banco materializará as notificações mesmo quando o usuário estiver offline.

## Limite desta etapa

Esta versão grava notificações na caixa persistente da KAEL. Ela não envia ainda notificações push do sistema operacional com o navegador fechado. Para isso, a próxima etapa técnica será registrar subscriptions do navegador/dispositivo, armazená-las com segurança e integrar chaves VAPID e o worker de entrega. A interface futura fará o pedido de permissão e registrará a subscription; nenhuma chave privada será colocada no front-end.

## Segurança e implantação

A migration é aditiva e faz parte desta branch/PR em revisão. Não foi aplicada ao projeto Supabase principal e não houve deploy. Antes de liberar o calendário, a migration e os testes precisam passar no CI e ser revisados. A aplicação no banco remoto será uma etapa separada, autorizada e monitorada.
