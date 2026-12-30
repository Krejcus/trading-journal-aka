import React from 'react';
import { Check, Minus, X } from 'lucide-react';
import type { MentorApi } from '../hooks/useMentor';
import { checkAdvice, checkTitle } from '../services/mentorCheck';
import { mentorR } from '../services/mentorTalk';

/**
 * Box u připravované pozice: sedí na Filipův model a co by mentor upravil.
 * Nic nezadává. Oprava jen přepíše čísla v Objednávce.
 */
const tenth = (value: number) => Math.round(value * 10) / 10;

export function MentorCheck({ mentor, style, className = '' }: { mentor: MentorApi; style?: React.CSSProperties; className?: string }) {
  const checked = mentor.checked;
  if (!checked) return null;
  const { result } = checked, advice = checkAdvice(result, checked.linked);
  return (
    <aside className={`mentor-check ${className}`} style={style} aria-label="Kontrola vstupu" data-verdict={result.verdict} onPointerDown={event => event.stopPropagation()}>
      <div className="mentor-row">
        <b>{checkTitle(result, checked.linked)}</b>{result.rr !== null && <span>{mentorR(tenth(result.rr)).replace('+', '')}</span>}
        <button type="button" className="note-icon" aria-label="Zavřít kontrolu vstupu" title="Zavřít" onClick={mentor.closeCheck}><X className="size-3.5" /></button>
      </div>
      <ul>{result.rows.map(row => <li key={row.label} data-ok={row.ok || undefined}>{row.ok ? <Check className="size-3.5" /> : <Minus className="size-3.5" />}{row.label}</li>)}</ul>
      {advice && <p>{advice}</p>}
      {result.fix && !result.no && <div className="note-quick"><button type="button" onClick={() => mentor.prepareOrder(result.fix!.order)}>{result.fix.label}</button></div>}
    </aside>
  );
}
