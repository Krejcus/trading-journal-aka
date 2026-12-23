import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, EyeOff, Trash2 } from 'lucide-react';
import type { MentorApi } from '../hooks/useMentor';
import { mentorSteps } from '../services/mentorFacts';
import { MENTOR_TOPICS, answerResults, mentorPrice, mentorR } from '../services/mentorTalk';
import type { MentorStep } from '../services/mentorJournal';
import { setMentorArrow, setMentorPause, setNewMentor, useMentorArrow, useMentorPause } from '../services/mentorLook';
import { MentorMark } from './MentorInk';

const STEPS = ['Deviace', 'Návrat', 'Struktura', 'FVG', 'Do FVG'];

/** Panel mentora: jak daleko je setup, co se v replayi stalo a co si mentor pamatuje. */
export function MentorPanel({ mentor, dark }: { mentor: MentorApi; dark: boolean }) {
  const [draft, setDraft] = useState('');
  const [memory, setMemory] = useState(false);
  const mayPause = useMentorPause(), arrow = useMentorArrow();
  const log = useRef<HTMLDivElement>(null);
  const { facts, steps, answers, clock } = mentor;
  const count = steps.length;
  useEffect(() => { if (!memory) log.current?.scrollTo({ top: log.current.scrollHeight }); }, [count, memory]);
  const setup = facts?.focus, done = setup ? mentorSteps(setup) : [];
  const total = done.filter(Boolean).length;
  const send = () => { mentor.say(draft); setDraft(''); };
  return (
    <section className="mentor-ink mentor-panel" data-dark={dark || undefined} aria-label="Mentor" onKeyDown={event => event.stopPropagation()}>
      <header>
        <MentorMark size={32} />
        <div><h3>Astra</h3><small>{facts ? facts.window === 'london' ? 'Londýn, okno je otevřené' : facts.window === 'ny' ? 'New York, okno je otevřené' : 'Mimo tvoje okna' : 'Čekám na svíčky'}</small></div>
        <button type="button" className="ink-chip" aria-pressed={memory} onClick={() => setMemory(!memory)}>Paměť{answers.length > 0 && ` ${answers.length}`}</button>
      </header>
      <div className="setup-meter" role="img" aria-label={setup ? `Setup ${setup.side} ${setup.level.name}: ${total} z 5` : 'Setup zatím nezačal'}>
        <div className="mentor-row">
          <b>{setup ? `${setup.side === 'long' ? 'Long' : 'Short'} od ${setup.level.name}` : facts?.next ? `Nejblíž: ${facts.next.level.name} ${mentorPrice(facts.next.level.price)}` : 'Setup zatím nezačal'}</b>
          <span>{setup ? total === 5 ? 'kompletní' : `${total} z 5` : ''}</span>
        </div>
        <div className="setup-steps">{STEPS.map((label, index) => <div key={label} className={done[index] ? 'on' : ''}><i /><span>{label}</span></div>)}</div>
        {setup && <button type="button" className="ink-link" onClick={mentor.showSetup}>Ukázat setup v grafu</button>}
      </div>
      {memory ? (
        <div className="mentor-log">
          <p className="mentor-dim">Co jsi mi vysvětlil. Příště se na to odkážu, místo abych se ptala znovu. Uložené je to jen v tomto prohlížeči.</p>
          {!answers.length && <p>Zatím nic. Odpověz mi na kartu u vstupu nebo u levelu.</p>}
          {[...answers].reverse().map(answer => (
            <div key={answer.id} className="mentor-memory">
              <div><b>{MENTOR_TOPICS[answer.topic]}</b><p>{answer.text}</p><small>{[answer.used > 1 && `potvrzeno ${answer.used}×`, answerResults(answer)].filter(Boolean).join(', ')}</small></div>
              <button type="button" className="note-icon" aria-label={`Zapomenout: ${answer.text}`} title="Zapomenout" onClick={() => mentor.forget(answer.id)}><Trash2 className="size-3.5" /></button>
            </div>
          ))}
        </div>
      ) : (
        <div ref={log} className="mentor-log" role="log" aria-label="Deník kroků">
          {!count && <p className="mentor-dim">Pusť replay. Ozvu se, až se cena přiblíží k levelu, sebere ho, nebo když zadáš vstup.</p>}
          {steps.slice(-120).map(step => <Step key={step.id} step={step} mentor={mentor} time={clock(step.time)} />)}
        </div>
      )}
      <footer>
        {mentor.saveError && <p role="alert" className="mentor-alert">Deník kroků se nepodařilo uložit. Zkontroluj místo v prohlížeči.</p>}
        <div className="mentor-row">
          <label><input type="checkbox" checked={mayPause} onChange={event => setMentorPause(event.target.checked)} /> Smí zastavit replay</label>
          <label><input type="checkbox" checked={arrow} onChange={event => setMentorArrow(event.target.checked)} /> Scénář šipkou</label>
          {mentor.shown ? <button type="button" onClick={mentor.closeNote}><EyeOff className="size-3.5" />Skrýt kresby</button>
            : <button type="button" onClick={() => setNewMentor(false)}>Původní Astra</button>}
        </div>
        <div className="note-input">
          <textarea value={draft} onChange={event => setDraft(event.target.value)} rows={1} aria-label="Poznámka k téhle chvíli" placeholder="Co teď vidíš? Zapíšu to k téhle chvíli"
            onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); } }} />
          <button type="button" onClick={send} disabled={!draft.trim()} aria-label="Zapsat"><ArrowUp className="size-4" /></button>
        </div>
      </footer>
    </section>
  );
}

function Step({ step, mentor, time }: { step: MentorStep; mentor: MentorApi; time: string }) {
  const row = (tag: string, body: React.ReactNode) => <div className="mentor-step"><div className="mentor-row"><span>{tag}</span><time>{time}</time></div>{body}</div>;
  switch (step.kind) {
    case 'market': return row(step.tag, <><p>{step.text}</p>{step.story && <button type="button" className="ink-link" onClick={() => mentor.showStory(step.story!)}>Ukázat v grafu</button>}</>);
    case 'note': return row(step.note.orderId ? 'Tvůj vstup' : 'Blízko levelu', <><p><b>{step.note.title}.</b> {step.note.question}</p><button type="button" className="ink-link" onClick={() => mentor.showNote(step.note)}>Ukázat v grafu</button></>);
    case 'reply': case 'said': return <p className="ink-me">{step.text}</p>;
    case 'review': return row('Po obchodu', <div className="mentor-review">
      <div className="mentor-row"><b className={step.plan === null ? '' : step.plan ? 'good' : 'bad'}>{step.plan === null ? 'Bez karty vstupu' : step.plan ? 'Podle plánu' : 'Mimo plán'}</b><b className={step.r === null ? '' : step.r >= 0 ? 'good' : 'bad'}>{step.r === null ? 'bez SL' : mentorR(step.r)}</b></div>
      <p>{step.next}</p>
    </div>);
    case 'rewind': return <p className="mentor-dim mentor-line"><span>Vrátil ses z {mentor.clock(step.from)}</span><time>{time}</time></p>;
    default: return <p className="mentor-dim mentor-line"><span>{step.text}</span><time>{time}</time></p>;
  }
}
