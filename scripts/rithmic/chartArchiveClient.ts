import { Worker } from 'node:worker_threads';
import type { RithmicTick } from '../../services/rithmic/rithmicClient';
import type { HistoryBar } from '../../services/rithmic/historyCache';

export function chartArchive(file: string, record: boolean) {
  let worker: Worker | undefined;
  let queued = 0;
  let dropped = 0;
  let batch: unknown[][] = [];
  let prefix: {symbol:string;before:number;rows:HistoryBar[]} | undefined;
  let requested = '';
  const stop = (error: unknown) => {
    console.warn('[historie] lokální archiv nedostupný', String(error));
    worker = undefined;
    batch = [];
  };
  try {
    worker = new Worker(new URL('./chartArchive.mjs', import.meta.url), {workerData:{file}});
    worker.on('error', stop);
    worker.on('exit', () => {worker = undefined;});
    worker.on('message', msg => {
      if (msg.rows) prefix = msg;
      if (msg.saved) queued -= msg.saved;
    });
    worker.unref();
  } catch (error) { stop(error); }
  const send = (payload: unknown) => {
    try { worker?.postMessage(payload); } catch (error) { stop(error); }
  };
  const flush = () => {
    if (batch.length) { queued += batch.length; send({ticks:batch}); batch=[]; }
    if (dropped) { console.warn('[historie] chybějící ticky v archivu',dropped); dropped=0; }
  };
  if (record) setInterval(flush, 500).unref();
  return {
    tick(t: RithmicTick) {
      if (!record || !worker || t.kind !== 'trade' || t.isSnapshot || !t.symbol || t.tradePrice == null || !t.tradeSize) return;
      if (queued >= 20000) { dropped++; return; }
      batch.push([t.symbol,t.exchangeAt,t.gatewayAt,t.receivedAt,t.tradePrice,t.tradeSize,t.aggressor ?? null,t.aggressorOrderId ?? null]);
      if (batch.length >= 1000) flush();
    },
    save(symbol:string,bars:HistoryBar[]) {
      if (!worker || !bars.length) return;
      const limit = Math.floor(Date.now()/60000)*60 - 60;
      send({symbol,bars:bars.filter(b => b.time < limit)});
      const before = bars[0].time;
      if (requested !== symbol+':'+before) {
        requested = symbol+':'+before;
        send({symbol,before});
      }
    },
    extend(symbol:string,bars:HistoryBar[]) {
      if (!bars.length || prefix?.symbol !== symbol || prefix.before !== bars[0].time || prefix.rows.at(-1)?.time !== prefix.before) return bars;
      return [...prefix.rows.slice(0,-1),...bars];
    },
  };
}
