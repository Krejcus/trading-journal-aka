// Použití:  npx tsx scripts/setup-scanner/cli.ts --in svicky.csv --out vyskyty.csv [--tp 2] [--config pravidla.json]
// Vstup: CSV minutových svíček (time, open, high, low, close, volume). Výstup: CSV výskytů podle šablony
// záznamu + souhrn do konzole. Prázdné sloupce „Vzal bych?“, „Proč ne“ a „Absorpce“ vyplníš ručně.
import { readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_CONFIG, parseCsv, scan, summarize, toCsv, type ScannerConfig } from './scanner';

const args = process.argv.slice(2);
const arg = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const input = arg('in');
if (!input) { console.error('Chybí --in <soubor.csv>'); process.exit(1); }
const out = arg('out') ?? 'vyskyty.csv';
let cfg: ScannerConfig = { ...DEFAULT_CONFIG };
const cfgFile = arg('config');
if (cfgFile) cfg = { ...cfg, ...JSON.parse(readFileSync(cfgFile, 'utf8')) };
if (arg('tp')) cfg.tpR = Number(arg('tp'));

const started = Date.now();
const bars = parseCsv(readFileSync(input, 'utf8'));
console.log(`Načteno ${bars.length.toLocaleString('cs-CZ')} minutových svíček.`);
const rows = scan(bars, cfg);
writeFileSync(out, '﻿' + toCsv(rows));
const s = summarize(rows);
console.log(`Výskytů: ${s.n} · win rate ${(s.winRate * 100).toFixed(0)} % · expectancy ${s.expectancyR.toFixed(2)}R · součet ${s.sumR.toFixed(1)}R · nejdelší série ztrát ${s.maxLossStreak} · se značkou nejistoty ${s.flagged}`);
console.log(`Uloženo do ${out} za ${((Date.now() - started) / 1000).toFixed(1)} s.`);
