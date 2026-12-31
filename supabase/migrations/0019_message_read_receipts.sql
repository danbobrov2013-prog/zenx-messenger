-- ZENX MESSENGER — per-user message read receipts.
create table if not exists public.message_reads (
  message_id bigint not null,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (message_id, user_id),
  constraint message_reads_message_conversation_fkey
    foreign key (message_id, conversation_id)
    references public.messages(id, conversation_id) on delete cascade
);

create index if not exists message_reads_conversation_user_idx
  on public.message_reads(conversation_id, user_id, read_at desc);

alter table public.message_reads enable row level security;

drop policy if exists "Members can view read receipts" on public.message_reads;
create policy "Members can view read receipts"
on public.message_reads for select to authenticated
using (public.is_conversation_member(conversation_id));

drop policy if exists "Members can mark messages as read" on public.message_reads;
create policy "Members can mark messages as read"
on public.message_reads for insert to authenticated
with check (
  user_id = (select auth.uid())
  and public.is_conversation_member(conversation_id)
  and exists (
    select 1 from public.messages m
    where m.id = message_id
      and m.conversation_id = message_reads.conversation_id
      and m.sender_id <> (select auth.uid())
  )
);

grant select, insert on public.message_reads to authenticated;
alter table public.message_reads replica identity full;
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'message_reads'
  ) then
    alter publication supabase_realtime add table public.message_reads;
  end if;
end;
$$;
