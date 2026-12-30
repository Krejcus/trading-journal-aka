import { useEffect, useRef } from 'react';
import type { BacktestRun } from '../services/backtestTypes';
import type { MentorRecord } from '../services/mentorTraining';
import { chatStamp, tradeChat } from '../services/mentorTradeNotes';

const CHECK_MS = 5_000, RETRY_MS = 60_000;

/** Průběžně připisuje zprávy z chatu do poznámek zavřených obchodů, jeden po druhém. */
export function useMentorTradeNotes(enabled: boolean, run: BacktestRun, saved: ReadonlySet<string>, onRecord: (record: MentorRecord) => void,
  write: ((tradeId: string, block: string, stamp?: string) => Promise<void>) | undefined) {
  const live = useRef({ run, saved, onRecord, write });
  live.current = { run, saved, onRecord, write };
  useEffect(() => {
    if (!enabled) return;
    let busy = false, stopped = false;
    const later = new Map<string, number>();
    const check = async () => {
      const { run: now, saved: ready, write: send } = live.current, state = now.runtimeState;
      // Otevřené hodnocení by při uložení narazilo na změněnou poznámku. Počká se, až ho Filip zavře.
      if (busy || !send || document.querySelector('[data-backtest-trade-review]')) return;
      const clock = new Intl.DateTimeFormat('cs-CZ', { timeZone: now.config.timezone || 'Europe/Prague', hour: '2-digit', minute: '2-digit' });
      const blocks = tradeChat(state, time => clock.format(time * 1000));
      const stamps = new Map((state.mentor ?? []).flatMap(record => (record.kind === 'noted' ? [[record.trade, record.stamp] as const] : [])));
      const next = state.closedTrades.find(trade => {
        const block = trade.positionId ? blocks.get(trade.positionId) : undefined;
        // Prázdný blok se řeší jen tam, kde už něco připsaného je.
        return block !== undefined && (block || stamps.has(trade.id)) && ready.has(trade.id) && stamps.get(trade.id) !== chatStamp(block) && (later.get(trade.id) ?? 0) <= Date.now();
      });
      if (!next) return;
      const block = blocks.get(next.positionId!)!;
      busy = true;
      try {
        await send(next.id, block, stamps.get(next.id));
        if (!stopped) live.current.onRecord({ id: `noted:${next.id}`, kind: 'noted', time: next.exitTime, at: Date.now(), trade: next.id, stamp: chatStamp(block) });
      } catch { later.set(next.id, Date.now() + RETRY_MS); } finally { busy = false; }
    };
    const timer = setInterval(() => void check(), CHECK_MS);
    return () => { stopped = true; clearInterval(timer); };
  }, [enabled, run.id]);
}
