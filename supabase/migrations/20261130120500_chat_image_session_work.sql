-- Chat image session issue used the 'confirm' work kind, so session requests and image
-- confirmations took the same hourly budget. A signed session request stays valid for
-- 15 minutes and each replay took budget again.
--
-- This migration gives session issue its own work kind ('session') with its own limits, and
-- records each admitted signed request. A repeat of the same signed request takes no project
-- (global) budget again; it takes only the per-client budget, so replays stay bounded.

-- The work-kind check was created without a name. Drop it by its definition, not by a guessed name.
do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select con.conname
    from pg_catalog.pg_constraint con
    where con.conrelid = 'public.chat_image_work_counters'::regclass
      and con.contype = 'c'
      and pg_catalog.pg_get_constraintdef(con.oid) like '%work_kind%'
  loop
    execute pg_catalog.format(
      'alter table public.chat_image_work_counters drop constraint %I',
      v_constraint.conname
    );
  end loop;
end $$;

alter table public.chat_image_work_counters
  add constraint chat_image_work_counters_work_kind_check
  check (work_kind in ('upload', 'confirm', 'session'));

create table if not exists public.chat_image_session_claims (
  request_hash text primary key
    check (request_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists chat_image_session_claims_expires_at_idx
on public.chat_image_session_claims (expires_at);

alter table public.chat_image_session_claims enable row level security;
revoke all on public.chat_image_session_claims from public, anon, authenticated, service_role;

create or replace function public.claim_chat_image_session_work(
  p_client_hash text,
  p_request_hash text,
  p_expires_at timestamptz
)
returns table (
  allowed boolean,
  reason text,
  retry_after_seconds integer,
  repeated boolean,
  client_cost bigint,
  global_cost bigint
)
language plpgsql
security definer
set search_path = ''
set statement_timeout = '2s'
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_window_start timestamptz := date_trunc('hour', v_now);
  v_client_hash text := lower(coalesce(p_client_hash, ''));
  v_request_hash text := lower(coalesce(p_request_hash, ''));
  v_retry_after_seconds integer;
  v_repeated boolean := false;
  v_client_cost bigint := 0;
  v_global_cost bigint := 0;
  v_client_cost_limit constant bigint := 60;
  v_global_cost_limit constant bigint := 3000;
  -- A recorded request stays known for this long after its expiry. It covers the 30-second
  -- clock tolerance of the session check.
  v_claim_grace constant interval := interval '1 minute';
begin
  if v_client_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid chat image client identity hash.' using errcode = '22023';
  end if;
  if v_request_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid chat image session request hash.' using errcode = '22023';
  end if;
  -- A session lasts at most 15 minutes and may be issued up to 5 minutes in the future, so a
  -- valid expiry is at most 20 minutes away. The bound keeps recorded requests short-lived.
  if p_expires_at is null or p_expires_at > v_now + interval '30 minutes' then
    raise exception 'Invalid chat image session expiry.' using errcode = '22023';
  end if;

  v_retry_after_seconds := greatest(
    1,
    ceil(extract(epoch from (v_window_start + interval '1 hour' - v_now)))::integer
  );

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'chat-image-work:session:' || v_window_start::text,
      0
    )
  );

  select
    coalesce(max(c.cost_units) filter (
      where c.scope_kind = 'client' and c.scope_key = v_client_hash
    ), 0),
    coalesce(max(c.cost_units) filter (
      where c.scope_kind = 'global' and c.scope_key = '*'
    ), 0)
  into
    v_client_cost,
    v_global_cost
  from public.chat_image_work_counters c
  where c.window_start = v_window_start
    and c.work_kind = 'session';

  select exists (
    select 1
    from public.chat_image_session_claims s
    where s.request_hash = v_request_hash
      and s.expires_at > v_now - v_claim_grace
  )
  into v_repeated;

  if not v_repeated and v_global_cost + 1 > v_global_cost_limit then
    return query select false, 'global_limit'::text, v_retry_after_seconds, v_repeated,
      v_client_cost, v_global_cost;
    return;
  end if;
  if v_client_cost + 1 > v_client_cost_limit then
    return query select false, 'client_limit'::text, v_retry_after_seconds, v_repeated,
      v_client_cost, v_global_cost;
    return;
  end if;

  if not v_repeated then
    insert into public.chat_image_work_counters (
      window_start, work_kind, scope_kind, scope_key, cost_units, byte_count, updated_at
    ) values (
      v_window_start, 'session', 'global', '*', 1, 0, v_now
    )
    on conflict (window_start, work_kind, scope_kind, scope_key) do update
    set
      cost_units = public.chat_image_work_counters.cost_units + excluded.cost_units,
      updated_at = excluded.updated_at;

    insert into public.chat_image_session_claims (request_hash, expires_at, created_at)
    values (v_request_hash, p_expires_at, v_now)
    on conflict (request_hash) do update
    set
      expires_at = excluded.expires_at,
      created_at = excluded.created_at;

    v_global_cost := v_global_cost + 1;
  end if;

  insert into public.chat_image_work_counters (
    window_start, work_kind, scope_kind, scope_key, cost_units, byte_count, updated_at
  ) values (
    v_window_start, 'session', 'client', v_client_hash, 1, 0, v_now
  )
  on conflict (window_start, work_kind, scope_kind, scope_key) do update
  set
    cost_units = public.chat_image_work_counters.cost_units + excluded.cost_units,
    updated_at = excluded.updated_at;

  v_client_cost := v_client_cost + 1;

  delete from public.chat_image_session_claims stale
  where stale.ctid in (
    select old.ctid
    from public.chat_image_session_claims old
    where old.expires_at <= v_now - v_claim_grace
    order by old.expires_at
    limit 500
  );

  delete from public.chat_image_work_counters stale
  where stale.ctid in (
    select old.ctid
    from public.chat_image_work_counters old
    where old.work_kind = 'session'
      and old.window_start < v_window_start - interval '48 hours'
    order by old.window_start
    limit 500
  );

  return query select true, 'allowed'::text, v_retry_after_seconds, v_repeated,
    v_client_cost, v_global_cost;
end;
$$;

revoke all on function public.claim_chat_image_session_work(text, text, timestamptz)
from public, anon, authenticated;
grant execute on function public.claim_chat_image_session_work(text, text, timestamptz)
to service_role;

comment on table public.chat_image_session_claims is
  'SHA-256 of each admitted signed chat-image session request, kept until the request expires. Holds no wallet address, signature, or token.';

comment on function public.claim_chat_image_session_work(text, text, timestamptz) is
  'Atomically admits chat-image session issue per client and project hour. A repeat of an admitted signed request takes no project budget again.';
