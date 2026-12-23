import React from 'react';
import { Check, Plus } from 'lucide-react';
import type { ReplayPlaybook } from '../hooks/useReplayPlaybook';
import { candidates, mentions, principles, type Principle } from '../services/replayStrategy';

export function ReplayPrinciples({ book }: { book: ReplayPlaybook }) {
  const rows = candidates(book.view);
  const approved = rows.filter((r) => r.status === 'Potvrzeno');
  const drafts = rows.filter((r) => r.status === 'Hypotéza' || r.status === 'Upřesnit');
  const other = rows.filter((r) => r.status === 'Volitelné');
  const row = ({ key, status, taken, skipped }: (typeof rows)[number]) => {
    const checked = status === 'Potvrzeno';
    const [stage, text] = principles[key];
    return (
      <div key={key} className="pb-row pb-principle">
        <div>
          <small>
            {stage} · {status}
            {taken ? ' · vstup/cvičení ' + taken : ''}
            {skipped ? ' · nevzal ' + skipped : ''}
          </small>
          <p>{text}</p>
        </div>
        <button
          disabled={!!book.pending}
          aria-label={(checked ? 'Odebrat princip ' : 'Potvrdit princip ') + text}
          className={checked ? '' : 'pb-accent'}
          onClick={() => void book.approve(key, !checked)}
        >
          {checked ? <Check size={13} /> : <Plus size={13} />}
          {checked ? 'Odebrat' : 'Potvrdit'}
        </button>
      </div>
    );
  };
  return (
    <section className="pb-method">
      <strong>Strategie pro všechna data · {approved.length}</strong>
      <small>
        Potvrzené principy si Astra pamatuje i ve starším replayi stejné strategie a trhu. Původní zápisy,
        ceny a výsledky zůstávají u svého data.
      </small>
      {approved.map(row)}
      {!!drafts.length && (
        <details open={!approved.length}>
          <summary>Návrhy z tvých zápisů · {drafts.length}</summary>
          <small>
            Podle zmínek v dostupných zápisech. U vynechaných obchodů ověř, zda podmínka chyběla, nebo naopak
            rozhodla.
          </small>
          {drafts.map(row)}
        </details>
      )}
      {!!other.length && (
        <details>
          <summary>Vybrat další princip</summary>
          {other.map(row)}
        </details>
      )}
      <label className="pb-row">
        <strong>Upozornit na podobnou situaci</strong>
        <input
          type="checkbox"
          role="switch"
          checked={book.activeCoach}
          disabled={!!book.pending}
          onChange={(e) => void book.setActiveCoach(e.target.checked)}
        />
      </label>
      <small>
        Podle potvrzených principů na uzavřené svíčce. Kontrola probíhá místně a nečerpá limit ChatGPT.
      </small>
    </section>
  );
}
export function ApprovePrinciples({
  book,
  text,
  selection,
  onChange,
}: {
  book: ReplayPlaybook;
  text: string;
  selection: Principle[];
  onChange: (value: Principle[]) => void;
}) {
  const keys = mentions(text).filter((k) => !book.view.method?.includes(k));
  if (!keys.length) return null;
  return (
    <details className="at-approve">
      <summary>
        Zapamatovat i pro starší data · {selection.filter((k) => keys.includes(k)).length}/{keys.length}
      </summary>
      <small>Zaškrtni jen obecná pravidla. Uloží se spolu s rozborem.</small>
      {keys.map((key) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={selection.includes(key)}
            onChange={(e) =>
              onChange(e.target.checked ? [...selection, key] : selection.filter((k) => k !== key))
            }
          />
          {principles[key][1]}
        </label>
      ))}
    </details>
  );
}
