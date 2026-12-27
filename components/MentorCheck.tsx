import React, { useEffect, useMemo, useState } from 'react';
import { Check, Minus, X } from 'lucide-react';
import type { MentorApi } from '../hooks/useMentor';
import { loadMarketCandles, resolveMarketSymbol, type MarketCandle } from '../services/marketData';
import { SMALL, checkAdvice, checkTitle, seenBars, type PastTrade } from '../services/mentorCheck';
import { mentorR } from '../services/mentorTalk';
import type { BacktestInstrument } from '../services/backtestTypes';

/**
 * Box u připravované pozice: sedí na Filipův model, jak dopadly podobné obchody a co by mentor upravil.
 * Nic nezadává. Oprava jen přepíše čísla v Objednávce.
 */
const tenth = (value: number) => Math.round(value * 10) / 10;

export function MentorCheck({ mentor, style, className = '' }: { mentor: MentorApi; style?: React.CSSProperties; className?: string }) {
  const [large, setLarge] = useState<PastTrade | null>(null);
  const checked = mentor.checked;
  if (!checked) return null;
  const { result } = checked, { alike } = result, advice = checkAdvice(result, checked.linked);
  return (
    <aside className={`mentor-check ${className}`} style={style} aria-label="Kontrola vstupu" data-verdict={result.verdict} onPointerDown={event => event.stopPropagation()}>
      <div className="mentor-row">
        <b>{checkTitle(result.verdict, checked.linked)}</b>{result.rr !== null && <span>{mentorR(tenth(result.rr)).replace('+', '')}</span>}
        <button type="button" className="note-icon" aria-label="Zavřít kontrolu vstupu" title="Zavřít" onClick={mentor.closeCheck}><X className="size-3.5" /></button>
      </div>
      {large ? <Mini trade={large} large now={mentor.cursor ?? 0} onClick={() => setLarge(null)} /> : <>
        {alike.n > 0 ? <div className="check-odds"><b>{alike.won} z {alike.n}</b><p>v zisku, průměr <span className={alike.r >= 0 ? 'good' : 'bad'}>{mentorR(tenth(alike.r))}</span><small>Tvoje {alike.what}{alike.n < SMALL && ', malý vzorek'}</small></p></div>
          : <p className="mentor-dim">Na {alike.what} zatím nemám žádný tvůj obchod.</p>}
        <ul>{result.rows.map(row => <li key={row.label} data-ok={row.ok || undefined}>{row.ok ? <Check className="size-3.5" /> : <Minus className="size-3.5" />}{row.label}</li>)}</ul>
        {advice && <p>{advice}</p>}
        {result.fix && <div className="note-quick"><button type="button" onClick={() => mentor.prepareOrder(result.fix!.order)}>{result.fix.label}</button></div>}
        {alike.examples.length > 0 && <div className="check-minis">{alike.examples.map(trade => <Mini key={trade.id} trade={trade} now={mentor.cursor ?? 0} onClick={() => setLarge(trade)} />)}</div>}
      </>}
    </aside>
  );
}

const MINUTE = 60, BEFORE = 40 * MINUTE, AFTER = 12 * MINUTE, LONGEST = 5 * 3600;
const loaded = new Map<string, Promise<MarketCandle[]>>();
/** Svíčky kolem starého obchodu. Stejný obchod se načte jednou, chyba se nepamatuje. */
const candlesOf = (trade: PastTrade): Promise<MarketCandle[]> => {
  const known = loaded.get(trade.id);
  if (known) return known;
  const from = trade.time - BEFORE, to = Math.min(trade.exit, trade.time + LONGEST) + AFTER;
  const next = loadMarketCandles({ symbol: resolveMarketSymbol(trade.root as BacktestInstrument), start: new Date(from * 1000), end: new Date(to * 1000) })
    .then(({ candles }) => candles.filter(bar => bar.time >= from && bar.time <= to));
  loaded.set(trade.id, next);
  next.catch(() => loaded.delete(trade.id));
  return next;
};
/** Nejvýš tolik svíček, delší obchod se spojí po více minutách. */
const squeeze = (bars: readonly MarketCandle[], most: number): MarketCandle[] => {
  const size = Math.max(1, Math.ceil(bars.length / most)), rows: MarketCandle[] = [];
  for (let i = 0; i < bars.length; i += size) {
    const part = bars.slice(i, i + size);
    rows.push({ ...part[0], high: Math.max(...part.map(b => b.high)), low: Math.min(...part.map(b => b.low)), close: part.at(-1)!.close });
  }
  return rows;
};

/** Obrázek starého obchodu. Den, který je v replayi teprve před námi, nemá datum. */
function Mini({ trade, large = false, now, onClick }: { trade: PastTrade; large?: boolean; now: number; onClick: () => void }) {
  const [bars, setBars] = useState<MarketCandle[] | null | 'none'>(null);
  useEffect(() => {
    let gone = false;
    candlesOf(trade).then(list => { if (!gone) setBars(list.length > 5 ? list : 'none'); }, () => { if (!gone) setBars('none'); });
    return () => { gone = true; };
  }, [trade]);
  const W = large ? 284 : 134, H = large ? 168 : 64;
  const drawing = useMemo(() => {
    if (!bars || bars === 'none') return null;
    const seenNow = seenBars(bars, trade, now);
    if (seenNow.length < 6) return null;
    const rows = squeeze(seenNow, large ? 140 : 66), prices = [trade.entry, ...(trade.stop === undefined ? [] : [trade.stop]), ...(trade.target === undefined ? [] : [trade.target])];
    const seen = Math.max(...rows.map(b => b.high)) - Math.min(...rows.map(b => b.low));
    // Vzdálený TP by svíčky zmáčkl do čáry.
    const inside = prices.filter(price => price <= Math.max(...rows.map(b => b.high)) + seen * 0.4 && price >= Math.min(...rows.map(b => b.low)) - seen * 0.4);
    const high = Math.max(...rows.map(b => b.high), ...inside), low = Math.min(...rows.map(b => b.low), ...inside), y = (price: number) => 4 + ((high - Math.max(low, Math.min(high, price))) / (high - low || 1)) * (H - 8);
    const step = W / rows.length, x = (time: number) => { const i = rows.findLastIndex(b => b.time <= time); return (Math.max(0, i) + 0.5) * step; };
    return { rows, y, step, x1: x(trade.time), x2: Math.max(x(trade.time) + 6, x(trade.exit)) };
  }, [bars, large, trade, H, W, Math.min(now, trade.exit + AFTER)]);
  const won = trade.r > 0, label = `${trade.side === 'long' ? 'Long' : 'Short'} ${mentorR(tenth(trade.r))}`;
  const when = trade.exit <= now ? new Date(trade.time * 1000).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: '2-digit', timeZone: 'Europe/Prague' }) : 'jiné období';
  return (
    <button type="button" className="check-mini" data-large={large || undefined} aria-label={`${label}, ${when}. ${large ? 'Zmenšit' : 'Zvětšit'}`} onClick={onClick}>
      {drawing ? <svg viewBox={`0 0 ${W} ${H}`} width="100%" aria-hidden>
        {trade.stop !== undefined && <rect x={drawing.x1} width={drawing.x2 - drawing.x1} y={Math.min(drawing.y(trade.entry), drawing.y(trade.stop))} height={Math.abs(drawing.y(trade.entry) - drawing.y(trade.stop))} fill="var(--bad)" opacity={0.2} />}
        {trade.target !== undefined && <rect x={drawing.x1} width={drawing.x2 - drawing.x1} y={Math.min(drawing.y(trade.entry), drawing.y(trade.target))} height={Math.abs(drawing.y(trade.entry) - drawing.y(trade.target))} fill="var(--good)" opacity={0.2} />}
        {drawing.rows.map((bar, i) => { const cx = (i + 0.5) * drawing.step, up = bar.close >= bar.open, w = Math.max(1, drawing.step * 0.66); return <g key={bar.time} stroke="var(--card-dim)" fill={up ? 'none' : 'var(--card-dim)'} strokeWidth={0.7}>
          <path d={`M${cx} ${drawing.y(bar.high)}V${drawing.y(bar.low)}`} /><rect x={cx - w / 2} y={drawing.y(Math.max(bar.open, bar.close))} width={w} height={Math.max(0.7, Math.abs(drawing.y(bar.open) - drawing.y(bar.close)))} /></g>; })}
        <circle cx={drawing.x1} cy={drawing.y(trade.entry)} r={2.4} fill="var(--ink)" /><circle cx={drawing.x2} cy={drawing.y(trade.exitPrice)} r={2.4} fill={won ? 'var(--good)' : 'var(--bad)'} />
      </svg> : <span className="check-empty" style={{ aspectRatio: `${W} / ${H}` }}>{bars === 'none' ? 'bez svíček' : ''}</span>}
      <span className="mentor-row"><b className={won ? 'good' : 'bad'}>{mentorR(tenth(trade.r))}</b><small>{when}</small></span>
    </button>
  );
}
