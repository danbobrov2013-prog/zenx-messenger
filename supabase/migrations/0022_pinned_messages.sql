-- ZENX MESSENGER — shared conversation pins.
-- Up to ten pinned messages per conversation; groups reserve pin controls for owners/admins.

create table if not exists public.pinned_messages (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id bigint not null,
  pinned_by uuid not null references public.profiles(id) on delete cascade,
  pinned_at timestamptz not null default now(),
  primary key (conversation_id, message_id),
  constraint pinned_messages_message_conversation_fkey
    foreign key (message_id, conversation_id)
    references public.messages(id, conversation_id) on delete cascade
);

create index if not exists pinned_messages_conversation_time_idx
  on public.pinned_messages(conversation_id, pinned_at desc);

alter table public.pinned_messages enable row level security;

drop policy if exists "Conversation members can view pinned messages" on public.pinned_messages;
create policy "Conversation members can view pinned messages"
on public.pinned_messages for select to authenticated
using (public.is_conversation_member(conversation_id));

revoke all on table public.pinned_messages from public, anon, authenticated;
grant select on public.pinned_messages to authenticated;

create or replace function public.pin_conversation_message(
  p_conversation_id uuid,
  p_message_id bigint
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_me uuid := auth.uid();
  v_kind text;
  v_role text;
  v_pin_count integer;
begin
  if v_me is null then raise exception 'Authentication required'; end if;

  select kind into v_kind
  from public.conversations
  where id = p_conversation_id
  for update;
  if not found then raise exception 'Conversation not found'; end if;

  select role into v_role
  from public.conversation_members
  where conversation_id = p_conversation_id and user_id = v_me;
  if not found then raise exception 'Conversation access denied'; end if;

  if v_kind = 'group' and v_role not in ('owner', 'admin') then
    raise exception 'Only group owners and admins can pin messages';
  elsif v_kind not in ('direct', 'group') then
    raise exception 'This conversation type does not support pins';
  end if;

  if not exists (
    select 1 from public.messages
    where id = p_message_id and conversation_id = p_conversation_id
  ) then raise exception 'Message not found in this conversation'; end if;

  select count(*)::integer into v_pin_count
  from public.pinned_messages where conversation_id = p_conversation_id;
  if v_pin_count >= 10 and not exists (
    select 1 from public.pinned_messages
    where conversation_id = p_conversation_id and message_id = p_message_id
  ) then raise exception 'A conversation can have at most 10 pinned messages'; end if;

  insert into public.pinned_messages (conversation_id, message_id, pinned_by)
  values (p_conversation_id, p_message_id, v_me)
  on conflict (conversation_id, message_id) do update
    set pinned_by = excluded.pinned_by, pinned_at = now();
end;
$function$;

create or replace function public.unpin_conversation_message(
  p_conversation_id uuid,
  p_message_id bigint
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_me uuid := auth.uid();
  v_kind text;
  v_role text;
begin
  if v_me is null then raise exception 'Authentication required'; end if;

  select kind into v_kind
  from public.conversations
  where id = p_conversation_id
  for update;
  if not found then raise exception 'Conversation not found'; end if;

  select role into v_role
  from public.conversation_members
  where conversation_id = p_conversation_id and user_id = v_me;
  if not found then raise exception 'Conversation access denied'; end if;

  if v_kind = 'group' and v_role not in ('owner', 'admin') then
    raise exception 'Only group owners and admins can unpin messages';
  elsif v_kind not in ('direct', 'group') then
    raise exception 'This conversation type does not support pins';
  end if;

  delete from public.pinned_messages
  where conversation_id = p_conversation_id and message_id = p_message_id;
end;
$function$;

revoke all on function public.pin_conversation_message(uuid, bigint) from public, anon;
revoke all on function public.unpin_conversation_message(uuid, bigint) from public, anon;
grant execute on function public.pin_conversation_message(uuid, bigint) to authenticated;
grant execute on function public.unpin_conversation_message(uuid, bigint) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pinned_messages'
  ) then
    alter publication supabase_realtime add table public.pinned_messages;
  end if;
end;
$$;
