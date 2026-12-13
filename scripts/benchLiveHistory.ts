// node --import tsx scripts/benchLiveHistory.ts [optional local history file]
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { aggregateWithHtfHistory } from '../services/htfHistory';
import type { MarketCandle } from '../services/marketDataCalculations';
const seed: MarketCandle[] = process.argv[2] ? JSON.parse(readFileSync(process.argv[2],'utf8')).bars : [];
const sample = Array.from({length: 78550}, (_,i) => {
  const b = seed[i % seed.length] ?? { open:25000, low:24999, high:25001, close:25000, volume:50 };
  return {...b, time:1796999400 - (78549-i)*60};
});
for(const size of [7855,23565,35500,78550]){
  const data = sample.slice(-size);
  const runs: number[] = [];
  const fingerprint=createHash('sha256');
  for(let i=0;i<7;i++){
    const rows=data.slice();
    rows[size-1]={...rows[size-1],volume:100+i};
    const start=performance.now();
    const bars=aggregateWithHtfHistory(rows,[],'15m');
    runs.push(Math.round((performance.now()-start)*100)/100);
    fingerprint.update(JSON.stringify(bars));
  }
  const repeat=runs.slice(1).sort((a,b)=>a-b);
  console.log(JSON.stringify({size,sha256:fingerprint.digest('hex'),first:runs[0],median:(repeat[2]+repeat[3])/2,max:Math.max(...repeat)}));
}
