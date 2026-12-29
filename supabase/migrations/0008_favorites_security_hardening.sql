-- ZENX MESSENGER — favorites and security hardening
-- Favorites are per-user bookmarks; they never grant access to a message.
create table if not exists public.saved_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  message_id bigint not null references public.messages(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint saved_messages_user_message_unique unique (user_id, message_id)
);
create index if not exists saved_messages_user_created_idx
  on public.saved_messages (user_id, created_at desc);
create index if not exists saved_messages_message_idx
  on public.saved_messages (message_id);
alter table public.saved_messages enable row level security;

drop policy if exists "Users can read their own saved messages" on public.saved_messages;
create policy "Users can read their own saved messages"
on public.saved_messages for select to authenticated
using (
  user_id = (select auth.uid())
  and exists (
    select 1 from public.messages m
    where m.id = saved_messages.message_id
      and public.is_conversation_member(m.conversation_id)
  )
);

drop policy if exists "Users can save messages in their conversations" on public.saved_messages;
create policy "Users can save messages in their conversations"
on public.saved_messages for insert to authenticated
with check (
  user_id = (select auth.uid())
  and exists (
    select 1 from public.messages m
    where m.id = saved_messages.message_id
      and public.is_conversation_member(m.conversation_id)
  )
);

drop policy if exists "Users can remove their own saved messages" on public.saved_messages;
create policy "Users can remove their own saved messages"
on public.saved_messages for delete to authenticated
using (user_id = (select auth.uid()));

revoke all on public.saved_messages from public, anon;
grant select, insert, delete on public.saved_messages to authenticated;

-- Keep auth.uid() evaluated once per statement for the hot RLS policies.
drop policy if exists "Authenticated users can view profiles" on public.profiles;
create policy "Authenticated users can view profiles"
on public.profiles for select to authenticated
using ((select auth.uid()) is not null);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
on public.profiles for update to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

drop policy if exists "Members can send messages as themselves" on public.messages;
create policy "Members can send messages as themselves"
on public.messages for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and public.is_conversation_member(conversation_id)
);

drop policy if exists "Senders can edit their own messages" on public.messages;
create policy "Senders can edit their own messages"
on public.messages for update to authenticated
using (sender_id = (select auth.uid()) and public.is_conversation_member(conversation_id))
with check (sender_id = (select auth.uid()) and public.is_conversation_member(conversation_id));

drop policy if exists "Senders can delete their own messages" on public.messages;
create policy "Senders can delete their own messages"
on public.messages for delete to authenticated
using (sender_id = (select auth.uid()) and public.is_conversation_member(conversation_id));

drop policy if exists "Users can view their own wallet" on public.wallets;
create policy "Users can view their own wallet"
on public.wallets for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "Gift participants can view gifts" on public.user_gifts;
create policy "Gift participants can view gifts"
on public.user_gifts for select to authenticated
using (
  (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()))
  and public.is_conversation_member(conversation_id)
);

drop policy if exists "Users can view their own gift inventory" on public.gift_inventory;
create policy "Users can view their own gift inventory"
on public.gift_inventory for select to authenticated
using (user_id = (select auth.uid()));

-- Index foreign keys reported by Supabase Performance Advisor.
create index if not exists conversations_created_by_idx on public.conversations (created_by);
create index if not exists gift_inventory_gift_code_idx on public.gift_inventory (gift_code);
create index if not exists messages_sender_id_idx on public.messages (sender_id);
create index if not exists user_gifts_gift_code_idx on public.user_gifts (gift_code);
create index if not exists user_gifts_sender_id_idx on public.user_gifts (sender_id);

-- Call payloads are intentionally small, typed WebRTC signaling objects.
alter table public.call_signals
  add constraint call_signals_payload_object_size
  check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 32768);
alter table public.call_signals
  add constraint call_signals_offer_payload_shape
  check (
    event_type <> 'offer'
    or (
      coalesce(jsonb_typeof(payload->'sdp'), '') = 'object'
      and coalesce(jsonb_typeof(payload->'video'), '') = 'boolean'
    )
  );
alter table public.call_signals
  add constraint call_signals_answer_payload_shape
  check (
    event_type <> 'answer'
    or coalesce(jsonb_typeof(payload->'sdp'), '') = 'object'
  );
alter table public.call_signals
  add constraint call_signals_ice_payload_shape
  check (
    event_type <> 'ice'
    or coalesce(jsonb_typeof(payload->'candidate'), '') = 'object'
  );

drop policy if exists "ZENX members can send call signals" on public.call_signals;
create policy "ZENX members can send call signals"
on public.call_signals for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and recipient_id <> (select auth.uid())
  and public.is_conversation_member(conversation_id)
  and exists (
    select 1 from public.conversations c
    where c.id = call_signals.conversation_id and c.kind = 'direct'
  )
  and (select count(*) = 2 from public.conversation_members cm
       where cm.conversation_id = call_signals.conversation_id)
  and exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = call_signals.conversation_id
      and cm.user_id = call_signals.recipient_id
  )
);

-- Storage uploads are restricted at the RLS boundary as well as in the client.
-- Do not allow executable, HTML, SVG, or arbitrary octet-stream uploads.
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
  and lower(coalesce(metadata->>'mimetype', '')) = any (array[
    'image/jpeg','image/png','image/webp','image/gif',
    'video/mp4','video/webm',
    'audio/webm','audio/ogg','audio/mp4','audio/mpeg',
    'application/pdf','text/plain','text/csv','application/zip',
    'application/msword','application/vnd.ms-excel','application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ])
  and case
    when coalesce(metadata->>'size', '') ~ '^[0-9]+$'
      then (metadata->>'size')::bigint between 1 and 52428800
    else false
  end
);
