-- Private, per-account notes inside ZENX Favorites and an expanded reaction palette.
create table if not exists public.private_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists private_notes_user_created_idx
  on public.private_notes (user_id, created_at desc);

alter table public.private_notes enable row level security;

drop policy if exists "Users can read their own private notes" on public.private_notes;
create policy "Users can read their own private notes"
on public.private_notes for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "Users can create their own private notes" on public.private_notes;
create policy "Users can create their own private notes"
on public.private_notes for insert to authenticated
with check (user_id = (select auth.uid()));

drop policy if exists "Users can update their own private notes" on public.private_notes;
create policy "Users can update their own private notes"
on public.private_notes for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists "Users can delete their own private notes" on public.private_notes;
create policy "Users can delete their own private notes"
on public.private_notes for delete to authenticated
using (user_id = (select auth.uid()));

revoke all on public.private_notes from public, anon;
grant select, insert, update, delete on public.private_notes to authenticated;

alter table public.private_notes replica identity full;
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'private_notes'
  ) then
    alter publication supabase_realtime add table public.private_notes;
  end if;
end $$;

alter table public.message_reactions
  drop constraint if exists message_reactions_emoji_check;

alter table public.message_reactions
  add constraint message_reactions_emoji_check
  check (emoji = any (array[
    '👍','❤️','😂','😮','😢','🔥','👏','🎉',
    '🥰','😍','😘','🤔','🙏','💯','😎','🥳',
    '🤩','🙌','🫶','🤝','😡','😴','😭','🤣'
  ]::text[]));
