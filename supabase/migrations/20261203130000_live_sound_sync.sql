-- Vlastní zvuky (upozornění, vyplnění, SL, TP) stejné na PC i v telefonu.
-- Dřív ležely jen v prohlížeči zařízení (IndexedDB) a volba tónů v localStorage; čistá reinstalace appky je smazala.
-- Soubory: soukromý bucket `alert-sounds`, složka = uživatel. Seznam: `alert_sound_files`. Volba tónů: `live_sound_settings`.
-- Jen zobrazení/zvuk — nic z toho nesahá na příkazy ani na hlídání upozornění.

insert into storage.buckets (id, name, public, file_size_limit)
values ('alert-sounds', 'alert-sounds', false, 1572864)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists alert_sounds_select_own on storage.objects;
create policy alert_sounds_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'alert-sounds' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists alert_sounds_insert_own on storage.objects;
create policy alert_sounds_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'alert-sounds' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists alert_sounds_update_own on storage.objects;
create policy alert_sounds_update_own on storage.objects
  for update to authenticated
  using (bucket_id = 'alert-sounds' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'alert-sounds' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists alert_sounds_delete_own on storage.objects;
create policy alert_sounds_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'alert-sounds' and (storage.foldername(name))[1] = (select auth.uid())::text);

create table if not exists public.alert_sound_files (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 64),
  name text not null check (char_length(name) between 1 and 80),
  path text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.alert_sound_files enable row level security;

drop policy if exists alert_sound_files_own on public.alert_sound_files;
create policy alert_sound_files_own on public.alert_sound_files
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create table if not exists public.live_sound_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  tones jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.live_sound_settings enable row level security;

drop policy if exists live_sound_settings_own on public.live_sound_settings;
create policy live_sound_settings_own on public.live_sound_settings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.alert_sound_files, public.live_sound_settings from anon;
grant select, insert, update, delete on public.alert_sound_files, public.live_sound_settings to authenticated;
