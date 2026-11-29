import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const server = readFileSync('scripts/rithmic/devTradeServer.ts', 'utf8');

describe('stále připravený obchod (--always-trading) — zapojení ve službě', () => {
  it('bez TTY, souhlasu a věty; nekombinuje se s režimy souhlasu ani s Touch ID', () => {
    expect(server).toContain('const LIVE_TRADING = process.argv.includes(\'--live-trading\') || CLOSE_ONLY || ALWAYS;');
    expect(server).toContain('if (LIVE_TRADING && !ALWAYS) {'); // TTY a souhlas jen ve starém režimu
    expect(server).toContain("throw new Error('--always-trading se nekombinuje s --live-trading ani --close-only')");
    expect(server).toMatch(/resumeWithTouch && \(!LIVE_TRADING \|\| CLOSE_ONLY \|\| ALWAYS/);
  });
  it('strop, SL a funkce z konfigurace instalátoru (ne z argv), neověřené funkce výchozí vypnuté', () => {
    expect(server).toContain("const tradingConfig: TradingConfigResult | null = ALWAYS ? readTradingConfigNow() : null;");
    expect(server).toContain('const manualCap = ALWAYS ? alwaysCap :');
    expect(server).toContain("(IS_TEST_SYSTEM || (LIVE_TRADING && !CLOSE_ONLY && !ALWAYS) ? { pendingAdd: true");
    expect(server).toContain('(ALWAYS ? { pendingAdd: features.pendingAdd, multiPairSwap: features.multiPairSwap, entrySplit: features.entrySplit');
    expect(server).toContain("(LIVE_TRADING && !CLOSE_ONLY && !ALWAYS && process.argv.includes('--multi-entry'))");
  });
  it('kontrola vstupu = zastavení ∪ konfigurace ∪ účet; generace zastavení; problém služby jen zastaví vstupy (nekončí)', () => {
    expect(server).toContain('problem: () => { const halt = haltNow(); return tradingProblem({ config: tradingConfig!, halt: halt.halted ? halt.reason : null, accounts: accountNames() }) ?? codeProblem; },');
    // E: jen nainstalovaná verze (git HEAD + čistý strom), zjištěno jednou při startu
    expect(server).toContain("return installedCodeProblem({ head: git(['rev-parse', 'HEAD'])?.trim() ?? null, dirty: git(['status', '--porcelain', '--untracked-files=no']), installedCommit: tradingConfig.config.installedCommit });");
    expect(server).toContain('epoch: () => haltNow().generation,');
    const block = server.slice(server.indexOf('  if (ALWAYS) {\n    // Stále připravený obchod: žádná věta ani souhlas.'), server.indexOf('  } else if (LIVE_TRADING) {'));
    expect(block).not.toContain('throw new Error');
    expect(block).not.toContain('broker.stop()');
  });
  it('nouzové zastavení: zapnout odkudkoli, vypnout jen na Macu; neomezuje ho brzda počtu příkazů; stav v hello', () => {
    const op = server.slice(server.indexOf("if (rawCommand.op === 'trading-halt') {"), server.indexOf('const denied = scopeProblem(access.scope, rawCommand.op);'));
    expect(op).toContain("if (!on && !access.local) throw new Error('obchod jde znovu povolit jen na Macu, kde služba běží');");
    expect(op.indexOf('writeTradingHalt(')).toBeGreaterThan(0);
    expect(server.indexOf("if (rawCommand.op === 'trading-halt') {")).toBeLessThan(server.indexOf('const denied = scopeProblem(access.scope, rawCommand.op);'));
    expect(server).toContain("message.command.op !== 'flatten' && message.command.op !== ('trading-halt' as string)");
    expect(server).toContain('...(ALWAYS ? { alwaysTrading: true, tradingHalt: haltNow() } : {})');
  });
});

describe('kdo smí poslat příkaz (fáze 2 v3.1, D)', () => {
  const qaLive = readFileSync('tests/qa/rithmic-live.tsx', 'utf8');
  const qaScreen = readFileSync('tests/qa/rithmic-screen.tsx', 'utf8');
  const qaStart = readFileSync('tests/qa/start-rithmic.mjs', 'utf8');
  const pair = readFileSync('scripts/rithmic/pairDevice.ts', 'utf8');
  it('QA stránky jen na Rithmic Test (3321) a jen z Macu; jiný systém = odpojit, nic neposlat', () => {
    for (const page of [qaLive, qaScreen]) {
      expect(page).toContain('const SERVER = LOCAL ? `ws://127.0.0.1:3321/?token=${encodeURIComponent(TOKEN)}` : \'\';');
      expect(page).not.toMatch(/ws:\/\/[^`'"]*:3311/); // žádné spojení na skutečný účet (zmínka v komentáři nevadí)
    }
    expect(qaLive).toContain("if ((message as Hello).system !== 'Rithmic Test') { socket.close();");
    expect(qaScreen).toContain("if (!SERVER || (trading.system && trading.system !== 'Rithmic Test')) {");
    expect(qaStart).not.toContain('3311');
  });
  it('skutečný systém: zapisovat smí jen appka (produkce, :3000); ostatní původy jen čtou; Rithmic Test má vlastní klíč', () => {
    expect(server).toContain("const TRADE_ORIGINS = new Set(['http://localhost:3000', 'http://127.0.0.1:3000', 'https://alphatrade-mentor-15.vercel.app']);");
    expect(server).toContain("const scope: DeviceScope = IS_TEST_SYSTEM || TRADE_ORIGINS.has(origin) ? 'full' : 'read';");
    expect(server).toContain("const tokenPath = join(results, IS_TEST_SYSTEM ? 'dev-token-rithmic-test' : 'dev-token');");
    for (const script of ['nightSuite', 'measureReduce', 'measureProtectPair']) {
      expect(readFileSync(`scripts/rithmic/${script}.ts`, 'utf8')).toContain("'results', 'dev-token-rithmic-test')");
    }
  });
  it('párování: výchozí Rithmic Test a jen čtení; plný rozsah na skutečném účtu jen z terminálu', () => {
    expect(pair).toContain("const PORT = arg('port') ?? '3321';");
    expect(pair).toContain("const scope = arg('scope') ?? 'read';");
    expect(pair).toContain("if (pairing && !TEST && scope === 'full' && (!process.stdin.isTTY || !process.stdout.isTTY))");
  });
});
