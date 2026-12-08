-- KAEL password-attempt lockout with atomic in-flight reservations.
-- Store only a keyed HMAC of the normalized email; never store the email or password.
-- Apply only after configuring the server-side login route and secret environment variables.

-- Ensure a fresh Supabase project has the private schema before creating its tables.
create schema if not exists private;
-- Do not change schema-wide grants here: other private authorization objects may depend on them.

create table if not exists private.kael_login_attempts (
  identifier_hash text primary key
    check (identifier_hash ~ '^[0-9a-f]{64}$'),
  failed_attempts smallint not null default 0
    check (failed_attempts between 0 and 10),
  window_started_at timestamptz not null default clock_timestamp(),
  locked_until timestamptz,
  updated_at timestamptz not null default clock_timestamp()
);

create index if not exists kael_login_attempts_updated_at_idx
  on private.kael_login_attempts (updated_at);

create table if not exists private.kael_login_attempt_reservations (
  reservation_id uuid primary key default gen_random_uuid(),
  identifier_hash text not null
    references private.kael_login_attempts(identifier_hash)
    on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);

create index if not exists kael_login_reservations_identifier_idx
  on private.kael_login_attempt_reservations (identifier_hash, created_at);

create index if not exists kael_login_reservations_created_at_idx
  on private.kael_login_attempt_reservations (created_at);

create table if not exists private.kael_login_cleanup_state (
  singleton boolean primary key default true check (singleton),
  last_cleanup_at timestamptz not null default '-infinity'
);

insert into private.kael_login_cleanup_state (singleton, last_cleanup_at)
values (true, '-infinity')
on conflict (singleton) do nothing;

alter table private.kael_login_attempts enable row level security;
alter table private.kael_login_attempt_reservations enable row level security;
alter table private.kael_login_cleanup_state enable row level security;

revoke all on table private.kael_login_attempts
  from public, anon, authenticated, service_role;
revoke all on table private.kael_login_attempt_reservations
  from public, anon, authenticated, service_role;
revoke all on table private.kael_login_cleanup_state
  from public, anon, authenticated, service_role;

comment on table private.kael_login_attempts is
  'Temporary login failure counters keyed by a server-side HMAC; contains no raw email or password.';
comment on table private.kael_login_attempt_reservations is
  'Short-lived in-flight login reservations used to serialize attempts and prevent parallel brute-force bypasses.';
comment on table private.kael_login_cleanup_state is
  'Private scheduler state for opportunistic global cleanup of expired login attempt records.';

create or replace function public.kael_reserve_login_attempt(
  p_identifier_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_failed_attempts smallint;
  v_window_started_at timestamptz;
  v_locked_until timestamptz;
  v_active_attempts integer;
  v_now timestamptz := clock_timestamp();
  v_reservation_id uuid;
  v_retry_after integer;
begin
  if p_identifier_hash is null
     or p_identifier_hash !~ '^[0-9a-f]{64}$' then
    raise exception using
      errcode = '22023',
      message = 'Invalid login lock identifier.';
  end if;

  -- Serialize all reservations/completions for this account identifier.
  perform pg_advisory_xact_lock(hashtextextended(p_identifier_hash, 0));

  -- Run global cleanup at most once every 15 minutes. The transaction-scoped
  -- try-lock keeps concurrent login requests from queueing behind maintenance.
  if pg_try_advisory_xact_lock(902107, 1) then
    update private.kael_login_cleanup_state
    set last_cleanup_at = v_now
    where singleton = true
      and last_cleanup_at <= v_now - interval '15 minutes';

    if found then
      delete from private.kael_login_attempt_reservations
      where created_at < v_now - interval '5 minutes';

      delete from private.kael_login_attempts as attempts
      where attempts.updated_at < v_now - interval '24 hours'
        and (
          attempts.locked_until is null
          or attempts.locked_until <= v_now
        )
        and not exists (
          select 1
          from private.kael_login_attempt_reservations as reservations
          where reservations.identifier_hash = attempts.identifier_hash
        );
    end if;
  end if;

  insert into private.kael_login_attempts (
    identifier_hash,
    failed_attempts,
    window_started_at,
    updated_at
  )
  values (p_identifier_hash, 0, v_now, v_now)
  on conflict (identifier_hash) do nothing;

  select a.failed_attempts, a.window_started_at, a.locked_until
    into v_failed_attempts, v_window_started_at, v_locked_until
  from private.kael_login_attempts as a
  where a.identifier_hash = p_identifier_hash
  for update;

  if v_locked_until is not null and v_locked_until > v_now then
    v_retry_after := greatest(
      1,
      ceil(extract(epoch from (v_locked_until - v_now)))::integer
    );

    return jsonb_build_object(
      'allowed', false,
      'locked', true,
      'busy', false,
      'attempts_remaining', 0,
      'retry_after_seconds', v_retry_after
    );
  end if;

  if v_window_started_at <= v_now - interval '1 hour'
     or (v_locked_until is not null and v_locked_until <= v_now) then
    v_failed_attempts := 0;
    v_window_started_at := v_now;
    v_locked_until := null;

    update private.kael_login_attempts
    set failed_attempts = 0,
        window_started_at = v_now,
        locked_until = null,
        updated_at = v_now
    where identifier_hash = p_identifier_hash;
  end if;

  -- Recover reservations left behind by a crashed or disconnected request.
  delete from private.kael_login_attempt_reservations
  where identifier_hash = p_identifier_hash
    and created_at < v_now - interval '5 minutes';

  select count(*)::integer
    into v_active_attempts
  from private.kael_login_attempt_reservations
  where identifier_hash = p_identifier_hash;

  -- Never allow more than ten failed-or-in-flight password attempts at once.
  -- In-flight attempts are only counted as failures after Auth confirms failure.
  if v_failed_attempts + v_active_attempts >= 10 then
    return jsonb_build_object(
      'allowed', false,
      'locked', false,
      'busy', true,
      'attempts_remaining', greatest(0, 10 - v_failed_attempts - v_active_attempts),
      'retry_after_seconds', 5
    );
  end if;

  insert into private.kael_login_attempt_reservations (
    identifier_hash,
    created_at
  )
  values (p_identifier_hash, v_now)
  returning reservation_id into v_reservation_id;

  update private.kael_login_attempts
  set updated_at = v_now
  where identifier_hash = p_identifier_hash;

  return jsonb_build_object(
    'allowed', true,
    'locked', false,
    'busy', false,
    'reservation_id', v_reservation_id,
    'attempts_remaining', greatest(0, 9 - v_failed_attempts - v_active_attempts),
    'retry_after_seconds', 0
  );
end;
$function$;

create or replace function public.kael_complete_login_attempt(
  p_identifier_hash text,
  p_reservation_id uuid,
  p_outcome text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_failed_attempts smallint;
  v_window_started_at timestamptz;
  v_locked_until timestamptz;
  v_now timestamptz := clock_timestamp();
  v_deleted_id uuid;
  v_retry_after integer;
begin
  if p_identifier_hash is null
     or p_identifier_hash !~ '^[0-9a-f]{64}$'
     or p_reservation_id is null
     or p_outcome is null
     or p_outcome not in ('failed', 'success', 'neutral') then
    raise exception using
      errcode = '22023',
      message = 'Invalid login completion input.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_identifier_hash, 0));

  delete from private.kael_login_attempt_reservations
  where reservation_id = p_reservation_id
    and identifier_hash = p_identifier_hash
  returning reservation_id into v_deleted_id;

  if v_deleted_id is null then
    return jsonb_build_object(
      'completed', false,
      'locked', false,
      'retry_after_seconds', 0
    );
  end if;

  if p_outcome = 'neutral' then
    update private.kael_login_attempts
    set updated_at = v_now
    where identifier_hash = p_identifier_hash;

    return jsonb_build_object(
      'completed', true,
      'locked', false,
      'retry_after_seconds', 0
    );
  end if;

  select a.failed_attempts, a.window_started_at, a.locked_until
    into v_failed_attempts, v_window_started_at, v_locked_until
  from private.kael_login_attempts as a
  where a.identifier_hash = p_identifier_hash
  for update;

  if not found then
    return jsonb_build_object(
      'completed', true,
      'locked', false,
      'retry_after_seconds', 0
    );
  end if;

  if p_outcome = 'success' then
    -- A valid password resets failures while leaving other active reservations intact.
    update private.kael_login_attempts
    set failed_attempts = 0,
        window_started_at = v_now,
        locked_until = null,
        updated_at = v_now
    where identifier_hash = p_identifier_hash;

    return jsonb_build_object(
      'completed', true,
      'locked', false,
      'retry_after_seconds', 0
    );
  end if;

  if v_locked_until is not null and v_locked_until > v_now then
    v_retry_after := greatest(
      1,
      ceil(extract(epoch from (v_locked_until - v_now)))::integer
    );

    return jsonb_build_object(
      'completed', true,
      'locked', true,
      'retry_after_seconds', v_retry_after
    );
  end if;

  if v_window_started_at <= v_now - interval '1 hour'
     or (v_locked_until is not null and v_locked_until <= v_now) then
    v_failed_attempts := 1;
    v_window_started_at := v_now;
  else
    v_failed_attempts := least(v_failed_attempts + 1, 10);
  end if;

  if v_failed_attempts >= 10 then
    v_locked_until := v_now + interval '1 hour';
  else
    v_locked_until := null;
  end if;

  update private.kael_login_attempts
  set failed_attempts = v_failed_attempts,
      window_started_at = v_window_started_at,
      locked_until = v_locked_until,
      updated_at = v_now
  where identifier_hash = p_identifier_hash;

  if v_locked_until is not null and v_locked_until > v_now then
    v_retry_after := greatest(
      1,
      ceil(extract(epoch from (v_locked_until - v_now)))::integer
    );

    return jsonb_build_object(
      'completed', true,
      'locked', true,
      'retry_after_seconds', v_retry_after
    );
  end if;

  return jsonb_build_object(
    'completed', true,
    'locked', false,
    'retry_after_seconds', 0
  );
end;
$function$;

revoke all on function public.kael_reserve_login_attempt(text)
  from public, anon, authenticated, service_role;
revoke all on function public.kael_complete_login_attempt(text, uuid, text)
  from public, anon, authenticated, service_role;

grant execute on function public.kael_reserve_login_attempt(text) to service_role;
grant execute on function public.kael_complete_login_attempt(text, uuid, text) to service_role;

comment on function public.kael_reserve_login_attempt(text) is
  'Atomically reserves an in-flight password attempt and prevents parallel brute-force bypasses; service_role only.';
comment on function public.kael_complete_login_attempt(text, uuid, text) is
  'Completes a password attempt as failed, success, or neutral and locks after ten confirmed failures; service_role only.';
