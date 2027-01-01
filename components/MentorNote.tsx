import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { MentorApi } from '../hooks/useMentor';
import { mentorPrice, mentorR, type MentorNote } from '../services/mentorTalk';

/** Na co se mentor u téhle chvíle ještě ptá. Po odpovědi null, po slově modelu už bez připravených odpovědí. */
export function openQuestion(mentor: MentorApi, note: MentorNote): { question: string; quick: string[] } | null {
  if (mentor.note?.id !== note.id || mentor.verdictOf(note) || mentor.replyTo(note.id) !== undefined) return null;
  const { question, quick } = note.recalled && !mentor.asking.has(note.id) || !note.fresh ? note : note.fresh;
  return { question, quick: mentor.steps.some(step => step.kind === 'astra' && step.note === note.id) ? [] : quick };
}

/** Připravené odpovědi. Klepnutí platí stejně jako napsaná zpráva. */
export function QuickReplies({ mentor, note, onSent }: { mentor: MentorApi; note: MentorNote; onSent?: (text: string) => void }) {
  const quick = openQuestion(mentor, note)?.quick ?? [];
  if (!quick.length) return null;
  return <div className="note-quick">{quick.map(text => <button type="button" key={text} onClick={() => { mentor.reply(note, text); onSent?.(text); }}>{text}</button>)}</div>;
}

/** Vstup nebo blízký level v rozhovoru: co mentor vidí, na co se ptá, a na rozkliknutí rozbor krok po kroku. */
export function NoteMessage({ mentor, note }: { mentor: MentorApi; note: MentorNote }) {
  const current = mentor.note?.id === note.id, asked = openQuestion(mentor, note), verdict = mentor.verdictOf(note);
  // S připojeným mentorem má ke vstupu názor jen on. Šablona kódu („Validní long“) by mu odporovala.
  const plain = !!verdict || (mentor.linked && !!note.orderId);
  const [open, setOpen] = useState<boolean | null>(null);
  const detail = !!note.steps || note.ladder?.stop !== undefined, shown = detail && (open ?? (current && !plain));
  return <>
    {plain ? <p><b>{note.side === 'long' ? 'Long' : 'Short'} {mentorPrice(note.price)}</b>{note.ladder?.stop !== undefined && `, SL\u00a0${mentorPrice(note.ladder.stop)}`}{note.ladder?.target !== undefined && `, TP\u00a0${mentorPrice(note.ladder.target)}`}</p>
      : <p><b>{note.title}.</b> {note.lead}</p>}
    {note.seen !== undefined ? <p className="mentor-dim">Přetočil jsi. Úsek znáš do {mentor.clock(note.seen)}, do výsledků ho nepočítám.</p>
      : note.played && <p className="mentor-dim">Den už znáš z „{note.played}“, nepočítám ho.</p>}
    {shown && <div className="note-detail">
      {note.steps && <ol onMouseLeave={() => mentor.setFocus(null)}>{note.steps.map(step => (
        <li key={step.label} className={step.ok ? 'ok' : 'miss'} onMouseEnter={() => { if (current) mentor.setFocus(step.step ?? null); }}>
          <span className="tick">{step.ok && <svg viewBox="0 0 14 14"><path d="M2 7.500l3.3 3.500C6.7 7.3 8.8 4.5 12 2.5" /></svg>}</span>
          <span>{step.label}</span><time>{step.at ?? (step.ok ? '' : 'chybí')}</time>
        </li>
      ))}</ol>}
      {note.ladder?.stop !== undefined && <Ladder {...note.ladder} stop={note.ladder.stop} />}
    </div>}
    {!plain && <p className="note-q">{asked?.question ?? note.question}</p>}
    {!plain && <QuickReplies mentor={mentor} note={note} />}
    {!mentor.linked && mentor.replyTo(note.id) !== undefined && <p className="mentor-dim">{note.orderId ? 'Zapsáno k obchodu i do paměti.' : 'Zapsáno. Příště u levelu ti to připomenu.'}</p>}
    <div className="note-links">
      {detail && <button type="button" className="ink-link" aria-expanded={shown} onClick={() => setOpen(!shown)}>{shown ? 'Skrýt rozbor' : 'Rozbor vstupu'}<ChevronDown className={`size-3.5 transition-transform ${shown ? 'rotate-180' : ''}`} /></button>}
      {!!note.marks.length && <button type="button" className="ink-link" onClick={() => mentor.showNote(note)}>Ukázat v grafu</button>}
    </div>
  </>;
}

/** Pravítko obchodu: SL, vstup, nejbližší úroveň a TP v násobcích rizika. */
function Ladder({ entry, stop, target, near }: NonNullable<MentorNote['ladder']> & { stop: number }) {
  const risk = Math.abs(entry - stop) || 1, dir = entry > stop ? 1 : -1;
  const R = (price: number) => ((price - entry) * dir) / risk;
  const goal = target === undefined ? null : R(target), close = near ? R(near.price) : null;
  // Úroveň mnohem dál než TP by pravítko zmáčkla, proto se kreslí jen do dvojnásobku TP.
  const nearby = close !== null && close > 0 && close <= Math.max(goal ?? 0, 1.5) * 2 ? close : null;
  const max = Math.max(goal ?? 0, nearby ?? 0, 0.5);
  // Při vzdáleném TP by riziko bylo tenká čárka a popisky by splynuly, proto má vždy aspoň 18 % šířky.
  const zero = Math.max(18, 100 / (max + 1));
  const pos = (r: number) => (r < 0 ? (r + 1) * zero : zero + (r / max) * (100 - zero));
  return (
    <div className="ladder" role="img" aria-label={`SL ${mentorPrice(stop)}, vstup ${mentorPrice(entry)}${near ? `, ${near.name} ${mentorPrice(near.price)}` : ''}${target !== undefined ? `, TP ${mentorPrice(target)}` : ''}`}>
      <div className="ladder-top"><span style={{ left: 0 }}>SL</span><span style={{ left: `${pos(0)}%`, transform: goal !== null && pos(goal) - pos(0) < 46 ? 'translateX(-100%)' : undefined }} className="mid">vstup</span>{goal !== null && <span style={{ right: `${100 - pos(goal)}%` }}>TP {mentorR(goal)}</span>}</div>
      <div className="ladder-bar">
        <b className="loss" style={{ left: 0, width: `${pos(0)}%` }} />
        {goal !== null && goal > 0 && <b className="gain" style={{ left: `${pos(0)}%`, width: `${pos(goal) - pos(0)}%` }} />}
        <u style={{ left: `${pos(0)}%` }} />
        {nearby !== null && <em style={{ left: `${pos(nearby)}%` }} />}
      </div>
      {near && nearby !== null && <div className="ladder-near"><span style={pos(nearby) > 60 ? { right: `${100 - pos(nearby)}%`, transform: pos(nearby) > 85 ? undefined : 'translateX(min(40px, 50%))' } : { left: `${pos(nearby)}%`, transform: 'translateX(-50%)' }}>{near.name} {mentorR(nearby)}</span></div>}
    </div>
  );
}
