create table if not exists public.achievement_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  achievement_code text not null check (achievement_code in ('first_message','chat_regular','social_circle','gift_sender','collector')),
  reward_coins integer not null check (reward_coins > 0),
  claimed_at timestamptz not null default now(),
  primary key(user_id, achievement_code)
);
alter table public.achievement_claims enable row level security;
drop policy if exists achievement_claims_select_own on public.achievement_claims;
create policy achievement_claims_select_own on public.achievement_claims for select to authenticated using (auth.uid() = user_id);
revoke insert, update, delete on public.achievement_claims from anon, authenticated;

create or replace function public.claim_achievement(p_code text)
returns jsonb language plpgsql security definer set search_path=public as $function$
declare
  v_user uuid := auth.uid(); v_required bigint; v_actual bigint; v_reward integer; v_inserted integer; v_coins integer;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  case p_code
    when 'first_message' then v_required:=1; v_reward:=10; select count(*) into v_actual from public.messages where sender_id=v_user;
    when 'chat_regular' then v_required:=10; v_reward:=25; select count(*) into v_actual from public.messages where sender_id=v_user;
    when 'social_circle' then v_required:=3; v_reward:=30; select count(*) into v_actual from public.conversation_members where user_id=v_user;
    when 'gift_sender' then v_required:=1; v_reward:=20; select count(*) into v_actual from public.user_gifts where sender_id=v_user;
    when 'collector' then v_required:=3; v_reward:=35; select count(*) into v_actual from public.gift_inventory where user_id=v_user and quantity>0;
    else raise exception 'Unknown achievement';
  end case;
  if coalesce(v_actual,0)<v_required then raise exception 'Achievement requirements not met'; end if;
  insert into public.achievement_claims(user_id,achievement_code,reward_coins) values(v_user,p_code,v_reward) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted=0 then select coins into v_coins from public.wallets where user_id=v_user; return jsonb_build_object('claimed',false,'already_claimed',true,'coins',coalesce(v_coins,0)); end if;
  insert into public.wallets(user_id,coins,updated_at) values(v_user,v_reward,now())
  on conflict(user_id) do update set coins=public.wallets.coins+excluded.coins,updated_at=now() returning coins into v_coins;
  return jsonb_build_object('claimed',true,'reward',v_reward,'coins',v_coins);
end; $function$;
revoke all on function public.claim_achievement(text) from public, anon;
grant execute on function public.claim_achievement(text) to authenticated;
