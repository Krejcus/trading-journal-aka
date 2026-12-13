import { historyPauseDeadline } from '../services/rithmic/cmeBreak';

// Minutes with no row during regular trading. A gap is a candidate for
// reconciliation, not proof of data loss (holidays and zero trades exist).
export function missingTradingMinutes(bars: readonly { time: number }[]): number {
  let total = 0;
  let budget = 14400;
  for (let i=bars.length-1;i>0 && budget>0;i--) {
    const end = bars[i].time;
    for (let t=bars[i-1].time+60;t<end && budget>0;t+=60) {
      budget--;
      const reopen = historyPauseDeadline(t*1000,0);
      if (reopen == null) total++;
      else t = Math.max(t, reopen/1000-60);
    }
  }
  return total;
}

type Timing = { sourceDelta?: number; queue?: number; transport?: number; browser?: number };
let latest: Timing = {};
let receipt = -1;
let lastSeq = 0;
let skipped = 0;
const samples: Timing[] = [];
export function consumeTiming() {
  const values: Record<string,number> = {};
  for (const k of ['sourceDelta','queue','transport','browser'] as const) {
    const durations = samples.map(s => s[k]).filter((v): v is number => v != null && Number.isFinite(v)).sort((a,b)=>a-b);
    if (!durations.length) continue;
    for (const p of [50,95,99]) values[k+'P'+p] = Math.round(durations[Math.floor((durations.length-1)*p/100)]*10)/10;
  }
  samples.length=0;
  return values;
}
export function resetTiming() {
  samples.length=0; latest = {}; lastSeq = skipped = 0; receipt = -1;
}
export function receiveTiming(msg: Record<string,unknown>, wall = Date.now(), mono = performance.now()) {
  const {received, source, at, seq} = msg;
  if (typeof seq === 'number') {
    if (lastSeq && seq > lastSeq + 1) skipped += seq-lastSeq-1;
    lastSeq = seq;
  }
  receipt = mono;
  latest = {
    sourceDelta: typeof received==='number' && typeof source==='number' ? received-source : undefined,
    queue: typeof received==='number' && typeof at==='number' ? at-received : undefined,
    transport: typeof at==='number' ? wall-at : undefined,
  };
  if (samples.length < 10000) samples.push(latest);
}
export function appliedTiming(now = performance.now()) {
  if (receipt >= 0 && !('browser' in latest)) latest.browser = now-receipt;
}
export function feedHealth(now = performance.now()) {
  return {...latest, skipped, age:receipt >= 0 ? Math.max(0,now-receipt) : undefined};
}
