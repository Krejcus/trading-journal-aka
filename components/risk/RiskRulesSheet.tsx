// Nastavení pravidel dne (celý list přes obrazovku). Uložení jde službě (`risk-set`), která pravidla ověří a během dne
// pustí jen zpřísnění — appka nic sama nepovoluje (INV-UI-03). Návrh: liquid glass ovládání.
import React, { useMemo, useState } from 'react';
import { GlassActionButton } from '../liquid-glass/glass-action-button';
import { GlassButton } from '../liquid-glass/glass-button';
import { GlassCard } from '../liquid-glass/glass-card';
import { GlassDateReel } from '../liquid-glass/glass-date-reel';
import { GlassSelect } from '../liquid-glass/glass-select';
import { GlassTabs } from '../liquid-glass/glass-tabs';
import { Checkbox } from '../liquid-glass/controls/Checkbox';
import { RangeSlider } from '../liquid-glass/controls/RangeSlider';
import { Switch } from '../liquid-glass/controls/Switch';
import { weakerChanges, type RiskAction, type RiskRules, type RiskStatus, type RiskWindow } from '../../services/rithmic/riskRules';
import { RiskWindowsTimeline } from './LiveRiskChip';
import { minutesOf, pragueTime, usd, windowColor } from './riskView';

type SendRisk = (command: { op: 'risk-status' | 'risk-set' | 'risk-lock-day' } & Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;

const NAMES = ['Londýn', 'New York', 'Odpoledne', 'Večer', 'Asie'];
const PAUSES = [10, 15, 20, 30, 45, 60, 90, 120].map((m) => ({ value: String(m), label: `${m} min` }));
const ACTIONS = [{ value: 'pause', label: 'Pauza' }, { value: 'lock', label: 'Zámek dne' }] as const;
const hh = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

function Panel({ title, hint, children, className = '' }: { title: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <GlassCard className={`rounded-[26px] p-5 ${className}`}>
      <h3 className="text-[17px] font-semibold tracking-tight">{title}</h3>
      {hint && <p className="mt-1 text-[13.5px] opacity-60">{hint}</p>}
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </GlassCard>
  );
}
const Row = ({ children }: { children: React.ReactNode }) => <div className="flex flex-wrap items-center justify-between gap-3">{children}</div>;

function ActionPicker({ label, value, onChange }: { label: string; value: RiskAction; onChange: (next: RiskAction) => void }) {
  return (
    <>
      <Row>
        <span className="text-[14px] font-medium">{label}</span>
        <GlassTabs aria-label={label} size="sm" value={value.kind} onValueChange={(kind) => onChange(kind === 'lock' ? { kind: 'lock' } : { kind: 'pause', minutes: value.kind === 'pause' ? value.minutes : 20 })} options={ACTIONS} />
      </Row>
      {value.kind === 'pause' && <div className="w-full max-w-[220px]"><GlassSelect label="Pauza na" value={String(value.minutes)} onValueChange={(v) => onChange({ kind: 'pause', minutes: Number(v ?? 20) })} options={PAUSES} /></div>}
    </>
  );
}

function WindowsEditor({ rules, set, status }: { rules: RiskRules; set: (patch: Partial<RiskRules>) => void; status: RiskStatus }) {
  const list = rules.windows.list;
  const [sel, setSel] = useState(list[list.length - 1]?.id ?? '');
  const cur = list.find((w) => w.id === sel) ?? null;
  const setList = (next: RiskWindow[]) => set({ windows: { ...rules.windows, list: next } });
  const setWin = (id: string, patch: Partial<RiskWindow>) => setList(list.map((w) => (w.id === id ? { ...w, ...patch } : w)));
  const add = () => {
    const end = Math.max(13 * 60, ...list.map((w) => minutesOf(w.to)));
    const start = Math.min(21 * 60, end + 60);
    const id = `w${Date.now().toString(36)}`;
    setList([...list, { id, name: NAMES.find((n) => !list.some((w) => w.name === n)) ?? `Okno ${list.length + 1}`, from: hh(start), to: hh(Math.min(23 * 60 + 55, start + 90)), on: true }]);
    setSel(id);
  };
  const overlap = (() => {
    const on = list.filter((w) => w.on).sort((a, b) => minutesOf(a.from) - minutesOf(b.from));
    for (let i = 1; i < on.length; i++) if (minutesOf(on[i].from) < minutesOf(on[i - 1].to)) return `${on[i - 1].name} a ${on[i].name}`;
    return null;
  })();
  return (
    <>
      <Row>
        <Switch label="Obchodovat jen v oknech" checked={rules.windows.on} onChange={(on) => set({ windows: { ...rules.windows, on } })} color="#22c55e" />
        <GlassButton size="sm" disabled={list.length >= 4} onClick={add}>+ Přidat okno</GlassButton>
      </Row>
      <RiskWindowsTimeline status={{ ...status, rules }} nowMinutes={status.window.minutes} selected={sel} onSelect={setSel} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {list.map((w) => {
          const len = minutesOf(w.to) - minutesOf(w.from);
          return (
            <button type="button" key={w.id} onClick={() => setSel(w.id)}
              className={`flex items-center gap-3 rounded-2xl p-3 text-left ${w.id === sel ? 'bg-black/10 ring-2 ring-black/20 dark:bg-white/12 dark:ring-white/40' : 'bg-black/5 dark:bg-white/5'}`}>
              <span className="h-9 w-1.5 shrink-0 rounded-full" style={{ background: windowColor(list, w.id), opacity: w.on ? 1 : 0.3 }} />
              <span className="min-w-0 flex-1"><span className="block truncate text-[14.5px] font-semibold">{w.name}</span>
                <span className="block truncate text-[13px] tabular-nums opacity-60">{w.from}–{w.to} · {len > 0 ? `${Math.floor(len / 60)}:${String(len % 60).padStart(2, '0')} h` : 'neplatné'}</span></span>
              {!w.on && <span className="rounded-full bg-black/10 px-2 py-0.5 text-[11px] font-bold opacity-60 dark:bg-white/10">vypnuté</span>}
            </button>
          );
        })}
      </div>
      {overlap && <div className="rounded-2xl bg-amber-500/12 px-3.5 py-2.5 text-[13.5px] font-medium text-amber-700 ring-1 ring-amber-500/30 dark:text-amber-300">Okna {overlap} se překrývají — služba je bere jako jedno delší okno.</div>}
      {cur && (
        <div className="grid grid-cols-1 gap-4 rounded-[22px] bg-black/5 p-4 dark:bg-white/5 md:grid-cols-[1fr_auto_auto]">
          <div className="flex flex-col gap-3">
            <label className="text-[13px] opacity-60" htmlFor="risk-win-name">Název okna</label>
            <input id="risk-win-name" value={cur.name} maxLength={24} onChange={(e) => setWin(cur.id, { name: e.target.value })}
              className="h-11 rounded-xl bg-white/70 px-3 text-[16px] font-semibold outline-none ring-1 ring-black/10 focus:ring-2 focus:ring-indigo-400 dark:bg-white/10 dark:ring-white/15" />
            <Switch label="Okno zapnuté" checked={cur.on} onChange={(on) => setWin(cur.id, { on })} color="#22c55e" size="sm" />
            <div><GlassButton size="sm" disabled={list.length <= 1} onClick={() => { setList(list.filter((w) => w.id !== cur.id)); setSel(list.find((w) => w.id !== cur.id)?.id ?? ''); }}>Odebrat okno</GlassButton></div>
          </div>
          <div><div className="mb-2 text-[13px] opacity-60">Od</div><GlassDateReel key={`${cur.id}f`} mode="time" aria-label={`Začátek okna ${cur.name}`} value={cur.from} onValueChange={(v) => { if (v) setWin(cur.id, { from: String(v).slice(-5) }); }} minuteStep={5} hourCycle={24} locale="cs-CZ" /></div>
          <div><div className="mb-2 text-[13px] opacity-60">Do</div><GlassDateReel key={`${cur.id}t`} mode="time" aria-label={`Konec okna ${cur.name}`} value={cur.to} onValueChange={(v) => { if (v) setWin(cur.id, { to: String(v).slice(-5) }); }} minuteStep={5} hourCycle={24} locale="cs-CZ" /></div>
        </div>
      )}
      <Checkbox label="Po posledním okně uzavřít den" description="Bez toho jde po posledním okně dál obchodovat jen ve dny bez oken" checked={rules.windows.lockAfterLast} onChange={(lockAfterLast) => set({ windows: { ...rules.windows, lockAfterLast } })} color="#f43f5e" />
      <p className="text-[12.5px] opacity-55">Časy jsou pražské. Mezi okny a po nich nový vstup nejde; SL, TP, posuny a zavření fungují vždy.</p>
    </>
  );
}

export default function RiskRulesSheet({ risk, sendRisk, onClose }: { risk: { status: RiskStatus; at: number }; sendRisk: SendRisk; onClose: () => void }) {
  const status = risk.status;
  const [draft, setDraft] = useState<RiskRules>(() => JSON.parse(JSON.stringify(status.rules)) as RiskRules);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<RiskRules>) => setDraft((d) => ({ ...d, ...patch }));
  const tightenOnly = status.tightenOnlySince !== null;
  const weaker = useMemo(() => (tightenOnly ? weakerChanges(status.rules, draft) : []), [tightenOnly, status.rules, draft]);
  const acc = (name: string) => draft.accounts[name] ?? { ownLossUsd: 0, mllBufferUsd: 0, maxContracts: 0 };
  const setAcc = (name: string, patch: Partial<RiskRules['accounts'][string]>) => set({ accounts: { ...draft.accounts, [name]: { ...acc(name), ...patch } } });
  const save = async () => {
    const out = await sendRisk({ op: 'risk-set', rules: draft });
    if (!out.ok) { setError(out.error ?? 'Pravidla se neuložila.'); throw new Error(out.error); }
    setError(null);
  };
  const off = (v: number, unit: string) => (v > 0 ? `${unit === '$' ? usd(v) : `${v}${unit}`}` : 'vypnuto');

  return (
    <div className="fixed inset-0 z-[400] overflow-y-auto text-neutral-900 dark:text-white" role="dialog" aria-modal="true" aria-label="Pravidla dne"
      style={{ background: 'var(--risk-sheet-bg, radial-gradient(60% 50% at 10% 5%, rgba(99,102,241,.35) 0, transparent 60%), radial-gradient(45% 40% at 95% 12%, rgba(236,72,153,.22) 0, transparent 62%), radial-gradient(60% 55% at 75% 105%, rgba(6,182,212,.25) 0, transparent 60%), var(--bg-color, #07080f))', animation: 'riskSheetUp .32s cubic-bezier(.2,.9,.25,1) both' }}>
      <style>{'@keyframes riskSheetUp{from{transform:translateY(36px)}to{transform:none}} html.light-theme [role=dialog][aria-label="Pravidla dne"]{--risk-sheet-bg: radial-gradient(60% 50% at 12% 8%, #c7d2fe 0, transparent 60%), radial-gradient(50% 45% at 92% 18%, #fbcfe8 0, transparent 60%), #eef0f6}'}</style>
      <div className="mx-auto w-full max-w-[1100px] px-4 pb-28 sm:px-8" style={{ paddingTop: 'max(14px, env(safe-area-inset-top))' }}>
        <div className="sticky top-2 z-10 mb-4 flex items-center gap-3">
          <GlassButton size="md" onClick={onClose}>‹ Zpět</GlassButton>
          <div className="min-w-0 flex-1"><div className="truncate text-[22px] font-semibold tracking-tight">Risk a okna</div>
            <div className="truncate text-[12.5px] opacity-60">Hlídá služba na Macu · den končí {pragueTime(status.sessionEnd)}</div></div>
        </div>
        {tightenOnly && <div className="mb-4 rounded-2xl bg-amber-500/12 px-4 py-3 text-[13.5px] font-medium text-amber-700 ring-1 ring-amber-500/30 dark:text-amber-200">Dnes už proběhl obchod: pravidla jdou jen zpřísnit. Mírnější nastavení ulož po konci session.</div>}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <Panel title="Denní limity" hint="Platí pro vstupy z grafu i pro vstup leadera kopírky. Výstupy, SL a TP nikdy neblokují.">
            <Row><Switch label="Hlídat pravidla dne" checked={draft.enabled} onChange={(enabled) => set({ enabled })} color="#22c55e" /></Row>
            <RangeSlider label={`Max ztráta dne: ${off(draft.dailyLossUsd, '$')}`} value={draft.dailyLossUsd} onChange={(dailyLossUsd) => set({ dailyLossUsd })} min={0} max={2000} step={25} color="#f43f5e" />
            {draft.dailyLossUsd > 0 && <p className="-mt-2 text-[12.5px] opacity-60">Při dosažení se den zamkne do konce session (zavírat a posouvat SL/TP jde dál).</p>}
            <RangeSlider label={`Max obchodů: ${off(draft.maxTrades, '')}`} value={draft.maxTrades} onChange={(maxTrades) => set({ maxTrades })} min={0} max={15} step={1} color="#818cf8" />
            {draft.maxTrades > 0 && <Checkbox label="Počítat zvlášť pro každé okno" checked={draft.maxTradesPerWindow} onChange={(maxTradesPerWindow) => set({ maxTradesPerWindow })} color="#818cf8" />}
            <RangeSlider label={`Ztrátové obchody v řadě: ${off(draft.losingStreak, '')}`} value={draft.losingStreak} onChange={(losingStreak) => set({ losingStreak })} min={0} max={5} step={1} color="#f59e0b" />
            {draft.losingStreak > 0 && <ActionPicker label="Pak" value={draft.losingStreakAction} onChange={(losingStreakAction) => set({ losingStreakAction })} />}
            <RangeSlider label={`Zamknout den po zisku: ${off(draft.dailyProfitUsd, '$')}`} value={draft.dailyProfitUsd} onChange={(dailyProfitUsd) => set({ dailyProfitUsd })} min={0} max={3000} step={50} color="#22c55e" />
            <Checkbox label="SL vstupu se musí vejít do zbytku limitu" description="Vstup, jehož SL by riskoval víc, než zbývá do denního limitu, neprojde. Vstup bez SL taky ne." checked={draft.stopWithinLimit} onChange={(stopWithinLimit) => set({ stopWithinLimit })} color="#f43f5e" />
          </Panel>
          <Panel title="Cooldown po obchodu" hint="Vynucená přestávka po zavření obchodu proti revenge vstupům.">
            <Switch label="Cooldown zapnutý" checked={draft.cooldown.on} onChange={(on) => set({ cooldown: { ...draft.cooldown, on } })} color="#818cf8" />
            <Row><span className="text-[14px] font-medium">Kdy</span>
              <GlassTabs aria-label="Kdy cooldown" size="sm" value={draft.cooldown.when} onValueChange={(when) => set({ cooldown: { ...draft.cooldown, when } })} options={[{ value: 'all', label: 'Po každém' }, { value: 'loss', label: 'Jen po ztrátě' }] as const} /></Row>
            <RangeSlider label={`Délka: ${draft.cooldown.minutes} min`} value={draft.cooldown.minutes} onChange={(minutes) => set({ cooldown: { ...draft.cooldown, minutes } })} min={1} max={15} step={1} color="#818cf8" />
            <Checkbox label="Po druhé ztrátě v řadě dvojnásobný" description={`Tedy ${draft.cooldown.minutes * 2} min`} checked={draft.cooldown.doubleAfterSecondLoss} onChange={(doubleAfterSecondLoss) => set({ cooldown: { ...draft.cooldown, doubleAfterSecondLoss } })} color="#818cf8" />
          </Panel>
          <Panel className="lg:col-span-2" title="Obchodní okna" hint="Vstupy jen uvnitř oken. Denní limity platí za celý den přes všechna okna.">
            <WindowsEditor rules={draft} set={set} status={status} />
          </Panel>
          {status.accounts.length > 0 && (
            <Panel className="lg:col-span-2" title="Účty: vlastní limity" hint="Přísnější než limity propky. Hlídá se u účtu, na kterém obchoduješ (graf a leader). Kopie followerů se nefiltrují — u nich hlídá DLL/MLL broker.">
              {status.accounts.map((item) => {
                const a = acc(item.account);
                return (
                  <div key={item.account} className="rounded-2xl bg-black/5 p-4 dark:bg-white/5">
                    <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1"><b className="text-[15px]">{item.account}</b>
                      <span className="text-[13px] tabular-nums opacity-60">do MLL {item.mllLeftUsd === null ? '?' : usd(item.mllLeftUsd)}{!item.counts ? ' · kopie followera' : ''}</span></div>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                      <RangeSlider label={`Vlastní max ztráta: ${off(a.ownLossUsd, '$')}`} value={a.ownLossUsd} onChange={(ownLossUsd) => setAcc(item.account, { ownLossUsd })} min={0} max={2000} step={25} color="#f43f5e" />
                      <RangeSlider label={`Rezerva nad MLL: ${off(a.mllBufferUsd, '$')}`} value={a.mllBufferUsd} onChange={(mllBufferUsd) => setAcc(item.account, { mllBufferUsd })} min={0} max={2000} step={50} color="#f59e0b" />
                      <RangeSlider label={`Max kontraktů na vstup: ${off(a.maxContracts, '')}`} value={a.maxContracts} onChange={(maxContracts) => setAcc(item.account, { maxContracts })} min={0} max={20} step={1} color="#818cf8" />
                    </div>
                  </div>
                );
              })}
            </Panel>
          )}
        </div>
        <div className="sticky bottom-3 z-10 mt-6 flex flex-col items-center gap-2">
          {weaker.length > 0 && <div className="max-w-[560px] rounded-2xl bg-amber-500/15 px-4 py-2.5 text-center text-[13px] font-medium text-amber-700 ring-1 ring-amber-500/30 dark:text-amber-200">Tohle by dnes pravidla zmírnilo a služba to odmítne: {weaker.join(', ')}.</div>}
          {error && <div className="max-w-[560px] rounded-2xl bg-rose-500/15 px-4 py-2.5 text-center text-[13px] font-semibold text-rose-600 ring-1 ring-rose-500/30 dark:text-rose-300">{error}</div>}
          <GlassActionButton material="tinted" className="bg-emerald-500 text-white" size="lg" pendingLabel="Ukládám" successLabel="Uloženo" errorLabel="Neuloženo" onAction={save}>Uložit pravidla</GlassActionButton>
        </div>
      </div>
    </div>
  );
}
