alter table public.cards add column if not exists note_id uuid references public.notes(id) on delete set null;
alter table public.cards add column if not exists note_paragraph integer;
alter table public.cards add column if not exists note_anchor text not null default '';
