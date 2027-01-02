import React, { useEffect, useRef, useState } from 'react';
import type { MentorApi } from '../hooks/useMentor';
import { placeTitle, type RecapPlace } from '../services/mentorRecap';
import { MAX_LESSON } from '../services/mentorCases';
import { MAX_MESSAGE } from '../services/mentorChat';

/** Důvod na jeden řádek. Enter odešle, Shift+Enter přidá řádek. */
function Why({ label, hint, send, onSend, onBack, needed }: { label: string; hint: string; send: string; onSend: (text: string) => void; onBack?: () => void; /** Bez textu odeslat nejde. */ needed?: boolean }) {
  const [text, setText] = useState('');
  const go = () => { if (text.trim() || !needed) onSend(text); };
  return <div className="learn-why">
    <textarea autoFocus className="rule-text" value={text} rows={2} maxLength={MAX_MESSAGE} aria-label={label} placeholder={hint} onChange={event => setText(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); go(); } else if (event.key === 'Escape' && onBack) { event.stopPropagation(); onBack(); } }} />
    <div className="note-quick"><button type="button" disabled={needed && !text.trim()} onClick={go}>{send}</button>{onBack && <button type="button" onClick={onBack}>Zpět</button>}</div>
  </div>;
}

function useWriting(tell?: (writing: boolean) => void): [boolean, (next: boolean) => void] {
  const [on, setOn] = useState(false), told = useRef(tell);
  told.current = tell;
  useEffect(() => { told.current?.(on); return () => told.current?.(false); }, [on]);
  return [on, setOn];
}

/** Mentor by situaci bral. Filip řekne, jestli taky, a když ne, proč. Z toho se mentor učí. */
export function AskCase({ mentor, id, onDone, onWrite }: { mentor: MentorApi; id: string; onDone?: () => void; /** Filip píše důvod, zpráva se nesmí schovat ani přepsat. */ onWrite?: (writing: boolean) => void }) {
  const [no, setNo] = useWriting(onWrite), item = mentor.caseOf(id);
  if (!item) return null;
  if (item.take !== undefined) return <p className="mentor-dim">{item.take ? 'Bereš to taky.' : 'Tohle ses rozhodl nebrat.'}</p>;
  const answer = (take: boolean, why = '') => { mentor.answerCase(id, take, why); onDone?.(); };
  return no ? <Why needed label="Proč to nebereš" hint="Proč ne? Stačí pár slov." send="Uložit důvod" onSend={text => answer(false, text)} onBack={() => setNo(false)} />
    : <div className="note-quick"><button type="button" onClick={() => answer(true)}>Beru taky</button><button type="button" onClick={() => setNo(true)}>Neberu, protože…</button></div>;
}

/** Ranní rozbor řekl první mentor. Souhlas z něj udělá dnešní plán, neshoda poučení. */
export function MinePrep({ mentor, id, onDone, onWrite }: { mentor: MentorApi; id: string; onDone?: () => void; onWrite?: (writing: boolean) => void }) {
  const [no, setNo] = useWriting(onWrite), mine = mentor.prepOf(id);
  if (!mine) return null;
  if (mine.agree) return <p className="mentor-dim">Viděl jsi to stejně.</p>;
  if (mine.diff) return <p className="mentor-dim">Viděl jsi to jinak, zapsal jsem si to.</p>;
  return no ? <Why needed label="Jak to vidíš ty" hint="Co čekáš ty a proč?" send="Odeslat" onSend={text => { mentor.say(text); onDone?.(); }} onBack={() => setNo(false)} />
    : <div className="note-quick"><button type="button" onClick={() => { mentor.agreePrep(id); onDone?.(); }}>Vidím to stejně</button><button type="button" onClick={() => setNo(true)}>Vidím to jinak…</button></div>;
}

/** Poučení z neshody. Platí, dokud ho Filip neopraví nebo nesmaže. */
export function Lesson({ mentor, id }: { mentor: MentorApi; id: string }) {
  const lesson = mentor.lessonOf(id), [text, setText] = useState<string | null>(null);
  if (text !== null) return <div className="learn-why"><textarea autoFocus className="rule-text" value={text} rows={2} maxLength={MAX_LESSON} aria-label="Znění poučení" onChange={event => setText(event.target.value)} />
    <div className="note-quick"><button type="button" disabled={!text.trim()} onClick={() => { mentor.fixLesson(id, text); setText(null); }}>Uložit</button><button type="button" onClick={() => { mentor.fixLesson(id, ''); setText(null); }}>Smazat</button><button type="button" onClick={() => setText(null)}>Zpět</button></div></div>;
  return <><p className={lesson ? 'mentor-say' : 'mentor-dim'}>{lesson ? `Příště: ${lesson}` : 'Poučení jsi smazal.'}</p>{lesson && <button type="button" className="ink-link" onClick={() => setText(lesson)}>Opravit</button>}</>;
}

/** Den zpětně, místo po místě přímo v grafu. */
export function Recap({ mentor, places }: { mentor: MentorApi; places: readonly RecapPlace[] }) {
  const [at, setAt] = useState<number | null>(null), [side, setSide] = useState<boolean | null>(null), [missing, setMissing] = useState(false);
  const go = (next: number) => { setAt(next); setSide(null); if (next < places.length) setMissing(!mentor.showRecap(places[next])); };
  const box = useRef<HTMLDivElement>(null);
  // Otázka i políčko musí být vidět, i když karta povyroste.
  useEffect(() => { if (at !== null) box.current?.scrollIntoView({ block: 'nearest' }); }, [at, side]);
  const left = places.filter(place => !mentor.againOf(place.about)).length;
  if (at === null) return <div className="mentor-review"><b>{left ? `Projdeme si to? ${places.length === 1 ? 'Jedno místo' : places.length < 5 ? `${places.length} místa` : `${places.length} míst`}` : 'Prošli jsme to'}</b>
    <p className="mentor-dim">{left ? 'Ukážu ti v grafu, kde jsme to viděli jinak a kde to bolelo.' : 'Tvoje odpovědi si beru do dalších dnů.'}</p>
    <div className="note-quick"><button type="button" onClick={() => go(0)}>{left ? 'Projít v grafu' : 'Projít znovu'}</button></div></div>;
  if (at >= places.length) return <div className="mentor-review"><b>Hotovo</b><p className="mentor-dim">Odpovědi beru do dalších dnů.</p><div className="note-quick"><button type="button" onClick={() => go(0)}>Projít znovu</button></div></div>;
  const place = places[at], said = mentor.againOf(place.about), pick = side ?? said?.take ?? null;
  const save = (text: string) => { mentor.judgePlace(place.about, pick!, text); go(at + 1); };
  return <div ref={box} className="mentor-review" role="group" aria-label={`Místo ${at + 1} z ${places.length}`}>
    <div className="mentor-row"><b>{placeTitle(place)}</b><span>{at + 1} z {places.length}</span></div>
    <p><b className={place.side === 'long' ? 'good' : 'bad'}>{place.side === 'long' ? 'Long' : 'Short'}</b> {mentor.clock(place.time)}{place.why && `, řekl jsi: „${place.why}“`}</p>
    {place.lesson && <p className="mentor-dim">Vzal jsem si z toho: {place.lesson}</p>}
    {missing && <p className="mentor-dim">Tohle místo v grafu teď nemám načtené.</p>}
    <div className="note-quick"><button type="button" aria-pressed={pick === true} onClick={() => setSide(true)}>{place.take ? 'Vzal bych znovu' : 'Teď bych to vzal'}</button><button type="button" aria-pressed={pick === false} onClick={() => setSide(false)}>{place.take ? 'Už ne' : 'Nechal bych to být'}</button>{side === null && <button type="button" onClick={() => go(at + 1)}>Přeskočit</button>}</div>
    {side !== null && <Why key={place.about} label="Proč" hint="Proč? Můžeš nechat prázdné." send="Další" onSend={save} />}
  </div>;
}
