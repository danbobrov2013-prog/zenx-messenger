-- Create group conversations atomically and validate every invited profile.
create or replace function public.create_group_conversation(
  p_title text,
  p_member_ids uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_member_ids uuid[];
  v_missing_count integer;
  v_conversation_id uuid;
begin
  if v_me is null then
    raise exception 'Authentication required';
  end if;

  if char_length(v_title) < 2 or char_length(v_title) > 60 then
    raise exception 'Group name must contain between 2 and 60 characters';
  end if;

  select coalesce(array_agg(distinct member_id order by member_id), array[]::uuid[])
  into v_member_ids
  from unnest(coalesce(p_member_ids, array[]::uuid[])) as selected(member_id)
  where member_id is not null
    and member_id <> v_me;

  if cardinality(v_member_ids) < 1 then
    raise exception 'Choose at least one other group member';
  end if;

  if cardinality(v_member_ids) > 99 then
    raise exception 'A group can contain at most 100 members';
  end if;

  select count(*) into v_missing_count
  from unnest(v_member_ids) as selected(member_id)
  left join public.profiles p on p.id = selected.member_id
  where p.id is null;

  if v_missing_count > 0 then
    raise exception 'One or more group members do not exist';
  end if;

  insert into public.conversations (kind, title, created_by, direct_key)
  values ('group', v_title, v_me, null)
  returning id into v_conversation_id;

  insert into public.conversation_members (conversation_id, user_id, role)
  values (v_conversation_id, v_me, 'owner');

  insert into public.conversation_members (conversation_id, user_id, role)
  select v_conversation_id, member_id, 'member'
  from unnest(v_member_ids) as selected(member_id);

  return v_conversation_id;
end;
$$;

revoke all on function public.create_group_conversation(text, uuid[]) from public, anon;
grant execute on function public.create_group_conversation(text, uuid[]) to authenticated;
