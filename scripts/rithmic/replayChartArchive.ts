// Offline only. No broker connection, no trading commands.
import { DatabaseSync } from 'node:sqlite';
import { RithmicCandleBuilder } from '../../services/rithmic/rithmicCandleBuilder';
import type { RithmicTick } from '../../services/rithmic/rithmicClient';
const [file,symbol,from,to] = process.argv.slice(2);
const start=Date.parse(from), end=Date.parse(to);
if (!file || !symbol || !(end>start)) throw Error('file symbol fromISO toISO');
const db = new DatabaseSync(file,{readOnly:true});
const rows = db.prepare('SELECT * FROM tape WHERE symbol=? AND received>=? AND received<? ORDER BY id');
const builder = new RithmicCandleBuilder();
for (const row of rows.iterate(symbol,start,end)) {
  const tick = {symbol,exchange:'CME',kind:'trade',isSnapshot:false,exchangeAt:row.source,gatewayAt:row.gateway,
    receivedAt:row.received,tradePrice:row.price,tradeSize:row.size,aggressor:row.side,aggressorOrderId:row.aggressor,
    bidPrice:null,askPrice:null} as RithmicTick;
  builder.onTick(tick);
  console.log(JSON.stringify({id:row.id,tick,bar:builder.current(symbol,tick.exchangeAt ?? tick.gatewayAt ?? tick.receivedAt)}));
}
db.close();
