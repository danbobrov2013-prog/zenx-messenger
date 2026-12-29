-- ZENX gift ownership: purchase into inventory, then send from inventory.
create table public.gift_inventory (
  user_id uuid not null references public.profiles(id) on delete cascade,
  gift_code text not null references public.gift_catalog(code),
  quantity integer not null default 0 check (quantity >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, gift_code)
);
alter table public.gift_inventory enable row level security;
create policy "Users can view their own gift inventory" on public.gift_inventory
  for select to authenticated using (user_id = auth.uid());
grant select on public.gift_inventory to authenticated;

create or replace function public.buy_gift(p_gift_code text, p_quantity integer default 1)
returns integer language plpgsql security definer set search_path=public as $$
declare
  v_user uuid := auth.uid();
  v_price integer;
  v_balance integer;
  v_cost integer;
  v_new_quantity integer;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 20 then raise exception 'Quantity must be between 1 and 20'; end if;
  select price into v_price from public.gift_catalog where code=p_gift_code and active=true;
  if v_price is null then raise exception 'Gift is unavailable'; end if;
  v_cost := v_price * p_quantity;
  select coins into v_balance from public.wallets where user_id=v_user for update;
  if v_balance is null then raise exception 'Wallet not found'; end if;
  if v_balance < v_cost then raise exception 'Not enough ZENX Coins'; end if;
  update public.wallets set coins=coins-v_cost,updated_at=now() where user_id=v_user;
  insert into public.gift_inventory(user_id,gift_code,quantity,updated_at)
    values(v_user,p_gift_code,p_quantity,now())
  on conflict(user_id,gift_code) do update
    set quantity=public.gift_inventory.quantity+excluded.quantity,updated_at=now()
  returning quantity into v_new_quantity;
  return v_new_quantity;
end; $$;
revoke all on function public.buy_gift(text,integer) from public;
grant execute on function public.buy_gift(text,integer) to authenticated;

create or replace function public.send_gift(p_conversation_id uuid,p_gift_code text,p_note text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare
  v_sender uuid := auth.uid();
  v_recipient uuid;
  v_gift_id uuid;
  v_kind text;
  v_quantity integer;
begin
  if v_sender is null then raise exception 'Authentication required'; end if;
  if p_note is not null and char_length(p_note)>120 then raise exception 'Gift note is too long'; end if;
  select kind into v_kind from public.conversations where id=p_conversation_id and public.is_conversation_member(id);
  if v_kind is distinct from 'direct' then raise exception 'Gifts are available in direct chats only'; end if;
  select user_id into v_recipient from public.conversation_members
    where conversation_id=p_conversation_id and user_id<>v_sender limit 1;
  if v_recipient is null then raise exception 'Recipient not found'; end if;
  select quantity into v_quantity from public.gift_inventory
    where user_id=v_sender and gift_code=p_gift_code for update;
  if coalesce(v_quantity,0)<1 then raise exception 'This gift is not in your collection'; end if;
  update public.gift_inventory set quantity=quantity-1,updated_at=now()
    where user_id=v_sender and gift_code=p_gift_code;
  insert into public.user_gifts(sender_id,recipient_id,conversation_id,gift_code,note)
    values(v_sender,v_recipient,p_conversation_id,p_gift_code,nullif(trim(p_note),'')) returning id into v_gift_id;
  return v_gift_id;
end; $$;
revoke all on function public.send_gift(uuid,text,text) from public;
grant execute on function public.send_gift(uuid,text,text) to authenticated;
