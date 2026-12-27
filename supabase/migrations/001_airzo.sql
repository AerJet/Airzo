create table if not exists public.decks (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.cards (
  id uuid primary key,
  deck_id uuid not null references public.decks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null default 'qa' check (type in ('qa', 'cloze')),
  question text not null,
  answer text not null,
  ease real not null default 2.5,
  interval integer not null default 0,
  due bigint not null default 0,
  reps integer not null default 0,
  lapses integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.decks enable row level security;
alter table public.cards enable row level security;

drop policy if exists "users manage own decks" on public.decks;
create policy "users manage own decks" on public.decks
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "users manage own cards" on public.cards;
create policy "users manage own cards" on public.cards
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
