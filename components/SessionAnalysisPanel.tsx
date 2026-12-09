import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowRightLeft, Check, ChevronDown, ChevronUp, Eye, EyeOff, Loader2, Mic, Square, X } from 'lucide-react';
import { useDictation } from '../hooks/useDictation';
import type { MarketCandle } from '../services/marketDataCalculations';
import { drawingLayerReady } from '../services/chartDrawingLayer';
import {
  AUTO_HIDE_OPTIONS, BIAS_LABEL, analysisId, analysisLevels, analysisTagOf, autoSaveAtStart, biasAt, emptyAnalysis, isAnalysisShown, phaseAt, sessionFacts, sessionWindow,
  type AnalysisAddendum, type AnalysisBias, type AnalysisEvaluation, type SessionAnalysisRecord,
} from '../lib/sessionAnalysis';
import {
  analysisHasContent, moveSessionAnalysis, setAnalysisAutoHide, setAnalysisEditor, upsertSessionAnalysis, useAnalysisAutoHide, useAnalysisDrawings, useAnalysisEditor, useSessionAnalyses, useTradingSessions,
} from '../lib/sessionAnalysisStore';

/** Aktuální čas v unix sekundách, obnovený každých 15 s (stačí pro start/konec session). */
export function useNowSeconds(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

const clock = (unix: number) => new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit' }).format(unix * 1000);
const fmtPrice = (price: number) => price.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SESSION_NAMES: Record<string, string> = { Asia: 'Asie', London: 'Londýn', 'New York': 'New York' };
const sessionName = (name: string) => SESSION_NAMES[name] ?? name;
const TOOL_NAMES: Record<string, string> = {
  HorizontalLine: 'Level', HorizontalRay: 'Level', Rectangle: 'Zóna', TrendLine: 'Čára', Ray: 'Paprsek', ExtendedLine: 'Čára',
  Text: 'Text', Arrow: 'Šipka', FibRetracement: 'Fibo', FibExtension: 'Fibo', LongPosition: 'Long box', ShortPosition: 'Short box',
  VerticalLine: 'Svislá čára', Path: 'Štětec', Circle: 'Kruh', Triangle: 'Trojúhelník', ParallelChannel: 'Kanál', PriceRange: 'Rozsah', Emoji: 'Emoji',
};
const BIAS_STYLE: Record<AnalysisBias, { bg: string; ring: string }> = {
  L: { bg: '#10b981', ring: 'rgba(16,185,129,0.35)' },
  N: { bg: '#64748b', ring: 'rgba(100,116,139,0.35)' },
  S: { bg: '#f43f5e', ring: 'rgba(244,63,94,0.35)' },
};
const alpha = (hex: string, a: number) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

/**
 * Mikrofon v poli: klepnutí začne diktovat, druhé ukončí. Text se do pole
 * píše průběžně, jak mluvíš (v iPhonu rozpoznává telefon, na webu prohlížeč);
 * na webu ho po ukončení ještě zpřesní Groq Whisper.
 */
function DictateButton({ onText, onLive, colour, sheet, disabled = false }: {
  onText: (text: string) => void;
  onLive: (text: string | null) => void;
  colour: string;
  sheet: boolean;
  disabled?: boolean;
}) {
  const dictation = useDictation();
  const onTextRef = React.useRef(onText);
  onTextRef.current = onText;
  const onLiveRef = React.useRef(onLive);
  onLiveRef.current = onLive;
  const liveRef = React.useRef('');
  const unmounted = React.useRef(false);
  useEffect(() => () => { unmounted.current = true; dictation.cancel(); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- jen při odchodu
  const size = sheet ? 34 : 26;
  const recording = dictation.phase === 'recording';
  const busy = dictation.phase === 'transcribing';
  const toggle = () => {
    if (recording) { void dictation.stop(); return; }
    if (busy) return;
    liveRef.current = '';
    onLiveRef.current('');
    void dictation.start({ onPartial: text => { liveRef.current = text; onLiveRef.current(text); } }).then(text => {
      if (unmounted.current) return;
      onLiveRef.current(null);
      // Když přepis na konci selže, nezahodit to, co už bylo vidět.
      const final = text ?? liveRef.current;
      liveRef.current = '';
      if (final.trim()) onTextRef.current(final);
    });
  };
  return (
    <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1.5">
      {recording && (
        <span className="flex h-4 items-end gap-[2px]" aria-hidden>
          {dictation.levels.slice(-8).map((level, index) => <span key={index} className="w-[2px] rounded-full transition-[height] duration-75" style={{ height: `${Math.max(15, level * 100)}%`, background: '#f43f5e' }} />)}
        </span>
      )}
      {dictation.phase === 'error' && dictation.error && <span className="max-w-[150px] truncate text-[10.5px] font-semibold text-rose-500" title={dictation.error}>{dictation.error}</span>}
      <motion.button
        type="button"
        disabled={disabled || busy}
        whileTap={{ scale: 0.9 }}
        onClick={toggle}
        aria-label={recording ? 'Ukončit diktování' : 'Diktovat hlasem'}
        title={recording ? 'Ukončit diktování' : 'Diktovat hlasem'}
        className={`grid place-items-center rounded-full text-white shadow-md disabled:opacity-60 ${recording ? 'animate-pulse' : ''}`}
        style={{ width: size, height: size, background: recording ? '#f43f5e' : busy ? '#64748b' : colour }}
      >
        {busy ? <Loader2 size={sheet ? 16 : 13} className="animate-spin" /> : recording ? <Square size={sheet ? 13 : 10} fill="currentColor" /> : <Mic size={sheet ? 16 : 13} />}
      </motion.button>
    </span>
  );
}

/**
 * Pole s diktováním: během diktování ukazuje text, jak přibývá, a samo se
 * natahuje podle délky textu (i při psaní).
 */
function VoiceTextarea({ value, onChange, dictate, colour, sheet, rows, className, maxHeight, ...rest }: {
  value: string;
  onChange: (value: string) => void;
  dictate: boolean;
  colour: string;
  sheet: boolean;
  rows: number;
  className: string;
  maxHeight?: number;
} & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'rows' | 'className'>) {
  const [live, setLive] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const liveRef = React.useRef<HTMLDivElement>(null);
  const fieldHeight = React.useRef<number | undefined>(undefined);
  const onLive = (text: string | null) => {
    if (text != null && ref.current) fieldHeight.current = ref.current.offsetHeight;
    setLive(text);
  };
  const limit = maxHeight ?? (sheet ? 260 : 220);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, limit)}px`;
    el.style.overflowY = el.scrollHeight + 2 > limit ? 'auto' : 'hidden';
  }, [value, live, limit]);
  React.useLayoutEffect(() => {
    if (liveRef.current) liveRef.current.scrollTop = liveRef.current.scrollHeight;
  }, [live]);
  const liveWords = live ? live.trim().split(/\s+/).filter(Boolean) : [];
  const dictatingStyle = { boxShadow: `0 0 0 2px ${colour}55`, borderColor: colour };
  return (
    <div className="relative">
      {live != null ? (
        // Během diktování: nová slova plynule vyplouvají (místo textového pole).
        <div
          ref={liveRef}
          aria-live="polite"
          className={`${className} whitespace-pre-wrap break-words ${dictate ? 'pr-10' : ''}`}
          style={{ ...(rest.style ?? {}), ...dictatingStyle, minHeight: fieldHeight.current, maxHeight: limit, overflowY: 'auto' }}
        >
          {value.trim() && <span>{value.replace(/\s+$/, '')} </span>}
          {liveWords.length === 0 && <span className="opacity-50">Poslouchám…</span>}
          {liveWords.map((word, index) => (
            <motion.span
              key={`${index}:${word}`}
              className="inline-block"
              initial={reduceMotion ? false : { opacity: 0, y: 4, filter: 'blur(4px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
            >
              {word}{'\u00a0'}
            </motion.span>
          ))}
        </div>
      ) : (
        <textarea
          ref={ref}
          rows={rows}
          {...rest}
          className={`${className} resize-none transition-[height] duration-150 ${dictate ? 'pr-10' : ''}`}
          value={value}
          onChange={event => onChange(event.target.value)}
          style={{ ...(rest.style ?? {}), caretColor: colour }}
        />
      )}
      {dictate && <DictateButton colour={colour} sheet={sheet} onLive={onLive} onText={text => onChange(appendText(value, text))} />}
    </div>
  );
}

/**
 * Poznámky s časovou osou: co si během dne píšeš ke grafu („teď koukám na
 * shorty, protože…“). Každá poznámka má čas, takže je zpětně vidět, kdy jsi
 * co napsal a co se pak stalo. Nic se nepřepisuje, jen přidává.
 */
function NotesTimeline({ record, now, colour, sheet, muted, isDark, fieldClass, chipClass, onAdd }: {
  record: SessionAnalysisRecord;
  now: number;
  colour: string;
  sheet: boolean;
  muted: string;
  isDark: boolean;
  fieldClass: string;
  chipClass: string;
  onAdd: (addendum: AnalysisAddendum) => void;
}) {
  const [draft, setDraft] = useState('');
  const items = [...(record.addenda ?? [])].sort((a, b) => a.at - b.at);
  const legacy = record.noTrade.trim();
  const add = () => {
    if (!draft.trim()) return;
    onAdd({ at: now, field: 'note', text: draft.trim() });
    setDraft('');
  };
  return (
    <>
      {(items.length > 0 || legacy) && (
        <ol className="relative m-0 mb-1.5 list-none border-l-2 py-0.5 pl-3 text-[12px]" style={{ borderColor: alpha(colour, 0.4) }}>
          {legacy && (
            <li className="relative py-1">
              <span className="absolute -left-[17px] top-2 h-2.5 w-2.5 rounded-full border-2" style={{ borderColor: colour, background: isDark ? '#0b1018' : '#fff' }} />
              <span className={`text-[10.5px] font-bold ${muted}`}>Kdy nevstupovat</span>
              <div className="whitespace-pre-wrap break-words">{legacy}</div>
            </li>
          )}
          <AnimatePresence initial={false}>
            {items.map(item => (
              <motion.li key={`${item.at}:${item.text.slice(0, 12)}`} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="relative py-1">
                <span className="absolute -left-[17px] top-2 h-2.5 w-2.5 rounded-full" style={{ background: colour }} />
                <span className="rounded-full px-1.5 text-[10px] font-bold tabular-nums" style={{ background: alpha(colour, 0.15), color: colour }}>{clock(item.at)}</span>
                <div className="mt-0.5 whitespace-pre-wrap break-words">{item.text}</div>
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>
      )}
      <VoiceTextarea rows={1} className={fieldClass} value={draft} onChange={setDraft} placeholder="Např. teď koukám na shorty, protože…" aria-label="Nová poznámka"
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); add(); } }}
        dictate colour={colour} sheet={sheet} />
      <AnimatePresence>
        {draft.trim() && (
          <motion.button initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} type="button"
            className={`${chipClass} mt-1 w-full`} style={{ background: colour, color: '#fff' }} onClick={add}>
            Přidat poznámku {clock(now)}
          </motion.button>
        )}
      </AnimatePresence>
    </>
  );
}

const appendText = (current: string, addition: string) => (current.trim() ? `${current.replace(/\s+$/, '')} ${addition.trim()}` : addition.trim());

/** Tlačítko do horní lišty grafu. Svítí barvou session, do které se kreslí. */
export function SessionAnalysisToolbarButton({ className, isDark, day }: { className: string; isDark: boolean; day: string }) {
  const editor = useAnalysisEditor();
  const sessions = useTradingSessions();
  const colour = sessions.find(item => item.id === editor.sessionId)?.color ?? '#6366f1';
  return (
    <button
      type="button"
      className={`${className} relative`}
      style={editor.open ? { background: alpha(colour, isDark ? 0.22 : 0.12), color: isDark ? '#fff' : colour } : undefined}
      onClick={() => setAnalysisEditor({ open: !editor.open, day })}
      title="Pre-session analýza: plán a kresby pro session"
      aria-pressed={editor.open}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 19h16M6 15l4-5 4 3 4-7" /></svg>
      <span className="hidden md:inline">Analýza</span>
      {editor.open && <span className="absolute right-1 top-1 h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: colour }} />}
    </button>
  );
}

/** Tlačítko do spodní lišty grafu na telefonu. */
export function SessionAnalysisPhoneButton({ style, day }: { style: React.CSSProperties; day: string }) {
  const editor = useAnalysisEditor();
  const sessions = useTradingSessions();
  const colour = sessions.find(item => item.id === editor.sessionId)?.color ?? '#6366f1';
  return (
    <button
      type="button"
      className="dj-btn"
      aria-label="Analýza session"
      aria-pressed={editor.open}
      onClick={() => setAnalysisEditor({ open: !editor.open, day })}
      style={{ ...style, position: 'relative', ...(editor.open ? { color: '#fff', background: colour } : {}) }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 19h16M6 15l4-5 4 3 4-7" /></svg>
    </button>
  );
}

export default function SessionAnalysisPanel({ day, isDark, candles, variant = 'side', collapsed: forceCollapsed = false }: {
  day: string; isDark: boolean; candles: readonly MarketCandle[];
  /** `sheet` = telefon: spodní list přes šířku grafu. */
  variant?: 'side' | 'sheet';
  /** Telefon: při kreslení se list stáhne na hlavičku, ať je graf vidět. */
  collapsed?: boolean;
}) {
  const records = useSessionAnalyses();
  const sessions = useTradingSessions();
  const autoHide = useAnalysisAutoHide();
  const editor = useAnalysisEditor();
  const drawingsById = useAnalysisDrawings();
  const now = useNowSeconds();
  const reduceMotion = useReducedMotion();
  const [pendingBias, setPendingBias] = useState<AnalysisBias | null>(null);
  const [why, setWhy] = useState('');
  const [savedFlash, setSavedFlash] = useState(0);
  const [userCollapsed, setUserCollapsed] = useState(false);
  const sheet = variant === 'sheet';
  const collapsed = forceCollapsed || userCollapsed;

  // Při startu session se rozpracovaná analýza sama uloží jako původní plán.
  useEffect(() => {
    for (const session of sessions) {
      const id = analysisId(day, session.id);
      const hasDrawings = (drawingsById.get(id)?.length ?? 0) > 0;
      const record = records[id] ?? (hasDrawings ? emptyAnalysis(day, session.id, now) : null);
      if (!record) continue;
      const next = autoSaveAtStart(record, sessionWindow(day, session), now, hasDrawings);
      if (next !== record) upsertSessionAnalysis({ ...next, updatedAt: Date.now() });
    }
  }, [day, drawingsById, now, records, sessions]);

  // Výchozí session: ta, která právě běží nebo začne nejdřív.
  const defaultSession = useMemo(() => {
    const upcoming = sessions
      .map(session => ({ session, win: sessionWindow(day, session) }))
      .filter(item => item.win.end > now)
      .sort((a, b) => a.win.start - b.win.start);
    return (upcoming[0] ?? { session: sessions[sessions.length - 1] }).session?.id ?? null;
  }, [day, now, sessions]);
  // Nový den nebo nově otevřený panel = session, která právě běží / přijde
  // (dřív zůstala vybraná včerejší, třeba NY, a ranní analýza šla do ní).
  const wasOpen = React.useRef(false);
  useEffect(() => {
    const justOpened = editor.open && !wasOpen.current;
    wasOpen.current = editor.open;
    if (!editor.open) return;
    const valid = editor.sessionId && sessions.some(s => s.id === editor.sessionId);
    if (justOpened || editor.day !== day || !valid) {
      if (editor.day !== day || editor.sessionId !== defaultSession || !valid) setAnalysisEditor({ day, sessionId: justOpened || editor.day !== day || !valid ? defaultSession : editor.sessionId });
    }
  }, [day, defaultSession, editor.day, editor.open, editor.sessionId, sessions]);
  useEffect(() => { setPendingBias(null); setWhy(''); }, [editor.sessionId]);

  const session = sessions.find(item => item.id === editor.sessionId) ?? sessions[0];
  const open = editor.open && Boolean(session);
  const motionProps = reduceMotion ? {} : sheet
    ? { initial: { y: '100%' }, animate: { y: 0 }, exit: { y: '100%' }, transition: { type: 'spring' as const, stiffness: 420, damping: 40 } }
    : { initial: { opacity: 0, x: 28 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: 28 }, transition: { type: 'spring' as const, stiffness: 380, damping: 34 } };

  return (
    <AnimatePresence>
      {open && session && (
        <motion.aside
          key="session-analysis"
          {...motionProps}
          data-snapshot-hide
          className={`${sheet
            ? 'absolute inset-x-0 bottom-0 z-[30] rounded-t-[20px] border-t'
            : 'absolute right-2 top-2 z-[657] max-h-[calc(100%-2.75rem)] w-[268px] rounded-xl border'} flex flex-col overflow-hidden shadow-2xl backdrop-blur ${isDark ? 'border-white/10 bg-[#0b1018]/95 text-slate-100' : 'border-slate-200 bg-white/95 text-slate-900'}`}
          style={{ boxShadow: `0 18px 50px -18px ${alpha(session.color, 0.55)}`, ...(sheet ? { maxHeight: collapsed ? undefined : '64%', fontSize: 14 } : {}) }}
          aria-label="Pre-session analýza"
        >
          <PanelBody
            key={session.id}
            {...{ day, isDark, candles, records, sessions, autoHide, now, reduceMotion: Boolean(reduceMotion), pendingBias, setPendingBias, why, setWhy, savedFlash, setSavedFlash, sheet, collapsed }}
            onToggleCollapsed={() => setUserCollapsed(value => !(forceCollapsed || value))}
            session={session}
            drawings={drawingsById.get(analysisId(day, session.id)) ?? []}
            drawingsById={drawingsById}
          />
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function PanelBody({
  day, isDark, candles, records, sessions, autoHide, now, reduceMotion, session, drawings, drawingsById,
  pendingBias, setPendingBias, why, setWhy, savedFlash, setSavedFlash, sheet, collapsed, onToggleCollapsed,
}: {
  sheet: boolean; collapsed: boolean; onToggleCollapsed: () => void;
  day: string; isDark: boolean; candles: readonly MarketCandle[];
  records: Record<string, SessionAnalysisRecord>; sessions: ReturnType<typeof useTradingSessions>; autoHide: number; now: number; reduceMotion: boolean;
  session: ReturnType<typeof useTradingSessions>[number];
  drawings: ReturnType<typeof useAnalysisDrawings> extends Map<string, infer V> ? V : never;
  drawingsById: ReturnType<typeof useAnalysisDrawings>;
  pendingBias: AnalysisBias | null; setPendingBias: (value: AnalysisBias | null) => void;
  why: string; setWhy: (value: string) => void;
  savedFlash: number; setSavedFlash: (value: number) => void;
}) {
  const win = sessionWindow(day, session);
  const phase = phaseAt(win, now);
  const id = analysisId(day, session.id);
  const record: SessionAnalysisRecord = records[id] ?? emptyAnalysis(day, session.id, now);
  const exists = Boolean(records[id]) || drawings.length > 0;
  const save = (patch: Partial<SessionAnalysisRecord>) => upsertSessionAnalysis({ ...record, ...patch, updatedAt: Date.now() });
  const shown = isAnalysisShown(record, win, now, autoHide);
  const currentBias = biasAt(record, now);
  const levels = analysisLevels(drawings);
  const facts = phase === 'after' ? sessionFacts(candles, win, record, levels, now) : null;
  const colour = session.color;
  const progress = phase === 'during' ? (now - win.start) / (win.end - win.start) : phase === 'after' ? 1 : 0;

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const line = isDark ? 'border-white/10' : 'border-slate-200';
  const field = `w-full rounded-lg border px-2.5 py-1.5 ${sheet ? 'text-[16px]' : 'text-[12.5px]'} leading-snug outline-none transition-colors ${isDark ? 'border-white/10 bg-white/[0.04] text-slate-100 placeholder:text-slate-500' : 'border-slate-200 bg-white text-slate-900 placeholder:text-slate-400'} read-only:opacity-70`;
  const chip = (on: boolean) => `relative ${sheet ? 'h-10 text-[13px]' : 'h-7 text-[11.5px]'} flex-1 rounded-lg border font-bold transition-colors disabled:cursor-default disabled:opacity-40 ${on
    ? 'border-transparent text-white'
    : isDark ? 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/25' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`;
  const heading = `mb-1.5 ${sheet ? 'mt-4' : 'mt-3'} flex items-center gap-1.5 text-[11px] font-bold ${muted}`;
  const dot = <span className="h-1.5 w-1.5 rounded-full" style={{ background: colour }} />;
  const item = reduceMotion ? {} : { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, height: 0 }, transition: { duration: 0.18 } };

  const pickBias = (bias: AnalysisBias) => {
    if (phase === 'pre') { save({ bias }); return; }
    if (phase === 'during' && bias !== currentBias) { setPendingBias(bias); setWhy(''); }
  };
  const confirmBias = () => {
    if (!pendingBias || !why.trim()) return;
    save({ biasChanges: [...record.biasChanges, { at: now, bias: pendingBias, why: why.trim().slice(0, 120) }] });
    setPendingBias(null); setWhy('');
  };
  const evaluate = (patch: Partial<AnalysisEvaluation>) => save({ evaluation: { ...record.evaluation, ...patch } });
  const segment = <K extends keyof AnalysisEvaluation>(key: K, options: readonly [AnalysisEvaluation[K], string, string][]) => (
    <div className="flex gap-1">
      {options.map(([value, text, tone]) => {
        const on = record.evaluation?.[key] === value;
        return (
          <motion.button key={String(value)} type="button" whileTap={reduceMotion ? undefined : { scale: 0.94 }} className={chip(on)} style={on ? { background: tone } : undefined} onClick={() => evaluate({ [key]: value } as Partial<AnalysisEvaluation>)}>{text}</motion.button>
        );
      })}
    </div>
  );
  const drawn = [...drawings].sort((a, b) => (analysisTagOf(a)?.addedAt ?? 0) - (analysisTagOf(b)?.addedAt ?? 0));

  return (
    <>
      {/* Hlavička v barvě session s průběhem session. */}
      <div className={`relative shrink-0 overflow-hidden ${sheet ? 'px-3 pb-2.5 pt-2.5' : 'px-2.5 pb-2 pt-2'}`} style={{ background: `linear-gradient(135deg, ${alpha(colour, isDark ? 0.28 : 0.16)}, ${alpha(colour, 0)} 75%)` }}>
        {sheet && <button type="button" aria-label={collapsed ? 'Rozbalit analýzu' : 'Stáhnout analýzu'} onClick={onToggleCollapsed} className="absolute left-1/2 top-1 h-4 w-14 -translate-x-1/2"><span className={`mx-auto block h-1 w-9 rounded-full ${isDark ? 'bg-white/25' : 'bg-black/20'}`} /></button>}
        <div className="flex items-center gap-1.5">
          <div className={`min-w-0 flex-1 truncate font-extrabold tracking-tight ${sheet ? 'text-[13.5px]' : 'text-[12.5px]'}`}>
            Analýza na <span style={{ color: colour }}>{sessionName(session.name)}</span> <span className={`font-semibold ${muted}`}>· {new Date(`${day}T12:00:00`).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' })}</span>
          </div>
          {<button type="button" className={`grid ${sheet ? 'h-9 w-9' : 'h-7 w-7'} place-items-center rounded-lg ${isDark ? 'hover:bg-white/10' : 'hover:bg-black/5'}`} onClick={onToggleCollapsed} aria-label={collapsed ? 'Rozbalit analýzu' : 'Stáhnout analýzu'}>{(sheet ? collapsed : !collapsed) ? <ChevronUp size={sheet ? 18 : 15} /> : <ChevronDown size={sheet ? 18 : 15} />}</button>}
          <button type="button" className={`grid ${sheet ? 'h-9 w-9' : 'h-7 w-7'} place-items-center rounded-md ${isDark ? 'hover:bg-white/10' : 'hover:bg-black/5'}`} onClick={() => setAnalysisEditor({ open: false })} aria-label="Zavřít analýzu"><X size={sheet ? 18 : 15} /></button>
        </div>
        <div className={`${sheet ? 'mt-2.5' : 'mt-2'} grid gap-1 rounded-xl p-1 ${isDark ? 'bg-black/30' : 'bg-white/70'}`} style={{ gridTemplateColumns: `repeat(${sessions.length}, minmax(0, 1fr))` }}>
          {sessions.map(tab => {
            const tabId = analysisId(day, tab.id);
            const has = Boolean(records[tabId]) || (drawingsById.get(tabId)?.length ?? 0) > 0;
            const tabShown = isAnalysisShown(records[tabId] ?? { visibility: 'auto' }, sessionWindow(day, tab), now, autoHide);
            const active = tab.id === session.id;
            return (
              <button key={tab.id} type="button" onClick={() => setAnalysisEditor({ sessionId: tab.id, day })} className={`relative flex ${sheet ? 'h-10' : 'h-7'} items-center justify-center gap-1.5 rounded-lg text-[11.5px] font-bold transition-colors ${active ? 'text-white' : muted}`}>
                {active && <motion.span layoutId="sa-tab" className="absolute inset-0 rounded-lg" style={{ background: tab.color }} transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
                <span className="relative h-2 w-2 shrink-0 rounded-full" style={{ background: active ? '#fff' : tab.color, opacity: has || active ? 1 : 0.35 }} />
                <span className="relative truncate">{sessionName(tab.name)}</span>
                {has && !tabShown && <EyeOff size={11} className="relative shrink-0 opacity-80" />}
              </button>
            );
          })}
        </div>
        <div className={`${sheet ? 'mt-2.5' : 'mt-2'} flex items-center gap-2 text-[10.5px] font-semibold tabular-nums`}>
          <span style={{ color: colour }}>{clock(win.start)}</span>
          <div className={`relative h-1.5 flex-1 overflow-hidden rounded-full ${isDark ? 'bg-white/10' : 'bg-black/10'}`}>
            <motion.div className="absolute inset-y-0 left-0 rounded-full" style={{ background: colour }} initial={false} animate={{ width: `${Math.round(progress * 100)}%` }} transition={{ duration: 0.6 }} />
          </div>
          <span className={muted}>{clock(win.end)}</span>
          <span className="rounded-full px-1.5 py-[1px] text-[10px] font-bold" style={{ background: alpha(colour, phase === 'during' ? 0.9 : 0.15), color: phase === 'during' ? '#fff' : colour }}>
            {phase === 'pre' ? 'před session' : phase === 'during' ? 'běží' : 'skončila'}
          </span>
        </div>
      </div>

      {!collapsed && <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${sheet ? 'px-3 pb-3' : 'px-2.5 pb-2.5'}`}>

        {!drawingLayerReady() && (
          <p className="mt-2 rounded-lg px-2.5 py-2 text-[11.5px] leading-snug" style={{ background: alpha('#f59e0b', 0.14), color: isDark ? '#fcd34d' : '#92400e' }}>
            Kresby se na tomhle zařízení ještě neukládají do společné vrstvy kreseb, takže je analýza neumí schovat ani přiřadit. Plán a bias fungují.
          </p>
        )}

        <div className={heading}>{dot}Bias</div>
        <div className="flex gap-1">
          {(['L', 'N', 'S'] as const).map(bias => {
            const on = (pendingBias ?? currentBias) === bias;
            return (
              <motion.button key={bias} type="button" disabled={phase === 'after'} whileTap={reduceMotion ? undefined : { scale: 0.94 }} className={chip(on)} onClick={() => pickBias(bias)}
                style={on ? { background: BIAS_STYLE[bias].bg, boxShadow: `0 0 0 3px ${BIAS_STYLE[bias].ring}` } : undefined}>
                {BIAS_LABEL[bias]}
              </motion.button>
            );
          })}
        </div>
        <AnimatePresence>
          {pendingBias && (
            <motion.div {...item} className="mt-2 overflow-hidden">
              <label className={`text-[11px] ${muted}`} htmlFor="sa-why">Proč měníš bias na <b style={{ color: BIAS_STYLE[pendingBias].bg }}>{BIAS_LABEL[pendingBias]}</b>?</label>
              <VoiceTextarea id="sa-why" autoFocus rows={2} className={field} value={why} placeholder="Např. Londýn high nevydržel" onChange={setWhy}
                onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); confirmBias(); } }}
                dictate colour={BIAS_STYLE[pendingBias].bg} sheet={sheet} />
              <div className="mt-1 flex gap-1">
                <button type="button" className={chip(true)} style={{ background: BIAS_STYLE[pendingBias].bg }} disabled={!why.trim()} onClick={confirmBias}>Uložit změnu {clock(now)}</button>
                <button type="button" className={chip(false)} onClick={() => setPendingBias(null)}>Zrušit</button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {(record.biasChanges.length > 0 || (phase !== 'pre' && record.bias)) && <>
          <div className={heading}>{dot}Historie plánu</div>
          <ol className="relative m-0 list-none border-l-2 py-0.5 pl-3 text-[12px]" style={{ borderColor: alpha(colour, 0.4) }}>
            <li className="relative py-1">
              <span className="absolute -left-[17px] top-2 h-2.5 w-2.5 rounded-full border-2" style={{ borderColor: colour, background: isDark ? '#0b1018' : '#fff' }} />
              <span className={muted}>Před session{record.savedAt != null ? ` · ${clock(record.savedAt)}` : ''}</span> <b style={{ color: record.bias ? BIAS_STYLE[record.bias].bg : undefined }}>{record.bias ? BIAS_LABEL[record.bias] : 'bez biasu'}</b>
            </li>
            <AnimatePresence initial={false}>
              {[...record.biasChanges].sort((a, b) => a.at - b.at).map(change => (
                <motion.li key={change.at} {...item} className="relative py-1">
                  <span className="absolute -left-[17px] top-2 h-2.5 w-2.5 rounded-full" style={{ background: BIAS_STYLE[change.bias].bg }} />
                  <span className="tabular-nums">{clock(change.at)}</span> → <b style={{ color: BIAS_STYLE[change.bias].bg }}>{BIAS_LABEL[change.bias]}</b>
                  <div className={`text-[11.5px] ${muted}`}>„{change.why}“</div>
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
        </>}

        <div className={heading}>{dot}Klíčové levely</div>
        {levels.length === 0 ? <p className={`m-0 text-[11.5px] ${muted}`}>Vodorovná čára je level, obdélník zóna. Popisek jim dáš v nastavení kresby (text).</p> : (
          <ul className="m-0 list-none p-0 text-[12px]">
            <AnimatePresence initial={false}>
              {levels.map(level => (
                <motion.li key={level.id} {...item} className={`flex items-center justify-between gap-2 border-b border-dashed py-1.5 ${line}`}>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className={level.kind === 'zone' ? 'h-2.5 w-3 rounded-sm' : 'h-0.5 w-3 rounded'} style={{ background: level.kind === 'zone' ? alpha(colour, 0.45) : colour }} />
                    <span className="truncate">{level.text || (level.kind === 'zone' ? 'Zóna' : 'Level')}</span>
                    {level.addedAt !== undefined && <span className="rounded-full px-1.5 text-[10px] font-bold" style={{ background: alpha(colour, 0.15), color: colour }}>+{clock(level.addedAt)}</span>}
                  </span>
                  <b className="shrink-0 tabular-nums">{level.kind === 'zone' && level.p2 != null ? `${fmtPrice(level.p1)} – ${fmtPrice(level.p2)}` : fmtPrice(level.p1)}</b>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
        {drawn.length > levels.length && (
          <div className="mt-2 flex flex-wrap gap-1">
            {drawn.filter(drawing => !levels.some(level => level.id === drawing.id)).map(drawing => {
              const tag = analysisTagOf(drawing);
              return <span key={drawing.id} className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold" style={{ background: alpha(colour, 0.12), color: isDark ? '#e2e8f0' : '#334155' }}>{TOOL_NAMES[drawing.tool] ?? drawing.tool}{tag?.addedAt !== undefined ? ` · ${clock(tag.addedAt)}` : ''}</span>;
            })}
          </div>
        )}

        <label className={heading} htmlFor="sa-note">{dot}Plán</label>
        <VoiceTextarea id="sa-note" rows={sheet ? 2 : 1} className={field} readOnly={phase !== 'pre'} value={record.note} placeholder="Scénář, co čekám" onChange={text => save({ note: text })} dictate={phase === 'pre'} colour={colour} sheet={sheet} />
        <div className={heading}>{dot}Poznámky</div>
        <NotesTimeline record={record} now={now} colour={colour} sheet={sheet} muted={muted} isDark={isDark} fieldClass={field} chipClass={chip(true)} onAdd={addendum => save({ addenda: [...(record.addenda ?? []), addendum] })} />

        {phase === 'after' && (
          <motion.div {...item}>
            <div className={heading}>{dot}Vyhodnocení po session</div>
            {facts ? (
              <div className="mb-2 grid grid-cols-2 gap-1.5">
                <div className="rounded-lg p-2" style={{ background: alpha(facts.move >= 0 ? '#10b981' : '#f43f5e', 0.12) }}>
                  <div className={`text-[10.5px] ${muted}`}>Session šla</div>
                  <div className="text-[18px] font-extrabold tabular-nums" style={{ color: facts.move >= 0 ? '#10b981' : '#f43f5e' }}>{facts.move >= 0 ? '+' : '−'}{Math.abs(Math.round(facts.move))} b</div>
                </div>
                <div className="rounded-lg p-2" style={{ background: alpha(colour, 0.12) }}>
                  <div className={`text-[10.5px] ${muted}`}>Levely zasažené</div>
                  <div className="text-[18px] font-extrabold tabular-nums">{facts.touched.length} z {levels.length}</div>
                </div>
                {record.bias && <div className="col-span-2 text-[12px]">Původní bias {BIAS_LABEL[record.bias]} <b className={facts.originalOk ? 'text-emerald-500' : 'text-rose-500'}>{facts.originalOk ? 'sedí' : 'nesedí'}</b>
                  {facts.changed && facts.finalBias && <>, po změně ({BIAS_LABEL[facts.finalBias]}) <b className={facts.finalOk ? 'text-emerald-500' : 'text-rose-500'}>{facts.finalOk ? 'sedí' : 'nesedí'}</b></>}</div>}
              </div>
            ) : <p className={`m-0 mb-2 text-[11.5px] ${muted}`}>Svíčky session v grafu nejsou, fakta nejde spočítat.</p>}
            <p className={`m-0 mb-1 text-[11px] ${muted}`}>Plán vyšel?</p>
            {segment('plan', [['yes', 'Ano', '#10b981'], ['partial', 'Částečně', '#f59e0b'], ['no', 'Ne', '#f43f5e']])}
            {record.noTrade.trim() && <>
              <p className={`m-0 mb-1 mt-2 text-[11px] ${muted}`}>„Kdy nevstupovat“ jsem</p>
              {segment('rule', [['kept', 'dodržel', '#10b981'], ['broken', 'porušil', '#f43f5e']])}
            </>}
            {drawings.some(drawing => analysisTagOf(drawing)?.addedAt !== undefined) && <>
              <p className={`m-0 mb-1 mt-2 text-[11px] ${muted}`}>Na co jsem během session čekal, jsem</p>
              {segment('waited', [['kept', 'dodržel', '#10b981'], ['broken', 'nedodržel', '#f43f5e']])}
            </>}
            <div className="mt-2">
              <VoiceTextarea rows={2} className={field} value={record.evaluation?.text ?? ''} placeholder="Co bylo jinak než v plánu" onChange={text => evaluate({ text })} aria-label="Poznámka k vyhodnocení" dictate colour={colour} sheet={sheet} />
            </div>
          </motion.div>
        )}

        <div className={`${sheet ? "mt-4" : "mt-3"} flex gap-1.5`}>
          {phase === 'pre' && (record.savedAt == null || record.savedAutomatically) && (
            <motion.button type="button" whileTap={reduceMotion ? undefined : { scale: 0.96 }} className="h-9 flex-1 rounded-lg text-[12px] font-bold text-white" style={{ background: colour, boxShadow: `0 8px 20px -10px ${colour}` }}
              onClick={() => { save({ savedAt: now, savedAutomatically: false }); setSavedFlash(Date.now()); }}>Uložit analýzu</motion.button>
          )}
          {phase === 'pre' && record.savedAt != null && !record.savedAutomatically && (
            <motion.span key={savedFlash} initial={reduceMotion ? false : { scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg text-[12px] font-bold" style={{ background: alpha('#10b981', 0.14), color: '#10b981' }}>
              <Check size={14} /> Uloženo {clock(record.savedAt)}
            </motion.span>
          )}
          {exists && (
            <button type="button" className={`${chip(false)} h-9 inline-flex items-center justify-center gap-1.5`} onClick={() => save({ visibility: shown ? 'hidden' : 'shown' })}>
              {shown ? <><EyeOff size={13} /> Schovat</> : <><Eye size={13} /> Zobrazit</>}
            </button>
          )}
        </div>
        {/* Analýza napsaná do jiné session, než se myslela: přesun i s kresbami. */}
        {analysisHasContent(record, drawings.length) && (() => {
          // I do session, která už skončila (analýza napsaná omylem jinam se zjistí pozdě).
          const targets = sessions.filter(tab => tab.id !== session.id
            && !analysisHasContent(records[analysisId(day, tab.id)], drawingsById.get(analysisId(day, tab.id))?.length ?? 0));
          if (targets.length === 0) return null;
          return (
            <div className={`${sheet ? 'mt-3' : 'mt-2.5'} flex flex-wrap items-center gap-1 text-[11px]`}>
              <span className={`inline-flex items-center gap-1 font-bold ${muted}`}><ArrowRightLeft size={12} /> Patří jinam? Přesunout do</span>
              {targets.map(tab => (
                <motion.button key={tab.id} type="button" whileTap={reduceMotion ? undefined : { scale: 0.94 }}
                  className="rounded-full px-2 py-0.5 font-bold text-white" style={{ background: tab.color }}
                  onClick={() => moveSessionAnalysis(day, session.id, tab.id)}>
                  {sessionName(tab.name)}
                </motion.button>
              ))}
            </div>
          );
        })()}
        {/* Schování po konci session — segmentový přepínač ve stylu nastavení appky. */}
        <div className={`${sheet ? 'mt-4' : 'mt-3'} text-[11px] font-bold ${muted}`}>Schovat po konci session</div>
        <div role="radiogroup" aria-label="Schovat po konci session" className={`mt-1.5 grid grid-cols-6 gap-0.5 rounded-lg border p-0.5 ${isDark ? 'border-white/10 bg-white/[0.04]' : 'border-slate-200 bg-slate-50'}`}>
          {AUTO_HIDE_OPTIONS.map(minutes => {
            const on = autoHide === minutes;
            return (
              <button key={minutes} type="button" role="radio" aria-checked={on} onClick={() => setAnalysisAutoHide(minutes)}
                className={`relative ${sheet ? 'h-9 text-[12.5px]' : 'h-7 text-[11px]'} rounded-md font-semibold transition-colors ${on ? (isDark ? 'text-white' : 'text-slate-900') : `${muted} hover:text-current`}`}>
                {on && <motion.span layoutId="sa-autohide" className={`absolute inset-0 rounded-md shadow-sm ${isDark ? 'bg-white/15' : 'bg-white'}`} transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
                <span className="relative">{minutes < 0 ? 'Nikdy' : minutes === 0 ? 'Hned' : `${minutes}m`}</span>
              </button>
            );
          })}
        </div>
      </div>}
    </>
  );
}
