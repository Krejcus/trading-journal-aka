import React, { useEffect, useMemo, useState } from 'react';
import type { MentorApi } from '../hooks/useMentor';
import { mentorPrice } from '../services/mentorTalk';
import type { MarkedPlace } from '../services/mentorHindsight';
import type { MentorSide } from '../services/mentorFacts';
import { MAX_MESSAGE } from '../services/mentorChat';

const SIDES: [MentorSide, string][] = [['long', 'Long'], ['short', 'Short']];

/** Zpětný průchod: jedno místo z grafu, směr, důvod a verdikt. */
export function MentorWalk({ mentor, busy }: { mentor: MentorApi; busy: boolean }) {
  const { spot } = mentor, count = mentor.history.hindsights.length;
  return (
    <div className="mentor-review mentor-walk" role="form" aria-label="Projít zpětně">
      <div className="mentor-row"><b>Procházíme zpětně</b><button type="button" className="ink-link" onClick={mentor.stopWalk}>Hotovo</button></div>
      {spot ? <Place key={spot.id} mentor={mentor} spot={spot} busy={busy} /> : <>
        <p className="mentor-dim">Označ v grafu místo šipkou nebo boxem. Šipku začni na svíčce, kde bys vstoupil.{count > 0 && ` Uložených názorů: ${count}.`}</p>
        <div className="note-quick"><button type="button" onClick={mentor.markSpot}>Vzít označenou kresbu</button></div>
      </>}
    </div>
  );
}

function Place({ mentor, spot, busy }: { mentor: MentorApi; spot: MarkedPlace; busy: boolean }) {
  const old = useMemo(() => mentor.history.hindsights.find(item => item.id === `hindsight:${spot.id}`), [mentor.history, spot.id]);
  const [why, setWhy] = useState(old?.text ?? ''), [side, setSide] = useState<MentorSide | null>(old?.place.side ?? (spot.sure ? spot.place.side : null));
  // Posunutá kresba může změnit směr.
  useEffect(() => { if (spot.sure) setSide(spot.place.side); }, [spot.place.side, spot.sure]);
  const { from, entry, stop, target, tool } = spot.place, fixed = tool === 'LongPosition' || tool === 'ShortPosition';
  const judge = (take: boolean) => mentor.judgeSpot({ ...spot, place: { ...spot.place, side: side! } }, take, why);
  return <>
    <p>{fixed && `${side === 'long' ? 'Long' : 'Short'} `}{mentor.clock(from)}, vstup {mentorPrice(entry)}{stop !== undefined && target !== undefined && <span className="mentor-dim"> SL {mentorPrice(stop)}, TP {mentorPrice(target)}</span>}</p>
    {!fixed && <div className="note-quick" role="group" aria-label="Směr">{SIDES.map(([value, label]) => <button key={value} type="button" className="ink-chip" aria-pressed={side === value} onClick={() => setSide(value)}>{label}</button>)}</div>}
    <textarea className="rule-text" value={why} maxLength={MAX_MESSAGE} rows={2} aria-label="Proč" placeholder="Proč bys to vzal nebo nevzal?" onChange={event => setWhy(event.target.value)} />
    <div className="note-quick"><button type="button" disabled={busy || !side || !why.trim()} onClick={() => judge(true)}>Vzal bych</button><button type="button" disabled={busy || !side || !why.trim()} onClick={() => judge(false)}>Nevzal bych</button></div>
  </>;
}
