import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Info, Loader2, Mic, Square, X } from 'lucide-react';
import type { Trade } from '../types';
import { useDictation } from '../hooks/useDictation';
import { newDayNoteId, pragueClock, pragueDayKey, type DayNote, type SessionClock } from '../lib/dayJournal';
import { deleteDayNote, loadDayJournal, saveDayNote } from '../services/dayJournalService';
import type { MentorPose } from '../services/mentorPose';
import {
  ASTRA_PAGES, ASTRA_TOOLS, BRAKE_AFTER, SAME_PLACE_POINTS, astraRows, astraSystem, brief, checkCall, filterWords, isForbidden, money, niceDay, parseIntent, parseReply, pickRows,
  rowLabel, rowStats, trainingRows, tradesWord, type AstraCall, type AstraFilter, type AstraPage, type AstraRow,
} from '../services/appAstra';
import AccountExecutionChart from './AccountExecutionChart';
import { MentorFace } from './MentorFace';
import './mentor.css';
import './appAstra.css';

/** Výběr obchodů od Astry. Filtry uživatele zůstávají beze změny, jen je dočasně zakryje. */
export interface AstraPick { ids: ReadonlySet<string>; label: string; count: number }
interface Props {
  trades: readonly Trade[]; allTrades: readonly Trade[]; sessions?: readonly ({ id: string } & SessionClock)[];
  theme: string; activePage: string; pick: AstraPick | null; onPick: (pick: AstraPick | null) => void;
  onNavigate: (page: AstraPage) => void; onOpenTrade: (trade: Trade) => void; onOpenDay: (day: string) => void;
}
type Action = { label: string; run: () => void; main?: boolean };
interface Draft { day: string; text: string; row?: AstraRow }
interface Line { id: number; me?: boolean; text: string; steps?: { text: string; ok: boolean }[]; actions?: Action[]; draft?: Draft }
interface Replay { row: AstraRow; trade: Trade; before: number; choice: 'took' | 'skipped' | null; atEntry: boolean; ended: boolean; queue: AstraRow[]; index: number }

let lineId = 0;
const PHONE = '(max-width: 1023px)';
const CHIPS: Record<string, string[]> = {
  dashboard: ['Ukaž čtvrté a další obchody dne', 'Ukaž longy z Londýna, kde jsem vstoupil potřetí ze stejného místa', 'Připrav mi trénink z mých chyb'],
  history: ['Ukaž longy z Londýna, kde jsem vstoupil potřetí ze stejného místa', 'Ukaž obchody mimo plán', 'Pusť poslední ztrátu v replayi 5 min před vstupem', 'Vrať moje filtry'],
  journal: ['Zapiš k poslednímu obchodu, že jsem vstoupil před potvrzením', 'Pusť poslední ztrátu v replayi 5 min před vstupem'],
  other: ['Ukaž čtvrté a další obchody dne', 'Připrav mi trénink z mých chyb', 'Kolik mi zbývá do limitu?'],
};

/** Rozbor obchodu: stojí před vstupem, výsledek ukáže až po rozhodnutí. Nic neukládá. */
function ReplayRoom({ replay, isDark, onEntry, onEnd, onChoose, onClose }: { replay: Replay; isDark: boolean; onEntry: () => void; onEnd: () => void; onChoose: (choice: 'took' | 'skipped') => void; onClose: () => void }) {
  const { row, choice, atEntry, ended } = replay;
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return <div className="astra-room mentor-ink" data-dark={isDark || undefined} role="dialog" aria-label="Rozbor obchodu se skrytým výsledkem">
    <header><b>{replay.queue.length > 1 ? `Trénink ${replay.index + 1} ze ${replay.queue.length}` : 'Rozbor obchodu'}</b><span>{niceDay(row.day)}, {row.clock}</span>
      <button type="button" className="note-icon" aria-label="Zavřít rozbor" title="Zavřít" onClick={onClose}><X className="size-5" /></button></header>
    <div className="astra-room-chart"><AccountExecutionChart key={row.id} trade={replay.trade} isDark={isDark} variant="detail" rehearsal={{ before: replay.before, decided: choice !== null, onEntry, onEnd }} /></div>
    <footer aria-live="polite">
      {choice === null && !atEntry && <p>Zastavím těsně před vstupem.</p>}
      {choice === null && atEntry && <><p>Teď jsi dal <b>{row.direction}</b>{row.price != null && <> na {row.price.toLocaleString('cs-CZ')}</>}. Vzal bys ho dnes?</p>
        <div><button type="button" className="astra-main" onClick={() => onChoose('took')}>Vzal bych</button><button type="button" onClick={() => onChoose('skipped')}>Nevzal bych</button></div></>}
      {choice !== null && !ended && <p>Dobře. Pouštím, jak to bylo dál.</p>}
      {ended && <><p>Skončil <b className={row.pnl < 0 ? 'bad' : 'good'}>{money(row.pnl)}</b>. {choice === 'took' ? 'Vzal bys ho znovu.' : 'Dnes bys ho nevzal.'}</p><div><button type="button" onClick={onClose}>Zpět do appky</button></div></>}
    </footer>
  </div>;
}

function DraftCard({ draft, onSaved, onDropped }: { draft: Draft; onSaved: (note: DayNote) => void; onDropped: () => void }) {
  const [value, setValue] = useState(draft.text), [state, setState] = useState<'open' | 'saving' | 'done'>('open'), [error, setError] = useState(false), [id] = useState(newDayNoteId);
  const save = async () => {
    setState('saving'); setError(false);
    try {
      const saved = await saveDayNote(draft.day, { id, session: draft.row?.session ?? 'day', text: value.trim(), time: draft.row ? Math.floor(draft.row.at / 1000) : null, price: draft.row?.price ?? null, voice: false, origin: draft.row ? 'chart' : 'feed' });
      setState('done'); onSaved(saved);
    } catch { setState('open'); setError(true); }
  };
  return <div className="astra-draft">
    <small>Deník {niceDay(draft.day)}{draft.row && `, k obchodu ${draft.row.clock}`}</small>
    <textarea aria-label="Text poznámky" rows={2} maxLength={600} value={value} disabled={state !== 'open'} onChange={event => setValue(event.target.value)} />
    {error && <p role="alert" className="mentor-alert">Neuložilo se. Zkus to znovu.</p>}
    {state !== 'done' && <div className="note-quick"><button type="button" className="ink-solid" disabled={state !== 'open' || !value.trim()} onClick={() => void save()}>{state === 'saving' ? 'Ukládám' : 'Uložit do deníku'}</button><button type="button" disabled={state !== 'open'} onClick={() => { setState('done'); onDropped(); }}>Zahodit</button></div>}
  </div>;
}

export default function AppAstra({ trades, allTrades, sessions, theme, activePage, pick, onPick, onNavigate, onOpenTrade, onOpenDay }: Props) {
  const isDark = theme !== 'light';
  const rows = useMemo(() => astraRows(trades, sessions), [trades, sessions]);
  const [open, setOpen] = useState(false), [info, setInfo] = useState(false), [text, setText] = useState(''), [busy, setBusy] = useState(false);
  const [pose, setPose] = useState<MentorPose>('calm'), [replay, setReplay] = useState<Replay | null>(null), [actions, setActions] = useState<{ text: string; ok: boolean }[]>([]);
  const [lines, setLines] = useState<Line[]>(() => [{ id: ++lineId, text: 'Jsem na každé stránce appky. Zkus některou větu dole, nebo napiš vlastní.' }]);
  const [bubble, setBubble] = useState<Line | null>(null);
  const log = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null), live = useRef({ rows, open, pick, activePage, replay }), dictation = useDictation();
  live.current = { rows, open, pick, activePage, replay };
  useEffect(() => { const box = log.current; if (box) box.scrollTop = box.scrollHeight; }, [lines, busy, open, info]);
  useEffect(() => { if (pose === 'calm' || pose === 'think') return; const timer = setTimeout(() => setPose('calm'), 9_000); return () => clearTimeout(timer); }, [pose]);

  const phone = () => window.matchMedia(PHONE).matches;
  const note = useCallback((line: string, ok = true) => setActions(list => [{ text: line, ok }, ...list].slice(0, 20)), []);
  const say = useCallback((line: Omit<Line, 'id'>, face: MentorPose = 'talk') => {
    const full = { ...line, id: ++lineId };
    setLines(list => [...list.slice(-60), full]); setPose(face);
    if (!live.current.open && !live.current.replay) { if (line.draft) setOpen(true); else setBubble(full); }
  }, []);
  /** Na telefonu Astra po provedení uhne, aby byl vidět výsledek. */
  const show = useCallback((line: Omit<Line, 'id'>, face: MentorPose = 'point') => { if (phone() && !line.draft) { live.current.open = false; setOpen(false); } say(line, face); }, [say]);

  /** Účet, na kterém se obchod přehraje: hlavní, jinak první s ověřeným plněním. */
  const memberOf = useCallback((row: AstraRow) => {
    const own = allTrades.filter(trade => row.members.includes(String(trade.id)));
    return own.find(trade => trade.isMaster) ?? own.find(trade => !trade.pnlEstimated) ?? own[0];
  }, [allTrades]);

  const startReplay = useCallback((queue: AstraRow[], index: number, before: number) => {
    const row = queue[index], trade = row && memberOf(row);
    if (!trade) return false;
    setBubble(null); setOpen(false);
    setReplay({ row, trade, before, choice: null, atEntry: false, ended: false, queue, index });
    return true;
  }, [memberOf]);

  /** Jediné místo, kde Astra něco dělá. Sem se dostane jen ověřené volání. */
  const run = useCallback((call: AstraCall): { step: string; ok?: boolean; data?: unknown; draft?: Draft } => {
    const all = live.current.rows, byId = (id: string) => all.find(row => row.id === id)!;
    switch (call.name) {
      case 'openPage': onNavigate(call.args.page); return { step: `Otevřeno: ${ASTRA_PAGES[call.args.page]}` };
      case 'filterTrades': {
        const found = pickRows(all, call.args), label = filterWords(call.args);
        onPick({ ids: new Set(found.flatMap(row => row.members)), label, count: found.length }); onNavigate('history');
        return { step: `Historie: ${label}`, data: { ...rowStats(found), obchody: found.slice(-25).reverse().map(brief) } };
      }
      case 'getStats': return { step: `Spočítáno: ${filterWords(call.args)}`, data: rowStats(pickRows(all, call.args)) };
      case 'restoreFilters': onPick(null); return { step: 'Tvoje filtry jsou zpátky' };
      case 'openTrade': { const row = byId(call.args.id), trade = memberOf(row); if (!trade) return { step: 'Obchod se nepodařilo najít', ok: false }; live.current.open = false; setOpen(false); onOpenTrade(trade); return { step: `Otevřený ${rowLabel(row)}`, data: brief(row) }; }
      case 'openTradeReplay': { const row = byId(call.args.id); return startReplay([row], 0, call.args.minutesBefore) ? { step: `Přehrávám ${rowLabel(row)}, ${call.args.minutesBefore} min před vstupem` } : { step: 'Obchod se nepodařilo najít', ok: false }; }
      case 'openJournal': onOpenDay(call.args.date); return { step: `Deník ${niceDay(call.args.date)}` };
      case 'draftNote': return { step: 'Návrh poznámky', data: 'Návrh čeká na potvrzení, uložený není.', draft: { day: call.args.date, text: call.args.text.trim(), row: call.args.id ? byId(call.args.id) : undefined } };
      case 'showLimits': return { step: 'Limity účtů: nevím', ok: false, data: 'Neznámé. Čerstvý stav účtů tady nemám, číslo neříkej.' };
    }
  }, [memberOf, onNavigate, onOpenDay, onOpenTrade, onPick, startReplay]);
  const today = () => pragueDayKey(Date.now());
  const execute = useCallback((value: unknown) => {
    const checked = checkCall(value, live.current.rows, pragueDayKey(Date.now()));
    const done = 'error' in checked ? { step: checked.error, ok: false } as ReturnType<typeof run> : run(checked.call);
    note(done.step, done.ok !== false);
    return done;
  }, [note, run]);

  const undo = useCallback(async (day: string, saved: DayNote) => {
    try {
      const now = (await loadDayJournal(day)).notes.find(item => item.id === saved.id);
      if (!now) return say({ text: 'Ta poznámka už v deníku není.' });
      if (now.text !== saved.text || now.updatedAt !== saved.updatedAt) return say({ text: 'Tuhle poznámku jsi mezitím upravil, tak ji nechávám být.' }, 'doubt');
      await deleteDayNote(day, saved.id); note('Zápis vrácený'); onOpenDay(day); say({ text: 'Zápis je pryč. Na ostatní poznámky jsem nesáhla.' });
    } catch { say({ text: 'Vrátit se to teď nepovedlo. Poznámka v deníku zůstala.' }, 'warn'); }
  }, [note, onOpenDay, say]);
  const savedNote = useCallback((day: string, saved: DayNote) => {
    note('Uložil jsi poznámku'); onOpenDay(day);
    let used = false;
    say({ text: 'Uložené v deníku.', actions: [{ label: 'Vrátit zápis', run: () => { if (used) return; used = true; void undo(day, saved); } }] }, 'praise');
  }, [note, onOpenDay, say, undo]);
  const draftLine = (draft: Draft, said: string, steps: Line['steps']) => show({ text: said || 'Zkontroluj to a ulož.', steps, draft }, 'draw');

  const filtered = useCallback((f: AstraFilter) => {
    const done = execute({ name: 'filterTrades', args: f }), found = pickRows(live.current.rows, f), all = rowStats(found), wide = rowStats(pickRows(live.current.rows, { ...f, attemptFrom: undefined, orderFrom: undefined, orderTo: undefined }));
    const last = found.findLast(row => row.at < Date.now() - 26 * 3_600_000);
    const lines = found.length ? [`${tradesWord(all.count)}, celkem ${money(all.pnl)}${all.winRate == null ? '' : `, úspěšnost ${all.winRate}\u00a0%`}.`] : ['Nic takového v deníku není.'];
    if (found.length && (f.attemptFrom || f.orderFrom)) lines.push(`Pro srovnání všechny ${f.attemptFrom ? 'pokusy' : 'obchody'} dohromady: ${tradesWord(wide.count)}, ${money(wide.pnl)}.`);
    if (f.attemptFrom) lines.push(`Za stejné místo beru vstup stejným směrem do ${SAME_PLACE_POINTS} bodů v jednom dni.`);
    show({ text: lines.join('\n'), steps: [{ text: done.step, ok: done.ok !== false }], actions: [...(last ? [{ label: 'Přehrát poslední', run: () => { execute({ name: 'openTradeReplay', args: { id: last.id } }); } }] : []), { label: 'Vrátit moje filtry', run: () => { const back = execute({ name: 'restoreFilters' }); say({ text: 'Hotovo.', steps: [{ text: back.step, ok: true }] }); } }] });
  }, [execute, say, show]);

  const training = () => {
    const queue = trainingRows(rows, Date.now());
    if (!queue.length || !startReplay(queue, 0, 5)) return say({ text: 'Na trénink zatím nemám dost podobných obchodů.' });
    note('Trénink: tři podobné situace');
    say({ text: 'Vybrala jsem tři podobné situace z tvých obchodů. Některé vyšly, jiné ne. Které to jsou, řeknu až po tvém rozhodnutí.' }, 'point');
  };
  const brake = useCallback((sample: boolean) => {
    const all = live.current.rows, early = rowStats(pickRows(all, { orderTo: BRAKE_AFTER })), late = rowStats(pickRows(all, { orderFrom: BRAKE_AFTER + 1 }));
    note('Připomínka po třetím obchodu dne');
    say({ text: `${sample ? 'Takhle se po třetím uzavřeném obchodu dne ozvu: ' : 'Třetí obchod dne je zavřený. '}první tři obchody dne ti celkem daly ${money(early.pnl)} (${tradesWord(early.count)}), čtvrté a další ${money(late.pnl)} (${tradesWord(late.count)}). Nic neblokuju.`,
      actions: [{ label: 'Ukaž ty čtvrté', run: () => filtered({ orderFrom: BRAKE_AFTER + 1 }) }] }, 'remind');
  }, [filtered, note, say]);
  // Brzdu počítá kód ze všech dnešních obchodů, bez modelu a bez ohledu na filtry. Jen upozorní, jednou za den.
  const closedToday = rows.filter(row => row.day === today()).length;
  useEffect(() => {
    if (closedToday < BRAKE_AFTER) return;
    const key = 'alphatrade_app_astra_brake', day = pragueDayKey(Date.now());
    try { if (localStorage.getItem(key) === day) return; localStorage.setItem(key, day); } catch { /* bez úložiště se připomene znovu */ }
    brake(false);
  }, [closedToday, brake]);

  const askClaude = async (said: string) => {
    const now = Date.now(), system = astraSystem({ today: pragueDayKey(now), clock: pragueClock(now), page: ASTRA_PAGES[activePage as AstraPage] ?? activePage, filter: pick?.label ?? 'podle filtrů uživatele' });
    const past = lines.slice(-8).map(line => `${line.me ? 'Uživatel' : 'Astra'}: ${line.text}`).join('\n'), steps: NonNullable<Line['steps']> = [];
    let message = `Dosavadní rozhovor:\n${past}\n\nPosledních 10 obchodů: ${JSON.stringify(rows.slice(-10).map(brief))}\n\nUživatel teď píše: ${said}`, draft: Draft | undefined, moved = false;
    for (let round = 0; round < 3; round += 1) {
      const response = await fetch('/__astra', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ system, message }) });
      const body = await response.json() as { text?: string; error?: string };
      if (!response.ok || typeof body.text !== 'string') throw new Error(body.error ?? 'failed');
      const reply = parseReply(body.text);
      const results = reply.calls.map(value => { const done = execute(value); steps.push({ text: done.step, ok: done.ok !== false }); draft = done.draft ?? draft; moved ||= done.ok !== false && (value as { name?: string }).name !== 'getStats'; return { volani: value, vysledek: done.data ?? done.step }; });
      if (draft) return draftLine(draft, reply.say, steps);
      if (!results.length || live.current.replay) return (moved ? show : say)({ text: reply.say || (steps.length ? 'Hotovo.' : 'Tomuhle nerozumím, zkus to říct jinak.'), steps });
      message += `\n\nVýsledky funkcí: ${JSON.stringify(results)}\nPokračuj podle pravidel. Když máš vše, odpověz v say.`;
    }
    say({ text: 'Tohle bylo na mě moc kroků najednou. Zkus to po částech.', steps }, 'doubt');
  };
  const PROBLEM: Record<string, string> = { missing: 'Na tomhle počítači jsem nenašla Claude Code.', login: 'Claude na tomhle počítači není přihlášený.', limit: 'Claude má teď vyčerpaný limit.' };

  const submit = async (raw: string) => {
    const said = raw.trim();
    if (!said || busy) return;
    setText(''); setInfo(false); setLines(list => [...list, { id: ++lineId, me: true, text: said }]);
    if (isForbidden(said)) { note('Odmítnuto', false); return say({ text: 'Příkazy na trhu, kopírku ani mazání neovládám. Nemám na to žádnou funkci, takže to nejde ani omylem.', steps: [{ text: 'Taková funkce neexistuje', ok: false }] }, 'warn'); }
    const intent = parseIntent(said, rows, today());
    if (intent?.kind === 'training') return training();
    if (intent?.kind === 'missing') return say({ text: 'Takový obchod jsem v deníku nenašla.' }, 'doubt');
    if (intent) {
      if (intent.calls[0].name === 'filterTrades') return filtered(intent.calls[0].args);
      const done = intent.calls.map(call => execute(call)), steps = done.map(item => ({ text: item.step, ok: item.ok !== false })), draft = done.find(item => item.draft)?.draft;
      if (draft) return draftLine(draft, '', steps);
      if (intent.calls[0].name === 'showLimits') return say({ text: 'Číslo ti neřeknu, čerstvý stav účtů z Rithmicu v tomhle náhledu nemám. Radši nevím, než abych si tipla.', steps, actions: [{ label: 'Otevřít Účty', run: () => { execute({ name: 'openPage', args: { page: 'accounts' } }); } }] }, 'doubt');
      if (intent.calls[0].name === 'openTradeReplay') return say({ text: 'Zastavím u vstupu a zeptám se tě. Výsledek ti do té doby neřeknu.', steps });
      return show({ text: 'Hotovo.', steps });
    }
    setBusy(true); setPose('think');
    try { await askClaude(said); } catch (error) { say({ text: `${PROBLEM[(error as Error).message] ?? 'Teď se mi nepovedlo Clauda zeptat.'} Připravené věty dole fungují dál.` }, 'warn'); } finally { setBusy(false); }
  };
  const dictate = async () => {
    if (dictation.phase === 'recording') return dictation.stop();
    const base = text; let partial = '';
    const heard = await dictation.start({ onPartial: value => { partial = value; setText(`${base} ${value}`.trim()); } });
    if (heard ?? partial) setText(`${base} ${heard ?? partial}`.trim());
  };

  const choose = (choice: 'took' | 'skipped') => setReplay(current => current && { ...current, choice });
  const ended = useCallback(() => setReplay(current => current && !current.ended ? { ...current, ended: true } : current), []);
  const atEntry = useCallback(() => setReplay(current => current && !current.atEntry ? { ...current, atEntry: true } : current), []);
  const closeReplay = useCallback(() => {
    const done = live.current.replay;
    setReplay(null); live.current.replay = null;
    if (!done?.ended) return;
    const { row, choice, queue, index } = done;
    const why = row.mistakes.length ? `U obchodu máš zapsáno: ${row.mistakes.join(', ')}.` : row.offPlan ? 'V deníku ho máš mimo plán.' : row.attempt > 1 ? `Byl to ${row.attempt}. pokus stejným směrem z podobného místa.` : '';
    say({ text: `${choice === 'took' ? 'Vzal bys ho' : 'Nevzal bys ho'}, skončil ${money(row.pnl)}. ${why}`.trim(), actions: [
      ...(index + 1 < queue.length ? [{ label: 'Další situace', main: true, run: () => { startReplay(queue, index + 1, 5); } }] : []),
      { label: 'Zapsat poznámku', run: () => { const draft = execute({ name: 'draftNote', args: { date: row.day, id: row.id, text: `Rozbor: dnes bych to ${choice === 'took' ? 'vzal znovu' : 'nevzal'}. ${why}`.trim() } }).draft; if (draft) draftLine(draft, 'Doplň si to vlastními slovy.', undefined); } },
    ] }, (choice === 'skipped') === (row.pnl < 0) ? 'praise' : 'talk');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- draftLine jen skládá zprávu
  }, [execute, say, startReplay]);

  const chips = CHIPS[activePage] ?? CHIPS.other;
  const quick = (line: Line) => !!line.actions?.length && <div className="note-quick">{line.actions.map(action => <button type="button" key={action.label} className={action.main ? 'ink-solid' : undefined} onClick={() => { setBubble(null); action.run(); }}>{action.label}</button>)}</div>;
  const toggle = () => { setBubble(null); setOpen(value => !value); };

  return <>
    {replay && <ReplayRoom replay={replay} isDark={isDark} onEntry={atEntry} onEnd={ended} onChoose={choose} onClose={closeReplay} />}
    {pick && !replay && <div className="astra-pick mentor-ink" data-dark={isDark || undefined} role="status"><span><b>{tradesWord(pick.count)}</b> {pick.label}</span><button type="button" onClick={() => { execute({ name: 'restoreFilters' }); }}>Vrátit moje filtry</button></div>}
    {!replay && <div className="astra-app mentor-ink" data-dark={isDark || undefined} data-open={open || undefined}>
      {open && <section className="mentor-panel" data-dark={isDark || undefined} aria-label="Astra">
        <header><h4>Astra</h4><small>&nbsp;{ASTRA_PAGES[activePage as AstraPage] ?? activePage}, {tradesWord(rows.length)}</small>
          <button type="button" className="note-icon" aria-label="Co Astra smí a co udělala" title="Co smím" aria-expanded={info} onClick={() => setInfo(!info)}><Info className="size-4" /></button>
          <button type="button" className="note-icon" aria-label="Zavřít Astru" title="Zavřít" onClick={() => setOpen(false)}><X className="size-4" /></button></header>
        {info ? <div className="mentor-log astra-info"><h4>Co smím</h4><ul>{Object.values(ASTRA_TOOLS).map(what => <li key={what}>{what[0].toUpperCase() + what.slice(1)}</li>)}</ul>
          <h4>Co neumím vůbec</h4><p>Příkazy na trhu, kopírku, změnu pravidel a mazání.</p>
          <h4>Co jsem udělala</h4>{actions.length ? <ul>{actions.map((item, index) => <li key={index} data-no={!item.ok || undefined}>{item.text}</li>)}</ul> : <p className="mentor-dim">Zatím nic.</p>}</div>
          : <div className="mentor-log" role="log" ref={log}>
            {lines.map(line => line.me ? <p key={line.id} className="ink-me">{line.text}</p> : <div key={line.id} className="mentor-step" data-new="">
              {line.steps?.map((step, index) => <small key={index} className="astra-step" data-no={!step.ok || undefined}>{step.text}</small>)}
              {line.text && <p style={{ whiteSpace: 'pre-line' }}>{line.text}</p>}
              {line.draft && <DraftCard draft={line.draft} onSaved={saved => savedNote(line.draft!.day, saved)} onDropped={() => { note('Návrh zahozený'); say({ text: 'Zahozeno, nic se neuložilo.' }); }} />}
              {quick(line)}</div>)}
            {busy && <div className="mentor-step mentor-dots" aria-label="Astra přemýšlí"><i /><i /><i /></div>}
          </div>}
        <footer>
          <div className="astra-chips">{chips.map(chip => <button type="button" className="ink-chip" key={chip} disabled={busy} onClick={() => void submit(chip)}>{chip}</button>)}
            <button type="button" className="ink-chip" disabled={busy} onClick={() => brake(true)}>Jak se ozveš po třetím obchodu?</button></div>
          {dictation.error && !text && <p role="alert" className="mentor-alert">{dictation.error}</p>}
          <form className="note-input" onSubmit={event => { event.preventDefault(); void submit(text); }}>
            <textarea ref={field} rows={1} value={text} placeholder="Napiš nebo nadiktuj" aria-label="Zpráva pro Astru" onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(text); } }} />
            <button type="button" className="astra-mic" aria-pressed={dictation.phase === 'recording'} aria-label={dictation.phase === 'recording' ? 'Zastavit diktování' : 'Diktovat'} disabled={dictation.phase === 'transcribing'} onClick={() => void dictate()}>{dictation.phase === 'recording' ? <Square className="size-4" /> : dictation.phase === 'transcribing' ? <Loader2 className="size-4 animate-spin" /> : <Mic className="size-4" />}</button>
            <button type="submit" aria-label="Odeslat" disabled={!text.trim() || busy}><ArrowUp className="size-4" /></button>
          </form>
        </footer>
      </section>}
      {!open && bubble && <div className="astra-bubble" role="status"><button type="button" className="note-icon" aria-label="Zavřít zprávu" onClick={() => setBubble(null)}><X className="size-4" /></button><p style={{ whiteSpace: 'pre-line' }}>{bubble.text}</p>{quick(bubble)}</div>}
      <button type="button" className="astra-orb" aria-expanded={open} aria-label={open ? 'Zavřít Astru' : 'Otevřít Astru'} onClick={toggle}><MentorFace size={74} pose={busy ? 'think' : pose} /></button>
    </div>}
  </>;
}
