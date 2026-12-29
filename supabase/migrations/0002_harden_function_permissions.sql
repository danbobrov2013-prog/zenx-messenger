-- Keep trigger-only SECURITY DEFINER functions out of the exposed RPC surface.
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.create_direct_conversation(uuid) from public, anon;
revoke all on function public.is_conversation_member(uuid) from public, anon;
grant execute on function public.create_direct_conversation(uuid) to authenticated;
grant execute on function public.is_conversation_member(uuid) to authenticated;
