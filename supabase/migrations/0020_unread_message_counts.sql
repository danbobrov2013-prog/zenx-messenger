-- ZENX MESSENGER — unread counts and mark-a-conversation-read RPCs.
-- Apply after 0019_message_read_receipts.sql.

create or replace function public.get_unread_message_counts()
returns table (conversation_id uuid, unread_count integer)
language sql
stable
security invoker
set search_path = public
as $function$
  select
    m.conversation_id,
    count(*)::integer as unread_count
  from public.messages as m
  where m.sender_id <> (select auth.uid())
    and public.is_conversation_member(m.conversation_id)
    and not exists (
      select 1
      from public.message_reads as mr
      where mr.message_id = m.id
        and mr.user_id = (select auth.uid())
    )
  group by m.conversation_id;
$function$;

create or replace function public.mark_conversation_messages_read(p_conversation_id uuid)
returns void
language sql
security invoker
set search_path = public
as $function$
  insert into public.message_reads (message_id, conversation_id, user_id)
  select
    m.id,
    m.conversation_id,
    (select auth.uid())
  from public.messages as m
  where m.conversation_id = p_conversation_id
    and m.sender_id <> (select auth.uid())
    and (select auth.uid()) is not null
    and public.is_conversation_member(p_conversation_id)
  on conflict (message_id, user_id) do nothing;
$function$;

revoke all on function public.get_unread_message_counts() from public;
revoke all on function public.mark_conversation_messages_read(uuid) from public;
grant execute on function public.get_unread_message_counts() to authenticated;
grant execute on function public.mark_conversation_messages_read(uuid) to authenticated;
