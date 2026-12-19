"""Build the private AlphaTrade replay index from verified Storage objects only."""
from pathlib import Path
from collections import defaultdict
import hashlib, gzip, json, zoneinfo, datetime as dt

root = Path(__file__).resolve().parents[2]
cache = root/'mentor-check/store26'
mirror = Path.home()/'alphatrade-backups/supabase/storage-mirror/market-candles-private'
lab = root/'mentor-lab-v26'
assets = lab/'public/assets'
assets.mkdir(parents=True, exist_ok=True)
index = lab/'days.json'
prior = json.loads(index.read_text()) if index.exists() else []
ny = zoneinfo.ZoneInfo('America/New_York')
days = []
groups = defaultdict(lambda: defaultdict(list))
hours = []
manifest = json.loads((cache/'manifest.json').read_text())
assert len(manifest) == len(set(r['p'] for r in manifest)) and manifest

def emit(name, rows):
    raw = json.dumps(rows, separators=(',', ':'), allow_nan=False).encode()
    key = name+'-'+hashlib.sha256(raw).hexdigest()[:16]
    (assets/(key+'.gz')).write_bytes(gzip.compress(raw, compresslevel=2, mtime=0))
    return key

for row in sorted(manifest, key=lambda x:x['p']):
    schema, symbol, period, _ = row['p'].split('/')
    path = cache/(row['h']+'.gz')
    b = (path if path.exists() else mirror/row['p']).read_bytes()
    assert hashlib.sha256(b).hexdigest() == row['h']
    obj = json.loads(gzip.decompress(b))
    assert obj['symbol']==symbol and schema==obj['schema'] and obj['version']==1
    assert len(obj['candles']) == row['n'] and obj['start'].startswith(period)
    start,end = [dt.datetime.fromisoformat(obj[k].replace('Z','+00:00')).timestamp() for k in ('start','end')]
    prev = start-1
    hourly = schema=='ohlcv-1h'
    rows = []
    for candle in obj['candles']:
        r = [candle[k] for k in ('time','open','high','low','close','volume')]
        t,o,h,l,c,v = r
        assert prev<t<end and t%(3600 if hourly else 60)==0 and 0<l<=min(o,c)<=max(o,c)<=h and v>=0
        prev=t
        if hourly:
            rows.append(r)
        else:
            local = dt.datetime.fromtimestamp(t,ny)
            date = local.date()+dt.timedelta(days=int(local.hour>=18))
            groups[symbol][str(date)].append(r)
    if rows:
        hours.append(dict(contract=symbol,first=rows[0][0],last=rows[-1][0],id=emit('htf-'+symbol+'-'+period,rows)))

for symbol, sessions in groups.items():
    previous = []
    for date, rows in sorted(sessions.items()):
        start = int(dt.datetime.fromisoformat(date+'T09:30').replace(tzinfo=ny).timestamp())
        regular = [r for r in rows if start<=r[0]<start+390*60]
        key = emit('at-'+symbol+'-'+date,rows)
        days.append(dict(id=key,date=date,market='MNQ' if symbol.startswith('MNQ') else 'NQ',
                         contract=symbol,at=True,volume=True,count=len(regular),first=rows[0][0],
                         last=rows[-1][0],start=(regular or rows)[0][0],prev=previous[-3:]))
        previous.append(key)
    print(symbol,len(sessions),min(sessions),max(sessions),'full',sum(d['count']==390 and d['contract']==symbol for d in days))
print('Hours',len(hours),hours[0]['first'])
legacy = json.loads((root/'mentor-lab-v25/days.json').read_text())
for market in ('MNQ','NQ'):
    print(market,'unique days',len({d['date'] for d in legacy+days if d['market']==market}))
# A partial day can acquire more minutes later. Keep the original data for saved runs.
current = {d['id'] for d in days}
retired = [dict(d,retired=True) for d in prior if d.get('at') and d['id'] not in current]
index.write_text(json.dumps(days+legacy+retired))
(lab/'hours.json').write_text(json.dumps(hours))
