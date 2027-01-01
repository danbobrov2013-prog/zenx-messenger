-- ZENX MESSENGER — group member moderation.
-- Owners can manage admin/member roles and remove other participants.
-- Admins can remove regular members only. All permissions are enforced in SQL.

create or replace function public.set_group_member_role(
  p_conversation_id uuid,
  p_member_id uuid,
  p_role text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_me uuid := auth.uid();
  v_kind text;
  v_actor_role text;
  v_target_role text;
begin
  if v_me is null then
    raise exception 'Authentication required';
  end if;
  if p_role is null or p_role not in ('admin', 'member') then
    raise exception 'Role must be admin or member';
  end if;
  if p_member_id is null or p_member_id = v_me then
    raise exception 'You cannot change your own group role';
  end if;

  select kind into v_kind
  from public.conversations
  where id = p_conversation_id
  for update;
  if not found or v_kind <> 'group' then
    raise exception 'Group not found';
  end if;

  select role into v_actor_role
  from public.conversation_members
  where conversation_id = p_conversation_id
    and user_id = v_me
  for update;
  if not found then
    raise exception 'Group access denied';
  end if;
  if v_actor_role <> 'owner' then
    raise exception 'Only the group owner can change administrator roles';
  end if;

  select role into v_target_role
  from public.conversation_members
  where conversation_id = p_conversation_id
    and user_id = p_member_id
  for update;
  if not found then
    raise exception 'Group member not found';
  end if;
  if v_target_role = 'owner' then
    raise exception 'The group owner role cannot be changed here';
  end if;

  update public.conversation_members
  set role = p_role
  where conversation_id = p_conversation_id
    and user_id = p_member_id;
end;
$function$;

create or replace function public.remove_group_member(
  p_conversation_id uuid,
  p_member_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_me uuid := auth.uid();
  v_kind text;
  v_actor_role text;
  v_target_role text;
begin
  if v_me is null then
    raise exception 'Authentication required';
  end if;
  if p_member_id is null or p_member_id = v_me then
    raise exception 'Use the leave-group action to remove yourself';
  end if;

  select kind into v_kind
  from public.conversations
  where id = p_conversation_id
  for update;
  if not found or v_kind <> 'group' then
    raise exception 'Group not found';
  end if;

  select role into v_actor_role
  from public.conversation_members
  where conversation_id = p_conversation_id
    and user_id = v_me
  for update;
  if not found then
    raise exception 'Group access denied';
  end if;

  select role into v_target_role
  from public.conversation_members
  where conversation_id = p_conversation_id
    and user_id = p_member_id
  for update;
  if not found then
    raise exception 'Group member not found';
  end if;
  if v_target_role = 'owner' then
    raise exception 'The group owner cannot be removed';
  end if;

  if v_actor_role = 'owner' then
    null;
  elsif v_actor_role = 'admin' and v_target_role = 'member' then
    null;
  else
    raise exception 'You do not have permission to remove this member';
  end if;

  delete from public.conversation_members
  where conversation_id = p_conversation_id
    and user_id = p_member_id;
end;
$function$;

revoke all on function public.set_group_member_role(uuid, uuid, text) from public, anon;
revoke all on function public.remove_group_member(uuid, uuid) from public, anon;
grant execute on function public.set_group_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.remove_group_member(uuid, uuid) to authenticated;
