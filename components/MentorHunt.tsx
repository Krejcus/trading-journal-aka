import React from 'react';
import { Check } from 'lucide-react';
import type { MentorApi } from '../hooks/useMentor';
import type { MentorHunt } from '../services/mentorHunt';
import type { MentorEvent } from '../services/mentorTalk';
import { mentorPrice } from '../services/mentorTalk';

/** Karta hlídání: tři podmínky, které se odškrtávají, jak přicházejí. Cena pásma se hýbe s trhem. */
export function HuntCard({ mentor, hunt }: { mentor: MentorApi; hunt: MentorHunt }) {
  const state = mentor.huntState(hunt), on = mentor.huntOn(hunt), { clock } = mentor;
  const place = hunt.place ?? 'deviace', side = state?.side ?? hunt.side;
  const rows = [
    { label: `Dotyk ${place === 'deviace' ? 'deviace' : place}`, at: state?.touch && `${clock(state.touch.time)}, ${mentorPrice(state.touch.price)}`, wait: state?.place ? `teď ${mentorPrice(state.place.price)}${hunt.price === undefined ? ', posouvá se' : ''}` : '' },
    { label: `Změna struktury na 1m${side ? `, ${side}` : ''}`, at: state?.shift && `${clock(state.shift.time)}, ${mentorPrice(state.shift.level)}`, wait: '' },
    { label: '1m FVG', at: state?.gap && `${mentorPrice(state.gap.bottom)} až ${mentorPrice(state.gap.top)}`, wait: '' },
  ];
  const done = !!state?.gap, over = !done && !!state?.over;
  return <>
    <p>{!on ? 'Tohle už nehlídám.' : done ? 'Vyšlo to, ozval jsem se ti.' : over ? 'Do konce okna to nepřišlo.' : 'Jasně, hlídám tohle 👇'}</p>
    <div className="mentor-review mentor-hunt" data-off={!on || over || undefined}>
      <ul>{rows.map(row => <li key={row.label} data-ok={row.at ? true : undefined}><i>{row.at && <Check className="size-3" />}</i><span>{row.label}</span><small>{row.at || row.wait}</small></li>)}</ul>
      {on && !done && !over && <div className="mentor-row"><small className="mentor-dim">do {clock(hunt.until)}</small><button type="button" className="ink-link" onClick={() => mentor.stopHunt(hunt)}>Přestat hlídat</button></div>}
    </div>
  </>;
}

/** Pro a proti pod nálezem. */
export function Weigh({ weigh }: { weigh: NonNullable<MentorEvent['weigh']> }) {
  return <div className="mentor-weigh">
    {weigh.pro.length > 0 && <p><b className="good">Pro</b> {weigh.pro.join(', ')}.</p>}
    <p><b className="bad">Proti</b> {weigh.con.length ? `${weigh.con.join(', ')}.` : 'nic zásadního nevidím.'}</p>
    {weigh.alike && <p className="mentor-dim">{weigh.alike}</p>}
  </div>;
}
