create or replace function public.send_gift(p_conversation_id uuid,p_gift_code text,p_note text default null)
returns uuid language plpgsql security definer set search_path=public as $function$
declare
  v_sender uuid := auth.uid(); v_recipient uuid; v_gift_id uuid; v_kind text; v_quantity integer; v_title text; v_note text := nullif(trim(p_note),'');
begin
  if v_sender is null then raise exception 'Authentication required'; end if;
  if p_note is not null and char_length(p_note)>120 then raise exception 'Gift note is too long'; end if;
  select kind into v_kind from public.conversations where id=p_conversation_id and public.is_conversation_member(id);
  if v_kind is distinct from 'direct' then raise exception 'Gifts are available in direct chats only'; end if;
  select user_id into v_recipient from public.conversation_members where conversation_id=p_conversation_id and user_id<>v_sender limit 1;
  if v_recipient is null then raise exception 'Recipient not found'; end if;
  select title into v_title from public.gift_catalog where code=p_gift_code and active=true;
  if v_title is null then raise exception 'Gift is unavailable'; end if;
  select quantity into v_quantity from public.gift_inventory where user_id=v_sender and gift_code=p_gift_code for update;
  if coalesce(v_quantity,0)<1 then raise exception 'This gift is not in your collection'; end if;
  update public.gift_inventory set quantity=quantity-1,updated_at=now() where user_id=v_sender and gift_code=p_gift_code;
  insert into public.user_gifts(sender_id,recipient_id,conversation_id,gift_code,note) values(v_sender,v_recipient,p_conversation_id,p_gift_code,v_note) returning id into v_gift_id;
  insert into public.messages(conversation_id,sender_id,body) values(p_conversation_id,v_sender,'ZENX_GIFT:'||jsonb_build_object('gift_code',p_gift_code,'gift_title',v_title,'note',v_note,'gift_id',v_gift_id)::text);
  return v_gift_id;
end; $function$;
revoke all on function public.send_gift(uuid,text,text) from public;
grant execute on function public.send_gift(uuid,text,text) to authenticated;
