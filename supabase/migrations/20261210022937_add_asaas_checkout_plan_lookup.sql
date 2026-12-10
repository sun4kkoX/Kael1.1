create or replace function public.get_kael_plan_checkout_details(
  p_plan_key text
)
returns table (
  plan_key text,
  display_name text,
  price_brl_cents integer
)
language sql
security definer
set search_path = ''
as $function$
  select catalog.plan_key, catalog.display_name, catalog.price_brl_cents
  from private.kael_plan_catalog as catalog
  where catalog.plan_key = p_plan_key
    and catalog.is_active;
$function$;

revoke all on function public.get_kael_plan_checkout_details(text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_kael_plan_checkout_details(text)
  to service_role;

create or replace function public.process_kael_asaas_webhook_event(
  p_event_id text,
  p_event_type text,
  p_external_reference uuid default null,
  p_checkout_id text default null,
  p_subscription_id text default null,
  p_subscription_status text default null,
  p_event_created_at timestamptz default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_session private.asaas_checkout_sessions%rowtype;
  v_rows_affected integer;
  v_period_start timestamptz;
  v_period_end timestamptz;
begin
  if p_event_id is null
     or char_length(p_event_id) not between 1 and 255
     or p_event_type is null
     or char_length(p_event_type) not between 1 and 100 then
    raise exception using errcode = '22023',
      message = 'Invalid Asaas webhook event.';
  end if;

  select *
    into v_session
  from private.asaas_checkout_sessions as checkout_session
  where
    (p_external_reference is not null and checkout_session.id = p_external_reference)
    or (p_checkout_id is not null and checkout_session.asaas_checkout_id = p_checkout_id)
    or (p_subscription_id is not null and checkout_session.asaas_subscription_id = p_subscription_id)
  order by checkout_session.created_at desc
  limit 1
  for update;

  if not found then
    if p_event_type = 'CHECKOUT_CREATED' then
      return 'ignored';
    end if;
    raise exception using errcode = 'P0002',
      message = 'KAEL_ASAAS_EVENT_UNMATCHED';
  end if;

  insert into private.asaas_webhook_events (
    event_id, event_type, session_id, event_created_at
  )
  values (p_event_id, p_event_type, v_session.id, p_event_created_at)
  on conflict (event_id) do nothing;

  get diagnostics v_rows_affected = row_count;
  if v_rows_affected = 0 then
    return 'duplicate';
  end if;

  if p_event_created_at is not null
     and v_session.last_event_at is not null
     and p_event_created_at < v_session.last_event_at then
    return 'stale';
  end if;

  update private.asaas_checkout_sessions
  set asaas_subscription_id = coalesce(p_subscription_id, asaas_subscription_id),
      last_event_at = coalesce(p_event_created_at, clock_timestamp()),
      updated_at = clock_timestamp()
  where id = v_session.id;

  if p_event_type in ('CHECKOUT_PAID', 'PAYMENT_RECEIVED') then
    v_period_start := coalesce(p_event_created_at, clock_timestamp());
    v_period_end := v_period_start + interval '32 days';

    update private.asaas_checkout_sessions
    set status = 'active',
        paid_at = v_period_start,
        updated_at = clock_timestamp()
    where id = v_session.id;

    perform public.set_kael_account_plan(
      v_session.account_id,
      v_session.plan_key,
      'active',
      v_period_start,
      v_period_end
    );

    if not exists (
      select 1
      from public.organizations as organization
      where organization.created_by = v_session.account_id
    ) then
      perform public.create_kael_organization_for_account(
        v_session.account_id,
        'Meu espaço KAEL',
        'kael-pessoal-' || pg_catalog.substr(
          pg_catalog.replace(v_session.account_id::text, '-', ''),
          1,
          12
        )
      );
    end if;

    return 'activated';
  end if;

  if p_event_type in (
    'PAYMENT_OVERDUE',
    'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED'
  ) then
    update private.asaas_checkout_sessions
    set status = 'past_due',
        updated_at = clock_timestamp()
    where id = v_session.id;

    if v_session.paid_at is not null then
      perform public.set_kael_account_plan(
        v_session.account_id,
        v_session.plan_key,
        'past_due',
        v_session.paid_at,
        null
      );
    end if;

    return 'past_due';
  end if;

  if p_event_type in (
    'SUBSCRIPTION_INACTIVATED',
    'SUBSCRIPTION_DELETED',
    'PAYMENT_REFUNDED',
    'PAYMENT_PARTIALLY_REFUNDED',
    'PAYMENT_CHARGEBACK_REQUESTED',
    'PAYMENT_RECEIVED_IN_CASH_UNDONE'
  ) or (
    p_event_type = 'SUBSCRIPTION_UPDATED'
    and upper(coalesce(p_subscription_status, '')) in ('INACTIVE', 'INACTIVATED', 'CANCELED', 'DELETED')
  ) then
    update private.asaas_checkout_sessions
    set status = 'canceled',
        updated_at = clock_timestamp()
    where id = v_session.id;

    if not exists (
      select 1
      from private.asaas_checkout_sessions as other_session
      where other_session.account_id = v_session.account_id
        and other_session.id <> v_session.id
        and other_session.status = 'active'
    ) then
      perform public.set_kael_account_plan(
        v_session.account_id,
        v_session.plan_key,
        'canceled',
        coalesce(v_session.paid_at, p_event_created_at, clock_timestamp()),
        null
      );
    end if;

    return 'canceled';
  end if;

  if p_event_type = 'CHECKOUT_CANCELED' then
    update private.asaas_checkout_sessions
    set status = case when status = 'pending' then 'canceled' else status end,
        updated_at = clock_timestamp()
    where id = v_session.id;
    return 'checkout_canceled';
  end if;

  if p_event_type = 'CHECKOUT_EXPIRED' then
    update private.asaas_checkout_sessions
    set status = case when status = 'pending' then 'expired' else status end,
        updated_at = clock_timestamp()
    where id = v_session.id;
    return 'checkout_expired';
  end if;

  return 'recorded';
end;
$function$;

revoke all on function public.process_kael_asaas_webhook_event(
  text, text, uuid, text, text, text, timestamptz
) from public, anon, authenticated, service_role;
grant execute on function public.process_kael_asaas_webhook_event(
  text, text, uuid, text, text, text, timestamptz
) to service_role;
