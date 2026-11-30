-- A signed-in wallet user may insert chat read cursors under their own user_id with any valid
-- thread_id. Without a limit one user can fill the table. This trigger caps the rows per user.
--
-- The function runs as the caller (not SECURITY DEFINER). The existing SELECT policy lets a user
-- read exactly their own rows, so the caller can count them. If new.user_id is another user, the
-- count is zero and the INSERT policy rejects the row after this trigger. service_role bypasses
-- RLS and counts all rows of new.user_id.
create or replace function public.enforce_chat_read_cursor_row_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_row_limit constant integer := 2000;
  v_row_count integer;
begin
  -- One insert at a time per user, so two concurrent inserts cannot both pass at limit - 1.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chainwhisper:chat-read-cursors:' || new.user_id::text, 0)
  );

  select count(*)::integer
  into v_row_count
  from (
    select 1
    from public.chat_read_cursors as cursors
    where cursors.user_id = new.user_id
    limit v_row_limit
  ) as counted;

  if v_row_count < v_row_limit then
    return new;
  end if;

  -- BEFORE INSERT also fires for INSERT ... ON CONFLICT DO UPDATE on an existing row.
  -- An upsert of a row that the user already holds adds no row, so it must pass.
  if exists (
    select 1
    from public.chat_read_cursors as cursors
    where cursors.user_id = new.user_id
      and cursors.wallet_address = new.wallet_address
      and cursors.chain_id = new.chain_id
      and cursors.contract_address = new.contract_address
      and cursors.thread_kind = new.thread_kind
      and cursors.thread_id = new.thread_id
  ) then
    return new;
  end if;

  raise exception using
    errcode = '23514',
    message = 'Chat read-cursor row limit reached.';
end;
$$;

revoke execute on function public.enforce_chat_read_cursor_row_limit() from public, anon, authenticated;

drop trigger if exists enforce_chat_read_cursor_row_limit on public.chat_read_cursors;

create trigger enforce_chat_read_cursor_row_limit
before insert on public.chat_read_cursors
for each row execute function public.enforce_chat_read_cursor_row_limit();

comment on function public.enforce_chat_read_cursor_row_limit() is
  'Rejects a new chat read cursor when the user already holds 2,000 rows. Upserts of existing rows and updates pass.';
