import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { trendReady, mentorDone, readMentorContext, readMentorFacts, windowSoon, type MentorFacts, type MentorBar, type MentorLevel, type MentorWatch } from '../services/mentorFacts';
import { gapOrder, orderWaits, type OrderOffer } from '../services/mentorOrder';
import { checkEntryIdea, checkTitle, type Probe } from '../services/mentorCheck';
import { mentorTour, tourEnd, wantsTour, withLateGap, type MentorTour } from '../services/mentorTour';
import { huntFromText, huntPhase, huntPlace, huntStory, readHunt, type MentorHunt } from '../services/mentorHunt';
import { RECALL_OTHER, RECALL_SAME, entryNote, marketEvents, mentorClock, reviewText, setupStory, type InkStory, type MentorAnswer, type MentorNote, nextBand, mentorPrice, type MentorEvent } from '../services/mentorTalk';
import {
  addSteps, changeMentorAnswers, drawingStep, loadMentorAnswers, loadMentorSteps, orderSteps, saveMentorSteps, visibleSteps, type MentorStep,
} from '../services/mentorJournal';
import {
  OWN_LEVEL, guessWatch, mentorAgreement, mentorHistory, mergeAnswers, mergeTalk, playedDays, prepFor, watchGroup,
  knownStrategies, learningSources, sameStrategy, strategyOf, type MentorBias, type MentorHindsight, type MentorLine, type MentorPrep, type MentorRecord, type MentorSource, type MentorStrategy,
} from '../services/mentorTraining';
import { alikeCases, caseData, casesOf, knowScore, prepLessons, readStand, settled, stopsAllowed, visibleCases, type CaseRecord, type Likeness } from '../services/mentorCases';
import { placeStory, recapPlaces, type RecapPlace } from '../services/mentorRecap';
import { AHEAD_MS, entryHints, lastStance, OPEN_AHEAD_SECONDS, openHolds, saidSince, sameTry, stillHolds, type Idea } from '../services/mentorAhead';
import { FULL_STOP, brakeText, hardNo, readDay, holdOffer } from '../services/mentorDay';
import { HTF_DAYS, htfData, htfEdge, readHtf, type MentorHtf } from '../services/mentorHtf';
import { aftermath, hindsightData, hindsightsOf, markedPlace, marketThen, pickPlace, placeRows, placeText, type MarkedPlace } from '../services/mentorHindsight';
import { loadMarketCandles, resolveMarketSymbol } from '../services/marketData';
import { summable, type EntryMeasure } from '../services/mentorLearning';
import { readManage } from '../services/mentorVerdict';
import { bandEvents, drawnPlans, planShape, type DrawnPlan, type PlanOffer } from '../services/mentorPlan';
import { newYorkSessionHour } from '../services/sessionCalendar';
import { MAX_MESSAGE, chatContext, chatExample, lastSim, chatQuestion, partialSay, readChatReply, type ChatReply, type ChatTrigger, type RuleProposal, type WindowReview } from '../services/mentorChat';
import { askAgent, askChatGPT, cloudError, mentorStatus, sendAgentData } from '../services/replayCloud';
import { localStamp, memoryParcels } from '../services/mentorAgentMemory';
import { pickMemories, readMemories, visibleMemories } from '../services/mentorMemory';
import { AGENT_SYSTEM, agentData, agentIntro, agentMessage, agentSay, chatTrigger, isSilent, readAgentReply, type AgentTrigger } from '../services/mentorAgentChat';
import { hasMac, macEvent } from '../services/replayMac';
import { linkReplay } from '../services/replayProfile';
import { useMacResume } from './useMacResume';
import { jpeg, paneMatchesTape, visibleDrawings, type ReadMentorChart } from '../services/replaySight';
import { loadMentorSources } from '../services/mentorHistory';
import { archiveKey, archiveRows, archiveSources, lessonsOfDeleted, loadArchive, loadArchivedKeys, saveArchive, sceneOf } from '../services/mentorArchive';
import type { MemorySource } from '../services/mentorMemory';
import { useMentorDigest } from './useMentorDigest';
import { useMentorVault } from './useMentorVault';
import { useMentorPause } from '../services/mentorLook';
import { createBacktestNoteId, type BacktestNote } from '../services/backtestSessionNotes';
import type { BacktestRun } from '../services/backtestTypes';
import type { Sketch, SketchSink } from '../services/replaySketches';

/** Skok delší než tohle (Go To, návrat po načtení) se nehlásí jako čerstvá událost. */
const FRESH_SECONDS = 15 * 60;
/** Po kolika minutách přehrávání kresby zmizí. */
const MARKS_SECONDS = 3 * 60;
/** Signály hlídače pro rozbor okna. Žádné Filipovo okno není delší. */
const WINDOW_SECONDS = 2 * 3600;
/** Nejkratší rozestup dotazů, které mentor posílá sám, ať replay nevyčerpá limit předplatného. */
const QUIET_MS = 20_000;
/** Na vstupu se mentor učí, proto ho kvůli rozestupu nesmí přejít. */
const QUIET_IDEA_MS = 5_000;
/** Graf se po otevření a přetočení chvíli rovná. */
const WARM_MS = 1_500;
/** Jak dlouho po poslední kresbě si mentor plán přečte. */
const SKETCH_MS = 4_000;
/** Jak často se nové kroky posílají do archivu v účtu. */
const ARCHIVE_MS = 2_000;
/** Po neúspěchu se archiv zkouší znovu, i když Filip zrovna nic nedělá. */
const ARCHIVE_RETRY_MS = 60_000;

export interface MentorShown extends InkStory { key: string; time: number; note?: string }
export type MentorApi = ReturnType<typeof useMentor>;

const signature = (facts: MentorFacts) => JSON.stringify([
  facts.window, facts.session?.start, facts.levels, facts.setups.map(s => [s.level.key, s.level.mine, s.sweep.time, s.attempt, mentorDone(s), s.gap?.closedAt]), facts.next?.level.key,
  facts.trend && [facts.trend.side, facts.trend.breaks.length, facts.trend.gap?.closedAt, facts.trend.touch, facts.trend.bounce?.band], facts.bands.map(b => Math.round(b.price)),
]);

const talkOf = (list: readonly MentorRecord[] | undefined): MentorLine[] => {
  const found = list?.find(record => record.kind === 'chat');
  return found?.kind === 'chat' ? found.talk : [];
};

/** Jak dlouho se mentor vrací k pozici, kterou Filip nakreslil a nezadal. */
const IDEA_SECONDS = 30 * 60;
/** Pozice nakreslená nástrojem u aktuální svíčky. Kresba nad starší historií je studium, ne nápad na vstup. */
/** Než se graf oddálí, kurzory čekají (ms). Po dokreslení chvíli zůstane celý obraz. */
const TOUR_LEAD = 750, TOUR_REST = 900, TOUR_READ = 4_000;
const tourTold = (tour: MentorTour) => `Prohlídku grafu od rána už vidí a tyhle věty k ní má: ${tour.steps.map(step => `${step.title}: ${step.text}`).join(' ')} Závěr: ${tour.end.text} Neopakuj to a nekresli to znovu, řekni jen svůj názor na závěr. `;
const drawnIdea = (sketch: Sketch, time: number): { id: string; time: number; probe: Probe } | null => {
  const [entry, target, stop] = sketch.after;
  if (!entry || !target || !stop || Math.abs(entry.time - time) > IDEA_SECONDS) return null;
  return { id: sketch.drawingId, time, probe: { side: sketch.tool === 'LongPosition' ? 'long' : 'short', entry: entry.price, stop: stop.price, target: target.price, limit: true, from: 'drawing' } };
};

/**
 * Mentor vedle grafu v replayi backtestu. Čte jen odkryté svíčky a stav session, do obchodů
 * nezasahuje: jediné, co smí, je zastavit přehrávání a připsat Filipovo „proč“ do deníku session.
 */
export function useMentor({ enabled, run, bars, owner, chart, pauseReplay, sketchSink, onNote, onRecord: save, onPrep, onOrder, idea = null }: {
  enabled: boolean;
  run: BacktestRun;
  bars: readonly MentorBar[];
  owner: string | null;
  /** Aktivní graf: snímek a kresby pro rozhovor. */
  chart: React.RefObject<ReadMentorChart | null>;
  pauseReplay: React.RefObject<(() => void) | null>;
  sketchSink: React.RefObject<SketchSink | null>;
  onNote: (note: BacktestNote) => void;
  /** Rozpracovaný příkaz v Objednávce, ještě nezadaný. */
  idea?: Probe | null;
  /** Vyplní Objednávku návrhem mentora. Nic nezadá. Vrací, jestli to šlo. */
  onOrder: (order: OrderOffer) => boolean;
  /** Uloží záznam tréninku do stavu session, a tím i do účtu. */
  onRecord: (record: MentorRecord) => void;
  /** Začíná okno a příprava chybí: otevřít panel mentora. */
  /** Začalo okno bez přípravy. */
  onPrep: (call: { id: string; text: string }) => void;
}) {
  const runtime = run.runtimeState, cursor = runtime.replay.cursorTime, playing = runtime.replay.playing;
  const clock = useMemo(() => mentorClock(run.config.timezone || 'Europe/Prague'), [run.config.timezone]);
  const mayPause = useMentorPause();
  const [steps, setSteps] = useState<MentorStep[]>([]);
  const [local, setLocal] = useState<MentorAnswer[]>([]);
  const [others, setOthers] = useState<MentorSource[]>([]);
  const [othersError, setOthersError] = useState(false);
  /** Všechny vzpomínky z účtu, i ze smazaných backtestů. */
  const [archive, setArchive] = useState<MemorySource[]>([]);
  const [archiveError, setArchiveError] = useState(false);
  const [archived, setArchived] = useState(0);
  const vault = useMentorVault(enabled, owner, archived);
  const records = runtime.mentor, closedTrades = runtime.closedTrades, positions = runtime.positions;
  const strategyKey = JSON.stringify(strategyOf(records)), strategy = useMemo(() => JSON.parse(strategyKey) as MentorStrategy | null, [strategyKey]);
  /** Z ostatních backtestů se počítají jen ty se stejnou strategií. */
  const peers = useMemo(() => learningSources(others, strategy), [others, strategy]);
  const strategies = useMemo(() => knownStrategies(others), [others]);
  const history = useMemo(() => mentorHistory([...peers, { id: run.id, mentor: records, closedTrades, positions }]), [closedTrades, peers, positions, records, run.id]);
  const played = useMemo(() => playedDays(others), [others]);
  const playedIn = cursor === null ? null : played.get(newYorkSessionHour(cursor).day) ?? null;
  /** Den známý z jiného backtestu se do učení nepočítá, stejně jako přetočený úsek. */
  const onRecord = useCallback((record: MentorRecord) => save(played.has(newYorkSessionHour(record.time).day) ? { ...record, replayed: true } : record), [played, save]);
  const answers = useMemo(() => mergeAnswers(local, history), [history, local]);
  const [facts, setFacts] = useState<MentorFacts | null>(null);
  const [ready, setReady] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [shown, setShown] = useState<MentorShown | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const [asking, setAsking] = useState<ReadonlySet<string>>(() => new Set());
  const [why, setWhy] = useState<string | null>(null);
  const [focus, setFocus] = useState<number | null>(null);

  const live = useRef({ run, bars, answers, mayPause, clock, steps, history, card, others, archive, strategy });
  live.current = { run, bars, answers, mayPause, clock, steps, history, card, others, archive, strategy };
  // Hodinové svíčky před začátkem načteného replaye. Bez nich mentor vidí jen vyšší rámce z minut.
  const hours = useRef<readonly MentorBar[]>([]), edge = useMemo(() => htfEdge(bars), [bars]);
  const [hoursFor, setHoursFor] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || edge === null) return;
    let gone = false;
    const key = `${run.executionSymbol}:${edge}`;
    void loadMarketCandles({ symbol: resolveMarketSymbol(run.executionSymbol), start: new Date((edge - HTF_DAYS * 86_400) * 1000), end: new Date(edge * 1000), schema: 'ohlcv-1h' })
      .then(({ candles }) => { if (!gone) { hours.current = candles; setHoursFor(key); } }, () => { if (!gone) { hours.current = []; setHoursFor(null); } });
    return () => { gone = true; };
  }, [edge, enabled, run.executionSymbol]);
  /** Vyšší rámce k dané uzavřené minutě. */
  const htfAt = useCallback((cut: number): MentorHtf | null => (live.current.bars.length ? readHtf(live.current.bars, hours.current, cut) : null), [hoursFor]);
  // Průchod session zpětně: místo v grafu, na které se Filip právě dívá.
  const [walking, setWalking] = useState(false), [spot, setSpot] = useState<MarkedPlace | null>(null);
  const walk = useRef(false), walked = useRef<number | null>(null), judged = useRef<MentorHindsight | null>(null);
  walk.current = walking;
  const watched = useMemo(() => {
    const latest = new Map<string, MentorWatch[]>();
    for (const record of records ?? []) if (record.kind === 'prep') latest.set(`${record.day}:${record.session}`, record.watch);
    return [...latest.values()].flat();
  }, [records]);
  /** Hlídání na větu, která Filip nezrušil. Konec i splnění se počítá ze svíček. */
  const hunts = useMemo(() => (records ?? []).flatMap(record => (record.kind === 'hunt' && !record.off ? [record.hunt] : [])), [records]);
  const hunting = useRef(hunts);
  hunting.current = hunts;
  const watch = useRef(watched);
  watch.current = watched;
  const back = useRef<{ id: string; from: number } | null>(null);
  const prompted = useRef(new Set<number>());
  // Kurzor podle posledního kroku replaye. Stav session se za přehrávání překresluje jen dvakrát za sekundu.
  const head = useRef({ cursor, playing });
  const last = useRef<MentorFacts | null>(null);
  const known = useRef<{ orders: Set<string>; positions: Set<string> } | null>(null);
  const story = useRef(0);
  /** Okno, které čeká na rozbor. Rozbor počká, až se zavřou jeho obchody. */
  const [due, setDue] = useState<number | null>(null);

  const failed = useCallback(() => setSaveError(true), []);
  const add = useCallback((added: MentorStep[]) => {
    if (!added.length) return;
    const fresh = added.map(step => (step.kind === 'said' || step.kind === 'reply' || step.kind === 'astra' ? { ...step, scene: sceneOf(last.current, step.time) } : step));
    // Ref napřed: dvě události ve stejném tiku se nesmí přepsat.
    live.current.steps = addSteps(live.current.steps, fresh);
    setSteps(live.current.steps);
    void saveMentorSteps(owner, run.id, fresh).then(() => setSaveError(false), failed);
  }, [failed, owner, run.id]);

  /** Napřed na obrazovku, potom do úložiště: i bez místa v prohlížeči mentor drží odpovědi do zavření. */
  const learn = useCallback((change: (list: MentorAnswer[]) => MentorAnswer[]) => {
    setLocal(list => change([...list]));
    void changeMentorAnswers(owner, change).then(setLocal, failed);
  }, [failed, owner]);

  useEffect(() => {
    if (!enabled) return;
    let gone = false;
    void Promise.all([loadMentorSteps(owner, run.id), loadMentorAnswers(owner)]).then(([saved, memory]) => {
      if (gone) return;
      // Zprávy z jiného prohlížeče leží v účtu.
      const talk = talkOf(live.current.run.runtimeState.mentor).map((line): MentorStep => ({ id: line.id, time: line.time, at: line.at, kind: line.me ? 'said' : 'astra', text: line.text }));
      live.current.steps = addSteps(addSteps(saved, talk), live.current.steps);
      setSteps(live.current.steps); setLocal(memory);
    }, () => { if (!gone) setSaveError(true); }).finally(() => { if (!gone) setReady(true); });
    return () => { gone = true; };
  }, [enabled, owner, run.id]);

  // Zkušenost z ostatních backtestů. Bez ní mentor funguje dál, jen ví méně, a panel to řekne.
  useEffect(() => {
    if (!enabled) return;
    let gone = false;
    // Archiv drží i to, co vzniklo v backtestech, které už Filip smazal.
    const archived = owner ? loadArchive(owner).then(archiveSources, () => { if (!gone) setArchiveError(true); return []; }) : Promise.resolve([]);
    void Promise.all([loadMentorSources(owner, run.id), archived]).then(([list, stored]) => {
      if (gone) return;
      setOthers([...list, ...lessonsOfDeleted(stored, new Set([run.id, ...list.map(source => source.id)]))]); setOthersError(false);
    }, () => { if (!gone) setOthersError(true); });
    void archived.then(stored => { if (!gone) setArchive(stored); });
    return () => { gone = true; };
  }, [enabled, owner, run.id]);

  // Archiv v účtu: každý krok, záznam a výsledek jednou. Porovnává se s tím, co už tam je, takže výpadek nic neztratí.
  const archiving = useRef<{ keys: Set<string> | null; timer?: ReturnType<typeof setTimeout>; busy: boolean }>({ keys: null, busy: false });
  useEffect(() => {
    const mine = archiving.current = { keys: null as Set<string> | null, busy: false, timer: undefined as ReturnType<typeof setTimeout> | undefined };
    return () => clearTimeout(mine.timer);
  }, [enabled, owner, run.id]);
  const archiveLater = useCallback((delay: number) => {
    const mine = archiving.current;
    if (!owner || mine.timer !== undefined || mine.busy) return;
    mine.timer = setTimeout(() => {
      mine.timer = undefined; mine.busy = true;
      const id = run.id, state = live.current.run.runtimeState, sent = live.current.steps;
      const rows = archiveRows({ id, name: live.current.run.name, steps: sent, records: state.mentor ?? [], trades: state.closedTrades, positions: state.positions });
      void (async () => {
        mine.keys ??= await loadArchivedKeys(owner, id);
        const keys = mine.keys;
        const fresh = rows.filter(row => !keys.has(archiveKey(row)));
        await saveArchive(owner, fresh, added => added.forEach(key => keys.add(key)));
        if (fresh.length) setArchived(value => value + 1);
      })().then(() => true, () => false).then(ok => {
        mine.busy = false;
        if (archiving.current !== mine) return;
        setArchiveError(!ok);
        // Co přibylo během ukládání, by jinak čekalo na další krok.
        const now = live.current.run.runtimeState;
        if (!ok) archiveLater(ARCHIVE_RETRY_MS);
        else if (live.current.steps !== sent || now.mentor !== state.mentor || now.closedTrades !== state.closedTrades) archiveLater(ARCHIVE_MS);
      });
    }, delay);
  }, [owner, run.id]);
  useEffect(() => { if (enabled && ready) archiveLater(ARCHIVE_MS); }, [archiveLater, closedTrades, enabled, ready, records, steps]);

  // Rozhovor patří do účtu, ne jen do tohohle prohlížeče. Starší zprávy se doplní při prvním otevření.
  useEffect(() => {
    if (!enabled || !ready) return;
    const lines = steps.flatMap((step): MentorLine[] => (step.kind === 'said' || step.kind === 'astra' ? [{ id: step.id, time: step.time, at: step.at, me: step.kind === 'said', text: step.text }] : []));
    const talk = mergeTalk(talkOf(records), lines);
    if (talk) onRecord({ id: 'chat', kind: 'chat', time: talk[0].time, at: Date.now(), talk });
  }, [enabled, onRecord, ready, records, steps]);

  const show = useCallback((next: InkStory, time: number, note?: string) => {
    story.current += 1;
    setFocus(null);
    setShown({ from: next.from, to: next.to, marks: next.marks, time, note, key: String(story.current) });
  }, []);
  const hide = useCallback(() => { setShown(null); setFocus(null); setWhy(null); }, []);
  const pause = useCallback((reason: string) => {
    if (!live.current.mayPause || !head.current.playing) return;
    pauseReplay.current?.();
    setWhy(reason);
  }, [pauseReplay]);
  const openNote = useCallback((note: MentorNote, time: number) => { setCard(note.id); show(note, time, note.id); }, [show]);

  // Rozhovor s modelem z předplatného přes Astru na Macu. Bez připojení mentor funguje dál jako dřív.
  const [linked, setLinked] = useState(() => hasMac(owner));
  useMacResume(owner, enabled);
  useMentorDigest(enabled, owner, linked, useCallback(() => setArchived(value => value + 1), []));
  const [thinking, setThinking] = useState<ChatTrigger | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  /** Odpověď, která se právě píše. Do deníku jde až celá. */
  const [partial, setPartial] = useState('');
  /** Agent zrovna něco počítá nad daty. */
  const [counting, setCounting] = useState(false);
  /** `on` = na Macu běží agent s Claudem, `null` = ještě nevíme. `epoch` se změní po přetočení zpět i po novém otevření replaye. */
  const agent = useRef<{ on: boolean | null; epoch: string; until: number; known: string | null; sent: Map<string, string> }>({ on: null, epoch: '', until: 0, known: null, sent: new Map() });
  const [linking, setLinking] = useState(false);
  /** Adresa okna Astry, když ho prohlížeč nenechal otevřít sám. */
  const [linkUrl, setLinkUrl] = useState<string | null>(null);
  const call = useRef<{ stop: AbortController; trigger: AgentTrigger; note?: string; at: number; since: number } | null>(null);
  /** Poslední rozkreslený vstup, o kterém mentor přemýšlí dopředu. `tell` ukáže hotový názor, bez něj se ještě píše nebo nevyšel. */
  const ahead = useRef<{ idea: Idea; time: number; tell?: (note: string, at: number) => void } | null>(null);
  const quiet = useRef(0);
  const prepNow = useRef<MentorPrep | null>(null);
  /** Začátek okna, na které se teď připravujeme. Prázdné = příprava je hotová nebo okno neběží. */
  const planning = useRef<number | null>(null);
  /** Míry právě zadaného vstupu. Záznam o něm se v tu chvíli do stavu teprve zapisuje. */
  const justMeasured = useRef<{ id: string; measure: EntryMeasure } | null>(null);
  /** Ranní rozbor chystaný před oknem. `tell` ho ukáže, `done` skončí s dotazem. */
  const early = useRef<{ start: number; facts: MentorFacts; tries: number; done?: Promise<void>; tell?: (at: number) => void } | null>(null);
  useEffect(() => {
    const check = () => {
      setLinked(hasMac(owner)); agent.current.on = null;
      // Nové spojení může mít novou Astru, která rozhovor nezná.
      if (!hasMac(owner)) agent.current.epoch = '';
    };
    check();
    window.addEventListener(macEvent, check);
    return () => window.removeEventListener(macEvent, check);
  }, [owner]);
  useEffect(() => () => { call.current?.stop.abort(); call.current = null; ahead.current = null; setThinking(null); setPartial(''); }, [enabled, owner, run.id]);

  const connect = useCallback(async () => {
    const stop = new AbortController();
    setLinking(true); setChatError(null);
    try {
      await linkReplay('mentor', stop.signal, owner, setLinkUrl);
      const status = await mentorStatus(owner, stop.signal);
      agent.current.on = !!status.agent;
      if (!status.configured) setChatError('Mac je připojený, ale model není přihlášený. Dokonči to v okně Astry na Macu.');
    } catch (error) { setChatError(error instanceof Error ? error.message : cloudError(error)); }
    finally { setLinking(false); setLinkUrl(null); }
  }, [owner]);

  /** Běžící prohlídka a jestli dotaz na pohled navazuje na ni: kresba závěru pak zůstane. */
  const touring = useRef<string | null>(null), toured = useRef(false);
  /** Šipky, které vedou za poslední svíčku. Čtou se z grafu až ve chvíli dotazu. */
  const readPlans = useCallback((at: number): DrawnPlan[] => {
    const pane = chart.current?.(at), now = last.current;
    return pane && now && pane.market === live.current.run.executionSymbol ? drawnPlans(pane.drawings, now, at, live.current.clock) : [];
  }, [chart]);

  /** Co se v okně stalo: vstupy s výsledkem a situace, které hlídač ohlásil. */
  const windowReview = useCallback((start: number): WindowReview => {
    const { run: current, steps: saved, clock: time } = live.current, state = current.runtimeState;
    const cards = saved.flatMap(step => (step.kind === 'note' ? [step.note] : []));
    let window: WindowReview['window'] = null;
    const entries = (state.mentor ?? []).flatMap((record): WindowReview['entries'] => {
      if (record.kind !== 'entry' || record.measure?.start !== start) return [];
      window ??= record.measure.window;
      const order = state.orders.find(o => o.id === record.orderId), parts = state.closedTrades.filter(t => t.positionId === record.orderId), card = cards.findLast(note => note.orderId === record.orderId);
      const risk = parts.reduce((sum, t) => sum + (t.riskAmount || NaN), 0), said = saved.findLast(step => step.kind === 'reply' && step.note === card?.id);
      return [{
        at: time(record.time), side: record.side, entry: parts[0]?.entryPrice ?? order?.limitPrice ?? order?.stopPrice ?? card?.price ?? 0, stop: parts[0]?.initialStopLoss ?? order?.stopLoss, target: parts[0]?.initialTakeProfit ?? order?.takeProfit,
        r: parts.length && risk > 0 && !state.positions.some(p => p.positionId === record.orderId) ? Math.round(parts.reduce((sum, t) => sum + t.pnl, 0) / risk * 100) / 100 : null, best: parts[0]?.mfeR, worst: parts[0]?.maeR,
        said: said?.kind === 'reply' ? said.text.slice(0, 200) : undefined, watcher: card?.title, measure: record.measure,
      }];
    });
    const end = last.current?.time ?? start;
    const signals = saved.flatMap(step => (step.kind === 'market' && step.time >= start && step.time <= Math.min(end, start + WINDOW_SECONDS) && /^market:(trend|done|sweep):/.test(step.id) ? [`${time(step.time)} ${step.tag}: ${step.text}`] : [])).slice(-20);
    return { window, entries: entries.slice(-20), signals };
  }, []);

  /** Poslední zadaný vstup bez verdiktu, dokud není rozhodnutý. Po výsledku už by verdikt nic neznamenal. */
  const unjudged = useRef((_at: number): string | undefined => undefined);
  unjudged.current = at => {
    const state = live.current.run.runtimeState, entry = (state.mentor ?? []).findLast(record => record.kind === 'entry' && record.time <= at);
    if (entry?.kind !== 'entry' || (state.mentor ?? []).some(record => record.kind === 'verdict' && record.orderId === entry.orderId)) return undefined;
    const open = state.positions.some(p => p.positionId === entry.orderId) || state.orders.some(o => o.id === entry.orderId && o.status === 'pending');
    return open && !state.closedTrades.some(t => t.positionId === entry.orderId) ? `entry:${entry.orderId}` : undefined;
  };
  const keepPlan = useRef((_plan: PlanOffer) => {});
  /** Všechny backtesty se stejnou strategií i s tímhle, ve tvaru pro případy. */
  const sourcesNow = useRef((): MentorSource[] => []);
  sourcesNow.current = () => [...peers, { id: run.id, mentor: live.current.run.runtimeState.mentor, closedTrades: live.current.run.runtimeState.closedTrades, positions: live.current.run.runtimeState.positions }];
  /** Podoba vstupu ve stejných číslech, jaká mají všechny dřívější. */
  const shapeOf = useCallback((order: Idea, at: MentorFacts): EntryMeasure | undefined => entryNote({
    facts: at, bars: live.current.bars, clock: live.current.clock, answers: [], lossAt: live.current.run.runtimeState.closedTrades.findLast(t => t.pnl < 0 && t.exitTime <= at.time)?.exitTime,
    order: { id: 'case', ...order },
  }).measure, []);
  const alikeTo = useCallback((shape: EntryMeasure, at: number, own?: string): Likeness => alikeCases(visibleCases(casesOf(sourcesNow.current(), at), at).filter(item => item.id !== own), shape), []);
  const stopsLeft = useRef((): number => 0);
  /** Situace, ve kterých by šlo vstoupit, podle události, která je ohlásila. */
  const spots = useRef(new Map<string, { time: number; shape: EntryMeasure; like: Likeness; order?: OrderOffer }>());
  /** Mentorův vlastní rozbor na začátku okna. Dokud ho neřekne, Filipův plán se nečte. */
  const [opening, setOpening] = useState<{ start: number; sent?: boolean } | null>(null);
  /** Neshoda, ze které si má mentor něco vzít, jakmile domluví. */
  const [lessonFrom, setLessonFrom] = useState<{ id: string; text: string } | null>(null);
  const openingNow = useRef(false);
  openingNow.current = !!opening;
  const myPrep = useCallback((at: number | null = planning.current) => {
    const found = at === null ? undefined : live.current.run.runtimeState.mentor?.find(record => record.id === `myprep:${at}`);
    return found?.kind === 'myprep' ? found : undefined;
  }, []);
  /** Zeptá se modelu. Filipova zpráva má přednost před dotazem, který mentor poslal sám. */
  const ask = useCallback(async (trigger: AgentTrigger, message: string, noteId?: string, reviewed?: number, about?: string) => {
    const now = last.current, at = head.current.cursor;
    if (!hasMac(owner) || !now || at === null) return;
    if (call.current) {
      if (trigger === 'warm' || trigger === 'early' || (trigger === 'draft' && call.current.trigger !== 'draft')) return;
      const mine = trigger === 'message' || trigger === 'hindsight' || (trigger === 'plan' && !!message);
      if (!mine && ((trigger === 'market' && call.current.trigger !== 'draft') || ['message', 'hindsight', 'view', 'plan', 'review', 'loss', 'open', 'lesson'].includes(call.current.trigger))) return;
      call.current.stop.abort();
    }
    if (trigger === 'market' && Date.now() - quiet.current < (about && spots.current.has(about) ? QUIET_IDEA_MS : QUIET_MS)) return;
    const silent = isSilent(trigger);
    if (!silent) quiet.current = Date.now();
    // Chystaný vstup může Filip zadat, než odpověď doběhne. Pak se z ní stane odpověď na vstup, proto se spoušť čte až z `mine`.
    const mine: NonNullable<typeof call.current> = { stop: new AbortController(), trigger, note: noteId, at, since: Date.now() };
    const quietly = () => isSilent(mine.trigger);
    let first = 0;
    if (!silent) toured.current = trigger === 'view' && !!touring.current;
    call.current = mine;
    if (!silent) { setThinking(trigger as ChatTrigger); setChatError(null); }
    setPartial('');
    try {
      const { bars: source, run: current, history: past, clock: time, steps: saved } = live.current, state = current.runtimeState;
      const pane = chart.current?.(at);
      const matches = !!pane && !pane.animating && paneMatchesTape(pane, source as Parameters<typeof paneMatchesTape>[1], at, current.executionSymbol);
      const sideOf = (side: string): 'long' | 'short' => (side === 'buy' || side === 'long' ? 'long' : 'short');
      // Svůj rozbor říká první. Jeho plán ani kresby přitom vidět nesmí, jinak by jen opakoval, co v nich je.
      const blind = trigger === 'open' || trigger === 'early' || (trigger === 'warm' && planning.current !== null && !myPrep());
      const plans = blind ? [] : readPlans(at), begun = trigger === 'plan' || trigger === 'open' ? planning.current ?? undefined : undefined;
      const stamp = localStamp(current.config.timezone || 'Europe/Prague'), htfOf = (cut: number) => { const read = htfAt(cut); return read ? htfData(read, stamp) : undefined; };
      const place = trigger === 'hindsight' ? judged.current : null, then = place && readMentorFacts(source, place.place.from - 60, watch.current);
      if (trigger === 'hindsight' && (!place || !then)) { setChatError('Na tomhle místě nemám načtené svíčky, tvůj názor jsem ale uložil.'); return; }
      const entered = noteId && state.mentor?.find(record => record.kind === 'entry' && record.id === noteId);
      const shape = trigger === 'market' ? spots.current.get(about ?? '')?.shape : trigger === 'draft' && ahead.current ? shapeOf(ahead.current.idea, now)
        : entered && entered.kind === 'entry' ? entered.measure : noteId && justMeasured.current?.id === noteId ? justMeasured.current.measure : trigger === 'message' ? [...spots.current.values()].findLast(row => row.time <= at && at - row.time <= FRESH_SECONDS)?.shape : undefined;
      const input = {
        cases: shape && caseData(alikeTo(shape, now.time, noteId), localStamp(current.config.timezone || 'Europe/Prague')), preps: trigger === 'open' || trigger === 'early' ? prepLessons(sourcesNow.current(), now.time) : undefined,
        strategy: live.current.strategy, htf: htfOf(now.time), hindsights: hindsightData(past.hindsights.filter(item => item.id !== place?.id), at, stamp),
        spot: place && then ? { misto: { ...place.place, from: time(place.place.from), vzal_by: place.take, proc: place.text }, facts: then, htf: htfOf(then.time), potom: aftermath(place.place, source, at) ?? undefined } : undefined,
        trigger: chatTrigger(trigger), plans, before: past.preps, entries: summable(past.entries, now.time), day: readDay(state, at), refused: past.refused, review: reviewed === undefined ? undefined : windowReview(reviewed),
        symbol: current.executionSymbol, bars: source, facts: now, clock: time, rules: past.rules, verdicts: past.verdicts, steps: visibleSteps(saved, at), hunts: hunting.current.filter(hunt => hunt.since <= now.time && hunt.until > now.time),
        orders: [
          ...state.orders.filter(o => !o.reduceOnly && o.status === 'pending').map(o => ({ side: sideOf(o.side), entry: o.limitPrice ?? o.stopPrice ?? now.price, stop: o.stopLoss, target: o.takeProfit, state: `čeká ${o.type}` })),
          ...state.positions.map(p => ({ side: sideOf(p.side), entry: p.averagePrice, stop: p.stopLoss, target: p.takeProfit, state: 'otevřená pozice', ted: Math.round((now.price - p.averagePrice) * (sideOf(p.side) === 'long' ? 1 : -1) * 4) / 4 })),
          ...(trigger === 'draft' && ahead.current ? [{ side: ahead.current.idea.side, entry: ahead.current.idea.entry, stop: ahead.current.idea.stop, target: ahead.current.idea.target, state: `návrh ${ahead.current.idea.limit ? 'limit' : 'market'}` }] : []),
        ],
        prep: !blind && prepNow.current && !prepNow.current.skipped ? { bias: prepNow.current.bias, watch: prepNow.current.watch.map(({ name, price, why, tags }) => ({ name, price, why, tags })) } : null,
        drawings: !blind && pane && pane.market === current.executionSymbol ? visibleDrawings(pane, at) : undefined, frame: pane?.frame,
      };
      const image = matches && !blind ? jpeg(pane.screenshot(), 500_000) : undefined;
      const memory = agent.current;
      memory.on ??= !!(await mentorStatus(owner, mine.stop.signal)).agent;
      let answer: ChatReply;
      if (memory.on) {
        // Agent si pamatuje, co viděl. Po přetočení zpět by znal budoucnost, proto začne nový.
        if (!memory.epoch || at < memory.until) { memory.epoch = crypto.randomUUID(); memory.known = null; memory.sent = new Map(); }
        memory.until = at;
        const next = agentMessage(input, trigger, message, memory.known);
        const session = `${current.id}:${memory.epoch}`, zone = current.config.timezone || 'Europe/Prague';
        const held = await sendAgentData(owner, session, agentData(current.executionSymbol, zone, now.time, source, past.entries), mine.stop.signal);
        // Aktuální backtest je první, u stejné vzpomínky platí jeho podoba. Na Mac jdou jen vzpomínky, které v téhle chvíli replaye nic neprozradí. Když Astra běžela znovu, pošlou se celé.
        const stored = [...live.current.others, ...live.current.archive], own = new Set(sameStrategy(stored, live.current.strategy));
        // Pravidla jiné strategie by se tvářila jako platná. Rozhovory zůstávají, ty jen vysvětlují.
        const memories = readMemories([{ id: current.id, name: current.name, mentor: state.mentor, closedTrades: state.closedTrades, positions: state.positions },
          ...stored.map(source => (own.has(source) ? source : { ...source, mentor: source.mentor?.filter(record => record.kind !== 'rule' && record.kind !== 'refuse') }))]);
        if (held !== memory.sent.size) memory.sent = new Map();
        const parcels = memoryParcels(memory.sent, visibleMemories(memories, now.time));
        try { for (const parcel of parcels) await sendAgentData(owner, session, parcel, mine.stop.signal, 'memory'); }
        catch (error) { memory.sent = new Map(); throw error; }
        const known = pickMemories(memories, { text: message, levels: input.prep?.watch.map(({ name }) => name) }, now.time, localStamp(zone));
        const reply = await askAgent(owner, { session, system: AGENT_SYSTEM, intro: agentIntro(input, known), message: next.text, image }, mine.stop.signal, event => {
          if (!first && agentSay(event.text)) first = Date.now();
          if (call.current === mine && !quietly()) { setPartial(agentSay(event.text)); setCounting(event.working !== undefined); }
        });
        memory.known = next.known;
        if (trigger === 'warm') return;
        answer = readAgentReply(reply, input);
      } else {
        if (silent) return;
        answer = readChatReply(await askChatGPT(owner, chatQuestion(trigger as ChatTrigger, message), { context: chatContext(input), image }, mine.stop.signal, text => { if (call.current === mine) setPartial(partialSay(text)); }), input);
      }
      // Názor přijde až po prohlídce, na kterou navazuje.
      if (trigger === 'view') await tourOver.current?.wait;
      if (call.current !== mine) return;
      // Názor a tip k situaci se zapíšou hned, i když mentor mlčí. Podle nich se pozná, jak Filipa zná.
      const spot = trigger === 'market' && about && !state.positions.length ? spots.current.get(about) : undefined;
      const bought = answer.verdict === 'take', stops = spot && bought && settled(spot.like) !== true && stopsLeft.current() > 0;
      if (spot) onRecord({ id: `case:${about}`, kind: 'case', time: at, at: Date.now(), about: about!, side: spot.shape.side, shape: spot.shape, order: spot.order && { entry: spot.order.entry, stop: spot.order.stop, target: spot.order.target }, mine: bought, guess: answer.guess ?? settled(spot.like) ?? undefined, ...(stops ? { asked: true } : {}) });
      if (trigger === 'lesson') {
        const from = live.current.run.runtimeState.mentor?.find(record => record.id === about);
        if (!answer.lesson || (from?.kind !== 'case' && from?.kind !== 'myprep')) return;
        onRecord({ ...from, lesson: answer.lesson });
        add([{ id: `astra:${Date.now()}`, kind: 'astra', time: at, at: Date.now(), text: `Příště: ${answer.lesson}`, lesson: from.id }]);
        return;
      }
      if (!answer.say) { if (trigger !== 'market' && !quietly()) setChatError('Odpověď nešla přečíst. Zkus to napsat znovu.'); return; }
      const tell = (trigger: ChatTrigger, noteId: string | undefined, at: number, took: { first: number; all: number }) => {
      const start = trigger === 'plan' ? begun : trigger === 'open' ? planning.current ?? begun : undefined;
      // Na událost trhu mluví, jen když by vstup sám vzal, nebo když chce něco udělat s otevřenou pozicí.
      const event = trigger === 'market' ? saved.find(step => step.id === about) : undefined, idea = event?.kind === 'market' && event.quiet ? event : undefined;
      const opened = state.positions[0], manage = opened && trigger === 'market' ? readManage(answer.say) : undefined;
      if (trigger === 'market' && (opened ? !manage : answer.verdict !== 'take')) return;
      const offered = idea && (!opened || manage === 'flip') ? idea : undefined;
      if (trigger === 'market' && (!spot || stops)) pause(manage === 'exit' ? 'z tohohle bych šel ven' : manage === 'flip' ? 'pozici bych otočil' : manage ? 'mám k pozici poznámku' : 'tenhle vstup bych bral');
      const id = `astra:${Date.now()}`;
      // Verdikt platí ke vstupu, na který se ptám, nebo k poslednímu, který ho ještě nemá (dotaz na vstup mohla přerušit zpráva).
      const waiting = trigger === 'entry' ? noteId : trigger === 'message' ? unjudged.current(at) : undefined, orderId = answer.verdict && waiting ? waiting.replace(/^entry:/, '') : undefined;
      if (orderId) {
        onRecord({ id: `verdict:${orderId}`, kind: 'verdict', time: at, at: Date.now(), orderId, verdict: answer.verdict!, text: answer.say });
        if (answer.verdict === 'skip') pause('tenhle vstup bych nebral');
      }
      const session = last.current?.session, mine = trigger === 'open' && start !== undefined && session?.start === start ? `myprep:${start}` : undefined;
      if (mine) onRecord({ id: mine, kind: 'myprep', time: at, at: Date.now(), day: session!.day, session: session!.window, text: answer.say, bias: answer.plan?.bias });
      add([{ id, kind: 'astra', ...(spot ? { ask: `case:${about}` } : {}), ...(mine ? { mine } : {}), time: at, at: Date.now(), text: answer.say, story: answer.story ?? offered?.story, order: answer.order ?? offered?.order, rule: answer.rule, held: answer.held, review: reviewed, note: noteId ?? (orderId ? waiting : undefined), about, ...(answer.verdict ? { verdict: answer.verdict } : {}), ...(answer.rule ? { example: chatExample(input, input.drawings, plans, lastSim(input.steps)) } : {}), ...(trigger === 'view' ? { view: true } : {}), took, ...(start !== undefined ? { start } : {}), ...(answer.plan ? { plan: answer.plan } : {}) }]);
      // Plán, který Filip řekl nebo nakreslil, platí hned. Upravit ho jde v rozhovoru i ručně.
      if (answer.plan && (trigger === 'plan' ? message || plans.length : trigger === 'message' || trigger === 'entry')) keepPlan.current(answer.plan);
      const differs = trigger === 'plan' && message ? myPrep(start ?? null) : undefined;
      if (differs?.diff && !differs.lesson) setLessonFrom({ id: differs.id, text: `Před session jsi řekl: ${differs.text} Filip na to: ${differs.diff}` });
      if (answer.hunt) started.current(answer.hunt, message);
      // Kreslí se jen k chvíli, ve které replay pořád je.
      const story = answer.story ?? offered?.story;
      if (story && !(trigger === 'view' && toured.current) && head.current.cursor !== null && head.current.cursor >= at && head.current.cursor - at <= MARKS_SECONDS) show(story, at, noteId);
      };
      const ended = Date.now();
      if (mine.trigger === 'early') {
        if (early.current) early.current.tell = shown => tell('open', undefined, shown, { first: 0, all: 0 });
        return;
      }
      if (mine.trigger === 'draft') {
        if (ahead.current) ahead.current.tell = (note, entered) => tell('entry', note, entered, { first: 0, all: 0 });
        return;
      }
      tell(mine.trigger as ChatTrigger, mine.note, mine.at, { first: Math.max(0, (first || ended) - mine.since), all: ended - mine.since });
    } catch (error) {
      if (call.current === mine && !mine.stop.signal.aborted && !quietly()) setChatError(error instanceof Error && error.name === 'Error' ? error.message : cloudError(error));
    } finally {
      if (call.current === mine) { call.current = null; setThinking(null); setPartial(''); setCounting(false); }
    }
  }, [add, alikeTo, chart, htfAt, myPrep, onRecord, owner, pause, readPlans, shapeOf, show, windowReview]);
  useEffect(() => {
    if (!lessonFrom || thinking || !linked) return;
    setLessonFrom(null);
    void ask('lesson', lessonFrom.text, undefined, undefined, lessonFrom.id);
  }, [ask, lessonFrom, linked, thinking]);
  useEffect(() => {
    if (!opening || opening.sent || thinking) return;
    setOpening({ ...opening, sent: true });
    const made = early.current, now = last.current, at = head.current.cursor;
    early.current = null;
    if (made && now && at !== null && made.start === opening.start && openHolds(made.facts, now)) {
      if (made.tell) { quiet.current = Date.now(); made.tell(at); setOpening(null); return; }
      const running = call.current;
      if (running?.trigger === 'early' && made.done) {
        quiet.current = Date.now();
        Object.assign(running, { trigger: 'open', at, since: Date.now() });
        setThinking('open'); setChatError(null);
        void made.done.finally(() => setOpening(null));
        return;
      }
    }
    // Rozbor vzniká bez obrázku grafu, proto nečeká, až se dokreslí poslední svíčka.
    if (call.current?.trigger === 'early') { call.current.stop.abort(); call.current = null; }
    void ask('open', '').finally(() => setOpening(null));
  }, [ask, opening, thinking]);
  // Chystá rozbor pár minut před oknem. Když se do té doby něco změní, zkusí to ještě jednou, víc limit Clauda nestojí.
  useEffect(() => {
    if (!enabled || !ready || !linked || !facts || agent.current.on === false || !live.current.history.rules.length) return;
    const soon = windowSoon(facts.time, OPEN_AHEAD_SECONDS), made = early.current;
    if (!soon || myPrep(soon.start)) return;
    const same = made?.start === soon.start ? made : null;
    if (same && (same.tries >= 2 || openHolds(same.facts, facts))) return;
    const begin = () => {
      if (call.current && call.current.trigger !== 'early') return false;
      call.current?.stop.abort(); call.current = null;
      const next: NonNullable<typeof early.current> = { start: soon.start, facts, tries: (same?.tries ?? 0) + 1 };
      early.current = next; next.done = ask('early', '');
      return true;
    };
    // Při přehrávání chodí svíčky rychle, proto začne hned.
    if (begin()) return;
    let timer = setTimeout(function next() { if (!begin()) timer = setTimeout(next, 500); }, 500);
    return () => clearTimeout(timer);
  }, [ask, enabled, facts, linked, myPrep, ready]);
  useEffect(() => () => { early.current = null; setOpening(null); setLessonFrom(null); spots.current.clear(); }, [enabled, owner, run.id]);
  /** Názor na právě zadaný vstup. Když o něm mentor přemýšlel už při kreslení, použije to. */
  const judgeEntry = useCallback((idea: Idea, message: string, noteId: string) => {
    const made = ahead.current, at = head.current.cursor;
    ahead.current = null;
    if (made && at !== null && stillHolds(made, idea, last.current?.time ?? at)) {
      if (made.tell) { quiet.current = Date.now(); made.tell(noteId, at); return; }
      const running = call.current;
      if (running?.trigger === 'draft') {
        quiet.current = Date.now();
        Object.assign(running, { trigger: 'entry', note: noteId, at, since: Date.now() });
        setThinking('entry'); setChatError(null);
        return;
      }
    }
    void ask('entry', message, noteId);
  }, [ask]);
  /** Uložený plán platí, dokud Filip nenapíše něco o opačném směru. Potom o něm nerozhoduje kód, ale mentor. */
  const planFor = useCallback((side: 'long' | 'short', plan: MentorPrep | null | undefined = prepNow.current) => {
    const at = head.current.cursor;
    if (!plan || plan.skipped || at === null) return { bias: undefined, said: null };
    const said = plan.bias !== 'neutral' && plan.bias !== side ? saidSince(live.current.steps, plan, side, at) : null;
    return { bias: said ? undefined : plan.bias, said };
  }, []);
  // První odpověď trvá nejdéle, protože agent teprve čte podklady. Dostane je hned po otevření a po přetočení zpět.
  useEffect(() => {
    if (!enabled || !ready || !linked || !facts || playing || cursor === null || agent.current.on === false) return;
    if (agent.current.epoch && cursor >= agent.current.until) return;
    const timer = setTimeout(() => void ask('warm', ''), WARM_MS);
    return () => clearTimeout(timer);
  }, [ask, cursor, enabled, facts, linked, playing, ready]);

  /** Začne hlídat. Dřívější hlídání stejného místa nahradí. */
  const startHunt = useCallback((offer: Omit<MentorHunt, 'id'>, text: string) => {
    const at = Date.now(), hunt: MentorHunt = { id: `hunt:${at}`, ...offer };
    for (const old of hunting.current) if (old.place === hunt.place && old.side === hunt.side) onRecord({ id: old.id, kind: 'hunt', time: old.since, at, hunt: old, text, off: true });
    onRecord({ id: hunt.id, kind: 'hunt', time: hunt.since, at, hunt, text });
    add([{ id: hunt.id, kind: 'hunt', time: head.current.cursor ?? hunt.since, at: at + 1, hunt }]);
    const spot = last.current && huntPlace(hunt, last.current);
    if (spot) show({ from: hunt.since - 1800, to: hunt.since + 480, marks: [{ id: 'hunt', kind: 'line', from: hunt.since - 1200, to: hunt.since + 300, top: spot.price, bottom: spot.price, label: spot.name }] }, hunt.since);
  }, [add, onRecord, show]);
  const started = useRef(startHunt);
  started.current = startHunt;
  const stopHunt = useCallback((hunt: MentorHunt) => onRecord({ id: hunt.id, kind: 'hunt', time: hunt.since, at: Date.now(), hunt, text: '', off: true }), [onRecord]);
  /** Pro a proti k limitu, který mentor navrhuje. */
  const weighed = useCallback((next: MentorFacts, order: Pick<Probe, 'side' | 'entry' | 'stop' | 'target'>): MentorEvent['weigh'] => {
    const { bars: source, clock: time, history: past, run: current } = live.current;
    const loss = current.runtimeState.closedTrades.findLast(t => t.pnl < 0 && t.exitTime <= next.time);
    const found = checkEntryIdea({
      facts: next, bars: source, clock: time, answers: [], rules: past.rules, lossAt: loss?.exitTime, bias: planFor(order.side).bias,
      probe: { ...order, limit: true, from: 'draft' },
    });
    return { pro: found.pro, con: found.con };
  }, [planFor]);
  /** Čeho se hlídání dočkalo touhle svíčkou. Nález i s pro a proti spočítá kód, na model se nečeká. */
  const huntEvents = useCallback((before: MentorFacts, next: MentorFacts): MentorEvent[] => hunting.current.flatMap((hunt): MentorEvent[] => {
    const { bars: source, clock: time } = live.current;
    if (hunt.since >= next.time || before.time >= hunt.until) return [];
    const now = readHunt(hunt, source, next.time), old = readHunt(hunt, source, before.time), phase = huntPhase(now);
    if (phase === huntPhase(old)) {
      return next.time >= hunt.until && phase < 3 ? [{ key: `${hunt.id}:end`, tag: 'Hlídání skončilo', time: next.time, text: `${hunt.place ?? 'Deviace'}: do konce okna to nepřišlo.` }] : [];
    }
    if (phase < 3) {
      // Mezikrok se jen nakreslí a odškrtne v kartě, nic nezastavuje.
      if (phase > huntPhase(old) && !live.current.card) show(huntStory(now, next.time), next.time);
      return [];
    }
    const side = now.side!, gap = now.gap!, edge = side === 'long' ? gap.top : gap.bottom;
    const target = nextBand(next, side, edge, Math.max(next.pace, 2 * (gap.top - gap.bottom))), order = gapOrder(next, source, side, gap, target);
    const weigh = weighed(next, { side, entry: order?.entry ?? edge, stop: order?.stop, target: order?.target });
    const happened = `${now.touch!.name} v ${time(now.touch!.time)}, ${now.shift!.type} v ${time(now.shift!.time)} a teď 1m FVG ${mentorPrice(gap.bottom)} až ${mentorPrice(gap.top)}.`;
    return [{
      key: `${hunt.id}:done`, tag: 'Máš tam svůj setup 🔔', time: next.time, pause: 'vyšel setup, který hlídáš', story: huntStory(now, next.time, target), order,
      text: `${happened} ${order ? `${side === 'long' ? 'Long' : 'Short'} limit na hraně ${mentorPrice(edge)}${target ? `, cíl ${target.name}` : ''}.` : 'Limit už by byl za cenou, tohle bych nehonil.'}`,
      weigh, offers: { side, entry: order?.entry ?? edge, text: happened, story: huntStory(now, next.time) },
    }];
  }), [show, weighed]);

  /** Přečte trh k uzavřené minutě a ohlásí, co je nové. */
  const read = useCallback((cut: number) => {
    const { bars: source, clock: time, steps: saved } = live.current;
    const before = last.current;
    // Po Play čte mentor o svíčku míň, protože poslední se teprve kreslí. To není návrat.
    if (before && (cut === before.time || (head.current.playing && cut < before.time && before.time - cut <= 60))) return before;
    const next = readMentorFacts(source, cut, watch.current);
    if (!next) return null;
    last.current = next;
    setFacts(old => (old && signature(old) === signature(next) ? old : next));
    if (before && next.time < before.time) {
      setCard(null); hide(); setDue(null);
      // Víc kroků zpět za sebou je jedno přetočení.
      const at = Date.now(), from = back.current?.from ?? Math.max(before.time, live.current.run.runtimeState.maxRevealedTime ?? 0);
      back.current ??= { id: `rewind:${at}`, from };
      // Jedna svíčka zpět je krok přehrávače, ne přetočení. Víc kroků za sebou se sečte.
      if (from - next.time <= 60) return next;
      add([{ id: back.current.id, kind: 'rewind', time: next.time, at, from }]);
      onRecord({ id: back.current.id, kind: 'rewind', time: next.time, at, from });
      return next;
    }
    back.current = null;
    if (before && next.time - before.time > FRESH_SECONDS) add([{ id: `jump:${before.time}:${next.time}`, kind: 'jump', time: before.time, at: Date.now(), to: next.time }]);
    // Konec okna: co se u hlídaných levelů stalo. Počítá se ke konci okna, i když ho Filip přeskočil.
    // Pásmo VWAP se hýbe a pět kroků setupu u něj nedává smysl.
    const over = before?.session && before.session.start !== next.session?.start ? before.session : null;
    if (over) setDue(over.start);
    const mine = over ? watch.current.filter(w => !w.band && w.window === over.window && w.since >= over.start - 60 && w.since < over.end) : [];
    if (over && mine.length) {
      const final = readMentorFacts(source, over.end - 60, watch.current);
      for (const item of mine) {
        const reached = Math.max(0, ...(final?.setups ?? []).filter(s => s.level.mine?.id === item.id).map(mentorDone));
        onRecord({ id: `level:${over.start}:${item.id}`, kind: 'level', time: over.end, at: Date.now(), watch: item.id, level: watchGroup(item), side: item.side, tags: item.tags, steps: reached });
        add([{ id: `level:${over.start}:${item.id}`, kind: 'market', time: over.end, at: Date.now(), tag: 'Konec okna',
          ...(hasMac(owner) && live.current.history.rules.length ? { quiet: true } : {}),
          text: reached === 0 ? `${item.name}: cena ho nesebrala.` : reached === 5 ? `${item.name}: vyšel z něj celý setup.` : `${item.name}: cena ho sebrala, splněno ${reached} z 5 kroků.` }]);
      }
    }
    const session = next.session;
    if (session && !prompted.current.has(session.start)) {
      prompted.current.add(session.start);
      if (!prepFor(live.current.run.runtimeState.mentor, session.day, session.window, next.time)) {
        const name = session.window === 'london' ? 'Londýn' : 'New York', first = hasMac(owner) && !myPrep(session.start);
        if (first) { openingNow.current = true; setOpening({ start: session.start }); }
        onPrep({ id: `prep:${session.start}`, text: first ? `Začíná ${name} 👋 Nejdřív ti řeknu, jak to vidím já. Ty mě pak oprav.` : `Začíná ${name} 👋 Co čekáš? Nakresli mi to šipkami, nebo mi to napiš.` });
        pause(first ? `začíná ${name}, chystám ti svůj rozbor` : `začíná ${name}, ukaž mi šipkami nebo napiš, co čekáš`);
      }
    }
    if (!before || next.time - before.time > FRESH_SECONDS) return next;
    const seen = new Set(saved.map(step => step.id));
    const bar = source.findLast(row => row.time <= next.time)!;
    // Nález z hlídání nese i to, co by o stejném zlomu řekl běžný hlídač.
    const hunted = huntEvents(before, next), found = hunted.some(event => event.order);
    const state = live.current.run.runtimeState, day = readDay(state, next.time), opened = state.positions.length > 0;
    const offered = hunted.map(event => holdOffer(event, day, opened, { pace: next.pace, bias: event.offers ? planFor(event.offers.side).bias : undefined, clock: time })), refusedHunt = new Set(offered.filter(row => row.refused).map(row => row.event.key));
    const events = [...marketEvents(before, next, source, time).filter(event => !found || !event.key.startsWith('trend:')), ...bandEvents(before, next, bar, watch.current, key => saved.find(step => step.id === `market:${key}` && step.time < next.time)?.time), ...offered.map(row => row.event)].filter(event => !seen.has(`market:${event.key}`));
    // S připojeným mentorem hlásí kód jen fakta, názor má on. Vstup se ukáže, až když by ho sám vzal.
    const plain = hasMac(owner) && live.current.history.rules.length > 0;
    const stopped = !!brakeText(day, time);
    // Mezikroky setupu ukazuje řádek nahoře v panelu. V rozhovoru stojí jen sebraný level, hotové hlídání a to, co mentor sám řekne.
    // Hlášení, které po Filipovi nic nechce, do rozhovoru nepatří.
    const quiet = (event: MentorEvent) => (event.idea ? plain || opened || stopped : plain && !event.pause && !event.key.startsWith('hunt:'));
    add(events.map(event => ({ id: `market:${event.key}`, kind: 'market', time: event.time, at: Date.now(), tag: event.tag, text: plain ? event.fact ?? event.text : event.text, story: event.story, order: event.order, weigh: event.weigh, ...(quiet(event) ? { quiet: true } : {}) })));
    const heard = events.filter(event => !quiet(event)), loud = heard.findLast(event => event.pause);
    const telling = loud ?? events.findLast(event => event.idea);
    // Co by odmítl i kód, na to se modelu neptá: po dvou stopech, potřetí ze stejného místa nebo proti plánu.
    const refusedIdea = telling && (refusedHunt.has(telling.key) || (telling.idea && !opened && hardNo(day, { side: telling.idea, entry: telling.order?.entry ?? next.price }, { pace: next.pace, bias: planFor(telling.idea).bias, clock: time })));
    // Sám se ptá, až když má podle čeho: bez potvrzených pravidel by jen opakoval, co už spočítal kód.
    let known: boolean | null = null;
    if (telling?.idea && !opened && !refusedIdea && live.current.history.rules.length) {
      const { order } = telling, shape = shapeOf({ side: telling.idea, entry: order?.entry ?? next.price, stop: order?.stop, target: order?.target, limit: !!order }, next), about = `market:${telling.key}`;
      const like = shape && alikeTo(shape, next.time);
      if (shape && like) {
        spots.current.set(about, { time: next.time, shape, like, order });
        known = settled(like);
        // Tohle Filip nechal být pokaždé. Mentor to už ví, tak se neptá a jen si zapíše, že to čekal.
        if (known === false) onRecord({ id: `case:${about}`, kind: 'case', time: next.time, at: Date.now(), about, side: shape.side, shape, mine: false, guess: false });
      }
    }
    // Dokud neřekne svůj rozbor, o jednotlivých vstupech nemluví.
    if (telling && !refusedIdea && known !== false && !openingNow.current && live.current.history.rules.length) void ask('market', `${telling.tag}. ${telling.text}`, undefined, undefined, `market:${telling.key}`);
    if (loud) {
      setCard(null);
      if (loud.story) show(loud.story, next.time);
      pause(loud.pause!);
      return next;
    }
    // Model po trendu jen nakreslí. Zastavovat kvůli každému zlomu by rušilo.
    const trend = heard.findLast(event => event.idea);
    if (trend?.story && !live.current.card) show(trend.story, next.time);
    return next;
  }, [add, alikeTo, ask, hide, huntEvents, myPrep, onPrep, onRecord, owner, pause, shapeOf, show]);

  // Nová příprava platí hned, i když replay stojí. Není to událost trhu, takže se nic nehlásí.
  useEffect(() => {
    if (!last.current) return;
    const next = readMentorFacts(live.current.bars, last.current.time, watched);
    if (next) { last.current = next; setFacts(next); }
  }, [watched]);

  /** Krok replaye. Při přehrávání se poslední svíčka teprve kreslí, takže ji mentor ještě nevidí. */
  const onStep = useCallback((time: number | null, moving: boolean) => {
    head.current = { cursor: time, playing: moving };
    if (enabled && ready && time !== null) read(moving ? time - 60 : time);
  }, [enabled, read, ready]);
  useEffect(() => {
    // Stav session je za přehrávání pozadu za krokem replaye. To není návrat.
    // Platí to i těsně po zastavení, kdy krok už stojí a stav ještě hlásí přehrávání. Skutečný návrat replay napřed zastaví.
    if (playing && cursor !== null && head.current.cursor !== null && cursor < head.current.cursor) return;
    onStep(cursor, playing);
  }, [bars, cursor, onStep, playing]);

  /** Do kdy Filip tenhle úsek zná z dřívějška. Prázdné = vidí ho poprvé (nebo to u staré session nejde zjistit). */
  const horizon = runtime.maxRevealedTime;
  const seenUntil = cursor !== null && horizon !== undefined && horizon > cursor ? horizon : null;
  const wasSeen = useRef<number | null>(null);
  useEffect(() => {
    const before = wasSeen.current;
    wasSeen.current = seenUntil;
    if (enabled && before !== null && seenUntil === null && cursor !== null) add([{ id: `fresh:${before}:${Date.now()}`, kind: 'jump', time: cursor, at: Date.now() }]);
  }, [add, cursor, enabled, seenUntil]);

  // Kresby po chvíli přehrávání zmizí. Karta s nezodpovězenou otázkou zůstane složená.
  useEffect(() => {
    if (cursor === null || !shown) return;
    if (cursor - shown.time < MARKS_SECONDS) return;
    const note = shown.note && steps.find(step => step.id === `note:${shown.note}`);
    hide();
    if (!note || note.kind !== 'note' || !note.note.asks || steps.some(step => step.id === `reply:${note.note.id}`)) setCard(null);
  }, [cursor, hide, shown, steps]);
  useEffect(() => { if (playing) setWhy(null); }, [playing]);

  // Vstupy, úpravy příkazů a uzavřené obchody.
  useEffect(() => {
    if (!enabled || !ready || cursor === null) return;
    if (!known.current) {
      known.current = { orders: new Set(runtime.orders.map(o => o.id)), positions: new Set(runtime.closedTrades.map(t => t.positionId ?? t.id)) };
      return;
    }
    const seen = known.current, at = head.current.cursor ?? cursor, now = read(head.current.playing ? at - 60 : at) ?? last.current;
    add(orderSteps(runtime.orderEvents?.slice(-20)));
    for (const order of runtime.orders) {
      if (seen.orders.has(order.id)) continue;
      seen.orders.add(order.id);
      if (order.reduceOnly || !now) continue;
      const entry = runtime.fills.find(f => f.orderId === order.id)?.price ?? order.limitPrice ?? order.stopPrice ?? now.price;
      const loss = runtime.closedTrades.findLast(t => t.pnl < 0 && t.exitTime <= cursor);
      const day = now.session && prepFor(runtime.mentor, now.session.day, now.session.window, now.time);
      const side = order.side === 'buy' ? 'long' as const : 'short' as const, plan = planFor(side, day);
      const group = (level: MentorLevel) => (level.side ? OWN_LEVEL : level.name);
      const note = entryNote({
        prep: plan.bias, watch: day && !day.skipped ? day.watch : [], record: level => live.current.history.levels.get(group(level)),
        facts: now, bars: live.current.bars, clock, answers: live.current.answers, rules: live.current.history.rules, lossAt: loss?.exitTime,
        order: { id: order.id, side, entry, stop: order.stopLoss, target: order.takeProfit, limit: order.type === 'limit' && order.status !== 'filled' },
      });
      if (seenUntil !== null) note.seen = seenUntil;
      if (playedIn) note.played = playedIn;
      add([{ id: `note:${note.id}`, kind: 'note', time: cursor, at: Date.now(), note }]);
      onRecord({
        id: `entry:${order.id}`, kind: 'entry', time: cursor, at: Date.now(), orderId: order.id, side: note.side, plan: !!note.plan,
        level: note.level ? watched.some(w => w.own && w.id === note.watch) ? OWN_LEVEL : note.level : null, watch: note.watch ?? null,
        tags: watched.find(w => w.id === note.watch)?.tags ?? [], measure: note.measure,
      });
      justMeasured.current = note.measure ? { id: note.id, measure: note.measure } : null;
      openNote(note, cursor);
      const no = hardNo(readDay(runtime, at), { side: note.side, entry }, { pace: now.pace, bias: plan.bias, clock });
      if (no) {
        const text = `Neberu. ${no}`;
        add([{ id: `no:${order.id}`, kind: 'astra', time: cursor, at: Date.now() + 1, text, note: note.id, verdict: 'skip' }]);
        onRecord({ id: `verdict:${order.id}`, kind: 'verdict', time: cursor, at: Date.now(), orderId: order.id, verdict: 'skip', text });
        pause('tenhle vstup bych nebral');
        continue;
      }
      judgeEntry({ side, entry: order.type === 'limit' ? order.limitPrice ?? entry : entry, stop: order.stopLoss, target: order.takeProfit, limit: order.type === 'limit' },
        [`${note.title}. ${note.lead}`, entryHints(side, plan.said, lastStance(live.current.steps, side, cursor), clock)].join(' ').trim(), note.id);
      // S připojeným mentorem se zastaví, až když vstup nebere.
      if (note.asks && !hasMac(owner)) pause('mám otázku k tvému vstupu');
    }
    const closed = new Map<string, { pnl: number; risk: number; exit: number }>();
    for (const trade of runtime.closedTrades) {
      const id = trade.positionId ?? trade.id;
      if (seen.positions.has(id) || runtime.positions.some(p => p.positionId === id)) continue;
      const sum = closed.get(id) ?? { pnl: 0, risk: 0, exit: 0 };
      closed.set(id, { pnl: sum.pnl + trade.pnl, risk: sum.risk + (trade.riskAmount || NaN), exit: Math.max(sum.exit, trade.exitTime) });
    }
    closed.forEach((trade, id) => {
      seen.positions.add(id);
      const orderId = runtime.fills.find(f => f.positionId === id && f.orderId)?.orderId;
      const entry = live.current.steps.find(step => step.id === `note:entry:${orderId}`);
      const note = entry?.kind === 'note' ? entry.note : undefined;
      const r = trade.risk > 0 ? trade.pnl / trade.risk : null, judged = runtime.mentor?.find(record => record.kind === 'verdict' && record.orderId === orderId);
      add([{ id: `review:${id}`, kind: 'review', time: trade.exit, at: Date.now(), r, ...reviewText(note, r), ...(judged?.kind === 'verdict' ? { verdict: judged.verdict } : {}) }]);
      const reply = note && live.current.steps.find(step => step.kind === 'reply' && step.note === note.id);
      if (r !== null && r <= FULL_STOP) {
        const brake = brakeText(readDay(runtime, Math.max(at, trade.exit)), clock);
        if (brake) {
          add([{ id: `brake:${id}`, kind: 'market', time: trade.exit, at: Date.now() + 1, tag: 'Stačilo', text: `${brake} Projdi si je, dneska už nic nového neberu.` }]);
          pause('dva plné stopy, dneska už dost');
        }
        const side = note?.side ?? (runtime.closedTrades.find(t => (t.positionId ?? t.id) === id)?.direction === 'Short' ? 'short' : 'long');
        void ask('loss', `${side} skončil ${Math.round(r * 100) / 100} R. ${reply?.kind === 'reply' ? `Ke vstupu jsem napsal: ${reply.text}` : 'Ke vstupu jsem nic nenapsal.'}`);
      }
      if (r === null || note?.seen !== undefined || note?.played || reply?.kind !== 'reply') return;
      // Výsledek se připíše k důvodu, aby se dalo časem říct, jak s ním Filip dopadá.
      learn(list => list.map(a => (a.id === reply.answer ? { ...a, results: { ...a.results, [id]: r } } : a)));
    });
  }, [add, ask, clock, cursor, enabled, learn, onRecord, openNote, owner, pause, playing, read, ready, runtime, seenUntil, playedIn, watched]);

  // Vstupy z doby, kdy se čísla ještě neukládala. Doplní se jednou, dokud jsou jejich svíčky po ruce.
  const measured = useRef('');
  useEffect(() => {
    // Ve známém úseku se nový záznam značí jako přetočený, a to by starý výsledek vyřadilo.
    if (!enabled || !ready || !facts || seenUntil !== null || measured.current === run.id) return;
    measured.current = run.id;
    const { run: current, bars: source, clock: time, steps: saved } = live.current, state = current.runtimeState;
    for (const record of state.mentor ?? []) {
      if (record.kind !== 'entry' || record.measure) continue;
      const order = state.orders.find(o => o.id === record.orderId), trade = state.closedTrades.find(t => t.positionId === record.orderId);
      // Za přehrávání se vstup posuzoval o svíčku dřív, než ukazoval kurzor. Přesnou chvíli zná jen karta vstupu.
      const card = saved.find(step => step.id === `note:entry:${record.orderId}`), cut = card?.kind === 'note' ? card.note.time : undefined;
      const then = order && cut !== undefined && readMentorFacts(source, cut, watch.current), entry = trade?.entryPrice ?? order?.limitPrice ?? order?.stopPrice;
      if (!order || !then || then.time !== cut || entry === undefined) continue;
      const { measure } = entryNote({
        facts: then, bars: source, clock: time, answers: [], lossAt: state.closedTrades.findLast(t => t.pnl < 0 && t.exitTime <= record.time)?.exitTime,
        order: { id: order.id, side: record.side, entry, stop: trade?.initialStopLoss ?? order.stopLoss, target: trade?.initialTakeProfit ?? order.takeProfit, limit: order.type === 'limit' },
      });
      if (measure) onRecord({ ...record, measure });
    }
  }, [enabled, facts, onRecord, ready, run.id, seenUntil]);

  /** Poslední okno se vstupy, které jde rozebrat. */
  const lastWindow = useMemo(() => (cursor === null ? null : (records ?? []).reduce<number | null>((found, record) => (record.kind === 'entry' && record.time <= cursor && record.measure?.start ? Math.max(found ?? 0, record.measure.start) : found), null)), [cursor, records]);
  const reviewWindow = useCallback(() => {
    if (lastWindow === null) return;
    const moving = head.current.playing;
    if (moving) pauseReplay.current?.();
    setTimeout(() => void ask('review', '', undefined, lastWindow), moving ? 700 : 0);
  }, [ask, lastWindow, pauseReplay]);
  // Po konci okna si mentor obchody projde sám. Počká na otevřenou pozici i na rozdělanou odpověď.
  useEffect(() => {
    if (due === null || !enabled || !ready || thinking) return;
    const ids = new Set((records ?? []).flatMap(record => (record.kind === 'entry' && record.measure?.start === due ? [record.orderId] : [])));
    const places = recapPlaces(casesOf([{ id: run.id, mentor: records, closedTrades, positions }]), due - 60, Math.min(cursor ?? 0, due + WINDOW_SECONDS), new Set((records ?? []).flatMap(record => (record.kind === 'again' ? [record.about] : []))));
    if (!ids.size && !places.length) { setDue(null); return; }
    if (runtime.positions.some(p => ids.has(p.positionId ?? '')) || runtime.orders.some(o => ids.has(o.id) && o.status === 'pending')) return;
    setDue(null);
    if (places.length && !steps.some(step => step.id === `recap:${due}`)) add([{ id: `recap:${due}`, kind: 'recap', time: cursor ?? due, at: Date.now() + 1, start: due, places }]);
    if (linked && ids.size && !steps.some(step => step.kind === 'astra' && step.review === due)) void ask('review', '', undefined, due);
  }, [add, ask, closedTrades, cursor, due, enabled, linked, positions, ready, records, run.id, runtime.orders, runtime.positions, steps, thinking]);

  useEffect(() => {
    if (!enabled) return;
    const record: SketchSink = (time, changes) => {
      const at = Date.now();
      add(changes.filter(change => change.action === 'edit').map(change => drawingStep(time, change, at)));
      if (walk.current) {
        // Zpětně kreslená pozice není nápad na vstup ani plán.
        for (const change of changes) if (change.market === live.current.run.executionSymbol) setSpot(old => (change.change === 'removed' ? old?.id === change.drawingId ? null : old : markedPlace({ id: change.drawingId, tool: change.tool, points: change.after }, time) ?? old));
        return;
      }
      // Pozice nad jiným trhem se podle svíček tohohle posoudit nedá.
      for (const change of changes) if (change.market === live.current.run.executionSymbol && (change.tool === 'LongPosition' || change.tool === 'ShortPosition')) setDrawn(old => (change.change === 'removed' ? old?.id === change.drawingId ? null : old : drawnIdea(change, time) ?? old));
      setSketched(at);
    };
    sketchSink.current = record;
    return () => { if (sketchSink.current === record) sketchSink.current = null; };
  }, [add, enabled, sketchSink]);

  // Kontrola vstupu dřív, než ho Filip zadá: návrh v Objednávce má přednost před pozicí nakreslenou nástrojem.
  const [drawn, setDrawn] = useState<{ id: string; time: number; probe: Probe } | null>(null);
  const [closed, setClosed] = useState('');
  const probe = !enabled || !ready || cursor === null ? null : idea ?? (drawn && cursor >= drawn.time && cursor - drawn.time <= IDEA_SECONDS ? drawn.probe : null);
  // Zavření platí pro tenhle nápad, ne pro další. Posunutí vstupu je pořád ten samý.
  const ideaKey = probe ? `${probe.from}:${probe.side}:${probe.from === 'drawing' ? drawn!.id : ''}` : '';
  useEffect(() => { if (!ideaKey) setClosed(''); }, [ideaKey]);
  const checked = useMemo(() => {
    const now = last.current;
    if (!probe || !now || cursor === null || closed === ideaKey) return null;
    const loss = closedTrades.findLast(t => t.pnl < 0 && t.exitTime <= cursor);
    const bias = planFor(probe.side).bias, no = hardNo(readDay({ mentor: records, closedTrades, positions }, cursor), probe, { pace: now.pace, bias, clock });
    const result = checkEntryIdea({ facts: now, bars: live.current.bars, clock, answers: [], rules: history.rules, lossAt: loss?.exitTime, bias, probe });
    // Tvrdé ne řekne box dřív, než Filip vstup zadá.
    return { key: ideaKey, probe, linked, result: no ? { ...result, verdict: 'bad' as const, no } : result };
    // `facts` hlídá novou svíčku, i když se čte z refu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clock, closed, closedTrades, cursor, facts, history, ideaKey, linked, positions, records, planFor, steps, probe?.entry, probe?.stop, probe?.target, probe?.limit]);

  // Přemýšlí už nad rozkreslenou pozicí, ať má po zadání názor hned. Nic neukáže, dokud Filip vstup nezadá.
  const thinkAhead = useRef((): boolean => false), tried = useRef<{ idea: Idea; time: number } | null>(null);
  thinkAhead.current = () => {
    const now = last.current;
    if (!checked || checked.result.no || !now || cursor === null || probe?.stop === undefined) return true;
    if (call.current && call.current.trigger !== 'draft') return false;
    const { side, entry, stop, target, limit } = probe, idea: Idea = { side, entry, stop, target, limit };
    if (ahead.current && stillHolds(ahead.current, idea, now.time)) return true;
    // Stejný vstup při krokování po svíčkách by si jinak bral limit Clauda každou minutu znovu.
    if (tried.current && sameTry(tried.current, idea, now.time)) return true;
    ahead.current = tried.current = { idea, time: now.time };
    const { title, pro, con } = { title: checkTitle(checked.result, true), pro: checked.result.pro, con: checked.result.con };
    void ask('draft', [`${title}. Pro: ${pro.join(', ') || 'nic'}. Proti: ${con.join(', ') || 'nic'}.`, entryHints(side, planFor(side).said, lastStance(steps, side, cursor), clock)].join(' ').trim());
    return true;
  };
  useEffect(() => {
    if (!probe || playing || !linked || agent.current.on === false) return;
    let timer = setTimeout(function next() { if (!thinkAhead.current()) timer = setTimeout(next, AHEAD_MS); }, AHEAD_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, playing, facts, probe?.side, probe?.entry, probe?.stop, probe?.target, probe?.limit]);

  const reply = useCallback((note: MentorNote, value: string) => {
    const text = value.trim(), time = live.current.run.runtimeState.replay.cursorTime;
    if (!text || time === null) return;
    if (note.recalled && text === RECALL_OTHER) { setAsking(old => new Set(old).add(note.id)); return; }
    const same = text === RECALL_SAME ? live.current.answers.find(a => a.id === note.recalled) : undefined;
    const at = Date.now(), id = same?.id ?? `answer:${note.id}:${at}`;
    add([{ id: `reply:${note.id}`, kind: 'reply', time, at, note: note.id, text, answer: id }]);
    learn(list => (same
      ? list.map(a => (a.id === id ? { ...a, used: a.used + 1 } : a))
      : [...list, { id, topic: note.topic, side: note.side, text, marketTime: note.time, recordedAt: at, used: 1 }]));
    onRecord({ id: `reply:${note.id}`, kind: 'answer', time, at, answer: id, topic: note.topic, side: note.side, text: same?.text ?? text, orderId: note.orderId });
    if (note.orderId) onNote({
      id: createBacktestNoteId(), kind: 'entry', orderId: note.orderId, side: note.side === 'long' ? 'buy' : 'sell',
      price: note.price, text: same?.text ?? text, marketTime: time, recordedAt: at,
    });
    void ask('message', `Odpověď na kartu „${note.title}“, otázka „${note.question}“: ${same?.text ?? text}`, note.id);
  }, [add, ask, learn, onNote, onRecord]);

  const stopWalk = useCallback(() => { setWalking(false); setSpot(null); walked.current = null; }, []);
  /** Vezme označenou kresbu, jinak poslední, ke které ještě názor není. */
  const markSpot = useCallback(() => {
    const at = head.current.cursor, pane = at === null ? undefined : chart.current?.(at);
    if (at === null || !pane || pane.market !== live.current.run.executionSymbol) return;
    setSpot(pickPlace(pane.drawings, at, new Set((live.current.run.runtimeState.mentor ?? []).flatMap(record => (record.kind === 'hindsight' ? [record.id.slice('hindsight:'.length)] : []))), pane.selected));
  }, [chart]);
  const startWalk = useCallback(() => {
    if (head.current.cursor === null) return;
    if (head.current.playing) pauseReplay.current?.();
    setDrawn(null); setWalking(true); walked.current = null;
    setTimeout(markSpot, 0);
  }, [markSpot, pauseReplay]);
  const judgeSpot = useCallback((found: MarkedPlace, take: boolean, why: string) => {
    const at = head.current.cursor, { bars: source, clock: time } = live.current;
    if (at === null) return;
    const then = readMentorFacts(source, found.place.from - 60, watch.current), text = why.trim().slice(0, MAX_MESSAGE);
    const record: MentorHindsight = { id: `hindsight:${found.id}`, kind: 'hindsight', time: at, at: Date.now(), place: found.place, take, text, market: then ? marketThen(then) : '', after: aftermath(found.place, source, at) ?? undefined };
    onRecord(record); judged.current = record; setSpot(null);
    const said = `${placeText(found.place, time, mentorPrice)}: ${take ? 'vzal bych' : 'nevzal bych'}. ${text}`;
    add([{ id: `said:${record.at}`, kind: 'said', time: at, at: record.at, text: said }]);
    void ask('hindsight', said);
  }, [add, ask, onRecord]);
  // Zpětný průchod končí, jakmile se replay pohne. Dál už zase platí, co přijde.
  useEffect(() => {
    if (!walking) return;
    walked.current ??= cursor;
    if (walked.current !== cursor && (playing || Math.abs((cursor ?? 0) - (walked.current ?? 0)) > 5 * 60)) stopWalk();
  }, [cursor, playing, stopWalk, walking]);
  useEffect(() => stopWalk, [enabled, run.id, stopWalk]);
  const dayFormat = useMemo(() => new Intl.DateTimeFormat('cs-CZ', { timeZone: run.config.timezone || 'Europe/Prague', day: 'numeric', month: 'numeric' }), [run.config.timezone]);
  const placesAt = cursor === null ? null : Math.ceil(cursor / 60) * 60;
  // Jen z tohohle backtestu. Stejný den může Filip jet i v jiném a míchat se nesmí.
  const hindsights = useMemo(() => hindsightsOf(records), [records]);
  const places = useMemo(() => placeRows(hindsights, hindsights.length ? bars : [], placesAt ?? -Infinity, time => dayFormat.format(time * 1000)), [bars.length, dayFormat, hindsights, placesAt]);
  const showPlace = useCallback((item: MentorHindsight) => {
    const { from, side } = item.place, bar = live.current.bars.findLast(row => row.time <= from), at = head.current.cursor;
    if (!bar || at === null || from > at) return;
    setCard(null);
    show({ from: from - 20 * 60, to: Math.min(at, from + 40 * 60), marks: [{ id: item.id, kind: 'candle', from: bar.time, to: bar.time, top: bar.high, bottom: bar.low, label: `${item.take ? '✓ Vzal bych' : '✕ Nevzal bych'} ${side}` }] }, at);
  }, [show]);
  const setStrategy = useCallback((next: MentorStrategy | null) => onRecord({ id: 'strategy', kind: 'strategy', time: head.current.cursor ?? 0, at: Date.now(), name: next?.name.trim() ?? '', text: next?.text.trim() ?? '', base: next?.base ?? true }), [onRecord]);

  const looking = useRef(() => {});
  const settleCase = useCallback((item: CaseRecord, take: boolean, why: string) => {
    const text = why.trim().slice(0, MAX_MESSAGE);
    onRecord({ ...item, take, ...(text ? { why: text } : {}) });
    // Holé „ne“ nic nevysvětluje a souhlas mentora ničemu novému neučí.
    if (!take && text.split(/\s+/).length > 2) setLessonFrom({ id: item.id, text: `${item.side === 'long' ? 'Long' : 'Short'}, ty bys ho vzal, Filip ne. Jeho důvod: ${text}` });
  }, [onRecord]);
  const caseOf = useCallback((id: string) => { const found = records?.find(record => record.id === id); return found?.kind === 'case' ? found : undefined; }, [records]);
  /** Filipova odpověď na „tohle bych bral“. */
  const answerCase = useCallback((id: string, take: boolean, why: string) => {
    const item = caseOf(id), time = head.current.cursor;
    if (!item || time === null) return;
    add([{ id: `said:${Date.now()}`, kind: 'said', time, at: Date.now(), text: why.trim() || (take ? 'Beru taky' : 'Neberu') }]);
    settleCase(item, take, why);
  }, [add, caseOf, settleCase]);
  const lessonOf = useCallback((id: string) => { const found = records?.find(record => record.id === id); return found?.kind === 'case' || found?.kind === 'myprep' ? found.lesson : undefined; }, [records]);
  /** Filip poučení opravil, nebo smazal. */
  const fixLesson = useCallback((id: string, text: string) => {
    const found = records?.find(record => record.id === id);
    if (found?.kind === 'case' || found?.kind === 'myprep') onRecord({ ...found, lesson: text.trim().slice(0, 200) || undefined });
  }, [onRecord, records]);
  const prepOf = useCallback((id: string) => { const found = records?.find(record => record.id === id); return found?.kind === 'myprep' ? found : undefined; }, [records]);
  const agreePrep = useRef((_id: string) => {});
  agreePrep.current = id => {
    const mine = prepOf(id), step = live.current.steps.find(known => known.kind === 'astra' && known.mine === id), plan = step?.kind === 'astra' ? step.plan : undefined;
    if (!mine) return;
    onRecord({ ...mine, agree: true });
    keepPlan.current(plan ?? { bias: mine.bias ?? 'neutral', watch: [] });
  };
  /** Zpětně z rozboru dne: vzal by to znovu? */
  const judgePlace = useCallback((about: string, take: boolean, text: string) => onRecord({ id: `again:${about}`, kind: 'again', time: head.current.cursor ?? 0, at: Date.now(), about, take, text: text.trim().slice(0, MAX_MESSAGE) }), [onRecord]);
  const againOf = useCallback((about: string) => { const found = records?.find(record => record.id === `again:${about}`); return found?.kind === 'again' ? found : undefined; }, [records]);
  const showRecap = useCallback((place: RecapPlace) => {
    const at = head.current.cursor, found = at === null ? null : placeStory(place, live.current.bars, at);
    if (!found) return false;
    setCard(null); show(found, at!);
    return true;
  }, [show]);
  const say = useCallback((value: string) => {
    const text = value.trim().slice(0, MAX_MESSAGE), time = head.current.cursor ?? live.current.run.runtimeState.replay.cursorTime;
    if (!text || time === null) return;
    // Rozhovor patří k jedné chvíli, proto se replay zastaví, i když mentor sám zastavovat nesmí.
    const moving = hasMac(owner) && head.current.playing;
    if (moving) pauseReplay.current?.();
    add([{ id: `said:${Date.now()}`, kind: 'said', time, at: Date.now(), text }]);
    // Hlídání, kterému kód rozumí, se rozjede hned a na model se nečeká.
    const wanted = last.current && huntFromText(text, last.current);
    if (wanted) { startHunt(wanted, text); return; }
    if (planning.current === null && wantsTour(text)) { looking.current(); return; }
    const mine = myPrep(), stand = readStand(text);
    if (mine && mine.agree === undefined) {
      if (stand && text.length < 40) { agreePrep.current(mine.id); return; }
      onRecord({ ...mine, agree: false, diff: text });
    }
    // Odpověď na otázku, jestli by situaci bral taky, napsaná do chatu.
    const open = planning.current === null ? live.current.steps.findLast(step => step.kind === 'astra' && !!step.ask && step.time <= time && time - step.time <= FRESH_SECONDS) : undefined, asked = open?.kind === 'astra' ? live.current.run.runtimeState.mentor?.find(record => record.id === open.ask) : undefined;
    if (stand !== null && asked?.kind === 'case' && asked.take === undefined) { settleCase(asked, stand, text); return; }
    // Po zastavení se poslední svíčka dokreslí. Teprve potom sedí snímek i čísla.
    if (moving) setTimeout(() => void ask(planning.current === null ? 'message' : 'plan', text), 700);
    else void ask(planning.current === null ? 'message' : 'plan', text);
  }, [add, ask, myPrep, onRecord, owner, pauseReplay, settleCase, startHunt]);
  /** Potvrzené pravidlo platí hned a uloží se do účtu. */
  const learnRule = useCallback((step: string, rule: RuleProposal) => {
    const said = live.current.steps.find(known => known.id === step);
    onRecord({ id: `rule:${step}`, kind: 'rule', time: head.current.cursor ?? 0, at: Date.now(), ...rule, ...(said?.kind === 'astra' && said.example ? { example: said.example } : {}) });
  }, [onRecord]);
  /** Odmítnutý návrh si pamatuje, aby s ním nechodil znovu. */
  const refuseRule = useCallback((step: string, text: string) => {
    onRecord({ id: `forget:rule:${step}`, kind: 'forget', time: head.current.cursor ?? 0, at: Date.now(), answer: `rule:${step}` });
    onRecord({ id: `refuse:${step}`, kind: 'refuse', time: head.current.cursor ?? 0, at: Date.now(), text });
  }, [onRecord]);
  // Viditelná analýza. Věty přibývají, jak kurzory dokreslují, a závěr přijde až po nich.
  const [tour, setTour] = useState<{ id: string; tour: MentorTour; /** `performance.now()`, kdy začalo kreslení. */ start: number; said: number } | null>(null);
  const [tourFocus, setTourFocus] = useState<{ id: string; step: string } | null>(null);
  const tourCursor = useRef<number | null>(null), tourTimers = useRef<number[]>([]), tourOver = useRef<{ wait: Promise<void>; done: () => void } | null>(null);
  const stopTour = useCallback(() => {
    tourTimers.current.forEach(window.clearTimeout); tourTimers.current = [];
    tourOver.current?.done(); tourOver.current = null; touring.current = null;
    setTour(null);
  }, []);
  /** `conclude` = poprvé, tedy i se závěrem a názorem modelu. Přehrání znovu jen kreslí. */
  const playTour = useCallback((id: string, value: MentorTour, conclude: boolean) => {
    stopTour(); setTourFocus(null); setCard(null); hide();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches, wait = still ? 0 : TOUR_LEAD;
    let done = () => {};
    const over = new Promise<void>(resolve => { done = resolve; });
    tourOver.current = { wait: over, done };
    touring.current = id; tourCursor.current = head.current.cursor;
    setTour({ id, tour: value, start: performance.now() + wait, said: conclude && !still ? 0 : value.steps.length });
    const later = (ms: number, run: () => void) => { tourTimers.current.push(window.setTimeout(run, ms)); };
    if (conclude && !still) value.steps.forEach((step, i) => later(wait + (step.at + step.lasts) * 1000, () => setTour(old => old && { ...old, said: i + 1 })));
    later(still ? TOUR_READ : wait + value.lasts * 1000 + TOUR_REST, () => {
      const { end } = value;
      if (end.story && head.current.cursor !== null && head.current.cursor >= value.time && head.current.cursor - value.time <= MARKS_SECONDS) show(end.story, value.time);
      if (conclude) add([{ id: `${id}:end`, kind: 'market', time: Math.max(value.time, head.current.cursor ?? value.time), at: Date.now(), tag: 'Závěr', text: end.text, story: end.story, order: end.order, weigh: end.weigh }]);
      stopTour();
    });
  }, [add, hide, show, stopTour]);
  const startTour = useCallback((): MentorTour | null => {
    const { bars: source, clock: time } = live.current, at = head.current.cursor, next = last.current && withLateGap(last.current, source);
    if (!next || at === null) return null;
    const { trend } = next, side = trend?.side, gap = trend?.gap, edge = gap && (side === 'long' ? gap.top : gap.bottom);
    const order = gap && !trend.touch && trendReady(trend) ? gapOrder(next, source, side!, gap, nextBand(next, side!, edge!, Math.max(next.pace, 2 * (gap.top - gap.bottom)))) : undefined;
    const value = mentorTour(next, source, time, tourEnd(next, time, order && { order, weigh: weighed(next, order) }));
    if (!value) return null;
    const id = `tour:${Date.now()}`;
    add([{ id, kind: 'tour', time: at, at: Date.now() + 1, tour: value }]);
    playTour(id, value, true);
    return value;
  }, [add, playTour, weighed]);
  // Jak se replay pohne, prohlídka by kreslila do minulosti.
  useEffect(() => { if (playing || touring.current && cursor !== tourCursor.current) stopTour(); }, [cursor, playing, stopTour]);
  useEffect(() => stopTour, [stopTour, enabled, owner, run.id]);

  /** Mentor nakreslí svůj pohled. Verdikt říká, jak často se dívá stejně jako Filip. */
  const look = useCallback(() => {
    const moving = head.current.playing;
    if (moving) pauseReplay.current?.();
    setTimeout(() => {
      const shown = startTour();
      void ask('view', shown ? tourTold(shown) : '');
    }, moving ? 700 : 0);
  }, [ask, pauseReplay, startTour]);
  looking.current = look;
  const judge = useCallback((step: string, ok: boolean) => onRecord({ id: `view:${step}`, kind: 'view', time: head.current.cursor ?? 0, at: Date.now(), ok }), [onRecord]);
  const verdict = useCallback((step: string) => {
    const found = records?.find(record => record.id === `view:${step}`);
    return found?.kind === 'view' ? found.ok : undefined;
  }, [records]);
  const forget = useCallback((id: string) => {
    learn(list => list.filter(a => a.id !== id));
    onRecord({ id: `forget:${id}`, kind: 'forget', time: head.current.cursor ?? 0, at: Date.now(), answer: id });
  }, [learn, onRecord]);

  /** Filipova příprava session. Tip se počítá předem a ukáže se až po uložení, aby volbu neovlivnil. */
  const prepare = useCallback((bias: MentorBias, chosen: MentorWatch[], skipped?: boolean) => {
    const now = last.current;
    if (!now?.session) return;
    const { bars: source, history: past, run: current } = live.current, at = Date.now();
    const old = prepFor(current.runtimeState.mentor, now.session.day, now.session.window, now.time);
    const names = now.levels.filter(level => !level.side && !level.key.startsWith('day')).map(level => level.name);
    onRecord({
      id: `prep:${now.session.start}:${at}`, kind: 'prep', time: now.time, at, day: now.session.day, session: now.session.window,
      // `facts` na obrazovce můžou být o pár minut starší. Nový level platí až od téhle svíčky, ne zpětně.
      bias, plans: readPlans(head.current.cursor ?? now.time).map(planShape), watch: chosen.map(item => ({ ...item, since: old?.watch.find(known => known.id === item.id && known.price === item.price && known.side === item.side)?.since ?? now.time })), skipped, market: readMentorContext(source, now.time, now),
      guess: old && !old.skipped ? old.guess : skipped ? [] : guessWatch(past, now.session.window, names),
    });
    setWhy(null);
  }, [onRecord, readPlans]);

  keepPlan.current = plan => {
    const now = prepNow.current, key = (watch: readonly MentorWatch[]) => watch.map(item => `${item.id}:${item.band ? '' : item.price}:${item.side}:${item.why}`).join();
    if (!now || now.skipped || now.bias !== plan.bias || key(now.watch) !== key(plan.watch)) prepare(plan.bias, plan.watch);
  };

  const visible = useMemo(() => (enabled && cursor !== null ? visibleSteps(steps, cursor) : []), [cursor, enabled, steps]);
  const open = visible.find(step => step.kind === 'note' && step.note.id === card);
  const note = open?.kind === 'note' ? open.note : null;
  const replyTo = useCallback((id: string) => {
    const found = steps.find(step => step.id === `reply:${id}`);
    return found?.kind === 'reply' ? found.text : undefined;
  }, [steps]);

  /** Co mentor řekl ke vstupu. `wait` = právě se rozhoduje. */
  const verdictOf = useCallback((note: MentorNote): 'take' | 'skip' | 'wait' | undefined => {
    if (!note.orderId) return undefined;
    const found = records?.find(record => record.kind === 'verdict' && record.orderId === note.orderId);
    return found?.kind === 'verdict' ? found.verdict : thinking === 'entry' && card === note.id ? 'wait' : undefined;
  }, [card, records, thinking]);
  /** Signál, ke kterému mentor řekl neberu. Příkaz už pak nenabízí. */
  const refused = useCallback((id: string) => steps.some(step => step.kind === 'astra' && step.about === id && step.verdict === 'skip'), [steps]);
  const session = facts?.session ?? null;
  const prep = useMemo(() => (session && cursor !== null ? prepFor(records, session.day, session.window, cursor) : null), [cursor, records, session]);
  prepNow.current = prep;
  // Dokud replay stojí na svíčce, na které plán vznikl, je pořád o čem mluvit. Další kresby ho zpřesní.
  const start = session && (!prep || (!prep.skipped && facts !== null && facts.time <= prep.time)) ? session.start : null;
  planning.current = start;
  // Na začátku okna si mentor kresby přečte sám, po každé další kresbě znovu. Chvíli počká, než Filip dokreslí.
  const [sketched, setSketched] = useState(0);
  const readFor = useRef('');
  const talked = start !== null && steps.some(step => step.kind === 'astra' && step.start === start);
  useEffect(() => {
    if (!enabled || !ready || !linked || playing || walking || opening || start === null || (talked && !sketched)) return;
    const timer = setTimeout(() => {
      const plans = head.current.cursor === null ? [] : readPlans(head.current.cursor), key = `${start}:${JSON.stringify(plans)}`;
      if (!plans.length || readFor.current === key) return;
      readFor.current = key;
      void ask('plan', '');
    }, sketched ? SKETCH_MS : 900);
    return () => clearTimeout(timer);
  }, [ask, enabled, linked, opening, playing, readPlans, ready, sketched, start, talked, walking]);
  /** Přečte plán na požádání, i když v grafu žádná šipka není. */
  const readPlan = useCallback(() => void ask('plan', ''), [ask]);
  const agreement = useMemo(() => mentorAgreement(history), [history]);

  /** Jak často mentor předem tipl, co Filip udělá. */
  const score = useMemo(() => knowScore([...casesOf(peers), ...casesOf([{ id: run.id, mentor: records, closedTrades, positions }], cursor ?? Infinity)]), [closedTrades, cursor, peers, positions, records, run.id]);
  /** Kolikrát smí v tomhle okně ještě zastavit graf kvůli vlastnímu vstupu. */
  stopsLeft.current = () => stopsAllowed(score) - (live.current.run.runtimeState.mentor ?? []).filter(record => record.kind === 'case' && record.asked && record.time >= (last.current?.session?.start ?? 0)).length;

  return useMemo(() => ({
    score, opening: !!opening, caseOf, answerCase, lessonOf, fixLesson, prepOf, agreePrep: (id: string) => agreePrep.current(id), judgePlace, againOf, showRecap,
    seenUntil, playedIn, price: last.current?.price ?? null, enabled, ready, facts, prep, prepare, readPlan, history, agreement, othersError, archiveError, vault, cursor, steps: visible, answers, saveError, clock,
    strategy, strategies, setStrategy, walking, spot, setSpot, startWalk, stopWalk, markSpot, judgeSpot, htfAt, places, showPlace,
    planning: start, linked, linking, linkUrl, connect, thinking, partial, counting, chatError, learnRule, refuseRule, reviewWindow, canReview: lastWindow !== null, look, judge, verdict,
    shown, note, why, focus, setFocus, asking, onStep, reply, replyTo, verdictOf, refused, say, forget, hide,
    tour, tourFocus, setTourFocus, playTour: (id: string, value: MentorTour) => playTour(id, value, false),
    orderWaits: (order: OrderOffer, since: number) => /* Rozjetá minuta má v datech už celé rozpětí, cena ho ale ještě neukázala. */ cursor !== null && orderWaits(order, since, live.current.bars, cursor - 60),
    huntState: (hunt: MentorHunt) => (cursor === null || !last.current ? null : { ...readHunt(hunt, live.current.bars, last.current.time), place: huntPlace(hunt, last.current), over: last.current.time >= hunt.until }),
    huntOn: (hunt: MentorHunt) => hunts.some(known => known.id === hunt.id), stopHunt,
    checked, closeCheck: () => { setClosed(ideaKey); setDrawn(null); },
    prepareOrder: (order: OrderOffer) => {
      pauseReplay.current?.();
      const done = onOrder(order);
      // Kresba scénáře by se s čárami příkazu a kontrolou vstupu překrývala.
      if (done) { setCard(null); hide(); }
      return done;
    },
    showNote: (value: MentorNote) => openNote(value, cursor ?? value.time),
    showStory: (value: InkStory) => { setCard(null); show(value, cursor ?? 0); },
    showSetup: () => { if (facts?.focus && last.current) { setCard(null); show(setupStory(facts.focus, live.current.bars, last.current.time), last.current.time); } },
    closeNote: () => { setCard(null); hide(); },
  }), [score, opening, caseOf, answerCase, lessonOf, fixLesson, prepOf, judgePlace, againOf, showRecap, places, showPlace, strategy, strategies, setStrategy, walking, spot, startWalk, stopWalk, markSpot, judgeSpot, htfAt, tour, tourFocus, playTour, checked, hunts, ideaKey, stopHunt, readPlan, linked, linking, linkUrl, connect, thinking, partial, counting, chatError, learnRule, refuseRule, reviewWindow, lastWindow, look, judge, verdict, seenUntil, playedIn, enabled, ready, facts, prep, prepare, history, agreement, othersError, archiveError, vault, cursor, visible, answers, saveError, clock, shown, note, why, focus, asking, onStep, reply, replyTo, verdictOf, refused, say, forget, hide, openNote, show]);
}
