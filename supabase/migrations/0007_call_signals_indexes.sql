create index if not exists call_signals_conversation_id_idx on public.call_signals (conversation_id);
create index if not exists call_signals_sender_id_idx on public.call_signals (sender_id);
