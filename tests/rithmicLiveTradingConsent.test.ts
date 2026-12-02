import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { liveConsentPhrase, liveTradingConsentProblem, type LiveTradingConsent } from '../services/rithmic/liveTradingConsent';

const NOW = 1_800_000_000_000;
const consent = (patch: Partial<LiveTradingConsent> = {}): LiveTradingConsent => ({
  version: 1, system: 'LucidTrading', user: 'U1', account: 'ACC-1', grantedAt: NOW - 3_600_000, expiresAt: NOW + 3_600_000,
  maxQuantity: 1, requireStop: true, phrase: liveConsentPhrase('ACC-1'), ...patch,
});
const ctx = (patch = {}) => ({ system: 'LucidTrading', user: 'U1', accounts: ['ACC-1'], now: NOW, ...patch });

describe('souhlas s obchodováním na skutečném účtu', () => {
  it('only v2 accepts broker RMS or a larger explicit personal cap', () => {
    expect(liveTradingConsentProblem(consent({ version: 2, maxQuantity: 'rms' }), ctx())).toBeNull();
    expect(liveTradingConsentProblem(consent({ version: 2, maxQuantity: 8 }), ctx())).toBeNull();
    expect(liveTradingConsentProblem(consent({ maxQuantity: 'rms' }), ctx())).toMatch(/strop/);
    expect(liveTradingConsentProblem(consent({ maxQuantity: 8 }), ctx())).toMatch(/strop/);
  });
  it('platí jen pro přesný systém, uživatele a jediný účet, po omezenou dobu', () => {
    expect(liveTradingConsentProblem(consent(), ctx())).toBeNull();
    expect(liveTradingConsentProblem(null, ctx())).toMatch(/chybí/);
    expect(liveTradingConsentProblem('ano', ctx())).toMatch(/chybí/);
    expect(liveTradingConsentProblem(consent({ version: 4 as never }), ctx())).toMatch(/verzi/);
    expect(liveTradingConsentProblem(consent(), ctx({ system: 'Apex' }))).toMatch(/systém/);
    expect(liveTradingConsentProblem(consent(), ctx({ user: 'U2' }))).toMatch(/uživatele/);
    expect(liveTradingConsentProblem(consent(), ctx({ accounts: ['ACC-2'] }))).toMatch(/jiný účet/);
    expect(liveTradingConsentProblem(consent(), ctx({ accounts: ['ACC-1', 'ACC-2'] }))).toMatch(/2 účtů/);
    expect(liveTradingConsentProblem(consent(), ctx({ accounts: [] }))).toMatch(/0 účtů/);
    expect(liveTradingConsentProblem(consent(), ctx({ now: NOW + 3_600_000 }))).toMatch(/vypršel/);
    expect(liveTradingConsentProblem(consent({ expiresAt: NOW + 30 * 3_600_000 }), ctx())).toMatch(/nejvýš 24 hodin/);
    expect(liveTradingConsentProblem(consent({ grantedAt: NOW + 600_000, expiresAt: NOW + 3_600_000 }), ctx())).toMatch(/budoucnosti/);
    expect(liveTradingConsentProblem(consent({ phrase: 'ano' }), ctx())).toMatch(/větu/);
    expect(liveTradingConsentProblem(consent({ maxQuantity: 3 }), ctx())).toMatch(/strop/);
    expect(liveTradingConsentProblem(consent({ maxQuantity: 0 }), ctx())).toMatch(/strop/);
    expect(liveTradingConsentProblem(consent({ requireStop: undefined as never }), ctx())).toMatch(/SL/);
    // Rithmic Test souhlas nepotřebuje a souhlas na něj nejde vztáhnout
    expect(liveTradingConsentProblem(consent({ system: 'Rithmic Test' }), ctx({ system: 'Rithmic Test' }))).toMatch(/Rithmic Test/);
  });

  it('verze 3 (kopírka): víc účtů jednoho přihlášení, věta se všemi, každý účet jen ze seznamu', () => {
    const v3 = (patch: Partial<LiveTradingConsent> = {}) => consent({ version: 3, maxQuantity: 'rms', accounts: ['ACC-1', 'ACC-2'], phrase: liveConsentPhrase(['ACC-1', 'ACC-2']), ...patch });
    const two = ctx({ accounts: ['ACC-1', 'ACC-2', 'ACC-3'] });
    expect(liveTradingConsentProblem(v3(), two)).toBeNull();
    expect(liveTradingConsentProblem(v3(), { ...two, account: 'ACC-2' })).toBeNull();
    expect(liveTradingConsentProblem(v3(), { ...two, account: 'ACC-3' })).toMatch(/neplatí pro účet ACC-3/);
    expect(liveTradingConsentProblem(v3({ phrase: liveConsentPhrase('ACC-1') }), two)).toMatch(/všemi účty/);
    expect(liveTradingConsentProblem(v3(), ctx({ accounts: ['ACC-1'] }))).toMatch(/nevidí účet ACC-2/);
    expect(liveTradingConsentProblem(v3({ accounts: ['ACC-1', 'ACC-1'] }), two)).toMatch(/seznam/);
    expect(liveTradingConsentProblem(v3({ account: 'ACC-9' }), two)).toMatch(/účet grafu/);
    // verze 1/2 zůstávají pro jediný účet a na followera neplatí
    expect(liveTradingConsentProblem(consent(), { ...ctx(), account: 'ACC-2' })).toMatch(/neplatí pro účet ACC-2/);
  });

  it('server: výchozí stav je vypnuto, souhlas se ověřuje před přihlášením, po něm a před každým vstupem', () => {
    const server = readFileSync('scripts/rithmic/devTradeServer.ts', 'utf8');
    // Režim se souhlasem (lucid.sh obchod) dál existuje vedle stále připraveného obchodu (--always-trading, fáze 2 v3.1):
    // ten nemá souhlas, ale konfiguraci a nouzové zastavení (tests/rithmicAlwaysTrading.test.ts).
    expect(server).toMatch(/const LIVE_TRADING = process\.argv\.includes\('--live-trading'\) \|\| CLOSE_ONLY \|\| ALWAYS;/);
    // režim jen pro zavírání: bez souhlasu, ale služba v něm odmítá každý vstup
    expect(server).toMatch(/if \(CLOSE_ONLY\) return 'služba běží jen pro zavírání a správu ochrany \(--close-only\)';/);
    // kontroly příkazů na skutečném trhu chtějí čerstvou cenu ze živého spojení
    expect(server).toMatch(/serverPrice: \(symbol, use\) => \(symbol === CONTRACT \? freshPrice\(Date\.now\(\), use\) : null\),/);
    expect(server).toContain("if (!feedOpen) return null;\n    return candles.marketPrice(CONTRACT, now, PRICE_MAX_AGE_MS[use], use === 'in-flight' ? undefined : PRICE_MAX_LAG_MS);");
    // Stáří ceny podle účelu (oponentura 2. 12., N4): vstup nejpřísněji, uprostřed ochrany nejvolněji a bez pojistky zpoždění.
    expect(server).toContain("const PRICE_MAX_LAG_MS = 5_000;");
    expect(server).toContain("const PRICE_MAX_AGE_MS: Record<ServerPriceUse, number> = { entry: 5_000, protect: 30_000, 'protect-start': 15_000, 'in-flight': 120_000 };");
    expect(server).toMatch(/subscribeMarketData\(CONTRACT, 'CME', 1\)/);
    expect(server).not.toMatch(/subscribeMarketData\(CONTRACT, 'CME'\)/);
    expect(server).toMatch(/if \(LIVE_TRADING && READ_ONLY\) throw new Error\(/);
    expect(server).toMatch(/if \(SYSTEM !== 'Rithmic Test' && !READ_ONLY && !LIVE_TRADING\) throw new Error\(/);
    expect(server).toMatch(/allowedSystems: LIVE_TRADING \? \[SYSTEM\] : \['Rithmic Test'\],/);
    // před přihlášením, po něm, před každým vstupem (účet grafu i followeři) a pro brány zapnutí kopírky
    expect(server.match(/liveTradingConsentProblem\(/g)).toHaveLength(4);
    // spuštění jen z terminálu, s opsáním věty po přihlášení; soubor sám nestačí
    expect(server).toMatch(/if \(!process\.stdin\.isTTY \|\| !process\.stdout\.isTTY\) throw new Error\('--live-trading jde spustit jen z interaktivního terminálu/);
    expect(server).toMatch(/if \(typed !== phrase\) \{ broker\.stop\(\); throw new Error\(/);
    expect(server).toMatch(/startConsent = early as LiveTradingConsent;/);
    expect(server).toMatch(/if \(problem\) \{ broker\.stop\(\); throw new Error\(`\$\{CLOSE_ONLY \? 'Režim jen pro zavírání nejde spustit' : 'Obchodování na skutečném účtu není povolené'\}/);
    // souhlas vydává jen člověk v terminálu
    const grant = readFileSync('scripts/rithmic/grantLiveTrading.ts', 'utf8');
    expect(grant).toMatch(/if \(!process\.stdin\.isTTY \|\| !process\.stdout\.isTTY\) \{/);
    expect(grant).toMatch(/if \(answer\.trim\(\) !== phrase\) \{/);
  });
});
