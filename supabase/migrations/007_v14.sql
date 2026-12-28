create table if not exists public.airzo_v2_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  document_key text not null check (document_key in ('v2', 'focusLog')),
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, document_key)
);

alter table public.airzo_v2_state enable row level security;

drop policy if exists "users manage own v2 state" on public.airzo_v2_state;
create policy "users manage own v2 state" on public.airzo_v2_state
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
