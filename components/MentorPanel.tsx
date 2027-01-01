import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, BookOpen, ChevronDown, EyeOff, Laptop, Settings2, Trash2, X } from 'lucide-react';
import { AskCase, Lesson, MinePrep, Recap } from './MentorLearn';
import { knowText } from '../services/mentorCases';
import type { MentorApi } from '../hooks/useMentor';
import { TREND_BREAKS, mentorSteps, trendReady } from '../services/mentorFacts';
import { MENTOR_TOPICS, answerResults, mentorPrice, mentorR, nextBand } from '../services/mentorTalk';
import { inChat, type MentorStep } from '../services/mentorJournal';
import { setMentorArrow, setMentorPause, setNewMentor, useMentorArrow, useMentorPause } from '../services/mentorLook';
import { GUESS_AFTER, OPPOSE_AFTER, type MentorPrep as MentorPrepRecord, type MentorResult } from '../services/mentorTraining';
import { NoteMessage, openQuestion } from './MentorNote';
import { MentorCheck } from './MentorCheck';
import { MentorOrder } from './MentorOrder';
import { HuntCard, Weigh } from './MentorHunt';
import { TourList } from './MentorTour';
import { MentorStrategy } from './MentorStrategy';
import { MentorPlaces } from './MentorPlaces';
import { MentorWalk } from './MentorWalk';
import { htfLine } from '../services/mentorHtf';
import { MentorPrep } from './MentorPrep';
import { MAX_MESSAGE, MAX_RULE, type RuleProposal } from '../services/mentorChat';
import { MIN_ENTRIES, checkText, ruleFit, type MeasuredEntry, type RuleCheck } from '../services/mentorLearning';
import { canLink } from '../services/replayMac';
import { toEmoji, typingEmoji } from '../services/smileys';
import { VERDICT_WORD, glance, readVerdict, scoreText, type Verdict as Call, type VerdictScore } from '../services/mentorVerdict';
import { TypedText } from './TypedText';

/** Do kdy po příchodu je odpověď ještě nová. */
const FRESH_MS = 4_000;
const STEPS = ['Sebrání', 'Návrat', 'Struktura', 'FVG', 'Do FVG'];

/** Panel mentora: jak daleko je setup, co se v replayi stalo a co si mentor pamatuje. */
export function MentorPanel({ mentor, dark, open, check = false }: { mentor: MentorApi; dark: boolean; open: boolean; /** Kontrola vstupu patří do rozhovoru, protože v grafu na ni není místo. */ check?: boolean }) {
  const [draft, setDraft] = useState('');
  const [memory, setMemory] = useState(false);
  const [options, setOptions] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const mayPause = useMentorPause(), arrow = useMentorArrow();
  const [detail, setDetail] = useState(false);
  const { htfAt } = mentor, seen = mentor.facts?.time;
  const htf = useMemo(() => (detail && seen !== undefined ? htfAt(seen) : null), [detail, htfAt, seen]);
  const log = useRef<HTMLDivElement>(null);
  const steps = useMemo(() => mentor.steps.filter(inChat), [mentor.steps]);
  const { facts, answers, clock, prep, history, agreement } = mentor;
  const session = facts?.session ?? null;
  const preparing = !memory && !!session && mentor.ready && (!prep || editing === session.start);
  // S připojeným modelem je příprava rozhovor. Formulář zůstává jen na vyžádání.
  const talking = preparing && mentor.linked && editing !== session!.start;
  const count = steps.length;
  // Kontrola vstupu stojí pod zprávami: nová zpráva ukáže svůj konec, nová kontrola svůj začátek.
  const toEnd = () => { const box = log.current, card = box?.querySelector<HTMLElement>('.in-chat'); box?.scrollTo({ top: card ? card.offsetTop - box.offsetTop - box.clientHeight : box.scrollHeight }); };
  useEffect(() => { if (!memory && open) toEnd(); }, [count, memory, mentor.thinking, mentor.tour?.said, open]);
  const checkKey = check ? mentor.checked?.key : undefined;
  useEffect(() => { const box = log.current, card = box?.querySelector<HTMLElement>('.in-chat'); if (open && box && card) box.scrollTo({ top: card.offsetTop - box.offsetTop - 10 }); }, [checkKey, open]);
  // Nová odpověď se dopíše po písmenech, starší se ukážou rovnou celé.
  const shown = useRef(''), newest = steps.findLast(step => step.kind === 'astra');
  const fresh = useMemo(() => !!newest && Date.now() - newest.at < FRESH_MS, [newest?.id]);
  const [finished, setFinished] = useState<string | null>(null);
  const typing = fresh && newest!.id !== finished ? newest!.id : null;
  useEffect(() => { if (finished) toEnd(); }, [finished]);
  const follow = () => { const box = log.current; if (box && !box.querySelector('.in-chat') && box.scrollHeight - box.scrollTop - box.clientHeight < 120) box.scrollTop = box.scrollHeight; };
  const spoken = talking && steps.some(step => step.kind === 'astra' && step.start === session!.start);
  // Zapsaný plán se ukáže jen u zprávy, ze které vzešel naposled.
  const planned = session && prep && !prep.skipped ? steps.findLast(step => step.kind === 'astra' && !!step.plan && step.time >= session.start - 60) : undefined;
  const setup = facts?.focus, done = setup ? mentorSteps(setup) : [];
  const total = done.filter(Boolean).length;
  const trend = trendReady(facts?.trend) ? facts!.trend! : null;
  const goal = trend && nextBand(facts!, trend.side, trend.gap ? trend.side === 'long' ? trend.gap.top : trend.gap.bottom : facts!.price);
  const asking = mentor.linked && (!preparing || talking), busy = !!mentor.thinking && mentor.thinking !== 'market';
  // Otevřená otázka ke vstupu nebo levelu: napsaná zpráva je odpověď na ni, dokud ji Filip nezavře křížkem.
  const [skipped, setSkipped] = useState('');
  const answering = !memory && mentor.note && mentor.note.id !== skipped && openQuestion(mentor, mentor.note) ? mentor.note : null;
  // Dokud za slovem nic není, může z „Beru“ být ještě obyčejná věta.
  const live = readVerdict(mentor.partial);
  if (!live.rest) { live.verdict = undefined; live.rest = mentor.partial; }
  const send = () => {
    const text = toEmoji(draft);
    if (!text.trim()) return;
    if (answering) mentor.reply(answering, text); else mentor.say(text);
    setDraft('');
  };
  return (
    <section className="mentor-ink mentor-panel" data-dark={dark || undefined} aria-label="Mentor" onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }}>
      <header>
        <small>{mentor.seenUntil !== null ? `Přetočeno, do ${clock(mentor.seenUntil)} to už znáš` : mentor.playedIn ? `Den už znáš z „${mentor.playedIn}“, nepočítám ho` : facts ? facts.window === 'london' ? 'Londýn, okno je otevřené' : facts.window === 'ny' ? 'New York, okno je otevřené' : 'Mimo tvoje okna' : 'Čekám na svíčky'}</small>
        <button type="button" className="note-icon" aria-pressed={memory} aria-label={memory ? 'Zpátky do rozhovoru' : 'Paměť'} title={memory ? 'Zpátky do rozhovoru' : 'Paměť'} onClick={() => setMemory(!memory)}><BookOpen className="size-4" /></button>
        <button type="button" className="note-icon" aria-expanded={options} aria-controls="mentor-options" aria-label="Nastavení mentora" title="Nastavení" onClick={() => setOptions(!options)}><Settings2 className="size-4" /></button>
      </header>
      {options && <div id="mentor-options" className="mentor-options">
        <label><input type="checkbox" checked={mayPause} onChange={event => setMentorPause(event.target.checked)} /> Smí zastavit replay</label>
        <label><input type="checkbox" checked={arrow} onChange={event => setMentorArrow(event.target.checked)} /> Scénář kreslit šipkou místo svíček</label>
        <button type="button" onClick={() => { setOptions(false); setMemory(true); }}>Strategie: {mentor.strategy?.name ?? 'Původní'}</button>
        {talking && <button type="button" onClick={() => { setOptions(false); setEditing(session!.start); }}>Vyplnit přípravu ručně</button>}
        {talking && <button type="button" onClick={() => { setOptions(false); mentor.prepare('neutral', [], true); }}>Dnes bez přípravy</button>}
        <button type="button" onClick={() => setNewMentor(false)}>Přepnout na původní Astru</button>
      </div>}
      {!preparing && !memory && <div className="setup-meter">
        <button type="button" className="setup-line" aria-expanded={detail} onClick={() => setDetail(!detail)}>
          <b>{setup ? `${setup.side === 'long' ? 'Long' : 'Short'} od ${setup.level.name}` : trend ? `${trend.side === 'long' ? 'Long' : 'Short'} po ${trend.breaks.length < TREND_BREAKS ? 'odrazu' : 'trendu'}` : facts?.next ? `Nejblíž: ${facts.next.level.name} ${mentorPrice(facts.next.level.price)}` : 'Setup zatím nezačal'}</b>
          {setup && <span className="setup-dots" role="img" aria-label={`${total} z 5 kroků`}>{STEPS.map((label, index) => <i key={label} className={done[index] ? 'on' : ''} />)}</span>}
          <ChevronDown className="size-3.5" />
        </button>
        {detail && <>
        <div className="setup-steps">{STEPS.map((label, index) => <div key={label} className={done[index] ? 'on' : ''}><i /><span>{label}</span></div>)}</div>
        {setup && <button type="button" className="ink-link" onClick={mentor.showSetup}>Ukázat setup v grafu</button>}
        {trend && <div className="prep-now"><div className="mentor-row"><b>{trend.side === 'long' ? 'Long' : 'Short'} po {trend.breaks.length < TREND_BREAKS ? 'odrazu' : 'trendu'}</b><span>{trend.breaks.length}× zlom</span></div>
          <p className="mentor-dim">{[trend.gap ? `1m FVG ${mentorPrice(trend.gap.bottom)} až ${mentorPrice(trend.gap.top)}${trend.touch ? ', cena už v ní byla' : ''}` : 'čekám na 1m FVG', goal && `cíl ${goal.name} ${mentorPrice(goal.price)}`, trend.bounce && `odraz: ${trend.bounce.band}`].filter(Boolean).join(', ')}</p></div>}
        {htf && <div className="prep-now"><div className="mentor-row"><b>Vyšší rámce</b></div><p>{htfLine(htf)}</p>{htf.week?.previous && <p className="mentor-dim">Minulý týden high {mentorPrice(htf.week.previous.high)}, low {mentorPrice(htf.week.previous.low)}</p>}</div>}
        {session && prep && <div className="prep-now">
          <div className="mentor-row"><b>{prep.skipped ? 'Bez přípravy' : `Hlídám s tebou, čekáš ${prep.bias === 'neutral' ? 'obojí' : prep.bias}`}</b><button type="button" className="ink-link" onClick={() => setEditing(session.start)}>{prep.skipped ? 'Doplnit' : 'Upravit'}</button></div>
          {prep.watch.map(watch => <p key={watch.id}>{watch.name} {mentorPrice(watch.price)}<span className="mentor-dim"> {[...watch.tags, watch.why].filter(Boolean).join(', ')}</span></p>)}
          {prep.guess.length > 0 && <p className="mentor-dim">Já bych vybral: {prep.guess.join(', ')}. Shodli jsme se {agreement.same}× z {agreement.n}.</p>}
        </div>}
        </>}
      </div>}
      {preparing && !talking ? <MentorPrep key={session!.start} mentor={mentor} onDone={() => setEditing(null)} /> : memory ? (
        <div key="memory" className="mentor-log">
          <MentorStrategy mentor={mentor} />
          <MentorPlaces mentor={mentor} onShow={() => setMemory(false)} />
          <Vault vault={mentor.vault} />
          <div><h4>Jak ti to vychází</h4>
            <p className="mentor-dim">{history.preps.length < GUESS_AFTER
              ? `Mám ${history.preps.length} z ${GUESS_AFTER} příprav. Potom začnu tipovat, na co bys koukal.`
              : agreement.n ? `Tipoval jsem ${agreement.n}×, shodli jsme se ${agreement.same}×.` : 'Od příští přípravy začnu tipovat, na co bys koukal.'} Když ti level po {OPPOSE_AFTER} obchodech nevychází, řeknu ti to u vstupu.</p>
          </div>
          <div><h4>Jak tě znám</h4><p className="mentor-dim">{knowText(mentor.score)} Čím líp tě znám, tím míň kvůli svým nápadům zastavuju graf.</p></div>
          {history.verdicts.take.n + history.verdicts.skip.n > 0 && <div className="mentor-results"><b>Jak často mám pravdu</b><CallRow name="Beru" row={history.verdicts.take} /><CallRow name="Neberu" row={history.verdicts.skip} /></div>}
          <Results title="Levely" rows={history.levels} />
          <Results title="Důvody" rows={history.tags} />
          {history.rewinds > 0 && <div className="mentor-results"><b>Přetáčení</b><p className="mentor-row"><span>Vrátil ses</span><span>{history.rewinds}×</span></p><p className="mentor-row"><span>Obchody ve známém úseku</span><span>{history.seenTrades}, nepočítám je</span></p></div>}
          {history.reached.size > 0 && <div className="mentor-results"><b>Co jsi hlídal</b>{[...history.reached].map(([name, row]) => <p key={name} className="mentor-row"><span>{name}</span><span>sebráno {row.swept} z {row.n}, celý setup {row.complete}×</span></p>)}</div>}
          {mentor.othersError && <p role="alert" className="mentor-alert">Zkušenosti z ostatních backtestů se nepodařilo načíst. Čísla jsou jen z tohohle.</p>}
          {history.views.n > 0 && <div className="mentor-results"><b>Můj pohled na graf</b><p className="mentor-row"><span>Viděl jsem to jako ty</span><span>{history.views.ok} z {history.views.n}</span></p></div>}
          <div><h4>Tvoje pravidla</h4><p className="mentor-dim">{history.rules.length ? 'Podle nich čtu trh a kontroluju tvoje vstupy ve všech backtestech se stejnou strategií.' : 'Zatím žádná. Vysvětli mi něco v rozhovoru a já navrhnu pravidlo, které potvrdíš.'}</p></div>
          {[...history.rules].reverse().map(rule => (
            <div key={rule.id} className="mentor-memory"><div><p>{rule.text}</p>{rule.check ? <RuleFitLine check={rule.check} entries={history.entries} /> : <small>Hlídá ho jen model, v číslech ho nemám.</small>}{rule.example && <small>Příklad: {rule.example.at}{rule.example.drawings.length > 0 && `, tvoje kresby: ${rule.example.drawings.length}`}</small>}</div>
              <button type="button" className="note-icon" aria-label={`Zapomenout pravidlo: ${rule.text}`} title="Zapomenout" onClick={() => mentor.forget(rule.id)}><Trash2 className="size-3.5" /></button></div>
          ))}
          <div><h4>Co jsi mi vysvětlil</h4><p className="mentor-dim">Příště se na to odkážu, místo abych se ptal znovu. Zůstane to i po smazání backtestu.</p></div>
          {!answers.length && <p>Zatím nic. Odpověz mi, když se zeptám na vstup nebo na level.</p>}
          {[...answers].reverse().map(answer => (
            <div key={answer.id} className="mentor-memory">
              <div><b>{MENTOR_TOPICS[answer.topic]}</b><p>{answer.text}</p><small>{[answer.used > 1 && `potvrzeno ${answer.used}×`, answerResults(answer)].filter(Boolean).join(', ')}</small></div>
              <button type="button" className="note-icon" aria-label={`Zapomenout: ${answer.text}`} title="Zapomenout" onClick={() => mentor.forget(answer.id)}><Trash2 className="size-3.5" /></button>
            </div>
          ))}
        </div>
      ) : (
        <div ref={log} className="mentor-log" role="log" aria-label="Deník kroků">
          {!count && !talking && <p className="mentor-dim">Pusť replay. Ozvu se, až se cena přiblíží k levelu, sebere ho, nebo když zadáš vstup.</p>}
          {steps.slice(-120).map(step => <React.Fragment key={step.id}><Step step={step} mentor={mentor} time={clock(step.time)} typing={step.id === typing ? { shown, onGrow: follow, onDone: () => setFinished(step.id) } : undefined} />
            {step.id === planned?.id && step.id !== typing && <PlanCard prep={prep!} onEdit={() => setEditing(session!.start)} />}</React.Fragment>)}
          {talking && !spoken && !mentor.opening && !mentor.partial && !steps.some(step => step.kind === 'said' && step.time >= session!.start) && <div className="mentor-step plan-start">
            <b>Začíná {session!.window === 'london' ? 'Londýn' : 'New York'}. Co čekáš?</b><p>Nakresli mi to šipkami do grafu, nebo mi to napiš. Přečtu si to, řeknu ti, jak tomu rozumím, a zeptám se.</p>
            <div className="note-quick">{!mentor.thinking && <button type="button" onClick={mentor.readPlan}>Přečti moje kresby</button>}<button type="button" onClick={() => mentor.prepare('neutral', [], true)}>Dnes přeskočit</button></div>
          </div>}
          {/* Během prohlídky mluví kurzory, názor modelu přijde až po nich. */}
          {mentor.tour ? null : mentor.partial ? <div className="mentor-step">{live.verdict && <CallMark verdict={live.verdict} />}<TypedText className="mentor-say" text={toEmoji(live.rest)} shown={shown} onGrow={follow} />{mentor.counting && <p className="mentor-dim" role="status">Počítám to na datech…</p>}</div>
            : mentor.thinking && mentor.thinking !== 'market' && <div className="mentor-step mentor-dots" role="status" data-new><i /><i /><i /><span className={mentor.counting ? 'mentor-dim' : 'sr-only'}>{mentor.counting ? 'Počítám to na datech' : 'Koukám na graf'}</span></div>}
          {check && <MentorCheck mentor={mentor} className="in-chat" />}
        </div>
      )}
      <footer>
        {mentor.archiveError && <p role="alert" className="mentor-alert">Paměť v účtu teď není dostupná. Rozhovor zůstává v prohlížeči a doplní se, až to půjde.</p>}
        {mentor.saveError && <p role="alert" className="mentor-alert">Deník kroků se nepodařilo uložit. Zkontroluj místo v prohlížeči.</p>}
        {mentor.chatError && <p role="alert" className="mentor-alert">{mentor.chatError}</p>}
        {!mentor.linked && canLink() && <div className="mentor-link"><p>{mentor.linkUrl ? 'Prohlížeč okno Astry zablokoval. Otevři ho odtud, povol v něm kartu a vrať se sem.' : 'Aby ti rozuměl a odpovídal, připoj ho přes svůj Mac.'}</p>
          {mentor.linkUrl ? <a className="ink-chip" href={mentor.linkUrl} target="_blank" rel="opener"><Laptop className="size-3.5" />Otevřít okno Astry</a> : <button type="button" className="ink-chip" disabled={mentor.linking} onClick={() => void mentor.connect()}><Laptop className="size-3.5" />{mentor.linking ? 'Potvrď to v okně Astry' : 'Připojit'}</button>}</div>}
        {!memory && mentor.walking && <MentorWalk mentor={mentor} busy={busy} onList={() => setMemory(true)} />}
        {!memory && <div className="note-quick mentor-look">
          {asking && <button type="button" disabled={busy || !!mentor.tour} onClick={mentor.look}>Co vidíš ty?</button>}
          {asking && spoken && mentor.planning !== null && <button type="button" disabled={busy} onClick={mentor.readPlan}>Přečti kresby</button>}
          {asking && !spoken && mentor.canReview && <button type="button" disabled={busy} onClick={mentor.reviewWindow}>Projdi obchody</button>}
          {!mentor.walking && mentor.cursor !== null && <button type="button" disabled={busy || !!mentor.tour} onClick={mentor.startWalk}>Projít zpětně</button>}
          {mentor.shown && <button type="button" className="note-icon mentor-hide" aria-label="Skrýt kresby" title="Skrýt kresby" onClick={mentor.closeNote}><EyeOff className="size-4" /></button>}
        </div>}
        {answering && <div className="mentor-re"><span>Odpověď: {answering.title}</span><button type="button" className="note-icon" aria-label="Neodpovídat, psát o něčem jiném" title="Psát o něčem jiném" onClick={() => setSkipped(answering.id)}><X className="size-3.5" /></button></div>}
        <div className="note-input">
          <textarea data-say value={draft} onChange={event => setDraft(atEnd(event.target) ? typingEmoji(event.target.value) : event.target.value)} rows={1} maxLength={MAX_MESSAGE} aria-label="Zpráva mentorovi" placeholder={answering ? 'Vysvětli mi to po svém' : talking && spoken ? 'Odpověz mi nebo mě oprav' : mentor.linked ? 'Napiš mi, co vidíš a proč' : 'Co teď vidíš? Zapíšu to k téhle chvíli'}
            onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); } }} />
          <button type="button" onClick={send} disabled={!draft.trim()} aria-label={mentor.linked ? 'Odeslat' : 'Zapsat'}><ArrowUp className="size-4" /></button>
        </div>
      </footer>
    </section>
  );
}

const VAULT_TEXT = { none: 'Zápis za chvíli začne.', ask: 'Prohlížeč chce zápis znovu povolit.', writing: 'Zapisuju…', saved: 'Poznámky jsou aktuální.', error: 'Zápis se nepovedl. V účtu je všechno uložené, zkusím to znovu po další zprávě.' };
/** Poznámky do složky v počítači, kterou čte Obsidian. */
function Vault({ vault }: { vault: MentorApi['vault'] }) {
  return <div className="mentor-vault"><h4>Poznámky pro Obsidian</h4>
    {!vault.supported ? <p className="mentor-dim">Zápis do složky jde jen v Chromu nebo Edgi na počítači.</p>
      : !vault.name ? <p className="mentor-dim">Vyber složku a já do ní budu psát všechno, co spolu řešíme.</p>
      : <p className={vault.state === 'error' ? 'mentor-alert' : 'mentor-dim'} role="status">Složka {vault.name}. {VAULT_TEXT[vault.state]}</p>}
    {vault.supported && <div className="note-quick">{vault.name && vault.state === 'ask' && <button type="button" onClick={() => void vault.allow()}>Povolit zápis</button>}<button type="button" onClick={() => void vault.choose()}>{vault.name ? 'Změnit složku' : 'Vybrat složku'}</button></div>}
  </div>;
}

/** Seděl mentorův pohled? Oprava jde rovnou do rozhovoru. */
function Verdict({ ok, onPick }: { ok: boolean | undefined; onPick: (ok: boolean) => void }) {
  if (ok !== undefined) return <p className="mentor-dim">{ok ? 'Sedělo ti to.' : 'Nesedělo. Napiš mi dole, co vidíš jinak.'}</p>;
  return <div className="note-quick"><button type="button" onClick={() => onPick(true)}>Sedí, vidím to stejně</button><button type="button" onClick={() => onPick(false)}>Nesedí</button></div>;
}

/** Plán, který si mentor z rozhovoru sám zapsal. Podle něj dnešní vstupy posuzuje. */
function PlanCard({ prep, onEdit }: { prep: MentorPrepRecord; onEdit: () => void }) {
  return (
    <div className="mentor-review">
      <div className="mentor-row"><b>Zapsal jsem si plán</b><button type="button" className="ink-link" onClick={onEdit}>Upravit</button></div>
      {!prep.watch.length && <p>Čekáš <b className={prep.bias === 'long' ? 'good' : 'bad'}>{prep.bias}</b>, zatím bez levelu.</p>}
      {prep.watch.map(watch => <p key={watch.id}><b className={watch.side === 'long' ? 'good' : 'bad'}>{watch.side === 'long' ? 'Long' : 'Short'}</b> {watch.name} {mentorPrice(watch.price)}{watch.why && <span className="mentor-dim"> {watch.why}</span>}</p>)}
    </div>
  );
}

/** Podle čeho pravidlo pozná kód a jak na něj sedí dosavadní vstupy. */
function RuleFitLine({ check, entries }: { check: RuleCheck; entries: readonly MeasuredEntry[] }) {
  const { n, ok, kept, broken } = ruleFit(check, entries);
  const result = (label: string, row: { n: number; r: number }) => row.n > 0 && `${label} ${mentorR(row.r)} z ${row.n}`;
  return <div className="rule-fit"><p>{checkText(check)}</p>
    <p>{n ? <>Sedí na <b>{ok} z {n}</b> {n === 1 ? 'vstupu' : 'vstupů'}</> : 'Zatím žádný vstup, na kterém to jde ověřit'}</p>
    {(kept.n > 0 || broken.n > 0) && <p>Výsledek: {[result('podle něj', kept), result('mimo něj', broken)].filter(Boolean).join(', ')}</p>}
    {n > 0 && n < MIN_ENTRIES && <p>Je to z mála obchodů, ber to s rezervou.</p>}</div>;
}

/** Návrh pravidla z rozhovoru. Bez potvrzení se nikam nezapíše. */
function RuleOffer({ step, rule, mentor }: { step: string; rule: RuleProposal; mentor: MentorApi }) {
  const [text, setText] = useState(rule.text), [gone, setGone] = useState(false);
  const saved = mentor.history.rules.find(known => known.id === `rule:${step}`), forgotten = mentor.history.forgotten.has(`rule:${step}`);
  const old = rule.replaces && mentor.history.rules.find(known => known.id === rule.replaces);
  const check = text.trim() === rule.text ? rule.check : undefined;
  if (gone || forgotten) return null;
  if (saved) return <div className="mentor-review"><b className="good">Pamatuju si</b><p>{saved.text}</p></div>;
  return (
    <div className="mentor-review">
      <b>Mám si zapamatovat?</b>
      {old && <p className="mentor-dim">Nahradí: {old.text}</p>}
      <textarea className="rule-text" value={text} maxLength={MAX_RULE} rows={3} aria-label="Znění pravidla" onChange={event => setText(event.target.value)} />
      {check ? <RuleFitLine check={check} entries={mentor.history.entries} /> : rule.check && <p className="mentor-dim">Upravené znění neumím změřit, pohlídám ho jen v rozhovoru.</p>}
      <div className="note-quick"><button type="button" disabled={!text.trim()} onClick={() => mentor.learnRule(step, { ...rule, check, text: text.trim() })}>Ano, platí to</button><button type="button" onClick={() => { setGone(true); mentor.refuseRule(step, rule.text); }}>Ne</button></div>
    </div>
  );
}

function Results({ title, rows }: { title: string; rows: Map<string, MentorResult> }) {
  if (!rows.size) return null;
  return <div className="mentor-results"><b>{title}</b>{[...rows].sort((a, b) => b[1].n - a[1].n).map(([name, row]) => (
    <p key={name} className="mentor-row"><span>{name}</span><span>vyšlo {row.wins} z {row.n} <b className={row.r >= 0 ? 'good' : 'bad'}>{mentorR(row.r)}</b></span></p>
  ))}</div>;
}

/** Co se nevejde na jeden pohled, čeká za „Víc“. Hlavní věc má mentor říct první větou. */
function Said({ text }: { text: string }) {
  const [open, setOpen] = useState(false), { lead, more } = glance(toEmoji(text));
  return <><p className="mentor-say">{open && more ? `${lead}\n${more}` : lead}</p>{more && !open && <button type="button" className="ink-link" onClick={() => setOpen(true)}>Víc</button>}</>;
}

/** Verdikt ke vstupu nebo signálu na první pohled. */
const CallMark = ({ verdict }: { verdict: Call }) => <b className="mentor-call" data-call={verdict}>{VERDICT_WORD[verdict]}</b>;
function Called({ text, verdict }: { text: string; verdict: Call }) {
  const [open, setOpen] = useState(false), { lead, more } = glance(toEmoji(readVerdict(text).rest));
  return <><CallMark verdict={verdict} />{lead && <p className="mentor-say">{open && more ? `${lead}\n${more}` : lead}</p>}{more && !open && <button type="button" className="ink-link" onClick={() => setOpen(true)}>Víc</button>}</>;
}
const CallRow = ({ name, row }: { name: string; row: VerdictScore }) => (row.n === 0 ? null
  : <p className="mentor-row"><span>{name}</span><span>pravdu {row.right} z {row.n - row.even}{row.even > 0 && `, ${row.even} kolem nuly`} <b className={row.r >= 0 ? 'good' : 'bad'}>{mentorR(row.r)}</b></span></p>);

/** Převod uprostřed textu by přesunul kurzor na konec. */
const atEnd = (field: HTMLTextAreaElement) => field.selectionStart === field.value.length;

/** Jeden až tři smajlíci bez textu se jako v iPhonu ukážou velcí a bez bubliny. */
const onlyEmoji = (text: string) => /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f\s]+$/u.test(text) && (text.match(/\p{Extended_Pictographic}(?:[\ufe0f\p{Emoji_Modifier}]*\u200d\p{Extended_Pictographic})*/gu)?.length ?? 9) <= 3;

interface Typing { shown: React.RefObject<string>; onGrow: () => void; onDone: () => void }
function Step({ step, mentor, time, typing }: { step: MentorStep; mentor: MentorApi; time: string; typing?: Typing }) {
  // Vlastní odpověď hlavičku nepotřebuje, čas má v rohu a řádek zbude pro text.
  // Čerstvá zpráva vyskočí. Odpověď mentora ne, ta se píše do bubliny, ve které předtím běžely tečky.
  const [fresh] = useState(() => step.kind !== 'astra' && Date.now() - step.at < 1500);
  const pop = fresh || undefined;
  const row = (tag: string, body: React.ReactNode) => <div className="mentor-step" data-new={pop}>{tag ? <div className="mentor-row"><span>{tag}</span><time>{time}</time></div> : <time className="say-time">{time}</time>}{body}</div>;
  switch (step.kind) {
    case 'market': return row(step.tag, <><p>{step.text}</p>{step.weigh && <Weigh weigh={step.weigh} />}{step.order && !mentor.refused(step.id) && <MentorOrder mentor={mentor} order={step.order} time={step.time} />}{step.story && <button type="button" className="ink-link" onClick={() => mentor.showStory(step.story!)}>Ukázat v grafu</button>}</>);
    case 'tour': return row('Procházím graf', <TourList mentor={mentor} id={step.id} tour={step.tour} />);
    case 'hunt': return row('', <HuntCard mentor={mentor} hunt={step.hunt} />);
    case 'note': return row(step.note.orderId ? 'Tvůj vstup' : 'Blízko levelu', <NoteMessage mentor={mentor} note={step.note} />);
    case 'astra': if (step.lesson && !typing) return row('Beru si z toho', <Lesson mentor={mentor} id={step.lesson} />);
      if (typing) return row(step.review ? 'Rozbor session' : '', <>{step.verdict && <CallMark verdict={step.verdict} />}<TypedText className="mentor-say" text={toEmoji(step.verdict ? readVerdict(step.text).rest : step.text)} {...typing} /></>);
      return row(step.review ? 'Rozbor session' : '', <>{step.verdict ? <Called text={step.text} verdict={step.verdict} /> : <Said text={step.text} />}{step.held && <p className="mentor-dim">{step.held}</p>}{step.order && <MentorOrder mentor={mentor} order={step.order} time={step.time} />}{step.story && <button type="button" className="ink-link" onClick={() => mentor.showStory(step.story!)}>Ukázat v grafu</button>}{step.view && <Verdict ok={mentor.verdict(step.id)} onPick={ok => { mentor.judge(step.id, ok); if (!ok) document.querySelector<HTMLTextAreaElement>('.mentor-panel [data-say]')?.focus(); }} />}{step.ask && <AskCase mentor={mentor} id={step.ask} />}{step.mine && <MinePrep mentor={mentor} id={step.mine} />}{step.rule && <RuleOffer step={step.id} rule={step.rule} mentor={mentor} />}</>);
    case 'reply': case 'said': { const text = toEmoji(step.text); return <p className={onlyEmoji(text) ? 'ink-me ink-big' : 'ink-me'} data-new={pop}>{text}</p>; }
    case 'review': return row('Po obchodu', <div className="mentor-review">
      <div className="mentor-row">{step.verdict ? <b>Říkal jsem {VERDICT_WORD[step.verdict].toLowerCase()}</b> : <b className={step.plan === null ? '' : step.plan ? 'good' : 'bad'}>{step.plan === null ? 'Bez karty vstupu' : step.plan ? 'Podle plánu' : 'Mimo plán'}</b>}<b className={step.r === null ? '' : step.r >= 0 ? 'good' : 'bad'}>{step.r === null ? 'bez SL' : mentorR(step.r)}</b></div>
      {(!step.verdict || scoreText(mentor.history.verdicts)) && <p>{step.verdict ? scoreText(mentor.history.verdicts) : step.next}</p>}
    </div>);
    case 'recap': return row('Tvůj den v grafu', <Recap mentor={mentor} places={step.places} />);
    case 'jump': return <p className="mentor-dim mentor-line"><span>{step.to ? `Přeskočil jsi na ${mentor.clock(step.to)}` : 'Odtud to vidíš poprvé'}</span><time>{time}</time></p>;
    case 'rewind': return <p className="mentor-dim mentor-line"><span>Přetočil jsi zpět, do {mentor.clock(step.from)} to už znáš</span><time>{time}</time></p>;
    default: return <p className="mentor-dim mentor-line"><span>{step.text}</span><time>{time}</time></p>;
  }
}
