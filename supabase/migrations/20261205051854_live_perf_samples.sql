-- Měření plynulosti LIVE grafu po minutách (snímky, zaseknutí, tick → vykreslení) pro porovnání buildů před/po.
-- Jen měření — nic z toho nesahá na data grafu ani na příkazy. Každý vidí a zapisuje jen své řádky.
create table if not exists public.live_perf_samples (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  at timestamptz not null,
  build text not null check (char_length(build) between 1 and 64),
  device text not null check (device in ('pc', 'phone')),
  data jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.live_perf_samples enable row level security;
create index if not exists live_perf_samples_user_at on public.live_perf_samples (user_id, at desc);

drop policy if exists live_perf_samples_insert_own on public.live_perf_samples;
create policy live_perf_samples_insert_own on public.live_perf_samples
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists live_perf_samples_select_own on public.live_perf_samples;
create policy live_perf_samples_select_own on public.live_perf_samples
  for select to authenticated using (user_id = (select auth.uid()));
