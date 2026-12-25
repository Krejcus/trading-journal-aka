import React, { useState } from 'react';
import { Check } from 'lucide-react';
import type { MentorApi } from '../hooks/useMentor';
import { levelSide, type MentorSide, type MentorWatch } from '../services/mentorFacts';
import { drawnLevels } from '../services/mentorJournal';
import { mentorPrice } from '../services/mentorTalk';
import type { PlanOffer } from '../services/mentorPlan';
import { MENTOR_TAGS, OWN_LEVEL, type MentorBias } from '../services/mentorTraining';

type Option = { id: string; name: string; price: number; side: MentorSide; own?: boolean };
const BIAS: [MentorBias, string][] = [['long', 'Long'], ['short', 'Short'], ['neutral', 'Nevím']];
const windowName = (window: 'london' | 'ny') => (window === 'london' ? 'Londýn' : 'New York');

/** Příprava session: na co Filip kouká a proč. Mentor tyhle levely hlídá a učí se z nich. */
export function MentorPrep({ mentor, draft, onDone }: { mentor: MentorApi; /** Co vyplynulo z rozhovoru, k úpravě. */ draft?: PlanOffer; onDone: () => void }) {
  const { facts, prep } = mentor, session = facts!.session!;
  const [bias, setBias] = useState<MentorBias | null>(draft ? draft.bias : prep && !prep.skipped ? prep.bias : null);
  const [chosen, setChosen] = useState<MentorWatch[]>(draft?.watch ?? prep?.watch ?? []);
  const named = facts!.levels.filter(level => !level.side && !level.key.startsWith('day'));
  const options: Option[] = named.map(level => ({ id: level.key, name: level.name, price: level.price, side: levelSide(level) }));
  for (const drawn of drawnLevels(mentor.steps, mentor.cursor ?? 0)) {
    const line = { id: drawn.id, price: Math.round(drawn.price * 4) / 4 };
    // Čára přes známý level je tentýž level.
    if (!named.some(level => Math.abs(level.price - line.price) < 1)) options.push({ id: line.id, name: OWN_LEVEL, price: line.price, side: line.price < (mentor.price ?? facts!.price) ? 'long' : 'short', own: true });
  }
  // Vybraná hladina zůstane v nabídce, i když čáru mezitím smazal.
  for (const watch of chosen) if (!options.some(option => option.id === watch.id)) options.push(watch);
  const change = (id: string, part: Partial<MentorWatch>) => setChosen(list => list.map(watch => (watch.id === id ? { ...watch, ...part } : watch)));
  const toggle = (option: Option) => setChosen(list => (list.some(watch => watch.id === option.id)
    ? list.filter(watch => watch.id !== option.id)
    : [...list, { ...option, tags: [], why: '', since: facts!.time, window: session.window }]));
  const missing = chosen.some(watch => !watch.tags.length && !watch.why.trim());
  const ready = bias !== null && chosen.length > 0 && !missing;

  return (
    <div className="mentor-log mentor-prep" role="form" aria-label={`Příprava na ${windowName(session.window)}`}>
      <div><h4>Příprava na {windowName(session.window)}</h4><p className="mentor-dim">Na co dnes koukáš a proč? Budu to hlídat s tebou a učím se z toho.</p></div>
      <div>
        <b>Kam to podle tebe půjde</b>
        <div className="note-quick">{BIAS.map(([value, label]) => <button key={value} type="button" className="ink-chip" aria-pressed={bias === value} onClick={() => setBias(value)}>{label}</button>)}</div>
      </div>
      <div>
        <b>Které levely hlídat</b>
        {options.map(option => {
          const watch = chosen.find(item => item.id === option.id);
          return (
            <div key={option.id} className="prep-level" data-on={!!watch || undefined}>
              <button type="button" aria-pressed={!!watch} onClick={() => toggle(option)}><i>{watch && <Check className="size-3" />}</i><span>{option.name}</span><time>{mentorPrice(watch?.price ?? option.price)}</time></button>
              {watch && <div>
                {watch.own && <div className="note-quick">{(['long', 'short'] as const).map(side => <button key={side} type="button" className="ink-chip" aria-pressed={watch.side === side} onClick={() => change(option.id, { side })}>{side === 'long' ? 'Hledám long' : 'Hledám short'}</button>)}</div>}
                <div className="note-quick">{MENTOR_TAGS.map(tag => <button key={tag} type="button" className="ink-chip" aria-pressed={watch.tags.includes(tag)}
                  onClick={() => change(option.id, { tags: watch.tags.includes(tag) ? watch.tags.filter(item => item !== tag) : [...watch.tags, tag] })}>{tag}</button>)}</div>
                <div className="note-input"><textarea rows={1} value={watch.why} onChange={event => change(option.id, { why: event.target.value })} aria-label={`Proč ${option.name}`} placeholder="Proč zrovna tady?" /></div>
              </div>}
            </div>
          );
        })}
        <p className="mentor-dim">Jiný level? Nakresli v grafu vodorovnou čáru a objeví se tady.</p>
      </div>
      <div className="prep-send">
        <button type="button" className="ink-chip ink-solid" disabled={!ready} onClick={() => { mentor.prepare(bias!, chosen.map(watch => ({ ...watch, why: watch.why.trim() }))); onDone(); }}>Hlídej to se mnou</button>
        <button type="button" onClick={() => { if (!prep) mentor.prepare('neutral', [], true); onDone(); }}>{prep ? 'Zrušit' : 'Dnes přeskočit'}</button>
        {!ready && <small>{bias === null ? 'Vyber směr.' : !chosen.length ? 'Vyber aspoň jeden level.' : 'U každého levelu vyber nebo napiš důvod.'}</small>}
      </div>
    </div>
  );
}
