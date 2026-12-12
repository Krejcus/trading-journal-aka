// Ukázkové stránky skleněného studia: každá součástka knihovny Liquid Glass UI
// v kontextu tradingového deníku. Jen ukázka s falešnými daty, nic se neukládá.
import React, { useState } from 'react';
import { GlassCard } from '../liquid-glass/glass-card';
import { GlassButton } from '../liquid-glass/glass-button';
import { GlassActionButton } from '../liquid-glass/glass-action-button';
import { GlassTabs } from '../liquid-glass/glass-tabs';
import { GlassBadge } from '../liquid-glass/glass-badge';
import { GlassSlideToConfirm } from '../liquid-glass/glass-slide-to-confirm';
import { GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '../liquid-glass/glass-button-group';
import { GlassCounter } from '../liquid-glass/glass-counter';
import { GlassDropdownMenu, GlassDropdownMenuTrigger, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuSeparator } from '../liquid-glass/glass-dropdown-menu';
import { GlassMenu, GlassMenuTrigger, GlassMenuContent, GlassMenuItem, GlassMenuCheckboxItem, GlassMenuSeparator, GlassMenuSub, GlassMenuSubTrigger, GlassMenuSubContent, GlassMenuLabel, GlassMenuGroup } from '../liquid-glass/glass-menu';
import { GlassPopover, GlassPopoverTrigger, GlassPopoverContent, GlassPopoverTitle, GlassPopoverDescription, GlassPopoverClose } from '../liquid-glass/glass-popover';
import { GlassAccordion, GlassAccordionList, GlassAccordionItem, GlassAccordionTrigger, GlassAccordionContent } from '../liquid-glass/glass-accordion';
import { GlassCarousel, GlassCarouselSlides, GlassCarouselItem, GlassCarouselControls } from '../liquid-glass/glass-carousel';
import { GlassSearch } from '../liquid-glass/glass-search';
import { GlassInput } from '../liquid-glass/glass-input';
import { GlassSelect } from '../liquid-glass/glass-select';
import { GlassDateReel } from '../liquid-glass/glass-date-reel';
import { GlassDialog, GlassDialogTrigger, GlassDialogContent, GlassDialogTitle, GlassDialogDescription, GlassDialogFooter, GlassDialogClose } from '../liquid-glass/glass-dialog';
import { toast } from '../liquid-glass/glass-toast';
import { Switch } from '../liquid-glass/controls/Switch';
import { Checkbox } from '../liquid-glass/controls/Checkbox';
import { RangeSlider } from '../liquid-glass/controls/RangeSlider';

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const svg = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
export const I = {
  dots: svg('M5 12h.01M12 12h.01M19 12h.01'),
  plus: svg('M12 5v14M5 12h14'),
  share: svg('M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13'),
  star: svg('m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z'),
  trash: svg('M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14'),
  chart: svg('M3 3v18h18M7 15l4-4 3 3 5-6'),
  list: svg('M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'),
  user: svg('M20 21a8 8 0 0 0-16 0M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'),
  bell: svg('M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4'),
  back: svg('M15 18l-6-6 6-6'),
  sync: svg('M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5'),
};

export function Card({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <GlassCard className={`rounded-[28px] p-5 sm:p-6 ${className}`}>{children}</GlassCard>;
}
export function Label({ children }: { children: React.ReactNode }) {
  return <div className="text-[12px] font-semibold uppercase tracking-[0.08em] opacity-55">{children}</div>;
}
function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="px-1">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        {hint && <p className="text-sm opacity-55">{hint}</p>}
      </div>
      {children}
    </section>
  );
}
const pnlClass = (v: number) => (v > 0 ? 'text-emerald-500 dark:text-emerald-300' : v < 0 ? 'text-rose-500 dark:text-rose-300' : 'opacity-60');
const usd = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Math.abs(v))}`;

/* ================= PŘEHLED: akční lišta nad dashboardem ================= */
export function HomeActions() {
  const [balance, setBalance] = useState(51_248);
  const [pinned, setPinned] = useState(true);
  return (
    <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12">
      <Card className="relative lg:col-span-5">
        <div>
          <Label>Zůstatek účtů</Label>
          <GlassBadge className="absolute right-5 top-5 w-[72px]">LIVE</GlassBadge>
        </div>
        <div className="mt-3 text-[40px] font-semibold leading-none tracking-tight tabular-nums">
          <GlassCounter value={balance} locales="cs-CZ" format={{ style: 'currency', currency: 'USD', maximumFractionDigits: 0 }} />
        </div>
        <p className="mt-2 text-sm opacity-55">Číslice rolují jako válec. Zkus přičíst zisk.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <GlassButton size="sm" onClick={() => setBalance(b => b + 240)}>+ 240 $</GlassButton>
          <GlassButton size="sm" onClick={() => setBalance(b => b - 180)}>− 180 $</GlassButton>
          <GlassButton size="sm" material="tinted" className="bg-indigo-500 text-white" onClick={() => setBalance(b => b + 1250)}>Výplata</GlassButton>
        </div>
      </Card>

      <Card className="flex flex-col gap-4 lg:col-span-7">
        <Label>Rychlé akce</Label>
        <div className="flex flex-wrap items-center gap-3">
          <GlassButtonGroup aria-label="Akce s dnem">
            <GlassButtonGroupItem onClick={() => toast('Den připnut', { description: 'Najdeš ho nahoře v deníku' })}>Připnout</GlassButtonGroupItem>
            <GlassButtonGroupItem onClick={() => toast.success('Odkaz zkopírován')}>Sdílet</GlassButtonGroupItem>
            <GlassButtonGroupSeparator />
            <GlassButtonGroupItem reveal="Hvězdička" onClick={() => toast('Označeno hvězdičkou')}>{I.star}</GlassButtonGroupItem>
          </GlassButtonGroup>

          <GlassDropdownMenu>
            <GlassDropdownMenuTrigger>Export</GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent>
              <GlassDropdownMenuItem onSelect={() => toast.success('Export CSV připraven')}>CSV</GlassDropdownMenuItem>
              <GlassDropdownMenuItem onSelect={() => toast.success('PDF report připraven')}>PDF report</GlassDropdownMenuItem>
              <GlassDropdownMenuItem onSelect={() => toast.success('Obrázek dne připraven')}>Obrázek dne</GlassDropdownMenuItem>
              <GlassDropdownMenuSeparator />
              <GlassDropdownMenuItem destructive onSelect={() => toast('Smazání je v ukázce vypnuté')}>Smazat export</GlassDropdownMenuItem>
            </GlassDropdownMenuContent>
          </GlassDropdownMenu>

          <GlassMenu>
            <GlassMenuTrigger aria-label="Další" className="w-12 px-0">{I.dots}</GlassMenuTrigger>
            <GlassMenuContent align="end">
              <GlassMenuGroup>
                <GlassMenuLabel>Dashboard</GlassMenuLabel>
                <GlassMenuItem onSelect={() => toast('Upravit rozložení')}>Upravit rozložení</GlassMenuItem>
                <GlassMenuCheckboxItem value="pinned" checked={pinned} onCheckedChange={setPinned}>Zobrazit cíle</GlassMenuCheckboxItem>
              </GlassMenuGroup>
              <GlassMenuSeparator />
              <GlassMenuSub>
                <GlassMenuSubTrigger>Přepnout účet</GlassMenuSubTrigger>
                <GlassMenuSubContent>
                  <GlassMenuItem onSelect={() => toast('Funded 50K')}>Funded 50K</GlassMenuItem>
                  <GlassMenuItem onSelect={() => toast('Challenge 100K')}>Challenge 100K</GlassMenuItem>
                  <GlassMenuItem onSelect={() => toast('Všechny účty')}>Všechny účty</GlassMenuItem>
                </GlassMenuSubContent>
              </GlassMenuSub>
            </GlassMenuContent>
          </GlassMenu>

          <GlassPopover>
            <GlassPopoverTrigger>Připomenout</GlassPopoverTrigger>
            <GlassPopoverContent>
              <GlassPopoverTitle>Připomenout uzávěrku</GlassPopoverTitle>
              <GlassPopoverDescription>Kdy ti mám připomenout zapsat dnešní den?</GlassPopoverDescription>
              <GlassPopoverClose onClick={() => toast('Připomenu v 22:00')}>Dnes ve 22:00</GlassPopoverClose>
              <GlassPopoverClose onClick={() => toast('Připomenu zítra ráno')}>Zítra ráno</GlassPopoverClose>
            </GlassPopoverContent>
          </GlassPopover>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <GlassActionButton material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" pendingLabel="Stahuji obchody" successLabel="Synchronizováno"
            onAction={async () => { await wait(1600); toast.success('12 nových obchodů', { description: 'Rithmic · Funded 50K' }); }}>
            Synchronizovat
          </GlassActionButton>
          <GlassDialog>
            <GlassDialogTrigger icon={I.plus} iconPosition="start">Zapsat obchod</GlassDialogTrigger>
            <GlassDialogContent>
              <GlassDialogTitle>Zapsat obchod</GlassDialogTitle>
              <GlassDialogDescription>Ukázkový formulář, nic se neuloží.</GlassDialogDescription>
              <div className="flex flex-col gap-3 py-1">
                <GlassInput placeholder="Instrument (např. MNQ)" defaultValue="MNQ" clearLabel="Vymazat" />
                <GlassSelect label="Setup" placeholder="Vyber setup" options={[{ value: 'sweep', label: 'Sweep' }, { value: 'orb', label: 'ORB' }, { value: 'pb', label: 'Pullback' }]} defaultValue="sweep" />
                <GlassInput start="$" placeholder="Výsledek" defaultValue="240" aria-label="Výsledek" />
                <Switch label="Podle plánu" checked onChange={() => {}} />
              </div>
              <GlassDialogFooter>
                <GlassDialogClose>Zrušit</GlassDialogClose>
                <GlassDialogClose variant="solid" onClick={() => toast.success('Obchod zapsán', { description: 'MNQ · Sweep · +240 $' })}>Uložit</GlassDialogClose>
              </GlassDialogFooter>
            </GlassDialogContent>
          </GlassDialog>
        </div>

        <div className="max-w-md">
          <GlassSlideToConfirm pendingLabel="Uzavírám den" successLabel="Den uzavřen" onConfirm={async () => { await wait(1400); toast.success('Den uzavřen', { description: 'Uzávěrka uložena do deníku' }); }}>
            Posuň pro uzavření dne
          </GlassSlideToConfirm>
        </div>
      </Card>
    </div>
  );
}

/* ================= HISTORIE ================= */
const HISTORY = [
  { id: 'h1', day: 'Pá 11. 12.', sym: 'MNQ', setup: 'Sweep', dir: 'Long', pnl: 412, note: 'Čistý sweep Asie, vstup na retestu. Podle plánu.' },
  { id: 'h2', day: 'Pá 11. 12.', sym: 'MNQ', setup: 'ORB', dir: 'Short', pnl: -180, note: 'Vstup moc brzy, nečekal jsem na potvrzení.' },
  { id: 'h3', day: 'Čt 10. 12.', sym: 'MES', setup: 'Pullback', dir: 'Long', pnl: 265, note: 'Trend den, přidal jsem na pullbacku.' },
  { id: 'h4', day: 'St 9. 12.', sym: 'MNQ', setup: 'Sweep', dir: 'Short', pnl: 520, note: 'Nejlepší obchod týdne, TP na denním maximu.' },
  { id: 'h5', day: 'Út 8. 12.', sym: 'MNQ', setup: 'ORB', dir: 'Long', pnl: 0, note: 'Break-even, posunutý SL.' },
];
export function HistoryPage() {
  const [side, setSide] = useState('all');
  const [setup, setSetup] = useState<string | null>(null);
  const rows = HISTORY.filter(r => (side === 'all' || r.dir === side) && (!setup || r.setup === setup));
  return (
    <div className="flex flex-col gap-6">
      <Section title="Hledání" hint="Hledá v obchodech, setupech i poznámkách naráz. Zkus napsat „sweep“ nebo „MNQ“.">
        <div className="w-full max-w-xl"><GlassSearch label="Hledat" placeholder="Hledat obchod, setup, poznámku…"
          layers={[
            { value: 'trades', label: 'Obchody', icon: I.list, items: HISTORY.map(h => ({ value: h.id, label: `${h.sym} ${h.dir} ${usd(h.pnl)}`, description: `${h.day} · ${h.setup}`, keywords: [h.setup, h.sym] })) },
            { value: 'setups', label: 'Setupy', icon: I.chart, items: ['Sweep', 'ORB', 'Pullback'].map(s => ({ value: s, label: s, description: 'Setup' })) },
            { value: 'notes', label: 'Poznámky', icon: I.user, items: HISTORY.map(h => ({ value: `n-${h.id}`, label: h.note, description: h.day })) },
          ]}
          onAction={(item) => { toast(item.label); }} /></div>
      </Section>

      <Section title="Filtry">
        <div className="flex flex-wrap items-center gap-3">
          <GlassTabs aria-label="Směr" value={side} onValueChange={setSide} options={[{ value: 'all', label: 'Vše' }, { value: 'Long', label: 'Long' }, { value: 'Short', label: 'Short' }]} />
          <div className="w-48"><GlassSelect label="Setup" placeholder="Všechny setupy" value={setup} onValueChange={setSetup} options={[{ value: 'Sweep', label: 'Sweep' }, { value: 'ORB', label: 'ORB' }, { value: 'Pullback', label: 'Pullback' }]} /></div>
          {setup && <GlassButton size="sm" onClick={() => setSetup(null)}>Zrušit filtr</GlassButton>}
        </div>
      </Section>

      <Section title="Obchody" hint="Klepni na obchod, rozbalí se poznámka.">
        <GlassAccordion variant="tiles">
          {rows.map(r => (
            <GlassAccordionItem key={r.id} value={r.id}>
              <GlassAccordionTrigger>
                <span className="flex w-full items-center gap-3">
                  <span className="text-sm opacity-55">{r.day}</span>
                  <span className="font-semibold">{r.sym} · {r.dir}</span>
                  <span className="text-sm opacity-55">{r.setup}</span>
                  <span className={`ml-auto font-semibold tabular-nums ${pnlClass(r.pnl)}`}>{usd(r.pnl)}</span>
                </span>
              </GlassAccordionTrigger>
              <GlassAccordionContent>{r.note}</GlassAccordionContent>
            </GlassAccordionItem>
          ))}
        </GlassAccordion>
        {rows.length === 0 && <Card><p className="text-sm opacity-60">Žádný obchod neodpovídá filtru.</p></Card>}
      </Section>
    </div>
  );
}

/* ================= DENÍK ================= */
export function JournalPage() {
  const [mood, setMood] = useState(70);
  const [when, setWhen] = useState<string | null>('2026-12-11T15:35');
  const [rules, setRules] = useState({ plan: true, sl: true, size: false, stop: true });
  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
      <Card className="flex flex-col gap-4">
        <Label>Den</Label>
        <GlassDateReel mode="date" aria-label="Den deníku" value={when} onValueChange={v => setWhen(v as string | null)} min="2025-01-01" max="2027-12-31" locale="cs-CZ" />
        <Label>Čas vstupu</Label>
        <GlassDateReel mode="time" aria-label="Čas vstupu" value={when} onValueChange={v => setWhen(v as string | null)} minuteStep={5} hourCycle={24} locale="cs-CZ" />
      </Card>

      <Card className="flex flex-col gap-4">
        <Label>Pravidla dne</Label>
        <Checkbox label="Obchodoval jsem podle plánu" checked={rules.plan} onChange={v => setRules(r => ({ ...r, plan: v }))} color="#22c55e" />
        <Checkbox label="SL vždy nastavený" checked={rules.sl} onChange={v => setRules(r => ({ ...r, sl: v }))} color="#22c55e" />
        <Checkbox label="Správná velikost pozice" description="Max. 1 % účtu na obchod" checked={rules.size} onChange={v => setRules(r => ({ ...r, size: v }))} color="#22c55e" />
        <Checkbox label="Skončil jsem po 2 ztrátách" checked={rules.stop} onChange={v => setRules(r => ({ ...r, stop: v }))} color="#22c55e" shape="circle" />
        <div className="mt-1 text-sm opacity-60">Splněno {Object.values(rules).filter(Boolean).length} ze 4</div>
      </Card>

      <Card className="flex flex-col gap-4">
        <Label>Jak se cítím</Label>
        <RangeSlider label="Soustředění" value={mood} onChange={setMood} min={0} max={100} color="#818cf8" size="lg" />
        <div className="text-sm opacity-60">{mood < 35 ? 'Spíš unavený, opatrně.' : mood < 70 ? 'V pohodě.' : 'Plně soustředěný.'}</div>
        <Label>Poznámka</Label>
        <GlassInput placeholder="Co dnes fungovalo?" defaultValue="Čekal jsem na sweep, netlačil jsem obchody." clearLabel="Vymazat" />
      </Card>

      <Card className="flex flex-col justify-between gap-4">
        <div>
          <Label>Uzávěrka</Label>
          <p className="mt-2 text-sm opacity-60">Uložit den do deníku. Ukázka, nic se nepošle.</p>
        </div>
        <GlassActionButton material="tinted" className="bg-emerald-500 text-white" pendingLabel="Ukládám" successLabel="Uloženo"
          onAction={async () => { await wait(1200); toast.success('Den uložen do deníku'); }}>
          Uložit den
        </GlassActionButton>
      </Card>
    </div>
  );
}

/* ================= STATISTIKY ================= */
const INSIGHTS = [
  { t: 'Nejlepší setup', v: 'Sweep', d: '62 % úspěšnost · +4 120 $', c: 'from-indigo-500/40 to-cyan-400/30' },
  { t: 'Nejlepší čas', v: '15:30–16:30', d: 'Otevření NY · 71 % zisků', c: 'from-emerald-500/40 to-teal-400/30' },
  { t: 'Pozor na', v: 'Pátky', d: '−640 $ za poslední měsíc', c: 'from-rose-500/40 to-orange-400/30' },
  { t: 'Série', v: '6 zelených dní', d: 'Nejdelší letos', c: 'from-fuchsia-500/40 to-pink-400/30' },
  { t: 'Průměrné R', v: '+0,62 R', d: 'Cíl je +0,5 R', c: 'from-amber-500/40 to-yellow-300/30' },
];
export function StatsPage() {
  const [metric, setMetric] = useState('pnl');
  const bars = metric === 'pnl' ? [420, -180, 960, 310, -90, 640, 820] : metric === 'wr' ? [55, 40, 70, 62, 48, 66, 71] : [0.4, -0.3, 1.1, 0.6, -0.1, 0.8, 0.9];
  const max = Math.max(...bars.map(Math.abs));
  return (
    <div className="flex flex-col gap-6">
      <Section title="Postřehy" hint="Táhni do strany.">
        <GlassCarousel aria-label="Postřehy">
          <GlassCarouselSlides>
            {INSIGHTS.map(x => (
              <GlassCarouselItem key={x.t}>
                <div className={`flex h-48 flex-col justify-between rounded-[28px] bg-gradient-to-br p-6 text-white ${x.c}`}>
                  <div className="text-[12px] font-semibold uppercase tracking-[0.08em] opacity-80">{x.t}</div>
                  <div>
                    <div className="text-3xl font-semibold">{x.v}</div>
                    <div className="mt-1 text-sm opacity-85">{x.d}</div>
                  </div>
                </div>
              </GlassCarouselItem>
            ))}
          </GlassCarouselSlides>
          <GlassCarouselControls />
        </GlassCarousel>
      </Section>

      <Section title="Posledních 7 týdnů">
        <Card>
          <GlassTabs aria-label="Metrika" size="sm" value={metric} onValueChange={setMetric} options={[{ value: 'pnl', label: 'P&L' }, { value: 'wr', label: 'Úspěšnost' }, { value: 'r', label: 'R' }]} />
          <div className="mt-6 flex h-44 items-end gap-3">
            {bars.map((b, i) => (
              <div key={i} className="flex flex-1 flex-col items-center gap-2">
                <div className="w-full max-w-[42px] rounded-full transition-all duration-700" style={{ height: `${Math.max(6, (Math.abs(b) / max) * 150)}px`, background: b >= 0 ? 'linear-gradient(180deg,#a5b4fc,#6366f1)' : 'linear-gradient(180deg,#fda4af,#f43f5e)' }} />
                <div className="text-[11px] font-semibold opacity-55">T{i + 1}</div>
              </div>
            ))}
          </div>
        </Card>
      </Section>
    </div>
  );
}

/* ================= NASTAVENÍ ================= */
export function SettingsPage({ light, onTheme }: { light: boolean; onTheme: () => void }) {
  const [s, set] = useState({ sound: true, push: true, snap: false, privacy: false, haptics: true });
  const [risk, setRisk] = useState(1);
  const [dd, setDd] = useState(60);
  const [currency, setCurrency] = useState<string | null>('USD');
  const [tz, setTz] = useState('prague');
  const sw = (k: keyof typeof s, label: string, color?: string) => (
    <div className="flex items-center justify-between gap-4 py-1">
      <span className="text-[15px]">{label}</span>
      <Switch label="" checked={s[k]} onChange={v => set(x => ({ ...x, [k]: v }))} color={color} />
    </div>
  );
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <Card className="flex flex-col gap-2">
        <Label>Upozornění</Label>
        {sw('sound', 'Zvuk při vyplnění příkazu')}
        {sw('push', 'Push na telefon', '#22c55e')}
        {sw('snap', 'Automatický screenshot grafu', '#f59e0b')}
        {sw('haptics', 'Vibrace', '#a855f7')}
        {sw('privacy', 'Skrýt částky (soukromý režim)', '#ef4444')}
      </Card>

      <Card className="flex flex-col gap-5">
        <Label>Riziko</Label>
        <RangeSlider label={`Riziko na obchod: ${risk.toFixed(1).replace('.', ',')} %`} value={risk} onChange={setRisk} min={0.25} max={3} step={0.25} color="#f43f5e" />
        <RangeSlider label={`Upozornit při ${dd} % denního limitu`} value={dd} onChange={setDd} min={20} max={100} step={5} color="#f59e0b" />
        <p className="text-sm opacity-55">Jen ukázka, skutečné limity se tu nemění.</p>
      </Card>

      <Card className="flex flex-col gap-4">
        <Label>Vzhled a formát</Label>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[15px]">Motiv</span>
          <GlassTabs aria-label="Motiv" size="sm" value={light ? 'light' : 'dark'} onValueChange={v => { if ((v === 'light') !== light) onTheme(); }} options={[{ value: 'light', label: 'Světlý' }, { value: 'dark', label: 'Tmavý' }]} />
        </div>
        <GlassSelect label="Měna" value={currency} onValueChange={setCurrency} options={[{ value: 'USD', label: 'USD $' }, { value: 'EUR', label: 'EUR €' }, { value: 'CZK', label: 'CZK Kč' }]} />
        <div className="flex items-center justify-between gap-4">
          <span className="text-[15px]">Časové pásmo</span>
          <GlassTabs aria-label="Časové pásmo" size="sm" value={tz} onValueChange={setTz} options={[{ value: 'prague', label: 'Praha' }, { value: 'ny', label: 'New York' }]} />
        </div>
      </Card>

      <Card className="flex flex-col gap-4">
        <Label>Účet</Label>
        <GlassInput placeholder="Jméno" defaultValue="Filip" clearLabel="Vymazat" aria-label="Jméno" />
        <GlassAccordion>
          <GlassAccordionList>
            <GlassAccordionItem value="a">
              <GlassAccordionTrigger>Co se děje s daty?</GlassAccordionTrigger>
              <GlassAccordionContent>Obchody zůstávají u tebe v účtu, ukázka nic neposílá.</GlassAccordionContent>
            </GlassAccordionItem>
            <GlassAccordionItem value="b">
              <GlassAccordionTrigger>Jak funguje sklo?</GlassAccordionTrigger>
              <GlassAccordionContent>Každý prvek kreslí WebGL a láme, co je pod ním.</GlassAccordionContent>
            </GlassAccordionItem>
          </GlassAccordionList>
        </GlassAccordion>
        <GlassDialog alert>
          <GlassDialogTrigger material="tinted" className="bg-rose-500 text-white">Odhlásit se</GlassDialogTrigger>
          <GlassDialogContent>
            <GlassDialogTitle>Odhlásit se?</GlassDialogTitle>
            <GlassDialogDescription>V ukázce se nic nestane.</GlassDialogDescription>
            <GlassDialogFooter>
              <GlassDialogClose>Zůstat</GlassDialogClose>
              <GlassDialogClose variant="destructive" onClick={() => toast('Odhlášení je v ukázce vypnuté')}>Odhlásit</GlassDialogClose>
            </GlassDialogFooter>
          </GlassDialogContent>
        </GlassDialog>
      </Card>
    </div>
  );
}
