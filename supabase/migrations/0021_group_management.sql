-- ZENX MESSENGER — secure group rename and leave operations.
-- Apply after the existing conversation and group migrations.

create or replace function public.rename_group_conversation(
  p_conversation_id uuid,
  p_title text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_me uuid := auth.uid();
  v_role text;
  v_title text := btrim(coalesce(p_title, ''));
begin
  if v_me is null then
    raise exception 'Authentication required';
  end if;

  if char_length(v_title) < 2 or char_length(v_title) > 60 then
    raise exception 'Group name must contain between 2 and 60 characters';
  end if;

  select cm.role into v_role
  from public.conversations as c
  join public.conversation_members as cm on cm.conversation_id = c.id
  where c.id = p_conversation_id
    and c.kind = 'group'
    and cm.user_id = v_me
  for update of c, cm;

  if not found then
    raise exception 'Group not found or access denied';
  end if;
  if v_role not in ('owner', 'admin') then
    raise exception 'Only group owners and admins can rename a group';
  end if;

  update public.conversations
  set title = v_title
  where id = p_conversation_id
    and kind = 'group';
end;
$function$;

create or replace function public.leave_group_conversation(
  p_conversation_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_me uuid := auth.uid();
  v_role text;
  v_next_owner uuid;
begin
  if v_me is null then
    raise exception 'Authentication required';
  end if;

  select cm.role into v_role
  from public.conversations as c
  join public.conversation_members as cm on cm.conversation_id = c.id
  where c.id = p_conversation_id
    and c.kind = 'group'
    and cm.user_id = v_me
  for update of c, cm;

  if not found then
    raise exception 'Group not found or access denied';
  end if;

  if v_role = 'owner' then
    select cm.user_id into v_next_owner
    from public.conversation_members as cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id <> v_me
    order by
      case cm.role when 'admin' then 0 else 1 end,
      cm.joined_at asc,
      cm.user_id asc
    limit 1;

    if v_next_owner is null then
      delete from public.conversations where id = p_conversation_id;
      return null;
    end if;

    update public.conversation_members
    set role = 'owner'
    where conversation_id = p_conversation_id
      and user_id = v_next_owner;
  end if;

  delete from public.conversation_members
  where conversation_id = p_conversation_id
    and user_id = v_me;

  if not exists (
    select 1 from public.conversation_members
    where conversation_id = p_conversation_id
  ) then
    delete from public.conversations where id = p_conversation_id;
  end if;

  return v_next_owner;
end;
$function$;

revoke all on function public.rename_group_conversation(uuid, text) from public, anon;
revoke all on function public.leave_group_conversation(uuid) from public, anon;
grant execute on function public.rename_group_conversation(uuid, text) to authenticated;
grant execute on function public.leave_group_conversation(uuid) to authenticated;
