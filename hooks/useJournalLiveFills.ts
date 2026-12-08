import { useEffect, useMemo, useState } from 'react';
import type { Trade } from '../types';
import { isEvidenceJournalTrade } from '../lib/journalTradeFacts';
import { tradeDetailSource } from '../lib/tradeHistoryPresentation';
import { JOURNAL_FILLS_MAX_AGE_MS, journalLiveFillTrades, type LiveFillMarker } from '../lib/liveFillMarkers';
import { storageService } from '../services/storageService';

const NONE: readonly (readonly LiveFillMarker[])[] = [];
/** Rezerva navíc k oknu šipek: obchod uložený s časem zavření těsně za hranou se ještě načte. */
const LOOKBACK_MS = JOURNAL_FILLS_MAX_AGE_MS + 60 * 60 * 1000;

/**
 * Zavřené obchody z deníku za posledních ~20 h jako šipky pro PC LIVE graf (8. 12. 2026).
 * Historii plnění dotáhne jedním dotazem (seznam obchodů ji nenese), jako graf dne na telefonu.
 * Jen zobrazení; chyba načtení = žádné šipky z deníku, nic jiného.
 */
export function useJournalLiveFills(dayTrades: readonly Trade[] | undefined, allTrades: readonly Trade[] | undefined, root: string): readonly (readonly LiveFillMarker[])[] {
  // Okno se posouvá po hodinách — ne s každým překreslením.
  const [hour, setHour] = useState(() => Math.floor(Date.now() / 3_600_000));
  useEffect(() => {
    const timer = window.setInterval(() => setHour(Math.floor(Date.now() / 3_600_000)), 5 * 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const sources = useMemo(() => {
    if (!dayTrades?.length) return [];
    const since = hour * 3_600_000 - LOOKBACK_MS;
    return dayTrades
      .filter(trade => (trade.instrument ?? '').toUpperCase() === root.toUpperCase() && Number(trade.timestamp) >= since)
      .map(trade => tradeDetailSource(trade, allTrades ?? []) ?? trade)
      .filter(isEvidenceJournalTrade);
  }, [allTrades, dayTrades, hour, root]);
  const detailKey = sources.map(trade => String(trade.id)).join(',');
  const [details, setDetails] = useState<{ key: string; trades: readonly Trade[] }>({ key: '', trades: [] });
  useEffect(() => {
    if (!detailKey) { setDetails({ key: '', trades: [] }); return undefined; }
    const controller = new AbortController();
    storageService.getJournalTradeDetails(detailKey.split(','), controller.signal)
      .then(rows => { if (!controller.signal.aborted) setDetails({ key: detailKey, trades: rows }); })
      .catch(() => { if (!controller.signal.aborted) setDetails({ key: detailKey, trades: [] }); });
    return () => controller.abort();
  }, [detailKey]);
  return useMemo(() => {
    if (!detailKey || details.key !== detailKey || !details.trades.length) return NONE;
    const trades = journalLiveFillTrades(details.trades, { root, now: Date.now() });
    return trades.length ? trades : NONE;
  }, [details, detailKey, root, hour]); // eslint-disable-line react-hooks/exhaustive-deps
}
