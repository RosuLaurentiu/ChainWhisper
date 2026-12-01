begin;

select plan(14);

insert into auth.users (id)
values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222');

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set local role authenticated;

select lives_ok(
  $$
    insert into public.chat_read_cursors (
      wallet_address,
      chain_id,
      contract_address,
      thread_kind,
      thread_id
    )
    select
      '0x1111111111111111111111111111111111111111',
      '7082400',
      '0x3333333333333333333333333333333333333333',
      'group-v2',
      series::text
    from generate_series(1, 2000) as series
  $$,
  'Alice can hold 2,000 cursor rows'
);

select results_eq(
  $$ select count(*)::bigint from public.chat_read_cursors $$,
  $$ values (2000::bigint) $$,
  'Alice holds exactly the row limit'
);

select throws_ok(
  $$
    insert into public.chat_read_cursors (
      wallet_address,
      chain_id,
      contract_address,
      thread_kind,
      thread_id
    ) values (
      '0x1111111111111111111111111111111111111111',
      '7082400',
      '0x3333333333333333333333333333333333333333',
      'group-v2',
      '2001'
    )
  $$,
  '23514',
  'Chat read-cursor row limit reached.',
  'Alice cannot insert row 2,001'
);

select throws_ok(
  $$
    insert into public.chat_read_cursors (
      wallet_address,
      chain_id,
      contract_address,
      thread_kind,
      thread_id
    ) values (
      '0x2222222222222222222222222222222222222222',
      '7082400',
      '0x3333333333333333333333333333333333333333',
      'direct-v2',
      '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    )
  $$,
  '23514',
  'Chat read-cursor row limit reached.',
  'The limit counts all rows of the user, not the rows of one wallet or thread kind'
);

select lives_ok(
  $$
    insert into public.chat_read_cursors (
      wallet_address,
      chain_id,
      contract_address,
      thread_kind,
      thread_id,
      last_read_message_id,
      last_read_block_number,
      last_read_block_hash
    ) values (
      '0x1111111111111111111111111111111111111111',
      '7082400',
      '0x3333333333333333333333333333333333333333',
      'group-v2',
      '1',
      '5',
      '100',
      '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    )
    on conflict (user_id, wallet_address, chain_id, contract_address, thread_kind, thread_id)
    do update set
      last_read_message_id = excluded.last_read_message_id,
      last_read_block_number = excluded.last_read_block_number,
      last_read_block_hash = excluded.last_read_block_hash
  $$,
  'At the limit Alice can still upsert a row that she already holds'
);

select lives_ok(
  $$
    update public.chat_read_cursors
    set last_read_message_id = '6',
        last_read_block_number = '101',
        last_read_block_hash = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    where thread_id = '2'
  $$,
  'At the limit Alice can still update a row'
);

select results_eq(
  $$
    select
      (select count(*)::bigint from public.chat_read_cursors),
      (select last_read_message_id from public.chat_read_cursors where thread_id = '1'),
      (select last_read_message_id from public.chat_read_cursors where thread_id = '2')
  $$,
  $$ values (2000::bigint, '5'::text, '6'::text) $$,
  'The upsert and the update changed existing rows and added none'
);

reset role;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
set local role authenticated;

select lives_ok(
  $$
    insert into public.chat_read_cursors (
      wallet_address,
      chain_id,
      contract_address,
      thread_kind,
      thread_id
    ) values (
      '0x2222222222222222222222222222222222222222',
      '7082400',
      '0x3333333333333333333333333333333333333333',
      'group-v2',
      '1'
    )
  $$,
  'The limit is per user: Bob can insert while Alice is at her limit'
);

select throws_ok(
  $$
    insert into public.chat_read_cursors (
      user_id,
      wallet_address,
      chain_id,
      contract_address,
      thread_kind,
      thread_id
    ) values (
      '11111111-1111-4111-8111-111111111111',
      '0x1111111111111111111111111111111111111111',
      '7082400',
      '0x3333333333333333333333333333333333333333',
      'group-v2',
      '3000'
    )
  $$,
  '42501',
  'new row violates row-level security policy for table "chat_read_cursors"',
  'The limit trigger does not let Bob create a cursor owned by Alice'
);

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set local role authenticated;

select lives_ok(
  $$ delete from public.chat_read_cursors where thread_id = '2000' $$,
  'Alice can delete a row at the limit'
);

select lives_ok(
  $$
    insert into public.chat_read_cursors (
      wallet_address,
      chain_id,
      contract_address,
      thread_kind,
      thread_id
    ) values (
      '0x1111111111111111111111111111111111111111',
      '7082400',
      '0x3333333333333333333333333333333333333333',
      'group-v2',
      '2001'
    )
  $$,
  'After a delete Alice can insert one new row'
);

select throws_ok(
  $$
    insert into public.chat_read_cursors (
      wallet_address,
      chain_id,
      contract_address,
      thread_kind,
      thread_id
    ) values (
      '0x1111111111111111111111111111111111111111',
      '7082400',
      '0x3333333333333333333333333333333333333333',
      'group-v2',
      '2002'
    )
  $$,
  '23514',
  'Chat read-cursor row limit reached.',
  'Alice is at the limit again after the replacement insert'
);

reset role;

select results_eq(
  $$
    select p.prosecdef, 'search_path=""' = any(coalesce(p.proconfig, array[]::text[]))
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'enforce_chat_read_cursor_row_limit'
  $$,
  $$ values (false, true) $$,
  'The limit trigger function runs as the caller and pins an empty search path'
);

select results_eq(
  $$
    select count(*)::bigint
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    cross join pg_roles r
    where n.nspname = 'public'
      and r.rolname in ('anon', 'authenticated')
      and p.proname = 'enforce_chat_read_cursor_row_limit'
      and has_function_privilege(r.oid, p.oid, 'EXECUTE')
  $$,
  $$ values (0::bigint) $$,
  'Anonymous and authenticated callers cannot execute the limit trigger function directly'
);

select * from finish();
rollback;
