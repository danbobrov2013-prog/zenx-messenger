-- A real one-member conversation for the user's own Favorites chat.
alter table public.conversations
  drop constraint if exists conversations_kind_check;

alter table public.conversations
  add constraint conversations_kind_check
  check (kind = any (array['direct','group','channel','saved']::text[]));

create unique index if not exists conversations_one_saved_chat_per_owner
  on public.conversations (created_by)
  where kind = 'saved';

create or replace function public.get_or_create_saved_conversation()
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me uuid := auth.uid();
  v_conversation_id uuid;
begin
  if v_me is null then
    raise exception 'Authentication required';
  end if;

  select id into v_conversation_id
  from public.conversations
  where kind = 'saved' and created_by = v_me
  limit 1;

  if v_conversation_id is null then
    insert into public.conversations (kind, title, created_by, direct_key)
    values ('saved', 'Избранное', v_me, null)
    on conflict (created_by) where kind = 'saved' do nothing
    returning id into v_conversation_id;

    if v_conversation_id is null then
      select id into v_conversation_id
      from public.conversations
      where kind = 'saved' and created_by = v_me
      limit 1;
    end if;
  end if;

  insert into public.conversation_members (conversation_id, user_id, role)
  values (v_conversation_id, v_me, 'owner')
  on conflict (conversation_id, user_id) do nothing;

  return v_conversation_id;
end;
$$;

revoke all on function public.get_or_create_saved_conversation() from public, anon;
grant execute on function public.get_or_create_saved_conversation() to authenticated;
