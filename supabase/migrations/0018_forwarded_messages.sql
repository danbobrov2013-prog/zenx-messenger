-- Preserve who originally sent a forwarded message.
alter table public.messages
  add column if not exists forwarded_from_name text
  check (forwarded_from_name is null or char_length(forwarded_from_name) between 1 and 80);

comment on column public.messages.forwarded_from_name is
  'Display label of the original author when this message was forwarded into another conversation.';
