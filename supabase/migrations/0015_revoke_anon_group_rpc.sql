-- Explicitly remove the default anon grant from the group creation RPC.
revoke execute on function public.create_group_conversation(text, uuid[]) from public, anon;
grant execute on function public.create_group_conversation(text, uuid[]) to authenticated;
