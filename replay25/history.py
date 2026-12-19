"""Read local OHLCV only. Keep contracts, gaps, volume provenance and trading dates separate."""
from pathlib import Path
import sqlite3,json,gzip,datetime as dt,zoneinfo,math
from collections import defaultdict
root=Path(__file__).resolve().parents[2]
out=root/'mentor-lab-v25/public/assets'
out.mkdir(parents=True,exist_ok=True)
a=Path.home()/'Documents/trading-journal-aka/.archive/market-data'
p=Path.home()/'Library/Application Support/AlphaTrade/rithmic/charts/LucidTrading.sqlite'
ny=zoneinfo.ZoneInfo("America/New_York")
def write(key,x):
 (out/(key+'.gz')).write_bytes(gzip.compress(json.dumps(x,separators=(',',':'),allow_nan=False).encode(),mtime=0))
days=[]
def collect(contract,rows):
 groups=defaultdict(list)
 last=0
 for row in rows:
  t,o,h,l,c,v=row
  assert t>last and t%60==0 and 0<l<=min(o,c)<=max(o,c)<=h and (v is None or v>=0),row
  last=t
  z=dt.datetime.fromtimestamp(t,ny)
  day=z.date()+dt.timedelta(days=int(z.hour>=18))
  groups[str(day)].append(row)
 valid=[]
 for d,b in sorted(groups.items()):
  start=int(dt.datetime.fromisoformat(d+'T09:30').replace(tzinfo=ny).timestamp())
  regular=[r for r in b if start<=r[0]<start+390*60]
  if not regular: continue
  source=contract if contract!='NQ' else ('FX Replay' if d<='2026-10-15' else 'NQZ6')
  key=contract+'-'+d
  days.append(dict(id=key,date=d,contract=source,market=contract[:3] if contract.startswith('MNQ') else 'NQ',start=regular[0][0],first=b[0][0],last=b[-1][0],volume=all(r[-1] is not None for r in b),count=len(regular),prev=valid[-3:]))
  write(key,b)
  valid.append(key)
 print(contract,len(valid),valid[:1],valid[-1:])
with sqlite3.connect(p.as_uri()+'?mode=ro&immutable=1',uri=True) as db:
 for sym in ['MNQH7','MNQZ6']:
  collect(sym, db.execute('select time,open,high,low,close,volume from bars where symbol=? order by time',(sym,)))
collect('NQ',json.loads((a/'extended/chart.json').read_text())['history']['NQ-replay'])
print('Full RTH',sum(d['count']==390 for d in days))
(root/'mentor-lab-v25/days.json').write_text(json.dumps(days))
