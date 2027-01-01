-- ZENX MESSENGER — Web Push subscriptions and delivery de-duplication.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null check (char_length(p256dh) between 16 and 256),
  auth text not null check (char_length(auth) between 8 and 256),
  user_agent text check (user_agent is null or char_length(user_agent) <= 512),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index push_subscriptions_user_id_idx
  on public.push_subscriptions(user_id);

alter table public.push_subscriptions enable row level security;

create policy "Users can read their own push subscriptions"
  on public.push_subscriptions for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can register their own push subscriptions"
  on public.push_subscriptions for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own push subscriptions"
  on public.push_subscriptions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete their own push subscriptions"
  on public.push_subscriptions for delete to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.push_subscriptions from public, anon;
grant select, insert, update, delete on table public.push_subscriptions to authenticated;
grant all on table public.push_subscriptions to service_role;

create table public.push_notification_deliveries (
  message_id bigint not null references public.messages(id) on delete cascade,
  subscription_id uuid not null references public.push_subscriptions(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (message_id, subscription_id)
);

alter table public.push_notification_deliveries enable row level security;

revoke all on table public.push_notification_deliveries from public, anon, authenticated;
grant all on table public.push_notification_deliveries to service_role;

comment on table public.push_subscriptions is
  'Web Push endpoint and encryption keys owned by one authenticated ZENX account.';

comment on table public.push_notification_deliveries is
  'Server-only idempotency log preventing duplicate Web Push sends per message and subscription.';
