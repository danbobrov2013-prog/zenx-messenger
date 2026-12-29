-- Keep the personal Saved Messages chat synchronized across signed-in devices.
alter table public.saved_messages replica identity full;
alter publication supabase_realtime add table public.saved_messages;
