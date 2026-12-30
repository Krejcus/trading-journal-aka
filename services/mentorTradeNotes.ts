import type { BacktestRuntimeState } from './backtestTypes';
import { isDefaultBacktestTradeNote } from './backtestSessionNotes';
import { hash } from './mentorArchive';
import { MAX_TALK } from './mentorTraining';

/**
 * Zprávy z chatu, které patří k obchodu. Nic se neukládá podruhé: přiřazení se vždy spočítá z rozhovoru
 * a příkazů, takže zrušený obchod svoje zprávy ztratí sám.
 */
const NEAR = 15 * 60;
/** „dobře“ nebo „jo pravda“ k obchodu nic neřekne. */
const MIN_WORDS = 3;
export const CHAT_HEAD = 'Z chatu s mentorem:';

interface Slot { positionId?: string; /** Zadání příkazu. */ from: number; fromAt?: number; entry: number; /** Zavření nebo zrušení. */ to: number; toAt?: number }

function slotsOf(state: BacktestRuntimeState): Slot[] {
  const events = state.orderEvents ?? [], open = new Set(state.positions.map(position => position.positionId)), slots = new Map<string, Slot>();
  for (const order of state.orders) {
    if (order.reduceOnly || order.status === 'rejected') continue;
    const fill = state.fills.find(row => row.orderId === order.id && row.positionId), positionId = fill?.positionId;
    const parts = positionId ? state.closedTrades.filter(trade => trade.positionId === positionId) : [];
    // Příkaz, který jen zavřel opačnou pozici, vlastní obchod nemá.
    if (!positionId && order.status === 'filled') continue;
    const closedAt = positionId ? (open.has(positionId) || !parts.length ? Infinity : Math.max(...parts.map(trade => trade.exitTime))) : order.cancelledAt ?? (order.status === 'cancelled' ? order.updatedAt : Infinity);
    const slot: Slot = {
      positionId, from: order.createdAt, fromAt: events.find(event => event.orderId === order.id && event.kind === 'created')?.recordedAt,
      entry: fill?.filledAt ?? Infinity, to: closedAt, toAt: positionId ? undefined : events.find(event => event.orderId === order.id && event.kind === 'cancelled')?.recordedAt,
    };
    const key = positionId ?? order.id, old = slots.get(key);
    slots.set(key, old ? { ...old, ...(slot.from < old.from ? { from: slot.from, fromAt: slot.fromAt } : {}), entry: Math.min(old.entry, slot.entry) } : slot);
  }
  return [...slots.values()];
}

/** Čas replaye rozhoduje první. Když replay stál, rozhodne, co Filip udělal dřív. */
const before = (time: number, at: number, edge: number, edgeAt?: number) => time < edge || (time === edge && edgeAt !== undefined && at < edgeAt);

/** Id uzavřené pozice → blok do poznámky, prázdný text = žádná zpráva. `clock` píše čas replaye. */
export function tradeChat(state: BacktestRuntimeState, clock: (time: number) => string): Map<string, string> {
  const records = state.mentor ?? [], rewinds = records.filter(record => record.kind === 'rewind');
  const judged = new Set(records.flatMap(record => (record.kind === 'hindsight' ? [record.at] : [])));
  const talk = records.flatMap(record => (record.kind === 'chat' ? record.talk : []));
  const slots = slotsOf(state), found = new Map<string, string[]>();
  for (const { time, at, me, text } of [...talk].sort((a, b) => a.at - b.at)) {
    const said = text.replace(/\s+/g, ' ').trim();
    if (!me || judged.has(at) || said.split(' ').length < MIN_WORDS) continue;
    // Zpráva z průběhu, který Filip přetočením zahodil.
    if (rewinds.some(rewind => rewind.at > at && rewind.time < time)) continue;
    const started = slots.filter(slot => !before(time, at, slot.from, slot.fromAt)), running = started.filter(slot => before(time, at, slot.to, slot.toAt));
    // Otevřený obchod má přednost před čekajícím příkazem, novější před starším.
    let slot = running.sort((a, b) => Number(b.entry <= time) - Number(a.entry <= time) || b.from - a.from)[0], when = slot && slot.entry <= time ? 'v obchodu' : 'před vstupem';
    if (!slot) {
      const last = started.filter(row => time - row.to <= NEAR).sort((a, b) => b.to - a.to)[0];
      const next = slots.filter(row => !started.includes(row) && row.from - time <= NEAR).sort((a, b) => a.from - b.from)[0];
      if (last && (!next || time - last.to <= next.from - time)) { slot = last; when = 'po zavření'; }
      else if (next) { slot = next; when = 'před vstupem'; }
    }
    if (slot?.positionId) found.set(slot.positionId, [...(found.get(slot.positionId) ?? []), `${clock(time)} ${when}: ${said}`]);
  }
  // Dlouhý rozhovor ztrácí začátek. Obchod, ke kterému už chybí zprávy, se nepřepočítává.
  const kept = talk.length >= MAX_TALK ? Math.min(...talk.map(line => line.time)) : -Infinity;
  return new Map(slots.flatMap(slot => {
    if (!slot.positionId || slot.to === Infinity || slot.from - NEAR <= kept) return [];
    const lines = found.get(slot.positionId);
    return [[slot.positionId, lines ? [CHAT_HEAD, ...lines].join('\n') : '']];
  }));
}

export const chatStamp = (block: string) => hash(block);

/**
 * Nová poznámka obchodu, nebo `null`, když se nemá měnit. Filipův text zůstává nahoře beze změny.
 * `stamp` = otisk bloku, který appka zapsala naposled. Upravený nebo smazaný blok se nechá být,
 * nedotčený se vymění celý: zpráva mohla mezitím přejít k bližšímu obchodu.
 */
export function withTradeChat(current: string | null | undefined, block: string, stamp?: string): string | null {
  const text = current ?? '', start = text.lastIndexOf(CHAT_HEAD);
  if (start >= 0) {
    const tail = text.slice(start).trimEnd();
    if (tail === block || (stamp ? chatStamp(tail) !== stamp : !block.startsWith(`${tail}\n`))) return null;
    return block ? text.slice(0, start) + block : text.slice(0, start).trimEnd();
  }
  if (!block || (stamp && stamp !== chatStamp(''))) return null;
  return isDefaultBacktestTradeNote(text) ? block : `${text.trimEnd()}\n\n${block}`;
}
