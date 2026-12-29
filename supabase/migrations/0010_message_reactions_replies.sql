-- Message replies and reactions, with conversation-scoped access control.
alter table public.messages
  add column if not exists reply_to_message_id bigint;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'messages_id_conversation_unique') then
    alter table public.messages add constraint messages_id_conversation_unique unique (id, conversation_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'messages_reply_to_message_id_fkey') then
    alter table public.messages add constraint messages_reply_to_message_id_fkey
      foreign key (reply_to_message_id) references public.messages(id) on delete set null;
  end if;
end $$;

create or replace function public.validate_message_reply_conversation()
returns trigger
language plpgsql
set search_path = public
as $$
declare target_conversation_id uuid;
begin
  if new.reply_to_message_id is null then return new; end if;
  select conversation_id into target_conversation_id from public.messages where id = new.reply_to_message_id;
  if target_conversation_id is null or target_conversation_id <> new.conversation_id then
    raise exception 'Reply target must belong to the same conversation';
  end if;
  return new;
end;
$$;

drop trigger if exists messages_validate_reply_conversation on public.messages;
create trigger messages_validate_reply_conversation
before insert or update of reply_to_message_id, conversation_id on public.messages
for each row execute function public.validate_message_reply_conversation();

create table if not exists public.message_reactions (
  id bigint generated always as identity primary key,
  message_id bigint not null,
  conversation_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (emoji in ('👍','❤️','😂','😮','😢','🔥','👏','🎉')),
  created_at timestamptz not null default now(),
  constraint message_reactions_message_conversation_fkey
    foreign key (message_id, conversation_id)
    references public.messages(id, conversation_id) on delete cascade,
  constraint message_reactions_unique_user_emoji unique (message_id, user_id, emoji)
);

create index if not exists message_reactions_conversation_message_idx
  on public.message_reactions(conversation_id, message_id);

alter table public.message_reactions enable row level security;

drop policy if exists "Members can view message reactions" on public.message_reactions;
create policy "Members can view message reactions"
on public.message_reactions for select to authenticated
using (public.is_conversation_member(conversation_id));

drop policy if exists "Members can react as themselves" on public.message_reactions;
create policy "Members can react as themselves"
on public.message_reactions for insert to authenticated
with check (user_id = (select auth.uid()) and public.is_conversation_member(conversation_id));

drop policy if exists "Users can remove their own reactions" on public.message_reactions;
create policy "Users can remove their own reactions"
on public.message_reactions for delete to authenticated
using (user_id = (select auth.uid()) and public.is_conversation_member(conversation_id));

grant select, insert, delete on public.message_reactions to authenticated;
grant usage, select on sequence public.message_reactions_id_seq to authenticated;

alter table public.message_reactions replica identity full;
alter publication supabase_realtime add table public.message_reactions;
