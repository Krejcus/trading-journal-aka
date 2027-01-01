// Záložka Graf v LIVE napojená na místní proces Rithmicu (jen systém „Rithmic Test").
// Jeden účet mimo kopírku: příkazy jdou místnímu procesu, který je sám ověřuje (LocalExec).
// `copier`, `disarm` a navigace jsou SKUTEČNÉ ze desku — stav kopírky Tradovate, OFF a cesta na
// Dashboard zůstávají vidět i tady (INV-UI-02). Sdílený zámek příkazů desku se sem nepředává.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { liveAutoSnapshots } from '../services/liveAutoSnapshots';
import { createPortal } from 'react-dom';
import { Ban } from 'lucide-react';
import LiveTradingScreenSlot from './LiveTradingScreenSlot';
import type { LiveTradingCopierState, LiveTradingTab } from './LiveTradingScreen';
import { RITHMIC_SOLO_ACCOUNT, useRithmicLocalTrading } from '../hooks/useRithmicLocalTrading';
import { useRithmicAlertWatch } from '../hooks/useRithmicAlertWatch';
import { rithmicLocalUrl } from '../lib/rithmicLocalLink';
import { cmeSessionCloseWarning } from '../lib/cmeSessionClose';
import type { TradeToast } from '../lib/liveTradeToasts';
import { type LiveAccountBarData } from './LiveAccountBar';
import RithmicDefaultAccountPrompt from './RithmicDefaultAccountPrompt';
import { useRithmicAccountBar } from './useRithmicAccountBar';
import LiveRiskChip from './risk/LiveRiskChip';
import { riskLimitLeft } from './risk/riskView';
import { usePublishRiskChart } from './risk/usePublishRiskChart';
import { buildLiveStatusStrip } from '../services/liveStatusStrip';
import type { Trade } from '../types';
import { useJournalLiveFills } from '../hooks/useJournalLiveFills';
import { liveChartFills } from '../hooks/useLiveChartData';
import { withJournalFills } from '../lib/liveFillMarkers';

/** Obrazovka počítá riziko a velikost napevno pro MNQ — jiný kontrakt by dával špatná čísla. */
export function rithmicScreenInstrumentIssue(info: { symbol: string; tickSize: number | null; pointValue: number | null }): string | null {
  if (!info.symbol) return null;
  if (!/^MNQ[FGHJKMNQUVXZ]\d{1,2}$/.test(info.symbol)) return `Místní proces běží na kontraktu ${info.symbol}. Obrazovka umí jen MNQ — spusť ho s --contract MNQ….`;
  if (info.tickSize !== 0.25 || info.pointValue !== 2) return `Kontrakt ${info.symbol} hlásí jiný krok nebo hodnotu bodu, než obrazovka čeká (0,25 / 2 USD).`;
  return null;
}

interface Props {
  simulationUrl?: string;
  open: boolean;
  isDark: boolean;
  tabs: LiveTradingTab[];
  onNavigate: (tab: LiveTradingTab['id']) => void;
  navigationBlocked?: boolean;
  copier: LiveTradingCopierState;
  disarm: React.ComponentProps<typeof LiveTradingScreenSlot>['disarm'];
  onDisarm?: React.ComponentProps<typeof LiveTradingScreenSlot>['onDisarm'];
  onCrash: () => void;
  /** Výběr účtu / skupiny a P&L dne v horní liště (jen zobrazení, zatím jen lokální simulace). */
  accountBar?: LiveAccountBarData | null;
  /** Obchody deníku (karty) a všechny obchody — šipky zavřených obchodů i po restartu služby (jen zobrazení). */
  journalTrades?: readonly Trade[];
  allTrades?: readonly Trade[];
}

const card = (id: string, tone: TradeToast['tone'], badge: string, title: string, line: string): TradeToast => ({ id, at: Date.now(), tone, badge, title, line, pnl: null, accounts: 0, sticky: true, wrapLine: true });

const RithmicLiveChart: React.FC<Props> = ({ open, isDark, tabs, onNavigate, navigationBlocked, copier, disarm, onDisarm, onCrash, simulationUrl, accountBar: accountBarProp = null, journalTrades, allTrades }) => {
  const url = useMemo(() => simulationUrl ?? rithmicLocalUrl(), [simulationUrl]);
  const trading = useRithmicLocalTrading({ url, enabled: open });
  // Upozornění na cenu hlídá služba jen na skutečném trhu (zkušební systém i simulace mají smyšlené ceny).
  const alertsReal = !simulationUrl && trading.system != null && trading.system !== 'Rithmic Test';
  const alertWatch = useRithmicAlertWatch(trading, alertsReal);
  // Lišta účtu: ze zkušební stránky mock účty, jinak skutečný účet služby (jeden, bez skupin; jen zobrazení).
  // Účty přihlášení a skupiny ze služby (§27); starší služba = jeden účet jako dřív.
  const realAccountBar = useRithmicAccountBar(trading);
  // Okna, cooldown / pauza / zámek a pásma pozice z pravidel dne pro vrstvy grafu (jen zobrazení).
  const riskSummary = trading.position?.summary?.kind === 'position' ? trading.position.summary : null;
  const riskEntry = trading.averagePrice ?? riskSummary?.entry ?? null;
  usePublishRiskChart({
    risk: trading.risk, account: trading.accountName ?? null, hasPosition: trading.mayHaveExposure,
    position: riskSummary && riskEntry != null && riskSummary.quantity > 0 ? { side: riskSummary.side, quantity: riskSummary.quantity, entry: riskEntry, stop: riskSummary.stop ?? null, target: riskSummary.target ?? null } : null,
    pointValue: trading.pointValue ?? 2, tickSize: trading.tickSize ?? 0.25,
  });
  // Čip pravidel dne: místo v hlavičce dodá obrazovka (stabilní ref), čip se kreslí portálem (vlastní odpočet).
  const [riskSlot, setRiskSlot] = useState<HTMLElement | null>(null);
  const riskSlotRef = useCallback((node: HTMLElement | null) => setRiskSlot(node), []);
  const accountBar = accountBarProp ?? realAccountBar;
  const [replaying, setReplaying] = useState(false);
  const { link, state, symbol } = trading;
  // Šipky: obchody z paměti služby + zavřené obchody z deníku (8. 12. 2026). Dřív jen služba, takže po
  // jejím restartu nebo výpadku spojení šipky na PC zmizely. Obchod, který služba drží, kreslí služba.
  // Rithmic Test má smyšlené ceny: skutečné obchody z deníku by nad ním lhaly (stejně jako telefon, `appHistory`).
  const journalFills = useJournalLiveFills(trading.system !== null && trading.system !== 'Rithmic Test' ? journalTrades : undefined, allTrades, 'MNQ');
  const serviceFills = trading.liveFills;
  const chartFills = useMemo(() => {
    if (!journalFills.length) return serviceFills;
    const merged = withJournalFills(serviceFills.fills.length ? serviceFills : null, journalFills, symbol);
    if (!merged) return serviceFills;
    // `liveChartFills` bez právě běžícího obchodu nic nekreslí — klíč pro samé dřívější obchody skládáme tady.
    return merged.fills.length ? liveChartFills(merged)
      : { key: JSON.stringify(['journal', merged.symbol ?? null, merged.past]), fills: merged.fills, open: false, ...(merged.symbol ? { symbol: merged.symbol } : {}), ...(merged.past ? { past: merged.past } : {}) };
  }, [journalFills, serviceFills, symbol]);
  // Automatický snímek po vstupu: přechod z nuly na pozici (jen zobrazení, simulace se nefotí).
  const livePositions = state?.positions;
  useEffect(() => { if (!simulationUrl) liveAutoSnapshots().observePositions(livePositions); }, [livePositions, simulationUrl]);
  const instrumentIssue = rithmicScreenInstrumentIssue({ symbol, tickSize: trading.tickSize, pointValue: trading.pointValue });
  const usable = trading.available && !instrumentIssue;
  const linkNote = link !== 'open' ? 'odpojeno' : !trading.helloFresh ? 'připojuji' : !state?.connected ? 'Rithmic odpojen' : trading.silent ? 'neodpovídá' : trading.readOnly ? 'jen čtení' : trading.closeOnly ? 'jen zavírání' : null;
  const systemLabel = simulationUrl && !trading.liveAccount ? 'Lokální simulace · LOCAL-SIM' : [trading.system ?? 'Rithmic', trading.accountName].filter(Boolean).join(' · ');
  const limitsLabel = trading.limits && trading.helloFresh ? `Max. kontraktů · long ${trading.limits.buy} · short ${trading.limits.sell} · příkaz ${trading.limits.order}` : trading.readOnly ? 'Jen čtení — limity se nečtou' : 'Čekám na limity účtu a produktu';
  const lastClose = state?.closes?.filter(item => item.symbol === symbol).at(-1);
  const lastCloseLabel = lastClose && trading.pointValue ? `Poslední zavření · ${new Date(lastClose.at).toLocaleString('cs-CZ')} · ${lastClose.quantity} ks · ${(lastClose.pointsTotal * trading.pointValue).toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} USD před poplatky` : undefined;
  const soloBase = useMemo(() => ({ limitsLabel, quantityLimits: trading.limits ?? undefined, lastCloseLabel, label: `${systemLabel} · ${symbol}${linkNote ? ` · ${linkNote}` : ''}`, statusNote: linkNote, available: usable, singleLeg: true, legsRemovable: trading.legsRemovable, historyFromApp: trading.system !== null && trading.system !== 'Rithmic Test' }), [limitsLabel, trading.limits, lastCloseLabel, systemLabel, trading.system, symbol, usable, linkNote, trading.legsRemovable]);
  // Karta jen pro odmítnutí, které přišlo za tohoto spojení — starší z historie služby se neohlašují znovu.
  const rejectionBaseline = useRef<number | null>(null);
  if (!state) rejectionBaseline.current = null;
  else if (rejectionBaseline.current === null) rejectionBaseline.current = state.rejections.at(-1)?.at ?? 0;
  const lastRejection = state?.rejections.at(-1) ?? null;
  const rejection = lastRejection && rejectionBaseline.current !== null && lastRejection.at > rejectionBaseline.current ? lastRejection : null;
  const blocked = state?.blocked ?? null;
  const uncertainList = trading.uncertain;
  const uncertain = uncertainList.find(item => !item.confirmed) ?? uncertainList.at(-1) ?? null;
  // Výsledek „Potvrdit incident" se nezahazuje: neúspěch dostane vlastní kartu.
  const [ackNote, setAckNote] = useState<{ at: number; text: string } | null>(null);
  const [crashed, setCrashed] = useState(false);
  const crash = useCallback(() => { setCrashed(true); onCrash(); }, [onCrash]);
  const { ack, dismissUncertain } = trading;
  const confirmIncident = useCallback(async () => {
    const reply = await ack();
    setAckNote(reply.ok ? null : { at: Date.now(), text: reply.error ?? 'Potvrzení se nepovedlo.' });
  }, [ack]);
  // Brzda mimo zámek obrazovky: nejistý výsledek hlásí hook (seznam nejistých), neodeslání vlastní karta.
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeNote, setCloseNote] = useState<{ at: number; text: string } | null>(null);
  const { closeNow } = trading;
  const closeRunning = useRef(false);
  const emergencyClose = useCallback(() => {
    if (closeRunning.current) return; // dvojklik před překreslením
    closeRunning.current = true;
    setCloseBusy(true);
    void closeNow().then(result => setCloseNote(result.status === 'blocked' ? { at: Date.now(), text: result.text ?? 'Neodesláno.' } : null)).finally(() => { closeRunning.current = false; setCloseBusy(false); });
  }, [closeNow]);
  const [reduceBusy, setReduceBusy] = useState(false);
  const [reduceNote, setReduceNote] = useState<{ at: number; text: string } | null>(null);
  const { reduceOne } = trading;
  const reduceRunning = useRef(false);
  const reducePart = useCallback(() => {
    if (reduceRunning.current) return; // dvojklik před překreslením
    reduceRunning.current = true;
    setReduceBusy(true);
    // Nejistý výsledek zapisuje spojení mezi nejisté příkazy; tady jen důvod, proč nic neodešlo.
    void reduceOne().then(result => setReduceNote(result.status === 'blocked' ? { at: Date.now(), text: result.text ?? 'Neodesláno.' } : null)).finally(() => { reduceRunning.current = false; setReduceBusy(false); });
  }, [reduceOne]);
  // Nouzové zastavení (jen zobrazení stavu + požadavek službě; vstup odmítá vždy služba sama). Služba posílá stav jen
  // na skutečném účtu (stálý obchod i ruční se souhlasem) — tam je i ovládání.
  const { tradingHalt, tradingBlocked, closeBlocked, changeTradingHalt } = trading;
  const haltControl = tradingHalt != null && !trading.readOnly;
  const [haltBusy, setHaltBusy] = useState(false);
  const [haltNote, setHaltNote] = useState<{ at: number; text: string; unknown?: boolean } | null>(null);
  // Po změně stavu zastavení se kliky chvíli neberou (tlačítko změnilo význam — INV-UI-01, critic P1).
  const haltChangedAt = useRef(0);
  useEffect(() => { haltChangedAt.current = Date.now(); }, [tradingHalt?.halted, tradingHalt?.generation]);
  const haltSettled = () => Date.now() - haltChangedAt.current >= 1_500;
  const stopTrading = useCallback(() => {
    if (haltBusy) return; // zastavení riziko snižuje — bez pojistky proti změně významu (critic P3-B)
    setHaltBusy(true);
    void changeTradingHalt(true).then(result => setHaltNote(result.ok ? null : { at: Date.now(), text: result.error ?? 'Neodesláno.', unknown: result.unknown === true })).finally(() => setHaltBusy(false));
  }, [changeTradingHalt, haltBusy]); // eslint-disable-line react-hooks/exhaustive-deps
  // Povolit = jiné místo + výslovné potvrzení v dialogu s generací, kterou obsluha vidí; odešle se PRÁVĚ ta (critic P2-1).
  const resumeTrading = useCallback(() => {
    const shown = tradingHalt;
    if (haltBusy || !shown?.halted || !haltSettled()) return;
    if (!window.confirm(`Znovu povolit nové vstupy na skutečném účtu?\n\nZastavení: ${shown.reason ?? 'bez důvodu'}\nGenerace: ${shown.generation}`)) return;
    setHaltBusy(true);
    // Dialog blokoval vlákno: nejdřív zpracovat čekající tep služby, pak odeslat (jinak „služba neodpovídá“ — critic P3-A).
    void new Promise<void>((resolve) => { window.setTimeout(resolve, 50); }).then(() => changeTradingHalt(false, shown.generation)).then(result => setHaltNote(result.ok ? null : { at: Date.now(), text: result.error ?? 'Neodesláno.', unknown: result.unknown === true })).finally(() => setHaltBusy(false));
  }, [changeTradingHalt, haltBusy, tradingHalt]); // eslint-disable-line react-hooks/exhaustive-deps
  const resumeOffered = haltControl && tradingHalt?.halted === true && trading.localAdmin && trading.helloFresh && link === 'open';
  // Připojit tlačítko zastavení přímo do levé nástrojové lišty grafu (aby se s ní zasouvalo);
  // při čekání nebo pádu grafu zůstane jako záložní portál na document.body (INV-UI-02).
  const [railSlot, setRailSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!haltControl || !open) { setRailSlot(null); return; }
    const sync = () => {
      const next = document.querySelector<HTMLElement>('[data-rithmic-halt-rail-slot]');
      setRailSlot(prev => (prev === next ? prev : next));
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [haltControl, open, crashed]);
  const haltButtonEl = tradingHalt?.halted
    ? <span data-rithmic-halt-state role="status" aria-label="Obchod zastavený" title={tradingHalt.reason ? `Obchod zastavený: ${tradingHalt.reason}` : 'Obchod zastavený'}
        className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg border border-rose-500 bg-rose-500 text-white shadow-sm"><Ban className="h-4 w-4" /></span>
    : <button type="button" data-rithmic-halt aria-label="Zastavit obchod" disabled={haltBusy || link !== 'open'} onClick={stopTrading}
        title="Zastavit obchod (nouzově zablokovat nové vstupy na skutečném účtu)"
        className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg border transition-colors disabled:opacity-50 ${
          isDark
            ? 'border-rose-500/45 bg-rose-500/15 text-rose-400 hover:bg-rose-500/25'
            : 'border-rose-400/60 bg-rose-50 text-rose-600 hover:bg-rose-100'
        }`}>{haltBusy ? <span className="text-[11px] font-extrabold">…</span> : <Ban className="h-4 w-4" />}</button>;
  // Pevné místo zastavení ve spodní části levé lišty nástrojů; stav + „Povolit…“ sedí odděleně vpravo dole (critic P2-1, P2-4).
  const haltSlot = haltControl ? (
    <>
      {railSlot && !crashed
        ? createPortal(haltButtonEl, railSlot)
        : createPortal(<div className="fixed bottom-[78px] left-[13px] z-[310] flex items-center justify-center">{haltButtonEl}</div>, document.body)}
      {tradingHalt?.halted && createPortal(
        <div className="fixed bottom-[3px] right-[124px] z-[310] flex items-center gap-2">
          <span title={tradingHalt.reason ?? undefined} className={`rounded-md border px-2 py-0.5 text-[11px] font-extrabold ${
            isDark ? 'border-rose-500/60 bg-rose-500/20 text-rose-300' : 'border-rose-500/50 bg-rose-100 text-rose-700'
          }`}>Obchod zastavený</span>
          {resumeOffered && <button type="button" data-rithmic-resume disabled={haltBusy} onClick={resumeTrading}
            title="Znovu povolit nové vstupy (jen na tomto Macu; potvrzení v dialogu)"
            className={`rounded-md border px-2 py-0.5 text-[11px] font-bold transition-colors disabled:opacity-50 ${
              isDark
                ? 'border-white/15 bg-black/40 text-slate-300 hover:text-emerald-400'
                : 'border-slate-300 bg-white text-slate-600 hover:text-emerald-600'
            }`}>Povolit obchod…</button>}
        </div>,
        document.body,
      )}
    </>
  ) : null;
  const stackClass = (index: number) => ['bottom-12', 'bottom-24', 'bottom-[136px]'][Math.min(2, index)];
  const downSince = useRef(0);
  const wasOpen = useRef(false);
  if (link === 'open') wasOpen.current = true;
  else if (wasOpen.current) { wasOpen.current = false; downSince.current = Date.now(); }
  // Konec burzovní seance: denní příkazy (i SL/TP) burza zruší. Upozornění s předstihem, jen když je co ztratit.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const hasPosition = Boolean(trading.state?.positions.some(item => item.symbol === symbol));
  const hasPendingEntry = Boolean(trading.state?.orders.some(order => order.symbol === symbol && order.role === 'entry' && order.status === 'working'));
  const sessionWarning = link === 'open' ? cmeSessionCloseWarning(clock, { position: hasPosition, pendingEntry: hasPendingEntry }) : null;
  const extraToasts = useMemo<TradeToast[]>(() => [
    ...(sessionWarning ? [card('rithmic-session-close', 'amber', 'Pozor', 'Blíží se konec seance', sessionWarning)] : []),
    // Nejistý výsledek příkazu přežije výpadek spojení i odchod ze záložky (drží ho hook mimo komponentu).
    ...uncertainList.map(item => item.confirmed ? card(`rithmic-verified:${item.id}`, 'green', 'Rithmic', 'Broker potvrdil stav příkazu', item.reason) : card(`rithmic-uncertain:${item.id}`, 'amber', 'Pozor', `${item.label}: výsledek NEZNÁMÝ`, `${item.reason} — ověř pozici a příkazy u brokera, nic neopakuj.`)),
    ...(closeNote ? [card(`rithmic-close-now:${closeNote.at}`, 'red', 'Brzda', 'Zavření pozice neodešlo', closeNote.text)] : []),
    ...(reduceNote ? [card(`rithmic-reduce:${reduceNote.at}`, 'amber', 'Pozor', 'Částečné zavření neodešlo', reduceNote.text)] : []),
    // Výpadek hlásí karta jen krátce (po obnově by lhala); trvalý stav nese štítek účtu v hlavičce.
    ...(link !== 'open' ? [{ ...card(`rithmic-link-down:${downSince.current}`, 'red', 'Spojení', 'Místní proces Rithmicu je odpojený', 'Stav v grafu není znám. Příkazy nejdou, dokud se spojení neobnoví.'), sticky: false, ms: 8_000 }] : []),
    // Krátká karta (stav se mění s každým posunem; trvalá by ukazovala staré ceny).
    // Jen pro čtení: příkazy z jiné platformy graf neumí věrně ukázat (role jen odhaduje) → říct to nahlas.
    ...(trading.workingOrders > 0 ? [{ ...card(`rithmic-foreign:${trading.workingOrders}`, 'amber', 'Info', `Na účtu pracuje ${trading.workingOrders} ${trading.workingOrders === 1 ? 'příkaz zadaný' : 'příkazů zadaných'} jinde`, 'Graf je ukazuje tlumenou čarou jen pro zobrazení — z této appky je nejde posunout ani zrušit.'), sticky: false, ms: 10_000 }] : []),
    ...(trading.legsNote ? [{ ...card(`rithmic-legs:${trading.legsNote.replace(/ \([^)]*\)/g, '')}`, 'amber', 'SL/TP', 'Části pozice mají ochranu na různých cenách', `${trading.legsNote}. ${state?.multiEntry === true ? 'Každá část má vlastní čáru a posouvá se zvlášť.' : 'Čára ukazuje tu bližší trhu; posunem srovnáš všechny.'}`), sticky: false, ms: 9_000 }] : []),
    ...(blocked ? [trading.readOnly
      ? card(`rithmic-blocked:${blocked}`, 'amber', 'Info', 'Služba hlásí stav účtu', `${blocked} Účet je připojený jen pro čtení — nic se neposílá.`)
      : card(`rithmic-blocked:${blocked}`, 'red', 'Stop', 'Nové vstupy stojí', `${blocked} Zkontroluj účet a potvrď tlačítkem „Potvrdit incident“.`)] : []),
    ...(ackNote ? [card(`rithmic-ack:${ackNote.at}`, 'red', 'Chyba', 'Incident se nepotvrdil', ackNote.text)] : []),
    ...(tradingHalt?.halted ? [card(`rithmic-halt:${tradingHalt.generation}`, 'red', 'Stop', 'Obchod je nouzově zastavený', tradingHalt.reason ?? 'Nové vstupy nejdou.')]
      : tradingBlocked ? [card(`rithmic-trading-blocked:${tradingBlocked}`, 'amber', 'Pozor', 'Nové vstupy stojí', tradingBlocked)] : []),
    ...(closeBlocked ? [card(`rithmic-close-blocked:${closeBlocked}`, 'red', 'Stop', 'Z appky nejde ani zavřít', `${closeBlocked} — pozici zavři v R|Trader.`)] : []),
    ...(haltNote ? [card(`rithmic-halt-note:${haltNote.at}`, haltNote.unknown ? 'amber' : 'red', haltNote.unknown ? 'Pozor' : 'Chyba', haltNote.unknown ? 'Výsledek nouzového zastavení není znám' : 'Nouzové zastavení se nezměnilo', haltNote.text)] : []),
    ...(rejection ? [card(`rithmic-rejected:${rejection.at}`, 'amber', 'Odmít.', 'Rithmic příkaz odmítl', rejection.reason)] : []),
  ], [sessionWarning, uncertainList, closeNote, reduceNote, link, blocked, ackNote, rejection?.at, rejection?.reason, trading.legsNote, trading.readOnly, trading.workingOrders, tradingHalt?.halted, tradingHalt?.generation, tradingHalt?.reason, tradingBlocked, closeBlocked, haltNote]); // eslint-disable-line react-hooks/exhaustive-deps

  // Brzda se nabízí při otevřeném spojení s procesem — i když ceny stojí nebo proces chvíli mlčí — a vždy,
  // když je co zavírat NEBO se to neví (visící vstup, neznámý stav, nejistý příkaz). Při flat služba vrátí „bez pozice".
  // S výběrem účtu v liště (21. 11., Filip): v klidu se brzda neukazuje — pozice se zavírá × v grafu nebo Shift+X.
  // Sama se vrátí, když běžná cesta nemusí fungovat: nejistý příkaz, neznámý stav / visící vstup bez pozice,
  // služba mlčí nebo nejsou čerstvá data, stop nových vstupů.
  // Pozice bez známé ceny SL: × v grafu ji nezavře („cena SL/TP není známá — nic se neodeslalo“), brzda tedy zůstává.
  // Nechráněná = bez SL, nebo SL kryje jen část pozice (části smí mít různou ochranu nebo žádnou).
  const unprotected = hasPosition && (trading.position?.summary?.kind !== 'position' || trading.position.summary.stop == null
    || (trading.legCoverage != null && trading.legCoverageTotal.stopLoss < trading.position.summary.quantity));
  // Také když × a Shift+X zrovna nejdou: rozběhnutý příkaz (čekají na výsledek), přehrávání grafu, Rithmic odpojený.
  const brakeNeeded = uncertainList.length > 0 || (trading.mayHaveExposure && !hasPosition) || unprotected || trading.commandInFlight || replaying || !trading.available
    || Boolean(blocked) || trading.silent || !trading.helloFresh;
  const offerBrake = (trading.mayHaveExposure || uncertainList.length > 0) && (!accountBar || brakeNeeded);
  const solo = useMemo(() => ({ ...soloBase, alerts: alertsReal, extraOrders: trading.extraOrders, legCoverage: trading.legCoverage, restStop: trading.restStop, ...(trading.readOnly ? {} : { manageOrder: trading.onManageOrder }), ...(link === 'open' && offerBrake && !trading.readOnly ? { emergencyClose: { run: emergencyClose, busy: closeBusy } } : {}),
    ...(usable && trading.reducible ? { reduce: { run: reducePart, busy: reduceBusy, quantity: trading.reducible.quantity } } : {}) }), [soloBase, alertsReal, link, offerBrake, emergencyClose, closeBusy, usable, trading.reducible, reducePart, reduceBusy, trading.extraOrders, trading.onManageOrder, trading.readOnly, trading.legCoverage, trading.restStop]);

  // Skutečný incident kopírky musí být vidět i v prázdném stavu (INV-UI-02 duchem).
  const strip = buildLiveStatusStrip({ status: copier.status, available: copier.available, pending: copier.pending, transport: copier.transport, journalHealth: copier.journalHealth });

  // Prázdný stav jen dokud graf nemá co kreslit; pozdější výpadek obrazovku NEodmontuje (karta + štítek).
  const waiting = !url ? 'Chybí přístupový token místního procesu.'
    : instrumentIssue ?? (trading.marketData ? null
      : link !== 'open' ? 'Místní proces Rithmicu není dostupný — běží scripts/rithmic/devTradeServer.ts?' : 'Čekám na první cenu z Rithmicu…');

  if (!open) return null;
  if (waiting || !trading.marketData) {
    // Záložky zůstávají, aby šlo vždy zpět na Dashboard; vrstva nezakrývá nouzovou lištu.
    return createPortal(
      <div className={`fixed inset-x-0 top-0 z-[300] flex flex-col ${isDark ? 'bg-[#0b0f16] text-slate-300' : 'bg-slate-50 text-slate-700'}`} style={{ bottom: 'var(--live-safety-height, 0px)' }} data-rithmic-empty>
        <nav className="flex h-11 shrink-0 items-center gap-1 border-b border-white/10 px-3" aria-label="LIVE navigace">
          {tabs.map(item => <button key={item.id} type="button" onClick={() => onNavigate(item.id)} className={`rounded-lg px-3 py-1.5 text-[12px] font-bold ${item.id === 'chart' ? 'text-indigo-400' : ''}`}>{item.label}</button>)}
          <span className="flex-1" />
          {strip.notice && <button type="button" onClick={() => onNavigate('overview')} title={strip.notice} className="flex h-[30px] items-center whitespace-nowrap rounded-lg border border-rose-500/60 bg-rose-500/10 px-2.5 text-[11px] font-extrabold text-rose-500">Incident kopírky →</button>}
          {uncertain && <button type="button" disabled={!trading.helloFresh || link !== 'open'} onClick={dismissUncertain} title="Zavřít varování" className="flex h-[30px] items-center whitespace-nowrap rounded-lg border border-amber-500/60 bg-amber-500/10 px-2.5 text-[11px] font-extrabold text-amber-500">{uncertain.confirmed ? 'Zavřít potvrzení' : `${uncertain.label} · výsledek neznámý — ověř u brokera`} ×</button>}
        </nav>
        <div className="grid flex-1 place-items-center px-6 text-center text-[14px]">{waiting ?? 'Čekám na data…'}</div>
        {haltSlot}
      </div>,
      document.body,
    );
  }
  return (
    <>
      <LiveTradingScreenSlot
        open onCrash={crash} isDark={isDark} tabs={tabs} onNavigate={onNavigate} navigationBlocked={navigationBlocked}
        copier={copier} disarm={disarm} {...(onDisarm ? { onDisarm } : {})} group={null}
        position={trading.position} marketData={trading.marketData} solo={solo} copyEvents={trading.events} extraToasts={extraToasts}
        onPlaceEntry={trading.onPlaceEntry} onManageEntry={trading.onManageEntry}
        {...(trading.bareLegTrade && !trading.readOnly ? { bareLegTrade: trading.bareLegTrade, onBareLeg: trading.onBareLeg } : {})}
        manageEntryAvgPrice={trading.averagePrice} manageCloseSupported entryMarketSupported
        entryBareSupported entryBarePendingSupported manageMoveLimitSupported manageMoveBareEntrySupported managePendingLegsSupported
        entryScaleIn={trading.scaleIn}
        entryMaxContracts={trading.maxContracts} entryFrontContract={symbol} manageLeaderAccountId={RITHMIC_SOLO_ACCOUNT} workingOrders={trading.workingView} liveFills={chartFills}
        entryBlockedReason={blocked ? `Nové vstupy stojí: ${blocked}` : trading.entryBlockedReason}
        accountBar={accountBar} onReplayChange={setReplaying} alertWatch={alertWatch.watching}
        riskSlotRef={riskSlotRef} riskLimitLeftUsd={riskLimitLeft(trading.risk, trading.accountName ?? null, Date.now())}
      />
      {riskSlot && trading.risk && !trading.readOnly && !crashed && createPortal(<LiveRiskChip risk={trading.risk} account={trading.accountName ?? null} sendRisk={trading.sendRisk} />, riskSlot)}
      {!crashed && !trading.readOnly && <RithmicDefaultAccountPrompt choices={trading.defaultChoices} isDark={isDark} onChoose={trading.chooseDefaultAccount} />}
      {/* Nejistý příkaz: karta se vrací, dokud uživatel nepotvrdí, že stav u brokera ověřil. */}
      {uncertain && !crashed && createPortal(<button type="button" data-rithmic-verified disabled={!trading.helloFresh || link !== 'open'} onClick={dismissUncertain} title={uncertainList.map(item => `${item.label} · ${item.reason}`).join('; ')}
        className={`fixed left-[76px] z-[310] rounded-lg border border-amber-500/60 bg-amber-500/15 px-3 py-1.5 text-[12px] font-extrabold text-amber-500 hover:bg-amber-500/25 ${stackClass(blocked ? 1 : 0)}`}>{uncertain?.confirmed ? 'Zavřít potvrzení' : 'Stav u brokera ověřen'}</button>, document.body)}
      {/* Zastavení nezávisí na grafu: i po jeho pádu (INV-UI-02). */}
      {haltSlot}
      {/* Pod nouzovou lištou a jejími dialogy (z-350/600); po pádu grafu se nekreslí. */}
      {blocked && !crashed && !trading.readOnly && createPortal(<button type="button" data-rithmic-ack onClick={() => void confirmIncident()}
        className={`fixed left-[76px] z-[310] rounded-lg border border-rose-500/60 bg-rose-500/15 px-3 py-1.5 text-[12px] font-extrabold text-rose-400 hover:bg-rose-500/25 ${stackClass(0)}`}>Potvrdit incident</button>, document.body)}
    </>
  );
};

export default RithmicLiveChart;
