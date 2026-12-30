import React, { useState } from 'react';
import type { MentorApi } from '../hooks/useMentor';

const MAX_NAME = 40, MAX_TEXT = 1_200;
/** Podle čeho Filip v tomhle backtestu obchoduje. Pravidla a výsledky patří k ní. */
export function MentorStrategy({ mentor }: { mentor: MentorApi }) {
  const { strategy, strategies } = mentor, [edit, setEdit] = useState(false);
  const [name, setName] = useState(strategy?.name ?? ''), [text, setText] = useState(strategy?.text ?? ''), [base, setBase] = useState(strategy?.base ?? true);
  const fill = (from: MentorApi['strategy']) => { setName(from?.name ?? ''); setText(from?.text ?? ''); setBase(from?.base ?? true); };
  if (!edit) return (
    <div><div className="mentor-row"><h4>Strategie tohohle backtestu</h4><button type="button" className="ink-link" onClick={() => { fill(strategy); setEdit(true); }}>Změnit</button></div>
      <p><b>{strategy?.name ?? 'Původní'}</b></p>
      <p className="mentor-dim">{strategy ? strategy.text || 'Bez popisu.' : 'Obchoduješ tu jinak? Pojmenuj to a pravidla odsud se nebudou plést do ostatních backtestů.'}{strategy && (strategy.base ? ' Platí i tvoje původní pravidla.' : ' Původní pravidla tu neplatí.')}</p></div>
  );
  return (
    <div className="mentor-review" role="form" aria-label="Strategie tohohle backtestu">
      <b>Strategie tohohle backtestu</b>
      {strategies.length > 0 && <div className="note-quick">{strategies.map(known => <button key={known.name} type="button" onClick={() => fill(known)}>{known.name}</button>)}</div>}
      <input className="rule-text" value={name} maxLength={MAX_NAME} aria-label="Název strategie" placeholder="Název, třeba HTF kontext" onChange={event => setName(event.target.value)} />
      <textarea className="rule-text" value={text} maxLength={MAX_TEXT} rows={4} aria-label="Popis strategie" placeholder="Na co koukáš, kdy vstupuješ, kam dáváš SL a TP" onChange={event => setText(event.target.value)} />
      <label className="mentor-tick"><input type="checkbox" checked={base} onChange={event => setBase(event.target.checked)} /> Platí i moje původní pravidla</label>
      <div className="note-quick"><button type="button" disabled={!name.trim()} onClick={() => { mentor.setStrategy({ name, text, base }); setEdit(false); }}>Uložit</button>
        {strategy && <button type="button" onClick={() => { mentor.setStrategy(null); setEdit(false); }}>Vrátit na původní</button>}<button type="button" onClick={() => setEdit(false)}>Zrušit</button></div>
    </div>
  );
}
