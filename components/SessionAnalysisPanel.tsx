import React, { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, Minus, MousePointer2, RectangleHorizontal, Slash, Type, Undo2, X } from 'lucide-react';
import type { MarketCandle } from '../services/marketDataCalculations';
import {
  AUTO_HIDE_OPTIONS, BIAS_LABEL, analysisId, analysisLevels, autoSaveAtStart, biasAt, emptyAnalysis, isAnalysisShown, phaseAt, sessionFacts, sessionWindow,
  type AnalysisBias, type AnalysisEvaluation, type SessionAnalysisRecord,
} from '../lib/sessionAnalysis';
import {
  setAnalysisAutoHide, setAnalysisEditor, upsertSessionAnalysis, useAnalysisAutoHide, useAnalysisEditor, useSessionAnalyses, useTradingSessions,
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

const TOOLS = [
  { id: 'level', label: 'Level', Icon: Minus },
  { id: 'zone', label: 'Zóna', Icon: RectangleHorizontal },
  { id: 'line', label: 'Čára', Icon: Slash },
  { id: 'text', label: 'Text', Icon: Type },
] as const;

/** Tlačítko do horní lišty grafu. */
export function SessionAnalysisToolbarButton({ className, isDark }: { className: string; isDark: boolean }) {
  const editor = useAnalysisEditor();
  return (
    <button
      type="button"
      className={`${className} ${editor.open ? (isDark ? 'bg-indigo-500/20 text-indigo-200' : 'bg-indigo-50 text-indigo-700') : ''}`}
      onClick={() => setAnalysisEditor({ open: !editor.open, tool: null })}
      title="Pre-session analýza: plán a kresby pro session (náhled)"
      aria-pressed={editor.open}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 19h16M6 15l4-5 4 3 4-7" /></svg>
      <span className="hidden md:inline">Analýza</span>
    </button>
  );
}

export default function SessionAnalysisPanel({ day, isDark, candles }: { day: string; isDark: boolean; candles: readonly MarketCandle[] }) {
  const records = useSessionAnalyses();
  const sessions = useTradingSessions();
  const autoHide = useAnalysisAutoHide();
  const editor = useAnalysisEditor();
  const now = useNowSeconds();
  const [pendingBias, setPendingBias] = useState<AnalysisBias | null>(null);
  const [why, setWhy] = useState('');

  // Při startu session se rozpracovaná analýza sama uloží jako původní plán.
  useEffect(() => {
    for (const session of sessions) {
      const record = records[analysisId(day, session.id)];
      if (!record) continue;
      const next = autoSaveAtStart(record, sessionWindow(day, session), now);
      if (next !== record) upsertSessionAnalysis({ ...next, updatedAt: Date.now() });
    }
  }, [day, now, records, sessions]);

  // Výchozí session: ta, která právě běží nebo začne nejdřív.
  const defaultSession = useMemo(() => {
    const upcoming = sessions
      .map(session => ({ session, win: sessionWindow(day, session) }))
      .filter(item => item.win.end > now)
      .sort((a, b) => a.win.start - b.win.start);
    return (upcoming[0] ?? { session: sessions[sessions.length - 1] }).session?.id ?? null;
  }, [day, now, sessions]);
  useEffect(() => {
    if (editor.open && (!editor.sessionId || !sessions.some(s => s.id === editor.sessionId))) setAnalysisEditor({ sessionId: defaultSession });
  }, [defaultSession, editor.open, editor.sessionId, sessions]);
  useEffect(() => { setPendingBias(null); setWhy(''); }, [editor.sessionId]);

  if (!editor.open) return null;
  const session = sessions.find(item => item.id === editor.sessionId) ?? sessions[0];
  if (!session) return null;
  const win = sessionWindow(day, session);
  const phase = phaseAt(win, now);
  const id = analysisId(day, session.id);
  const record: SessionAnalysisRecord = records[id] ?? emptyAnalysis(day, session.id, now);
  const save = (patch: Partial<SessionAnalysisRecord>) => upsertSessionAnalysis({ ...record, ...patch, updatedAt: Date.now() });
  const shown = records[id] ? isAnalysisShown(record, win, now, autoHide) : true;
  const currentBias = biasAt(record, now);
  const levels = analysisLevels(record, now);
  const facts = phase === 'after' ? sessionFacts(candles, win, record, now) : null;
  const ownUndoable = record.drawings.filter(drawing => phase === 'pre' || (phase === 'during' && drawing.addedAt !== undefined));

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const surface = isDark ? 'border-white/10 bg-[#0b1018]/95 text-slate-100' : 'border-slate-200 bg-white/95 text-slate-900';
  const field = `w-full rounded-md border px-2 py-1.5 text-[12.5px] leading-snug outline-none focus:border-indigo-500 ${isDark ? 'border-white/10 bg-white/5 text-slate-100 placeholder:text-slate-500' : 'border-slate-200 bg-white text-slate-900 placeholder:text-slate-400'} read-only:opacity-70`;
  const chip = (on: boolean) => `h-8 flex-1 rounded-md border text-[11.5px] font-bold transition-colors disabled:cursor-default disabled:opacity-40 ${on
    ? 'border-indigo-500 bg-indigo-500 text-white'
    : isDark ? 'border-white/10 bg-white/5 text-slate-300 hover:border-white/25' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`;
  const biasTone: Record<AnalysisBias, string> = { L: 'border-emerald-500 bg-emerald-500 text-white', N: 'border-slate-500 bg-slate-500 text-white', S: 'border-rose-500 bg-rose-500 text-white' };
  const heading = `mb-1.5 mt-3.5 text-[11px] font-bold ${muted}`;

  const status = phase === 'pre'
    ? record.savedAt != null && !record.savedAutomatically
      ? `Uloženo ${clock(record.savedAt)}. Do startu session v ${clock(win.start)} jde ještě upravovat.`
      : `Rozpracováno. V ${clock(win.start)}, kdy začíná session, se uloží jako původní plán.`
    : phase === 'during'
      ? 'Session běží. Původní plán zůstává, každá změna se uloží s časem, změna biasu i s důvodem. Nové kresby jsou tečkované.'
      : record.evaluation?.plan ? 'Session skončila a je vyhodnocená.' : 'Session skončila. Analýza je zamčená a čeká na vyhodnocení.';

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
  const segment = <K extends keyof AnalysisEvaluation>(key: K, options: readonly [AnalysisEvaluation[K], string][]) => (
    <div className="flex gap-1">
      {options.map(([value, text]) => (
        <button key={String(value)} type="button" className={chip(record.evaluation?.[key] === value)} onClick={() => evaluate({ [key]: value } as Partial<AnalysisEvaluation>)}>{text}</button>
      ))}
    </div>
  );

  return (
    <aside
      data-snapshot-hide
      className={`absolute bottom-7 right-2 top-2 z-[657] flex w-[300px] flex-col overflow-hidden rounded-xl border shadow-2xl backdrop-blur ${surface}`}
      aria-label="Pre-session analýza"
    >
      <div className={`flex items-center gap-2 border-b px-3 py-2 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-extrabold">Analýza session</div>
          <div className={`text-[11px] ${muted}`}>{new Date(`${day}T12:00:00`).toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'numeric' })}</div>
        </div>
        <button type="button" className={`grid h-7 w-7 place-items-center rounded-md ${isDark ? 'hover:bg-white/10' : 'hover:bg-slate-100'}`} onClick={() => setAnalysisEditor({ open: false, tool: null })} aria-label="Zavřít analýzu"><X size={15} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-2.5">
        <div className={`grid gap-1 rounded-lg border p-0.5 ${isDark ? 'border-white/10 bg-white/5' : 'border-slate-200 bg-slate-50'}`} style={{ gridTemplateColumns: `repeat(${sessions.length}, minmax(0, 1fr))` }}>
          {sessions.map(item => {
            const rec = records[analysisId(day, item.id)];
            const itemShown = rec ? isAnalysisShown(rec, sessionWindow(day, item), now, autoHide) : true;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setAnalysisEditor({ sessionId: item.id })}
                className={`flex h-8 items-center justify-center gap-1.5 rounded-md text-[11.5px] font-bold ${item.id === session.id ? (isDark ? 'bg-white/10 text-white' : 'bg-white text-slate-900 shadow-sm') : muted}`}
                title={rec ? (itemShown ? 'Analýza je v grafu vidět' : 'Analýza je v grafu schovaná') : 'Bez analýzy'}
              >
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: item.color, opacity: rec ? 1 : 0.4 }} />
                <span className="truncate">{sessionName(item.name)}</span>
                {rec && !itemShown && <EyeOff size={11} className="shrink-0 opacity-70" />}
              </button>
            );
          })}
        </div>
        <p className={`mt-2.5 rounded-md px-2.5 py-2 text-[11.5px] leading-snug ${phase === 'during' ? (isDark ? 'bg-indigo-500/15 text-indigo-100' : 'bg-indigo-50 text-indigo-900') : isDark ? 'bg-white/5 text-slate-300' : 'bg-slate-100 text-slate-700'}`}>
          <b style={{ color: session.color }}>{sessionName(session.name)} {clock(win.start)}–{clock(win.end)}.</b> {status}
        </p>

        {phase !== 'after' && <>
          <div className={heading}>Kreslit do grafu</div>
          <div className="flex gap-1">
            <button type="button" className={chip(editor.tool === null)} onClick={() => setAnalysisEditor({ tool: null })} title="Kurzor (Esc)" aria-label="Kurzor"><MousePointer2 size={13} className="mx-auto" /></button>
            {TOOLS.map(({ id: toolId, label, Icon }) => (
              <button key={toolId} type="button" className={chip(editor.tool === toolId)} onClick={() => setAnalysisEditor({ tool: editor.tool === toolId ? null : toolId })} title={label}>
                <span className="inline-flex items-center gap-1"><Icon size={12} />{label}</span>
              </button>
            ))}
            <button type="button" className={chip(false)} disabled={ownUndoable.length === 0} onClick={() => {
              const last = ownUndoable[ownUndoable.length - 1];
              if (last) save({ drawings: record.drawings.filter(drawing => drawing.id !== last.id) });
            }} title={phase === 'during' ? 'Vrátit poslední kresbu z této session (původní plán zůstává)' : 'Vrátit poslední kresbu'} aria-label="Zpět"><Undo2 size={13} className="mx-auto" /></button>
          </div>
          {editor.tool && <p className={`mt-1 text-[11px] ${muted}`}>{editor.tool === 'level' ? 'Klikni do grafu na cenu.' : editor.tool === 'text' ? 'Klikni do grafu a napiš text.' : 'Táhni v grafu.'} Esc ukončí kreslení.</p>}
        </>}

        <div className={heading}>Bias</div>
        <div className="flex gap-1">
          {(['L', 'N', 'S'] as const).map(bias => (
            <button key={bias} type="button" disabled={phase === 'after'} className={`${chip(false)} ${(pendingBias ?? currentBias) === bias ? biasTone[bias] : ''}`} onClick={() => pickBias(bias)}>{BIAS_LABEL[bias]}</button>
          ))}
        </div>
        {pendingBias && (
          <div className="mt-2">
            <label className={`text-[11px] ${muted}`} htmlFor="sa-why">Proč měníš bias na {BIAS_LABEL[pendingBias]}?</label>
            <textarea id="sa-why" autoFocus rows={2} className={field} value={why} placeholder="Např. Londýn high nevydržel" onChange={event => setWhy(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); confirmBias(); } }} />
            <div className="mt-1 flex gap-1">
              <button type="button" className={chip(true)} disabled={!why.trim()} onClick={confirmBias}>Uložit změnu {clock(now)}</button>
              <button type="button" className={chip(false)} onClick={() => setPendingBias(null)}>Zrušit</button>
            </div>
          </div>
        )}
        {(record.biasChanges.length > 0 || (phase !== 'pre' && record.bias)) && <>
          <div className={heading}>Historie plánu</div>
          <ul className="m-0 list-none p-0 text-[12px]">
            <li className={`flex justify-between gap-2 border-b border-dashed py-1 ${isDark ? 'border-white/10' : 'border-slate-200'}`}><span>Před session{record.savedAt != null ? ` (${clock(record.savedAt)})` : ''}</span><b>{record.bias ? BIAS_LABEL[record.bias] : 'bez biasu'}</b></li>
            {[...record.biasChanges].sort((a, b) => a.at - b.at).map(change => (
              <li key={change.at} className={`flex justify-between gap-2 border-b border-dashed py-1 ${isDark ? 'border-white/10' : 'border-slate-200'}`}><span className="min-w-0">{clock(change.at)} „{change.why}“</span><b className="shrink-0">→ {BIAS_LABEL[change.bias]}</b></li>
            ))}
          </ul>
        </>}

        <div className={heading}>Klíčové levely</div>
        {levels.length === 0 ? <p className={`m-0 text-[11.5px] ${muted}`}>Nakresli level nebo zónu, objeví se tady.</p> : (
          <ul className="m-0 list-none p-0 text-[12px]">
            {levels.map(level => {
              const editable = phase === 'pre' || (phase === 'during' && level.addedAt !== undefined);
              return (
                <li key={level.id} className={`flex items-center justify-between gap-2 border-b border-dashed py-1 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
                  <input
                    aria-label="Název levelu"
                    className={`min-w-0 flex-1 bg-transparent outline-none ${editable ? '' : 'pointer-events-none'}`}
                    value={level.text ?? ''}
                    placeholder={level.kind === 'zone' ? 'Zóna' : 'Level'}
                    readOnly={!editable}
                    maxLength={40}
                    onChange={event => save({ drawings: record.drawings.map(drawing => drawing.id === level.id ? { ...drawing, text: event.target.value } : drawing) })}
                  />
                  {level.addedAt !== undefined && <span className={`text-[10.5px] ${muted}`}>{clock(level.addedAt)}</span>}
                  <b className="shrink-0 tabular-nums">{level.kind === 'zone' && level.p2 != null ? `${fmtPrice(Math.min(level.p1, level.p2))} – ${fmtPrice(Math.max(level.p1, level.p2))}` : fmtPrice(level.p1)}</b>
                </li>
              );
            })}
          </ul>
        )}

        <label className={`${heading} block`} htmlFor="sa-notrade">Kdy nevstupovat</label>
        <textarea id="sa-notrade" rows={2} className={field} readOnly={phase !== 'pre'} value={record.noTrade} placeholder="Např. prvních 15 min po otevření, před zprávami" onChange={event => save({ noTrade: event.target.value })} />
        <label className={`${heading} block`} htmlFor="sa-note">Poznámka</label>
        <textarea id="sa-note" rows={2} className={field} readOnly={phase !== 'pre'} value={record.note} placeholder="Scénář, co čekám" onChange={event => save({ note: event.target.value })} />

        {phase === 'after' && <>
          <div className={heading}>Vyhodnocení po session</div>
          {facts ? (
            <ul className="m-0 mb-2 pl-4 text-[12px] leading-snug">
              <li>Session šla <b>{facts.move >= 0 ? '+' : '−'}{Math.abs(Math.round(facts.move))} b</b>{record.bias && <>, původní bias {BIAS_LABEL[record.bias]} <b className={facts.originalOk ? 'text-emerald-500' : 'text-rose-500'}>{facts.originalOk ? 'sedí' : 'nesedí'}</b></>}</li>
              {facts.changed && facts.finalBias && <li>Po změně během session ({BIAS_LABEL[facts.finalBias]}) <b className={facts.finalOk ? 'text-emerald-500' : 'text-rose-500'}>{facts.finalOk ? 'sedí' : 'nesedí'}</b></li>}
              {levels.length > 0 && <li>Cena se dotkla {facts.touched.length} z {levels.length} levelů{facts.touched.length ? `: ${facts.touched.map(level => level.text || fmtPrice(level.p1)).join(', ')}` : ''}</li>}
            </ul>
          ) : <p className={`m-0 mb-2 text-[11.5px] ${muted}`}>Svíčky session v tomhle grafu nejsou, fakta nejde spočítat.</p>}
          <p className={`m-0 mb-1 text-[11px] ${muted}`}>Plán vyšel?</p>
          {segment('plan', [['yes', 'Ano'], ['partial', 'Částečně'], ['no', 'Ne']])}
          <p className={`m-0 mb-1 mt-2 text-[11px] ${muted}`}>„Kdy nevstupovat“ jsem</p>
          {segment('rule', [['kept', 'dodržel'], ['broken', 'porušil']])}
          {record.drawings.some(drawing => drawing.addedAt !== undefined) && <>
            <p className={`m-0 mb-1 mt-2 text-[11px] ${muted}`}>Na co jsem během session čekal, jsem</p>
            {segment('waited', [['kept', 'dodržel'], ['broken', 'nedodržel']])}
          </>}
          <textarea rows={2} className={`${field} mt-2`} value={record.evaluation?.text ?? ''} placeholder="Co bylo jinak než v plánu" onChange={event => evaluate({ text: event.target.value })} aria-label="Poznámka k vyhodnocení" />
        </>}

        <div className="mt-3 flex gap-1.5">
          {phase === 'pre' && (record.savedAt == null || record.savedAutomatically) && (
            <button type="button" className="h-9 flex-1 rounded-md bg-indigo-500 text-[12px] font-bold text-white hover:bg-indigo-400" onClick={() => save({ savedAt: now, savedAutomatically: false })}>Uložit analýzu</button>
          )}
          {records[id] && (
            <button type="button" className={`${chip(false)} h-9 inline-flex items-center justify-center gap-1.5`} onClick={() => save({ visibility: shown ? 'hidden' : 'shown' })}>
              {shown ? <><EyeOff size={13} /> Schovat v grafu</> : <><Eye size={13} /> Zobrazit v grafu</>}
            </button>
          )}
        </div>
        <label className={`mt-3 flex items-center justify-between gap-2 text-[11.5px] ${muted}`}>
          <span>Po konci session schovat</span>
          <select className={`h-7 rounded-md border px-1.5 text-[11.5px] ${isDark ? 'border-white/10 bg-[#0b1018] text-slate-100' : 'border-slate-200 bg-white text-slate-900'}`} value={autoHide} onChange={event => setAnalysisAutoHide(Number(event.target.value))}>
            {AUTO_HIDE_OPTIONS.map(minutes => <option key={minutes} value={minutes}>{minutes < 0 ? 'nikdy' : minutes === 0 ? 'hned' : `za ${minutes} min`}</option>)}
          </select>
        </label>
        <p className={`mb-0 mt-3 text-[10.5px] leading-snug ${muted}`}>Náhled: analýzy se zatím ukládají jen v tomto prohlížeči. Smazat nejde, jen schovat.</p>
      </div>
    </aside>
  );
}
