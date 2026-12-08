-- Motiv appky (tmavý / světlý / OLED) stejný na PC i v telefonu, hned po změně.
-- Dřív se motiv přenášel jen v blobu preferences (uložení po 2 s, druhé zařízení
-- ho převzalo až při návratu do appky) a LIVE graf měl vlastní motiv jen v prohlížeči.
-- Jeden řádek na uživatele; Realtime ho pošle ostatním zařízením.
-- Jen zobrazení — nic odsud nesahá na příkazy, kopírku ani riziko.
-- Rollback: alter publication supabase_realtime drop table public.app_theme_settings;
--           drop table public.app_theme_settings; drop function public.app_theme_settings_keep_newer();

create table if not exists public.app_theme_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  theme text not null check (theme in ('dark', 'light', 'oled')),
  -- Čas volby na zařízení (ms od epochy): rozhoduje, která volba je novější.
  changed_at bigint not null check (changed_at > 0),
  updated_at timestamptz not null default now()
);
alter table public.app_theme_settings enable row level security;

drop policy if exists app_theme_settings_own on public.app_theme_settings;
create policy app_theme_settings_own on public.app_theme_settings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.app_theme_settings from public, anon;
grant select, insert, update on public.app_theme_settings to authenticated;

-- Starší volba (zpožděný zápis ze zařízení bez sítě) nikdy nepřepíše novější.
create or replace function public.app_theme_settings_keep_newer() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.changed_at <= old.changed_at then
    return null;
  end if;
  new.updated_at := now();
  return new;
end; $$;
revoke all on function public.app_theme_settings_keep_newer() from public, anon, authenticated;

drop trigger if exists app_theme_settings_keep_newer on public.app_theme_settings;
create trigger app_theme_settings_keep_newer before update on public.app_theme_settings
  for each row execute function public.app_theme_settings_keep_newer();

alter publication supabase_realtime add table public.app_theme_settings;
