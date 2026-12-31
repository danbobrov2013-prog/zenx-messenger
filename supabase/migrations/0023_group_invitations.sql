-- ZENX MESSENGER — safely add existing users to a group.

create or replace function public.add_group_members(p_conversation_id uuid, p_member_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_me uuid := auth.uid();
  v_kind text;
  v_role text;
  v_member_ids uuid[];
  v_missing_count integer;
  v_current_count integer;
  v_new_count integer;
  v_added integer;
begin
  if v_me is null then raise exception 'Authentication required'; end if;
  select kind into v_kind from public.conversations where id = p_conversation_id for update;
  if not found or v_kind <> 'group' then raise exception 'Group not found'; end if;
  select role into v_role from public.conversation_members where conversation_id = p_conversation_id and user_id = v_me;
  if not found then raise exception 'Group access denied'; end if;
  if v_role not in ('owner', 'admin') then raise exception 'Only group owners and admins can invite participants'; end if;

  select coalesce(array_agg(distinct member_id order by member_id), array[]::uuid[])
  into v_member_ids
  from unnest(coalesce(p_member_ids, array[]::uuid[])) as selected(member_id)
  where member_id is not null and member_id <> v_me;
  if cardinality(v_member_ids) = 0 then raise exception 'Choose at least one participant'; end if;
  if cardinality(v_member_ids) > 25 then raise exception 'You can invite at most 25 people at once'; end if;

  select count(*) into v_missing_count
  from unnest(v_member_ids) as selected(member_id)
  left join public.profiles p on p.id = selected.member_id
  where p.id is null;
  if v_missing_count > 0 then raise exception 'One or more selected users do not exist'; end if;

  select count(*)::integer into v_current_count
  from public.conversation_members where conversation_id = p_conversation_id;
  select count(*)::integer into v_new_count
  from unnest(v_member_ids) as selected(member_id)
  where not exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = p_conversation_id and cm.user_id = selected.member_id
  );
  if v_current_count + v_new_count > 100 then
    raise exception 'A group can contain at most 100 members';
  end if;

  insert into public.conversation_members (conversation_id, user_id, role)
  select p_conversation_id, selected.member_id, 'member'
  from unnest(v_member_ids) as selected(member_id)
  on conflict (conversation_id, user_id) do nothing;
  get diagnostics v_added = row_count;
  return v_added;
end;
$function$;

revoke all on function public.add_group_members(uuid, uuid[]) from public, anon;
grant execute on function public.add_group_members(uuid, uuid[]) to authenticated;
