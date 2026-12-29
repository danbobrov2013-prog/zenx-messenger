-- ZENX MESSENGER media storage and private call signaling
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-media', 'chat-media', false, 52428800,
  array[
    'image/jpeg','image/png','image/webp','image/gif',
    'video/mp4','video/webm','audio/webm','audio/ogg','audio/mp4','audio/mpeg',
    'application/pdf','text/plain','application/zip','application/octet-stream',
    'application/msword','application/vnd.ms-excel','application/vnd.ms-powerpoint',
    'text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]
)
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "ZENX members can read chat media" on storage.objects;
create policy "ZENX members can read chat media"
on storage.objects for select to authenticated
using (
  bucket_id = 'chat-media'
  and exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id::text = split_part(name, '/', 1)
      and cm.user_id = (select auth.uid())
  )
);

drop policy if exists "ZENX members can upload own chat media" on storage.objects;
create policy "ZENX members can upload own chat media"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'chat-media'
  and split_part(name, '/', 2) = (select auth.uid())::text
  and exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id::text = split_part(name, '/', 1)
      and cm.user_id = (select auth.uid())
  )
);

drop policy if exists "ZENX owners can delete own chat media" on storage.objects;
create policy "ZENX owners can delete own chat media"
on storage.objects for delete to authenticated
using (
  bucket_id = 'chat-media'
  and split_part(name, '/', 2) = (select auth.uid())::text
  and exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id::text = split_part(name, '/', 1)
      and cm.user_id = (select auth.uid())
  )
);

create table if not exists public.call_signals (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('offer','answer','ice','hangup','reject')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists call_signals_recipient_created_idx
  on public.call_signals (recipient_id, created_at);
alter table public.call_signals enable row level security;

drop policy if exists "ZENX members can receive call signals" on public.call_signals;
create policy "ZENX members can receive call signals"
on public.call_signals for select to authenticated
using (recipient_id = (select auth.uid()) and public.is_conversation_member(conversation_id));

drop policy if exists "ZENX members can send call signals" on public.call_signals;
create policy "ZENX members can send call signals"
on public.call_signals for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and recipient_id <> (select auth.uid())
  and public.is_conversation_member(conversation_id)
  and exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = call_signals.conversation_id
      and cm.user_id = call_signals.recipient_id
  )
);

drop policy if exists "ZENX participants can clear call signals" on public.call_signals;
create policy "ZENX participants can clear call signals"
on public.call_signals for delete to authenticated
using (
  (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()))
  and public.is_conversation_member(conversation_id)
);
grant select, insert, delete on public.call_signals to authenticated;
