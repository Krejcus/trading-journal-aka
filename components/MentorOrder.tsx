import React, { useState } from 'react';
import type { MentorApi } from '../hooks/useMentor';
import type { OrderOffer } from '../services/mentorOrder';
import { mentorPrice, mentorR } from '../services/mentorTalk';

/** Příkaz od mentora. Klepnutí jen vyplní Objednávku, odešle ho až Filip. `brief` = v bublině bez čísel, ta jsou v textu a v grafu. */
export function MentorOrder({ mentor, order, time, brief, onDone }: { mentor: MentorApi; order: OrderOffer; /** Kdy ho mentor navrhl. */ time: number; brief?: boolean; onDone?: () => void }) {
  const [state, setState] = useState<'ready' | 'filled' | 'failed'>('ready');
  const waits = mentor.orderWaits(order, time), risk = Math.abs(order.entry - order.stop), long = order.side === 'long';
  if (brief && !waits) return null;
  const fill = () => { const done = mentor.prepareOrder(order); setState(done ? 'filled' : 'failed'); if (done) onDone?.(); };
  const button = <button type="button" onClick={fill}>{state === 'filled' ? 'Připravit znovu' : 'Připravit příkaz'}</button>;
  if (brief) return <div className="note-quick">{button}</div>;
  return (
    <div className="mentor-review mentor-order">
      <div className="mentor-row"><b className={long ? 'good' : 'bad'}>{long ? 'Long' : 'Short'} limit</b>{order.target !== undefined && <b>{mentorR(Math.abs(order.target - order.entry) / risk)}</b>}</div>
      <dl>
        <dt>Vstup</dt><dd>{mentorPrice(order.entry)}</dd>
        <dt>SL</dt><dd>{mentorPrice(order.stop)}</dd>
        <dt>TP</dt><dd>{order.target === undefined ? 'nech na sobě' : mentorPrice(order.target)}{order.aim && <span className="mentor-dim"> {order.aim}</span>}</dd>
      </dl>
      {!waits ? <p className="mentor-dim">Cena už na vstupu byla, tenhle návrh neplatí.</p> : <>
        {state === 'filled' && <p className="mentor-dim" role="status">Je v Objednávce i v grafu. Zadáš ho až ty.</p>}
        {state === 'failed' && <p className="mentor-dim" role="alert">Teď to nejde připravit, cena je jinde.</p>}
        <div className="note-quick">{button}</div>
      </>}
    </div>
  );
}
