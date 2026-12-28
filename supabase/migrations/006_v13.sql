-- Airzo v1.3: multi-workspace sync, exams/assignments tracker, calendar events.
-- Heavy PDFs stay in local IndexedDB; only metadata & text sync here.

create table if not exists public.workspaces (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null default 'student' check (type in ('student', 'personal', 'company')),
  name text not null default 'My workspace',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.tracker_items (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  kind text not null default 'exam' check (kind in ('exam', 'assignment')),
  title text not null,
  due_at timestamptz,
  pinned_deck_ids jsonb not null default '[]'::jsonb,
  pinned_note_ids jsonb not null default '[]'::jsonb,
  checklist_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.calendar_events (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  tracker_item_id uuid references public.tracker_items(id) on delete set null,
  category text not null default 'study' check (category in ('class', 'event', 'deadline', 'study')),
  title text not null,
  start_at timestamptz not null,
  end_at timestamptz,
  rrule text,
  reminder_mins integer not null default 15,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

alter table public.decks add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.decks add column if not exists deleted_at timestamptz;
alter table public.cards add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.cards add column if not exists deleted_at timestamptz;
alter table public.notes add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.notes add column if not exists parent_note_id uuid references public.notes(id) on delete set null;
alter table public.notes add column if not exists deleted_at timestamptz;

alter table public.workspaces enable row level security;
alter table public.tracker_items enable row level security;
alter table public.calendar_events enable row level security;

drop policy if exists "users manage own workspaces" on public.workspaces;
create policy "users manage own workspaces" on public.workspaces
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "users manage own tracker items" on public.tracker_items;
create policy "users manage own tracker items" on public.tracker_items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "users manage own calendar events" on public.calendar_events;
create policy "users manage own calendar events" on public.calendar_events
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists decks_workspace_idx on public.decks(workspace_id);
create index if not exists cards_workspace_idx on public.cards(workspace_id);
create index if not exists notes_workspace_idx on public.notes(workspace_id);
create index if not exists tracker_items_workspace_idx on public.tracker_items(workspace_id);
create index if not exists calendar_events_workspace_idx on public.calendar_events(workspace_id);
create index if not exists calendar_events_start_idx on public.calendar_events(start_at);
