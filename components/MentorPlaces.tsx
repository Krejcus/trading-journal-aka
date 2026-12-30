import React, { useMemo, useState } from 'react';
import type { MentorApi } from '../hooks/useMentor';
import { aftermathText } from '../services/mentorHindsight';
import { mentorPrice } from '../services/mentorTalk';

type Filter = 'all' | 'take' | 'skip';
const FILTERS: [Filter, string][] = [['all', 'Vše'], ['take', 'Vzal bych'], ['skip', 'Nevzal bych']];

/** Místa z „Projít zpětně“: co by Filip vzal, co ne, proč a jak to dopadlo. K obchodům se nepočítají. */
export function MentorPlaces({ mentor, onShow }: { mentor: MentorApi; onShow: () => void }) {
  const { places } = mentor, [filter, setFilter] = useState<Filter>('all');
  const count = useMemo(() => ({ all: places.list.length, take: places.list.filter(row => row.item.take).length, skip: places.list.filter(row => !row.item.take).length }), [places]);
  const rows = places.list.filter(({ item }) => filter === 'all' || item.take === (filter === 'take'));
  return (
    <div className="mentor-places">
      <h4>Co bych vzal a nevzal</h4>
      {!count.all && <p className="mentor-dim">Zatím nic. Po session klepni v rozhovoru na „Projít zpětně“ a označ místo v grafu.</p>}
      {count.all > 0 && <div className="note-quick" role="group" aria-label="Které názory ukázat">{FILTERS.map(([value, label]) => <button key={value} type="button" className="ink-chip" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label} {count[value]}</button>)}</div>}
      {rows.map(({ item, day, after, here }) => {
        const { place, take, text, market } = item;
        const body = <>
          <span className="mentor-row"><b><i className={take ? 'good' : 'bad'} aria-hidden="true">{take ? '✓' : '✕'}</i> {take ? 'Vzal bych' : 'Nevzal bych'} {place.side}</b><span>{day} {mentor.clock(place.from)}</span></span>
          <span className="place-why">{text}</span>
          <small>{[`vstup ${mentorPrice(place.entry)}`, after ? aftermathText(after) : 'jak to dopadlo, nemám uložené', market].filter(Boolean).join(' · ')}</small>
        </>;
        return here
          ? <button key={item.id} type="button" className="mentor-place" title="Ukázat v grafu" onClick={() => { mentor.showPlace(item); onShow(); }}>{body}</button>
          : <div key={item.id} className="mentor-place">{body}<small>Místo v tomhle grafu není načtené.</small></div>;
      })}
      {places.later > 0 && <p className="mentor-dim">{places.later === 1 ? 'Jeden další je' : `Dalších ${places.later} je`} z pozdější doby, než kde teď v replayi jsi. Ukážu ti je, až tam dojdeš.</p>}
    </div>
  );
}
