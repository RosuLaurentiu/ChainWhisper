begin;

set local lock_timeout = '2s';
set local statement_timeout = '10s';

alter table public.chat_image_uploads
  add column chat_contract_address text,
  add constraint chat_image_uploads_chat_contract_address_check check (
    chat_contract_address ~ '^0x[0-9a-f]{40}$'
    and chat_contract_address <> '0x0000000000000000000000000000000000000000'
  );

comment on column public.chat_image_uploads.chat_contract_address is
  'Contract selected by the upload service. Null preserves the admitting deployment of existing uploads.';

commit;
