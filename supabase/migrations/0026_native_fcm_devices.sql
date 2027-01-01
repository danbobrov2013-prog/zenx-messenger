-- ZENX 2.1 — Native FCM device registry and delivery idempotency.

create table public.device_push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token text not null unique check (char_length(token) between 64 and 4096),
  platform text not null default 'android' check (platform in ('android')),
  device_name text not null default 'Android device' check (char_length(device_name) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index device_push_tokens_user_id_idx on public.device_push_tokens(user_id);
alter table public.device_push_tokens enable row level security;

create policy "Users can view their own push devices"
  on public.device_push_tokens for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can register their own push devices"
  on public.device_push_tokens for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own push devices"
  on public.device_push_tokens for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can remove their own push devices"
  on public.device_push_tokens for delete to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.device_push_tokens from public, anon;
grant select, insert, update, delete on table public.device_push_tokens to authenticated;
grant all on table public.device_push_tokens to service_role;

create table public.push_device_deliveries (
  message_id bigint not null references public.messages(id) on delete cascade,
  device_token_id uuid not null references public.device_push_tokens(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (message_id, device_token_id)
);

alter table public.push_device_deliveries enable row level security;
revoke all on table public.push_device_deliveries from public, anon, authenticated;
grant all on table public.push_device_deliveries to service_role;

comment on table public.device_push_tokens is
  'Native Android Firebase Cloud Messaging registration tokens, owned by one ZENX account.';
comment on table public.push_device_deliveries is
  'Server-only idempotency journal for FCM deliveries.';
