-- KAEL AI provider circuit-breaker tests. Disposable local database only.
begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(12);

-- The circuit breaker configuration is private and server-only.
select extensions.is(
  has_table_privilege('authenticated', 'private.kael_ai_provider_policy', 'SELECT'),
  false,
  'authenticated cannot read provider retry policy directly'
);
select extensions.is(
  has_table_privilege('service_role', 'private.kael_ai_provider_circuit_state', 'SELECT'),
  false,
  'service_role cannot mutate circuit state through direct table access'
);
select extensions.is(
  has_function_privilege('service_role', 'public.get_kael_ai_provider_circuit(text)', 'EXECUTE'),
  true,
  'trusted server can query provider circuit status'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.get_kael_ai_provider_circuit(text)', 'EXECUTE'),
  false,
  'authenticated users cannot query internal provider health'
);
select extensions.is(
  has_function_privilege('service_role', 'public.record_kael_ai_provider_result(text,boolean)', 'EXECUTE'),
  true,
  'trusted server can record provider health'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.record_kael_ai_provider_result(text,boolean)', 'EXECUTE'),
  false,
  'authenticated users cannot forge provider health results'
);

set local role service_role;

select extensions.is(
  (
    select is_open
    from public.get_kael_ai_provider_circuit('google_gemini')
  ),
  false,
  'Gemini circuit begins closed'
);
select extensions.is(
  (
    select max_attempts::integer
    from public.get_kael_ai_provider_circuit('google_gemini')
  ),
  2,
  'Gemini policy allows at most two attempts total'
);
select extensions.is(
  (
    select cooldown_seconds
    from public.get_kael_ai_provider_circuit('google_gemini')
  ),
  180,
  'Gemini circuit cooldown is three minutes'
);

select public.record_kael_ai_provider_result('google_gemini', false);
select public.record_kael_ai_provider_result('google_gemini', false);
select public.record_kael_ai_provider_result('google_gemini', false);
select public.record_kael_ai_provider_result('google_gemini', false);

select extensions.is(
  (
    select is_open
    from public.get_kael_ai_provider_circuit('google_gemini')
  ),
  false,
  'circuit remains closed below its five-failure threshold'
);

select extensions.is(
  (
    select is_open
    from public.record_kael_ai_provider_result('google_gemini', false)
  ),
  true,
  'fifth consecutive failure opens the Gemini circuit'
);
select extensions.ok(
  (
    select open_until > clock_timestamp()
    from public.get_kael_ai_provider_circuit('google_gemini')
  ),
  'open circuit has a future reopening time'
);

select public.record_kael_ai_provider_result('google_gemini', true);
select extensions.is(
  (
    select is_open
    from public.get_kael_ai_provider_circuit('google_gemini')
  ),
  false,
  'successful provider response resets and closes the circuit'
);
select extensions.is(
  (
    select consecutive_failures
    from public.get_kael_ai_provider_circuit('google_gemini')
  ),
  0,
  'successful response resets the consecutive failure counter'
);

reset role;
select * from extensions.finish();
rollback;
