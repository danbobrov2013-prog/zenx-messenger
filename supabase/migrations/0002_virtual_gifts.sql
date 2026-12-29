-- ZENX MESSENGER — virtual gifts and wallet. Coins are virtual only, with no cash value.
create table public.wallets (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  coins integer not null default 100 check (coins >= 0),
  updated_at timestamptz not null default now()
);
create table public.gift_catalog (
  code text primary key,
  title text not null,
  emoji text not null,
  price integer not null check (price > 0),
  active boolean not null default true
);
insert into public.gift_catalog (code,title,emoji,price) values
('spark','Іскра','✨',5),('heart','Серце','💜',10),('flower','Квітка','🌷',15),
('star','Зірка','⭐',20),('rocket','Ракета','🚀',35),('crown','Корона','👑',50)
on conflict (code) do update set title=excluded.title, emoji=excluded.emoji, price=excluded.price, active=true;
create table public.user_gifts (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  gift_code text not null references public.gift_catalog(code),
  note text check (note is null or char_length(note) <= 120),
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);
create index user_gifts_recipient_created_idx on public.user_gifts(recipient_id, created_at desc);
create index user_gifts_conversation_created_idx on public.user_gifts(conversation_id, created_at desc);
create or replace function public.create_wallet_for_profile()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into public.wallets(user_id,coins) values(new.id,100) on conflict(user_id) do nothing;
  return new;
end; $$;
create trigger profiles_create_wallet after insert on public.profiles
for each row execute function public.create_wallet_for_profile();
insert into public.wallets(user_id,coins) select id,100 from public.profiles
on conflict(user_id) do nothing;
alter table public.wallets enable row level security;
alter table public.gift_catalog enable row level security;
alter table public.user_gifts enable row level security;
create policy "Users can view their own wallet" on public.wallets for select to authenticated using(user_id=auth.uid());
create policy "Authenticated users can view active gift catalog" on public.gift_catalog for select to authenticated using(active=true);
create policy "Gift participants can view gifts" on public.user_gifts for select to authenticated using(sender_id=auth.uid() or recipient_id=auth.uid());
grant select on public.wallets,public.gift_catalog,public.user_gifts to authenticated;
create or replace function public.send_gift(p_conversation_id uuid,p_gift_code text,p_note text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare
  v_sender uuid := auth.uid();
  v_recipient uuid;
  v_price integer;
  v_gift_id uuid;
  v_kind text;
  v_balance integer;
begin
  if v_sender is null then raise exception 'Authentication required'; end if;
  if p_note is not null and char_length(p_note)>120 then raise exception 'Gift note is too long'; end if;
  select kind into v_kind from public.conversations where id=p_conversation_id and public.is_conversation_member(id);
  if v_kind is distinct from 'direct' then raise exception 'Gifts are available in direct chats only'; end if;
  select user_id into v_recipient from public.conversation_members
    where conversation_id=p_conversation_id and user_id<>v_sender limit 1;
  if v_recipient is null then raise exception 'Recipient not found'; end if;
  select price into v_price from public.gift_catalog where code=p_gift_code and active=true;
  if v_price is null then raise exception 'Gift is unavailable'; end if;
  select coins into v_balance from public.wallets where user_id=v_sender for update;
  if v_balance is null then raise exception 'Wallet not found'; end if;
  if v_balance<v_price then raise exception 'Not enough ZENX coins'; end if;
  update public.wallets set coins=coins-v_price,updated_at=now() where user_id=v_sender;
  insert into public.user_gifts(sender_id,recipient_id,conversation_id,gift_code,note)
    values(v_sender,v_recipient,p_conversation_id,p_gift_code,nullif(trim(p_note),'')) returning id into v_gift_id;
  return v_gift_id;
end; $$;
revoke all on function public.send_gift(uuid,text,text) from public;
grant execute on function public.send_gift(uuid,text,text) to authenticated;
