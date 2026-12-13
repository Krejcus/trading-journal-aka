// Exercises the worker and replay against temporary synthetic data only.
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { strict as assert } from 'node:assert';
const root = mkdtempSync(join(tmpdir(),'at-replay-'));
const file = join(root,'test.sqlite');
const worker = new Worker(new URL('./chartArchive.mjs',import.meta.url),{workerData:{file}});
const ask = async data => {
  const wait = once(worker,'message');
  worker.postMessage(data);
  return (await wait)[0];
};
try {
  const symbol = 'SIM';
  const base = Math.floor(Date.now()/60000)*60000-120000;
  const bars = Array.from({length:30000},(_,i)=>({time:base/1000-(30000-i)*60,open:12,high:13,low:11,close:12,volume:42}));
  await ask({bars,symbol});
  const t = performance.now();
  const response = await ask({before:bars.at(-1).time,symbol});
  const ms = performance.now()-t;
  assert.deepEqual(response.rows,bars);
  assert.equal((await ask({before:bars.at(-1).time,symbol:'OTHER'})).rows.length,0);
  const ticks=Array.from({length:10000},(_,i)=>[symbol,base+i,base+i+1,base+i+2,100+i%7,1,'buy',String(i)]);
  for(let i=0;i<ticks.length;i+=1000) assert.equal((await ask({ticks:ticks.slice(i,i+1000)})).saved,1000);
  const replay=execFileSync(process.execPath,['--import','tsx','scripts/rithmic/replayChartArchive.ts',file,symbol,new Date(base).toISOString(),new Date(base+60000).toISOString()],{encoding:'utf8',maxBuffer:8000000});
  const results=replay.trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(results.length,ticks.length);
  for(const [i,row] of results.entries()) {
    assert.equal(row.tick.aggressorOrderId,String(i));
    assert.equal(row.bar.volume,i+1);
    assert.equal(row.bar.close,100+i%7);
  }
  console.log({bars:bars.length,readMs:ms,replayed:results.length});
} finally { await worker.terminate(); rmSync(root,{recursive:true}); }
