import { useState } from 'react';

interface Roll { text: string; from: string; id: number; up: boolean }

/** Velikost částky pro směr pohybu: „+$1.2k“ → 1200. Text bez čísla bere jako nulu. */
const sizeOf = (text: string) => {
  const value = parseFloat(text.replace(/[^\d.+-]/g, ''));
  return Number.isFinite(value) ? value * (/k$/.test(text) ? 1000 : 1) : 0;
};

/**
 * Text, ve kterém se při změně přetočí jen to, co se liší: při růstu nahoru, při poklesu dolů.
 * V klidu je to obyčejný text bez dalších prvků.
 */
export default function RollText({ text }: { text: string }) {
  const [roll, setRoll] = useState<Roll>({ text, from: text, id: 0, up: true });
  if (roll.text !== text) setRoll({ text, from: roll.text, id: roll.id + 1, up: sizeOf(text) >= sizeOf(roll.text) });
  if (roll.from === roll.text) return <span>{text}</span>;
  // Stejný tvar („+$518“ → „+$463“) přetočí jen změněné číslice, jiný tvar („+$518“ → „+1.1R“) celý text najednou.
  const shape = (value: string) => value.replace(/\d/g, '0'), digits = shape(roll.from) === shape(text);
  const past = digits ? Array.from(roll.from) : [roll.from], next = digits ? Array.from(text) : [text];
  const last = next.reduce((found, part, i) => (part === past[i] ? found : i), 0);
  return (
    <span key={roll.id} data-roll="" aria-label={text} className={`roll ${roll.up ? '' : 'roll--down'}`}
      onAnimationEnd={event => { if ((event.target as HTMLElement).dataset.last !== undefined) setRoll(now => (now.id === roll.id ? { ...now, from: now.text } : now)); }}>
      {next.map((part, i) => part === past[i] ? <span key={i} aria-hidden="true">{part}</span> : (
        <span key={i} aria-hidden="true" className="roll__slot" style={{ ['--i' as string]: i }}>
          <span className="roll__old">{past[i]}</span>
          <span data-last={i === last ? '' : undefined} className="roll__new">{part || '\u200b'}</span>
        </span>
      ))}
    </span>
  );
}
