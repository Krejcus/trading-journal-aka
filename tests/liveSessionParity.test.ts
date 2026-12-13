import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { applyLiveCandle } from '../hooks/useLiveCandleBinding';
import { aggregateWithHtfHistory } from '../services/htfHistory';
import type { MarketCandle } from '../services/marketDataCalculations';
import { RithmicCandleBuilder } from '../services/rithmic/rithmicCandleBuilder';

it('agrees with direct minute OHLCV for four concurrent panels over five US opens', () => {
  const local = process.env.AT_REPLAY_HISTORY;
  const rows: MarketCandle[] = local ? JSON.parse(readFileSync(local,'utf8')).bars :
    Array.from({length:450},(_,i) => ({
      time: Date.UTC(2026,11,7+Math.floor(i/90),14,30+i%90)/1000,
      open:25000+i%10, high:25012, low:24995, close:25000+(i+1)%10, volume:100+i,
    }));
  const timeframes = ['1m','2m','5m','15m'] as const;
  const durations:number[]=[];
  let checks=0;
  let missed=0;
  for(let day=7;day<=11;day++){
    const start=Date.UTC(2026,11,day,14,30)/1000;
    const session=rows.filter(b=>b.time>=start && b.time<start+90*60);
    expect(session.length).toBe(90);
    const builder=new RithmicCandleBuilder();
    const drawn=new Map();
    const panels=timeframes.map(timeframe=>{
      const bars:any[]=[];
      const controller={getBars:()=>bars,updateBar(b:any){
        if(bars.at(-1)?.ts===b.ts) bars.pop();
        bars.push(b);
      }};
      return {timeframe,bars,api:{controller} as any};
    });
    for(const [index,b] of session.entries()){
      const raw=session.slice(0,index+1);
      const n=b.time*1000;
      // Four prints per minute reconstruct the stored OHLCV. Deliver low after close.
      for(const [ms,tradePrice,tradeSize] of [[100,b.open,1],[200,b.high,1],[400,b.close,b.volume-3],[300,b.low,1]]) {
        builder.onTick({symbol:'MNQZ6',exchange:'CME',kind:'trade',isSnapshot:false,tradePrice,tradeSize,
          exchangeAt:n+ms,receivedAt:n+ms+150,gatewayAt:null,bidPrice:null,askPrice:null});
        const live=builder.current('MNQZ6',n+500)!;
        const feed={contractMatchesData:()=>true,subscribe:()=>()=>{},current:()=>live,lastPrice:()=>live.close,carriesVolume:true};
        const before=performance.now();
        for(const panel of panels) {
          if(!panel.bars.length) panel.bars.push({...b,ts:n});
          if(!applyLiveCandle(feed,{api:panel.api,root:'MNQ',timeframe:panel.timeframe,rawCandles:raw},drawn)) missed++;
        }
        durations.push(performance.now()-before);
      }
      for(const panel of panels){
        const minutes=parseInt(panel.timeframe);
        const block=raw.slice(index-index%minutes);
        const expected={ts:block[0].time*1000,open:block[0].open,high:Math.max(...block.map(c=>c.high)),
          low:Math.min(...block.map(c=>c.low)),close:b.close,volume:block.reduce((sum,c)=>sum+c.volume,0)};
        expect(panel.bars.at(-1)).toMatchObject(expected);
        const {time,...rest}=aggregateWithHtfHistory(raw,[],panel.timeframe).at(-1)!;
        expect({...rest,ts:time*1000}).toMatchObject(expected);
        checks++;
      }
    }
  }
  durations.sort((a,b)=>a-b);
  console.log('Replay', {checks,updates:durations.length*4,missed,p50:durations[900],p95:durations[1710],max:durations.at(-1)});
  expect(checks).toBe(1800);
  expect(missed).toBe(0);
});
