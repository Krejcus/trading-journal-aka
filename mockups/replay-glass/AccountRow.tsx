// Spodní řádek session: objednávka, účet, plán, nevzatý obchod, deník a stav session.
// Leží v jedné lince s rozsahy a hodinami grafu, takže graf nepřijde o výšku.
// Co se nevejde (užší okno, otevřený panel), ubírá se od nejméně důležitého přes container queries.
import type { ReactNode } from 'react';
import { BookOpen, PanelRightClose, PanelRightOpen } from 'lucide-react';

export type AccountTab = 'trade' | 'session' | 'trades' | 'notes';

const money = (v: number, signed = false) => `${v <= -0.005 ? '−' : signed && v >= 0.005 ? '+' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tone = (v: number) => (v >= 0.005 ? 'text-emerald-500' : v <= -0.005 ? 'text-rose-500' : '');

export function AccountRow({ balance, realized, open, position, stop, plan, trades, symbol, price, tab, onTab, onSkip }: {
  balance: number; realized: number; open: number; position: string | null;
  stop: { value: string; near: boolean };
  plan: { label: string; done: boolean };
  trades: number; symbol: string; price: number;
  tab: AccountTab | null; onTab: (t: AccountTab) => void; onSkip: () => void;
}) {
  const stat = (name: string, value: string, cls = '', show = '') => (
    <span className={`account-stat ${show}`}><span>{name}</span><b className={cls}>{value}</b></span>
  );
  const button = (t: AccountTab, label: ReactNode, title: string, cls = '') => (
    <button type="button" title={title} aria-pressed={tab === t} className={`account-btn ${cls}`} onClick={() => onTab(t)}>{label}</button>
  );
  return (
    <div className="account-row" role="group" aria-label="Účet a session">
      {button('trade', <>{tab === 'trade' ? <PanelRightClose /> : <PanelRightOpen />}Objednávka{position && <em className="fit-m">{position}</em>}</>, tab === 'trade' ? 'Skrýt objednávku' : 'Otevřít objednávku', 'account-order')}
      {stat('Balance', money(balance), '', 'fit-l')}
      {stat('Equity', money(balance + open), '', 'fit-s')}
      {stat('Realized', money(realized, true), tone(realized), 'fit-m')}
      {stat('Open', money(open, true), tone(open), 'fit-m')}
      {stat('Denní stop', stop.value, stop.near ? 'text-rose-500' : '', 'fit-xl')}
      <span className="ml-auto" />
      {button('notes', plan.label, 'Plán session a kontrola pravidel', plan.done ? '' : 'account-todo')}
      <button type="button" title="Viděl jsem obchod a nevzal ho" className="account-btn fit-s" onClick={onSkip}>Nevzal</button>
      {button('trades', <><BookOpen />Deník{trades > 0 && <i>{trades}</i>}</>, 'Deník session: obchody a nevzaté obchody')}
      <span className="account-stat fit-xl"><span>{symbol}</span><b>{price.toLocaleString('en-US', { minimumFractionDigits: 2 })}</b></span>
      {button('session', 'Stav session', 'Výsledky a stav session', 'fit-sm')}
    </div>
  );
}
