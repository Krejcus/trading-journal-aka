-- Obchody z místní služby Rithmicu do historie obchodů (7. 12. 2026).
--
-- Služba na Macu obchod zaznamená (plnění, posuny SL/TP, poplatky); přihlášená appka záznam předá funkci
-- save_rithmic_trade, která v jedné transakci:
--   1. najde journal účet podle jména účtu u Rithmicu (accounts.meta.oauth), nebo ho založí,
--   2. vloží obchod do trades (copierTradeId `journal:rithmic:…` — fakta pak chrání protect_journal_trade_identity,
--      vlastník mění jen hodnocení),
--   3. vloží soukromou historii plnění a ochran do trade_execution_history,
--   4. zapíše záznam do rithmic_journal_records — stejný obchod se podruhé nezaloží (ani z druhého zařízení,
--      ani po smazání obchodu vlastníkem).
-- Nic nemaže a stávající řádky nemění.

create table public.rithmic_journal_records (
  user_id uuid not null references auth.users(id) on delete cascade,
  record_id text not null check (char_length(record_id) between 1 and 300),
  -- Bez cizího klíče: smazaný obchod se nesmí vyzvednutím ze služby založit znovu.
  trade_id uuid not null,
  account_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, record_id)
);

alter table public.rithmic_journal_records enable row level security;
revoke all on public.rithmic_journal_records from anon, authenticated;

comment on table public.rithmic_journal_records is
  'Které záznamy obchodů ze služby Rithmicu už byly uloženy do deníku (idempotence save_rithmic_trade). Jen přes funkci.';

create or replace function public.save_rithmic_trade(p_trade jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_record text;
  v_system text;
  v_account text;
  v_env text;
  v_firm text;
  v_instrument text;
  v_direction text;
  v_date text;
  v_pnl numeric;
  v_ts bigint;
  v_cash numeric;
  v_data jsonb;
  v_history jsonb;
  v_account_id uuid;
  v_trade_id uuid;
  v_created boolean := false;
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_done public.rithmic_journal_records%rowtype;
begin
  if v_user is null then raise exception 'not-authenticated' using errcode = '28000'; end if;
  if p_trade is null or jsonb_typeof(p_trade) <> 'object' or pg_column_size(p_trade) > 1500000 then
    raise exception 'invalid-trade' using errcode = '22023';
  end if;
  v_record := p_trade->>'recordId';
  v_system := p_trade->>'system';
  v_account := p_trade->>'account';
  v_env := p_trade->>'environment';
  v_firm := nullif(left(coalesce(p_trade->>'firm', ''), 60), '');
  v_instrument := p_trade->>'instrument';
  v_direction := p_trade->>'direction';
  v_date := p_trade->>'date';
  v_data := p_trade->'data';
  v_history := p_trade->'history';
  if v_record is null or char_length(v_record) not between 1 and 300
    or v_system is null or char_length(v_system) not between 1 and 80
    or v_account is null or v_account !~ '^[A-Za-z0-9@._+/-]{1,120}$'
    or v_env not in ('demo', 'live')
    or v_instrument is null or v_instrument !~ '^[A-Z0-9]{1,12}$'
    or v_direction not in ('Long', 'Short')
    or jsonb_typeof(p_trade->'pnl') is distinct from 'number'
    or jsonb_typeof(p_trade->'timestamp') is distinct from 'number'
    or jsonb_typeof(v_data) is distinct from 'object'
    or jsonb_typeof(v_history) is distinct from 'object'
    or jsonb_typeof(v_history->'fills') is distinct from 'array'
    or jsonb_typeof(v_history->'protection') is distinct from 'array'
    or jsonb_typeof(v_history->'gaps') is distinct from 'array'
    or jsonb_array_length(v_history->'fills') not between 2 and 400
    or jsonb_array_length(v_history->'protection') > 2000 then
    raise exception 'invalid-trade' using errcode = '22023';
  end if;
  v_pnl := (p_trade->>'pnl')::numeric;
  v_ts := (p_trade->>'timestamp')::numeric::bigint;
  if abs(v_pnl) > 100000000 or v_ts < 1600000000000 or v_ts > v_now + 86400000
    or v_date is null or v_date !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$' then
    raise exception 'invalid-trade' using errcode = '22023';
  end if;
  if jsonb_typeof(p_trade->'cash') = 'number' then
    v_cash := (p_trade->>'cash')::numeric;
    if v_cash <= 0 or v_cash > 100000000 then v_cash := null; end if;
  end if;

  -- Jeden zápis na účet naráz: dvě zařízení se stejným záznamem ani dvojí založení účtu.
  perform pg_advisory_xact_lock(hashtextextended('rithmic-journal:' || v_user::text || ':' || v_system || ':' || v_account, 0));

  select * into v_done from public.rithmic_journal_records r where r.user_id = v_user and r.record_id = v_record;
  if found then
    return jsonb_build_object('status', 'exists', 'tradeId', v_done.trade_id, 'accountId', v_done.account_id);
  end if;

  select a.id into v_account_id
  from public.accounts a
  where a.user_id = v_user
    and a.meta->'oauth'->>'provider' = 'rithmic'
    and a.meta->'oauth'->>'externalAccountId' = v_account
    and a.meta->'oauth'->>'connectionId' = v_system
  order by a.created_at, a.id
  limit 1;

  if v_account_id is null then
    v_account_id := gen_random_uuid();
    v_created := true;
    insert into public.accounts (id, user_id, name, initial_balance, currency, type, status, created_at, meta)
    values (v_account_id, v_user, v_account, coalesce(v_cash, 0), 'USD', 'Funded', 'Active', v_now,
      jsonb_strip_nulls(jsonb_build_object(
        'id', v_account_id, 'name', v_account, 'type', 'Funded', 'status', 'Active', 'currency', 'USD',
        'createdAt', v_now, 'initialBalance', coalesce(v_cash, 0), 'phase', 'Challenge',
        'firmOverride', v_firm,
        'oauth', jsonb_build_object('provider', 'rithmic', 'environment', v_env,
          'externalAccountId', v_account, 'connectionId', v_system, 'firm', v_firm))));
  end if;

  v_trade_id := gen_random_uuid();
  -- Identitu, zdroj a příznaky určuje server; soukromá historie do sdíleného JSONu nepatří.
  v_data := (v_data - array['executionHistory', 'id', 'userId', 'notes', 'journalSupersededBy', 'journalFrozenAt'])
    || jsonb_build_object(
      'accountId', v_account_id, 'instrument', v_instrument, 'direction', v_direction, 'pnl', v_pnl,
      'date', v_date, 'timestamp', v_ts, 'source', 'copier', 'needsReview', true, 'pnlEstimated', false,
      'copierTradeId', 'journal:rithmic:' || v_record);

  insert into public.trades (id, user_id, account_id, instrument, signal, pnl, direction, date, timestamp, data)
  values (v_trade_id, v_user, v_account_id, v_instrument, '', v_pnl, v_direction, v_date, v_ts, v_data);

  insert into public.trade_execution_history (trade_id, user_id, history, source)
  values (v_trade_id, v_user, v_history, 'rithmic-service');

  insert into public.rithmic_journal_records (user_id, record_id, trade_id, account_id)
  values (v_user, v_record, v_trade_id, v_account_id);

  return jsonb_build_object('status', 'saved', 'tradeId', v_trade_id, 'accountId', v_account_id, 'accountCreated', v_created);
end;
$$;

revoke all on function public.save_rithmic_trade(jsonb) from public, anon;
grant execute on function public.save_rithmic_trade(jsonb) to authenticated;

comment on function public.save_rithmic_trade(jsonb) is
  'Uloží zavřený obchod ze služby Rithmicu do deníku vlastníka (trades + trade_execution_history); opakované volání nic nezdvojí.';
