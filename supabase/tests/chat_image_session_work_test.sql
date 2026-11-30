begin;

select plan(17);

-- Start from empty counters. The transaction is rolled back at the end.
delete from public.chat_image_work_counters;
delete from public.chat_image_session_claims;

set local role service_role;

select results_eq(
  $$
    select allowed, reason, repeated, client_cost, global_cost
    from public.claim_chat_image_session_work(
      repeat('a', 64),
      repeat('1', 64),
      pg_catalog.now() + interval '15 minutes'
    )
  $$,
  $$ values (true, 'allowed'::text, false, 1::bigint, 1::bigint) $$,
  'A new signed session request takes one client unit and one project unit'
);

select results_eq(
  $$
    select allowed, reason, repeated, client_cost, global_cost
    from public.claim_chat_image_session_work(
      repeat('a', 64),
      repeat('1', 64),
      pg_catalog.now() + interval '15 minutes'
    )
  $$,
  $$ values (true, 'allowed'::text, true, 2::bigint, 1::bigint) $$,
  'A repeat of the same signed request takes no project budget again'
);

select results_eq(
  $$
    select allowed, reason, repeated, client_cost, global_cost
    from public.claim_chat_image_session_work(
      repeat('b', 64),
      repeat('1', 64),
      pg_catalog.now() + interval '15 minutes'
    )
  $$,
  $$ values (true, 'allowed'::text, true, 1::bigint, 1::bigint) $$,
  'A repeat from another client address also takes no project budget'
);

select results_eq(
  $$
    select allowed, reason, repeated, client_cost, global_cost
    from public.claim_chat_image_session_work(
      repeat('a', 64),
      repeat('2', 64),
      pg_catalog.now() + interval '15 minutes'
    )
  $$,
  $$ values (true, 'allowed'::text, false, 3::bigint, 2::bigint) $$,
  'A different signed request takes project budget'
);

select results_eq(
  $$
    select allowed, reason, client_cost, global_cost
    from public.claim_chat_image_work('confirm', repeat('a', 64), null, 1, 0)
  $$,
  $$ values (true, 'allowed'::text, 1::bigint, 1::bigint) $$,
  'Image confirmation has its own counters and does not see session work'
);

select results_eq(
  $$
    select allowed, reason, repeated, client_cost, global_cost
    from public.claim_chat_image_session_work(
      repeat('a', 64),
      repeat('3', 64),
      pg_catalog.now() + interval '15 minutes'
    )
  $$,
  $$ values (true, 'allowed'::text, false, 4::bigint, 3::bigint) $$,
  'Session work does not see image confirmation work'
);

select throws_ok(
  $$ select * from public.claim_chat_image_work('session', repeat('a', 64), null, 1, 0) $$,
  '22023',
  'Unsupported chat image work kind.',
  'The upload and confirmation claim function does not accept the session kind'
);

select results_eq(
  $$
    select
      count(*) filter (where claim.allowed)::bigint,
      count(*) filter (where not claim.allowed and claim.reason = 'client_limit')::bigint
    from generate_series(1, 61) as series,
      lateral public.claim_chat_image_session_work(
        repeat('c', 64),
        md5(series::text) || md5('session-' || series::text),
        pg_catalog.now() + interval '15 minutes'
      ) as claim
  $$,
  $$ values (60::bigint, 1::bigint) $$,
  'One client gets 60 session requests in one hour; request 61 is rejected'
);

select results_eq(
  $$
    select allowed, reason, repeated, client_cost
    from public.claim_chat_image_session_work(
      repeat('c', 64),
      md5('1') || md5('session-1'),
      pg_catalog.now() + interval '15 minutes'
    )
  $$,
  $$ values (false, 'client_limit'::text, true, 60::bigint) $$,
  'A client at its limit cannot replay an admitted request without bound'
);

select results_eq(
  $$
    select allowed, repeated
    from public.claim_chat_image_session_work(
      repeat('d', 64),
      repeat('4', 64),
      pg_catalog.now() - interval '5 minutes'
    )
  $$,
  $$ values (true, false) $$,
  'A request whose expiry has passed is admitted as new work'
);

select results_eq(
  $$
    select allowed, repeated
    from public.claim_chat_image_session_work(
      repeat('d', 64),
      repeat('4', 64),
      pg_catalog.now() - interval '5 minutes'
    )
  $$,
  $$ values (true, false) $$,
  'A recorded request is not treated as a repeat after its expiry'
);

select throws_ok(
  $$
    select * from public.claim_chat_image_session_work(
      repeat('a', 64),
      'not-a-hash',
      pg_catalog.now() + interval '15 minutes'
    )
  $$,
  '22023',
  'Invalid chat image session request hash.',
  'The claim rejects a malformed request hash'
);

select throws_ok(
  $$
    select * from public.claim_chat_image_session_work(
      repeat('a', 64),
      repeat('5', 64),
      pg_catalog.now() + interval '2 hours'
    )
  $$,
  '22023',
  'Invalid chat image session expiry.',
  'The claim rejects an expiry beyond the session lifetime'
);

reset role;

select results_eq(
  $$
    select r.rolname::text collate "C"
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    cross join pg_roles r
    where n.nspname = 'public'
      and p.proname = 'claim_chat_image_session_work'
      and r.rolname in ('anon', 'authenticated', 'service_role')
      and has_function_privilege(r.oid, p.oid, 'EXECUTE')
    order by r.rolname
  $$,
  $$ values ('service_role'::text collate "C") $$,
  'Only the service role can execute the session work claim'
);

select results_eq(
  $$
    select
      p.prosecdef,
      'search_path=""' = any(coalesce(p.proconfig, array[]::text[])),
      'statement_timeout=2s' = any(coalesce(p.proconfig, array[]::text[]))
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'claim_chat_image_session_work'
  $$,
  $$ values (true, true, true) $$,
  'The session work claim is SECURITY DEFINER with an empty search path and a bounded statement timeout'
);

select results_eq(
  $$
    select c.relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'chat_image_session_claims'
  $$,
  $$ values (true) $$,
  'The session claim table enables RLS'
);

select results_eq(
  $$
    select count(*)::bigint
    from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name = 'chat_image_session_claims'
      and grantee in ('anon', 'authenticated', 'service_role')
  $$,
  $$ values (0::bigint) $$,
  'No API role has direct access to the session claim table'
);

select * from finish();
rollback;
