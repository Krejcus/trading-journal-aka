// Display data only. SQLite and disk I/O run outside the process event loop.
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

mkdirSync(dirname(workerData.file), { recursive:true, mode:0o700 });
const db = new DatabaseSync(workerData.file);
chmodSync(workerData.file, 0o600);
db.exec(`PRAGMA journal_mode=WAL;
 PRAGMA synchronous=NORMAL;
 CREATE TABLE IF NOT EXISTS bars(symbol TEXT, time INTEGER, open REAL, high REAL, low REAL, close REAL, volume INTEGER, PRIMARY KEY(symbol,time)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS tape(id INTEGER PRIMARY KEY, symbol TEXT, source REAL, gateway REAL, received REAL, price REAL, size INTEGER, side TEXT, aggressor TEXT);
 CREATE INDEX IF NOT EXISTS tape_received ON tape(received);`);
const putBar = db.prepare('INSERT OR REPLACE INTO bars VALUES (?,?,?,?,?,?,?)');
const putTick = db.prepare('INSERT INTO tape(symbol,source,gateway,received,price,size,side,aggressor) VALUES (?,?,?,?,?,?,?,?)');
const read = db.prepare('SELECT time,open,high,low,close,volume FROM bars WHERE symbol=? AND time<=? ORDER BY time DESC LIMIT 30000');
let maintenance = 0;
parentPort.on('message', ({symbol, bars, ticks, before}) => {
  if (before != null) {
    parentPort.postMessage({symbol,before,rows:read.all(symbol,before).reverse()});
    return;
  }
  db.exec('BEGIN');
  try {
    if (bars) for (const b of bars) putBar.run(symbol,b.time,b.open,b.high,b.low,b.close,b.volume);
    if (ticks) for (const row of ticks) putTick.run(...row);
    if (Date.now() > maintenance) {
      db.prepare('DELETE FROM tape WHERE received < ?').run(Date.now()-7*86400000);
      maintenance = Date.now()+3600000;
    }
    db.exec('COMMIT');
    parentPort.postMessage({saved: ticks?.length ?? 0});
  } catch (e) { db.exec('ROLLBACK'); throw e; }
});
