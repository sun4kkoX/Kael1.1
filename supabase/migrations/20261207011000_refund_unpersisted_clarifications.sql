-- A generated clarification is not a saved document and must not consume quota.
alter table private.kael_ai_usage_events
  drop constraint if exists kael_ai_usage_events_refund_reason_check;

alter table private.kael_ai_usage_events
  add constraint kael_ai_usage_events_refund_reason_check
  check (
    refund_reason is null or refund_reason in (
      'provider_error',
      'provider_timeout',
      'provider_rate_limited',
      'provider_circuit_open',
      'invalid_output',
      'grounding_rejected',
      'request_cancelled',
      'internal_error',
      'reservation_expired',
      'needs_clarification'
    )
  );

create or replace function public.refund_kael_ai_usage(
  p_event_id uuid,
  p_actor_user_id uuid,
  p_reason text
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event private.kael_ai_usage_events%rowtype;
begin
  if p_event_id is null
     or p_actor_user_id is null
     or p_reason is null
     or p_reason not in (
       'provider_error',
       'provider_timeout',
       'provider_rate_limited',
       'provider_circuit_open',
       'invalid_output',
       'grounding_rejected',
       'request_cancelled',
       'internal_error',
       'reservation_expired',
       'needs_clarification'
     ) then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_REFUND_INPUT_INVALID';
  end if;

  select usage_event.*
    into v_event
  from private.kael_ai_usage_events as usage_event
  where usage_event.id = p_event_id
    and usage_event.actor_user_id = p_actor_user_id
  for update;

  if not found then
    raise exception using errcode = 'P0002',
      message = 'KAEL_AI_USAGE_EVENT_NOT_FOUND';
  end if;

  if v_event.status = 'refunded' then
    return 'refunded';
  end if;

  if v_event.status = 'committed' then
    raise exception using errcode = 'P0001',
      message = 'KAEL_AI_COMMITTED_USAGE_CANNOT_BE_REFUNDED';
  end if;

  update private.kael_ai_usage_events
  set status = 'refunded',
      refund_reason = p_reason,
      finalized_at = clock_timestamp()
  where id = p_event_id;

  return 'refunded';
end;
$function$;
