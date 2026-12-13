const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = process.argv[2] || '/tmp/dash-perf-dist';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const srv = http.createServer((q, s) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, d) => { if (e) { s.writeHead(404); s.end(); } else { s.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); s.end(d); } }); }).listen(0);
(async () => {
  const port = srv.address().port;
  const b = await chromium.launch();
  const sizes = (process.argv[3] || '150,1000,5000,10000').split(',');
  const only = process.argv[4] ? '&only=' + process.argv[4] : '';
  for (const n of sizes) {
    const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
    const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 120)));
    await p.goto(`http://localhost:${port}/mockups/perf/dash-perf.html?n=${n}${only}`); await p.waitForTimeout(3500);
    const r = await p.evaluate(() => window.__perf(8));
    console.log(JSON.stringify(r), errs.length ? 'ERR ' + errs[0] : '');
    await p.close();
  }
  await b.close(); srv.close();
})();
