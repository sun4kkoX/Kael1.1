-- KAEL calendar backend: tenant-scoped events, durable reminders and notifications.
-- This migration is additive. It does not modify or apply anything to the production database.

create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  title text not null,
  description text,
  event_type text not null default 'task'
    check (event_type in ('task', 'deadline', 'meeting', 'reminder')),
  starts_at timestamptz not null,
  ends_at timestamptz,
  timezone text not null default 'America/Sao_Paulo',
  priority text not null default 'normal'
    check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'scheduled'
    check (status in ('scheduled', 'completed', 'cancelled')),
  assigned_to uuid,
  created_by uuid not null default auth.uid()
    references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint calendar_events_title_valid
    check (title = btrim(title) and char_length(title) between 2 and 160),
  constraint calendar_events_description_valid
    check (description is null or char_length(description) <= 4000),
  constraint calendar_events_timezone_valid
    check (char_length(timezone) between 1 and 64),
  constraint calendar_events_end_after_start
    check (ends_at is null or ends_at >= starts_at),
  constraint calendar_events_org_id_id_unique unique (organization_id, id),
  constraint calendar_events_assignee_belongs_to_org
    foreign key (organization_id, assigned_to)
    references public.organization_memberships (organization_id, user_id)
    on delete set null (assigned_to)
);

create index calendar_events_org_start_idx
  on public.calendar_events (organization_id, starts_at);

create index calendar_events_org_status_start_idx
  on public.calendar_events (organization_id, status, starts_at);

create index calendar_events_assignee_start_idx
  on public.calendar_events (assigned_to, starts_at)
  where assigned_to is not null;

create table public.calendar_reminders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  event_id uuid not null,
  recipient_user_id uuid not null
    references auth.users(id) on delete cascade,
  remind_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'delivered', 'cancelled')),
  created_by uuid not null default auth.uid()
    references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  constraint calendar_reminders_event_fk
    foreign key (organization_id, event_id)
    references public.calendar_events (organization_id, id)
    on delete cascade,
  constraint calendar_reminders_event_recipient_time_unique
    unique (event_id, recipient_user_id, remind_at)
);

create index calendar_reminders_due_idx
  on public.calendar_reminders (remind_at, id)
  where status = 'pending';

create index calendar_reminders_recipient_idx
  on public.calendar_reminders (recipient_user_id, remind_at desc);

create table public.calendar_notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  event_id uuid not null,
  reminder_id uuid not null unique
    references public.calendar_reminders(id) on delete cascade,
  recipient_user_id uuid not null
    references auth.users(id) on delete cascade,
  notification_type text not null default 'calendar_reminder'
    check (notification_type in ('calendar_reminder')),
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint calendar_notifications_event_fk
    foreign key (organization_id, event_id)
    references public.calendar_events (organization_id, id)
    on delete cascade,
  constraint calendar_notifications_title_valid
    check (char_length(title) between 1 and 200),
  constraint calendar_notifications_body_valid
    check (char_length(body) between 1 and 1000)
);

create index calendar_notifications_recipient_created_idx
  on public.calendar_notifications (recipient_user_id, created_at desc);

create index calendar_notifications_unread_idx
  on public.calendar_notifications (recipient_user_id, created_at desc)
  where read_at is null;

create or replace function private.prepare_calendar_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1
    from pg_catalog.pg_timezone_names as timezone_name
    where timezone_name.name = new.timezone
  ) then
    raise exception using errcode = '22023',
      message = 'Calendar event timezone must be a valid IANA timezone.';
  end if;

  if new.assigned_to is not null
     and not exists (
       select 1
       from public.organization_memberships as membership
       where membership.organization_id = new.organization_id
         and membership.user_id = new.assigned_to
         and membership.status = 'active'
     ) then
    raise exception using errcode = '23503',
      message = 'Calendar assignee must be an active member of this organization.';
  end if;

  new.title := btrim(new.title);
  if tg_op = 'UPDATE' then
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$function$;

revoke all on function private.prepare_calendar_event()
  from public, anon, authenticated, service_role;

create trigger calendar_events_prepare
  before insert or update on public.calendar_events
  for each row execute function private.prepare_calendar_event();

create or replace function private.cancel_invalid_calendar_reminders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.status <> 'scheduled' then
    update public.calendar_reminders as reminder
    set status = 'cancelled'
    where reminder.organization_id = new.organization_id
      and reminder.event_id = new.id
      and reminder.status = 'pending';
  else
    update public.calendar_reminders as reminder
    set status = 'cancelled'
    where reminder.organization_id = new.organization_id
      and reminder.event_id = new.id
      and reminder.status = 'pending'
      and reminder.remind_at > new.starts_at;
  end if;
  return null;
end;
$function$;

revoke all on function private.cancel_invalid_calendar_reminders()
  from public, anon, authenticated, service_role;

create trigger calendar_events_cancel_invalid_reminders
  after update of starts_at, status on public.calendar_events
  for each row execute function private.cancel_invalid_calendar_reminders();

alter table public.calendar_events enable row level security;
alter table public.calendar_reminders enable row level security;
alter table public.calendar_notifications enable row level security;

revoke all on table public.calendar_events
  from public, anon, authenticated, service_role;
revoke all on table public.calendar_reminders
  from public, anon, authenticated, service_role;
revoke all on table public.calendar_notifications
  from public, anon, authenticated, service_role;

grant select, delete on table public.calendar_events
  to authenticated;
grant insert (
  organization_id,
  title,
  description,
  event_type,
  starts_at,
  ends_at,
  timezone,
  priority,
  assigned_to
) on table public.calendar_events to authenticated;
grant update (
  title,
  description,
  event_type,
  starts_at,
  ends_at,
  timezone,
  priority,
  status,
  assigned_to
) on table public.calendar_events to authenticated;
grant select on table public.calendar_reminders
  to authenticated;
grant select on table public.calendar_notifications
  to authenticated;
grant update (read_at) on table public.calendar_notifications
  to authenticated;

create policy calendar_events_select_members
  on public.calendar_events
  for select to authenticated
  using (private.has_org_role(organization_id, null));

create policy calendar_events_insert_members
  on public.calendar_events
  for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and private.has_org_role(
      organization_id,
      array['owner', 'admin', 'manager', 'member']::text[]
    )
    and (
      assigned_to is null
      or exists (
        select 1
        from public.organization_memberships as assignee
        where assignee.organization_id = calendar_events.organization_id
          and assignee.user_id = calendar_events.assigned_to
          and assignee.status = 'active'
      )
    )
  );

create policy calendar_events_update_creator_or_manager
  on public.calendar_events
  for update to authenticated
  using (
    private.has_org_role(organization_id, null)
    and (
      created_by = (select auth.uid())
      or private.has_org_role(
        organization_id,
        array['owner', 'admin', 'manager']::text[]
      )
    )
  )
  with check (
    private.has_org_role(organization_id, null)
    and (
      created_by = (select auth.uid())
      or private.has_org_role(
        organization_id,
        array['owner', 'admin', 'manager']::text[]
      )
    )
    and (
      assigned_to is null
      or exists (
        select 1
        from public.organization_memberships as assignee
        where assignee.organization_id = calendar_events.organization_id
          and assignee.user_id = calendar_events.assigned_to
          and assignee.status = 'active'
      )
    )
  );

create policy calendar_events_delete_creator_or_manager
  on public.calendar_events
  for delete to authenticated
  using (
    private.has_org_role(organization_id, null)
    and (
      created_by = (select auth.uid())
      or private.has_org_role(
        organization_id,
        array['owner', 'admin', 'manager']::text[]
      )
    )
  );

create policy calendar_reminders_select_recipient
  on public.calendar_reminders
  for select to authenticated
  using (
    recipient_user_id = (select auth.uid())
    and private.has_org_role(organization_id, null)
  );

create policy calendar_notifications_select_recipient
  on public.calendar_notifications
  for select to authenticated
  using (
    recipient_user_id = (select auth.uid())
    and private.has_org_role(organization_id, null)
  );

create policy calendar_notifications_update_recipient
  on public.calendar_notifications
  for update to authenticated
  using (
    recipient_user_id = (select auth.uid())
    and private.has_org_role(organization_id, null)
  )
  with check (
    recipient_user_id = (select auth.uid())
    and private.has_org_role(organization_id, null)
  );

create or replace function public.create_calendar_reminder(
  p_event_id uuid,
  p_remind_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_event public.calendar_events%rowtype;
  v_reminder_id uuid;
begin
  if v_user_id is null
     or lower(coalesce(auth.jwt() ->> 'is_anonymous', 'false')) = 'true' then
    raise exception using errcode = '42501',
      message = 'Authenticated account required.';
  end if;

  if p_event_id is null
     or p_remind_at is null
     or p_remind_at < clock_timestamp() then
    raise exception using errcode = '22023',
      message = 'Calendar reminder input is invalid.';
  end if;

  select event.*
    into v_event
  from public.calendar_events as event
  where event.id = p_event_id
    and private.has_org_role(
      event.organization_id,
      array['owner', 'admin', 'manager', 'member']::text[]
    )
  for share;

  if not found then
    raise exception using errcode = '42501',
      message = 'Calendar event access denied.';
  end if;

  if v_event.status <> 'scheduled'
     or p_remind_at > v_event.starts_at then
    raise exception using errcode = '22023',
      message = 'Calendar reminder must be before a scheduled event.';
  end if;

  insert into public.calendar_reminders (
    organization_id,
    event_id,
    recipient_user_id,
    remind_at,
    created_by
  )
  values (
    v_event.organization_id,
    v_event.id,
    v_user_id,
    p_remind_at,
    v_user_id
  )
  returning id into v_reminder_id;

  return v_reminder_id;
end;
$function$;

revoke all on function public.create_calendar_reminder(uuid, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.create_calendar_reminder(uuid, timestamptz)
  to authenticated;

create or replace function public.cancel_calendar_reminder(
  p_reminder_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null
     or lower(coalesce(auth.jwt() ->> 'is_anonymous', 'false')) = 'true' then
    raise exception using errcode = '42501',
      message = 'Authenticated account required.';
  end if;

  update public.calendar_reminders as reminder
  set status = 'cancelled'
  where reminder.id = p_reminder_id
    and reminder.recipient_user_id = v_user_id
    and reminder.status = 'pending';

  return found;
end;
$function$;

revoke all on function public.cancel_calendar_reminder(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.cancel_calendar_reminder(uuid)
  to authenticated;

create or replace function public.dispatch_due_calendar_reminders(
  p_limit integer default 100
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_dispatched integer := 0;
begin
  -- A reminder for a cancelled/completed event or a removed member is obsolete.
  update public.calendar_reminders as reminder
  set status = 'cancelled'
  from public.calendar_events as event
  where event.id = reminder.event_id
    and event.organization_id = reminder.organization_id
    and reminder.status = 'pending'
    and (
      event.status <> 'scheduled'
      or not exists (
        select 1
        from public.organization_memberships as membership
        where membership.organization_id = reminder.organization_id
          and membership.user_id = reminder.recipient_user_id
          and membership.status = 'active'
      )
    );

  with due as (
    select reminder.id,
           reminder.organization_id,
           reminder.event_id,
           reminder.recipient_user_id
    from public.calendar_reminders as reminder
    where reminder.status = 'pending'
      and reminder.remind_at <= clock_timestamp()
    order by reminder.remind_at, reminder.id
    limit v_limit
    for update skip locked
  ),
  inserted as (
    insert into public.calendar_notifications (
      organization_id,
      event_id,
      reminder_id,
      recipient_user_id,
      title,
      body
    )
    select
      due.organization_id,
      due.event_id,
      due.id,
      due.recipient_user_id,
      'Lembrete: ' || event.title,
      'Você tem um compromisso ou prazo agendado para ' ||
        to_char(event.starts_at at time zone event.timezone, 'DD/MM/YYYY "às" HH24:MI') || '.'
    from due
    join public.calendar_events as event
      on event.id = due.event_id
     and event.organization_id = due.organization_id
    on conflict (reminder_id) do nothing
    returning reminder_id
  ),
  marked as (
    update public.calendar_reminders as reminder
    set status = 'delivered',
        delivered_at = clock_timestamp()
    from due
    where reminder.id = due.id
    returning reminder.id
  )
  select count(*)::integer
    into v_dispatched
  from marked;

  return v_dispatched;
end;
$function$;

revoke all on function public.dispatch_due_calendar_reminders(integer)
  from public, anon, authenticated, service_role;

-- Supabase Cron runs the durable database dispatcher every minute. The user
-- never needs to keep a browser tab open for reminders to be materialized.
create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule(
  'kael-calendar-reminder-dispatch',
  '* * * * *',
  'select public.dispatch_due_calendar_reminders(100);'
);

comment on table public.calendar_events is
  'Tenant-scoped KAEL calendar events, tasks, deadlines, meetings and reminders.';
comment on table public.calendar_reminders is
  'Durable reminder schedule. Supabase Cron processes due rows independently of the browser session.';
comment on table public.calendar_notifications is
  'Persistent in-app notification inbox. Users can read and mark only their own notifications.';
comment on function public.create_calendar_reminder(uuid, timestamptz) is
  'Creates a reminder only for the authenticated user and only for an accessible scheduled event.';
comment on function public.dispatch_due_calendar_reminders(integer) is
  'Cron-only idempotent reminder dispatcher. Uses row locks with SKIP LOCKED and persists one notification per reminder.';
