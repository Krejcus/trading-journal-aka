-- Archiv AI mentora: každá zpráva, kresba, příkaz, pravidlo a výsledek z replaye doslova.
-- Schválně bez vazby na backtest_runs: smazání backtestu se archivu nesmí dotknout.
-- Klient smí jen číst a přidávat. Změněný záznam přibude jako další verze (`rev`).
create table if not exists public.mentor_archive (
  seq bigint generated always as identity,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  run_id text not null,
  run_name text not null default '',
  id text not null,
  rev text not null,
  kind text not null,
  -- Kde v replayi Filip byl a kdy to doopravdy napsal.
  market_at timestamptz not null,
  recorded_at timestamptz not null,
  body text not null default '',
  data jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, run_id, id, rev),
  constraint mentor_archive_size check (octet_length(data::text) <= 262144 and char_length(body) <= 20000)
);

create index if not exists mentor_archive_user_seq_idx on public.mentor_archive (user_id, seq);

alter table public.mentor_archive enable row level security;

create policy "mentor_archive_select_own" on public.mentor_archive
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mentor_archive_insert_own" on public.mentor_archive
  for insert to authenticated with check ((select auth.uid()) = user_id);

revoke all on public.mentor_archive from anon, authenticated;
grant select on public.mentor_archive to authenticated;
grant insert (user_id, run_id, run_name, id, rev, kind, market_at, recorded_at, body, data) on public.mentor_archive to authenticated;
