import { withLiveRelayPhase } from '../lib/liveCommandErrors';
import { isLiveCommandNotSent, liveCommandNotSentText } from '../lib/liveCommandErrors';
import { isLiveDisplayOnlyLine } from '../lib/liveWorkingOrderLines';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { LIVE_ATTACH_SEND_ACTION, LIVE_POSITION_OWNER, liveBreakEven, liveLineMoveBlockReason, livePositionChartLines } from '../lib/liveChartOrderLines';
import { LIVE_DISPLAY_PNL_MAX_AGE_MS, liveDisplayOpenPnl, liveShownOpenPnl, type LiveChartPositionSummary } from '../lib/liveChartPosition';

/** Chyba ve tvaru odmítnutí serveru (stav, kód) — sdílený kód ji pozná podle polí, ne podle třídy. */
class RelayRequestError extends Error {
  constructor(message: string, public readonly status: number, public readonly retryAfterMs: number | null = null, public readonly code: string | null = null, public readonly precheck = false) {
    super(message);
    this.name = 'TradovateRequestError';
  }
}

const summary = (patch: Partial<LiveChartPositionSummary> = {}): LiveChartPositionSummary => ({
  kind: 'position', side: 'short', quantity: 4, entry: 28975.5, entryType: null, openPnl: 12, mark: 28960,
  stop: 28984.25, target: 28958, protection: 'SL 4/4 · TP 4/4', accounts: 4, scopeLabel: null,
  leader: { accountId: 1, quantity: 1, entry: 28975.5 }, rows: [], ...patch,
});
const controls = { manageable: true, entryAvg: 28975.5, pointValue: 2 };

describe('živé P&L na lince vstupu (jen zobrazení)', () => {
  const NOW = 1_000_000;
  const row = (patch = {}) => ({ quantity: 2, entry: 100, fees: 3, ...patch });
  const open = (rows: unknown[], side: 'long' | 'short' = 'long') => summary({ side, rows: rows as never });
  const quote = (patch = {}) => ({ source: 'IBKR:MNQZ2026', price: 110, at: NOW - 100, stale: false, ...patch });
  it('počítá z ceny IBKR téhož kontraktu bez poplatků (celé ticky), long i short, více účtů', () => {
    expect(liveDisplayOpenPnl(open([row()]), 'MNQZ6', quote(), 2, NOW)).toBe(40);
    expect(liveDisplayOpenPnl(open([row()], 'short'), 'MNQZ6', quote(), 2, NOW)).toBe(-40);
    expect(liveDisplayOpenPnl(open([row(), row({ quantity: 1, entry: 105, fees: 1 })]), 'MNQZ6', quote(), 2, NOW)).toBe(50);
    expect(liveDisplayOpenPnl(open([row({ quantity: 1 })]), 'MNQZ6', quote({ price: 100.25 }), 2, NOW)).toBe(0.5);
  });
  it('klidný trh bez obchodů číslo nepřepíná na brokera; výměna zdroje nedělá skok o poplatky', () => {
    expect(liveDisplayOpenPnl(open([row()]), 'MNQZ6', quote({ at: NOW - 30_000 }), 2, NOW)).toBe(40);
    const rows = [{ openPnl: 37, fees: 3 }, { openPnl: 7, fees: 1 }] as never;
    expect(liveShownOpenPnl({ openPnl: 44, rows }, null)).toBe(48);
    expect(liveShownOpenPnl({ openPnl: 44, rows }, 50)).toBe(50);
    // Neznámé poplatky: číslo brokera tak, jak je, nic se nedopočítává.
    expect(liveShownOpenPnl({ openPnl: 44, rows: [{ openPnl: 44, fees: null }] as never }, null)).toBe(44);
    expect(liveShownOpenPnl({ openPnl: null, rows }, null)).toBeNull();
  });
  it('bez důvěryhodné ceny null = číslo brokera', () => {
    const position = open([row()]);
    expect(liveDisplayOpenPnl(position, 'MNQH7', quote(), 2, NOW)).toBeNull();
    expect(liveDisplayOpenPnl(position, 'MNQZ6', quote({ source: 'TV:MNQ1!' }), 2, NOW)).toBeNull();
    expect(liveDisplayOpenPnl(position, 'MNQZ6', quote({ stale: true }), 2, NOW)).toBeNull();
    expect(liveDisplayOpenPnl(position, 'MNQZ6', quote({ price: null }), 2, NOW)).toBeNull();
    expect(liveDisplayOpenPnl(position, 'MNQZ6', quote({ at: NOW - LIVE_DISPLAY_PNL_MAX_AGE_MS - 1 }), 2, NOW)).toBeNull();
    expect(liveDisplayOpenPnl(position, 'MNQZ6', quote({ at: NOW - LIVE_DISPLAY_PNL_MAX_AGE_MS }), 2, NOW)).toBe(40);
    expect(liveDisplayOpenPnl(open([row({ entry: null })]), 'MNQZ6', quote(), 2, NOW)).toBeNull();
    expect(liveDisplayOpenPnl(summary({ kind: 'pending', rows: [row()] as never }), 'MNQZ6', quote(), 2, NOW)).toBeNull();
  });
  it('štítek a barva berou živé číslo, bez něj číslo brokera; rozhodovací pole se nemění', () => {
    const [live] = livePositionChartLines(summary({ openPnl: 12 }), { ...controls, displayOpenPnl: -30 });
    expect(live.label).toContain('−$30');
    expect(live.color).not.toBe('#059669');
    const [broker] = livePositionChartLines(summary({ openPnl: 12 }), { ...controls, displayOpenPnl: null });
    expect(broker.label).toContain('12');
    expect(broker.color).toBe('#059669');
  });
  it('nepoužije se pro risk: štítek je jediné místo mimo panel', () => {
    for (const path of ['lib/liveChartOrderLines.ts', 'lib/liveHotkeys.ts', 'lib/liveManagePrices.ts']) {
      const source = readFileSync(path, 'utf8');
      expect(source.match(/displayOpenPnl/g)?.length ?? 0).toBeLessThanOrEqual(path === 'lib/liveChartOrderLines.ts' ? 3 : 0);
    }
  });
});

describe('LIVE → Graf: živá pozice ve štítcích jako návrh', () => {
  it('uses a muted waiting entry without open P&L until the broker reports a position', () => {
    const [pending] = livePositionChartLines(summary({kind:'pending', entryType:'Limit', openPnl:null}), controls);
    expect(pending.label).toContain('čeká na vyplnění');
    expect(pending.ownerType).toBe('order');
    const [active] = livePositionChartLines(summary(), controls);
    expect(active.ownerType).toBe('position');
    expect(active.label).not.toContain('čeká');
    expect(active.color).not.toBe(pending.color);
  });
  it('pozice: vstup se štítkem a BE, SL/TP táhnutelné jen u spravovatelného obchodu', () => {
    const lines = livePositionChartLines(summary(), controls);
    expect(lines.map(line => line.kind)).toEqual(['entry', 'stopLoss', 'takeProfit']);
    expect(lines.every(line => line.ownerId === LIVE_POSITION_OWNER)).toBe(true);
    const [entry, stop, target] = lines;
    expect(entry).toMatchObject({ draggable: false, cancellable: false, label: expect.stringMatching(/^SHORT 4  28975\.50 · \+\$12\.00/) });
    expect(entry.actions).toEqual([expect.objectContaining({ id: 'break-even', disabled: false })]);
    expect(stop).toMatchObject({ draggable: true, dragDeadZonePx: 4, price: 28984.25, label: expect.stringMatching(/^SL \d+  −\$70\.00 · 8\.75 b/) });
    expect(target).toMatchObject({ draggable: true, price: 28958 });
    // Nespravovatelný obchod (např. pohled followera): jen zobrazení.
    const readOnly = livePositionChartLines(summary(), { ...controls, manageable: false });
    expect(readOnly.some(line => line.draggable || line.cancellable || line.actions)).toBe(false);
  });

  it('čekající vstup: × = zrušit (jedním klikem), závorky jen zobrazení', () => {
    const lines = livePositionChartLines(summary({ kind: 'pending', entryType: 'Limit', openPnl: null, mark: null }), controls);
    expect(lines[0]).toMatchObject({ kind: 'entry', cancellable: true, label: expect.stringMatching(/^SELL 4 LIMIT  28975\.50/) });
    expect(lines[0].confirmCancel).toBeUndefined();
    expect(lines[0].actions).toBeUndefined();
    expect(lines.slice(1).every(line => !line.draggable && /čeká na vstup/.test(line.label))).toBe(true);
  });

  it('odeslaný posun: skutečná čára zůstává na ceně brokera, netáhne se a říká „mění se“ (novou cenu kreslí záměr desku)', () => {
    const live = livePositionChartLines(summary(), controls)[1];
    const stop = livePositionChartLines(summary(), { ...controls, pending: { stopLoss: 28980 } })[1];
    expect(stop).toMatchObject({ price: live.price, draggable: false, color: live.color, label: expect.stringMatching(/mění se/) });
    expect(stop.price).not.toBe(28980);
  });

  it('checklist ★: neověřená pozice — čáry tlumené se štítkem; riziko snižující ovládání zůstává (× zavřít, tažení SL jen utažením, BE), TP/odebrání nohy ne', () => {
    const verified = livePositionChartLines(summary(), { ...controls, canClose: true, bareLegs: true });
    const lines = livePositionChartLines(summary({ unverified: true }), { ...controls, canClose: true, bareLegs: true });
    expect(lines.map(line => line.id)).toEqual(verified.map(line => line.id));
    for (const line of lines) {
      expect(line.color).toBe('#64748b');
      expect(line.label).toMatch(/neověřeno/);
      expect(isLiveDisplayOnlyLine(line as never)).toBe(false);
    }
    const byKind = (kind: string) => lines.find(line => line.kind === kind)!;
    expect(byKind('entry')).toMatchObject({ cancellable: true, cancelAction: 'close-position', draggable: false });
    expect(byKind('stopLoss')).toMatchObject({ draggable: verified.find(line => line.kind === 'stopLoss')!.draggable, cancellable: false });
    expect(byKind('takeProfit')).toMatchObject({ draggable: false, cancellable: false });
    // BE je utažení SL → aktivní i neověřeně.
    expect(byKind('entry').actions?.find(action => action.id === 'break-even')?.disabled).toBe(false);
    // Tažení SL: utažení projde, rozšíření a TP ne (short: SL nad vstupem).
    expect(liveLineMoveBlockReason(summary({ unverified: true }), 'stopLoss', 28_980)).toBeNull();
    expect(liveLineMoveBlockReason(summary({ unverified: true }), 'stopLoss', 28_990)).toMatch(/rozšířit SL/);
    expect(liveLineMoveBlockReason(summary({ unverified: true }), 'takeProfit', 28_950)).toMatch(/posunout TP/);
  });

  it('holá pozice: štítky jen chybějících nohou, odeslání až s oběma', () => {
    const bare = summary({ stop: null, target: null });
    const entry = (chips: { missing: ('stopLoss' | 'takeProfit')[]; canSend: boolean }) => livePositionChartLines(bare, { ...controls, manageable: false, attachChips: chips }).find(line => line.kind === 'entry')!;
    expect(entry({ missing: ['stopLoss', 'takeProfit'], canSend: false }).addableBrackets).toEqual(['stopLoss', 'takeProfit']);
    expect(entry({ missing: ['takeProfit'], canSend: false }).addableBrackets).toEqual(['takeProfit']);
    const ready = entry({ missing: [], canSend: true });
    expect(ready.addableBrackets).toBeUndefined();
    expect(ready.actions?.map(action => action.id)).toEqual([LIVE_ATTACH_SEND_ACTION]);
    // Čekající vstup štítky nikdy nemá.
    expect(livePositionChartLines(summary({ kind: 'pending', stop: null, target: null }), { ...controls, attachChips: { missing: ['stopLoss'], canSend: false } })
      .find(line => line.kind === 'entry')?.addableBrackets).toBeUndefined();
  });

  it('s capability: TP blíž jen s odstupem od trhu a ne přes SL (short)', () => {
    const on = { pendingLegs: true };
    expect(liveLineMoveBlockReason(summary(), 'takeProfit', 28_958.25, on)).toMatch(/ticků od trhu/);
    expect(liveLineMoveBlockReason(summary(), 'takeProfit', 28_959, on)).toMatch(/ticků od trhu/);
    expect(liveLineMoveBlockReason(summary({ target: 28_940, mark: 28_960 }), 'takeProfit', 28_950, on)).toBeNull();
    expect(liveLineMoveBlockReason(summary({ target: 28_940, mark: null }), 'takeProfit', 28_950, on)).toMatch(/není známá/);
    expect(liveLineMoveBlockReason(summary({ target: 28_940, mark: 29_000, stop: 28_985 }), 'takeProfit', 28_990, on)).toMatch(/pod SL/);
  });

  it('nevyplněný vstup: bez capability nejde, s ní platí strana vůči vstupu; Stop vstup má rezervu TP', () => {
    const pending = (patch = {}) => summary({ kind: 'pending', side: 'long', entry: 100, stop: 90, target: 120, mark: null, entryType: 'limit', ...patch });
    expect(liveLineMoveBlockReason(pending(), 'stopLoss', 95)).toMatch(/až u vyplněné/);
    const on = { pendingLegs: true };
    expect(liveLineMoveBlockReason(pending(), 'stopLoss', 95, on)).toBeNull();
    expect(liveLineMoveBlockReason(pending(), 'stopLoss', 99.5, on)).toMatch(/pod vstupem/);
    expect(liveLineMoveBlockReason(pending(), 'takeProfit', 101, on)).toBeNull();
    expect(liveLineMoveBlockReason(pending(), 'takeProfit', 100.5, on)).toMatch(/nad vstupem/);
    expect(liveLineMoveBlockReason(pending({ entryType: 'stop' }), 'takeProfit', 101, on)).toMatch(/8 ticků/);
    const lines = livePositionChartLines(pending(), { ...controls, pendingLegs: true });
    expect(lines.find(line => line.kind === 'stopLoss')?.draggable).toBe(true);
    expect(livePositionChartLines(pending(), controls).find(line => line.kind === 'stopLoss')?.draggable).toBe(false);
  });

  it('předkontrola posunu: TP jen dál, SL nepřes TP, utažení s odstupem od trhu (short)', () => {
    expect(liveLineMoveBlockReason(summary(), 'takeProfit', 28950)).toBeNull();
    expect(liveLineMoveBlockReason(summary(), 'takeProfit', 28965)).toMatch(/dál od trhu/);
    expect(liveLineMoveBlockReason(summary(), 'stopLoss', 28990)).toBeNull();
    expect(liveLineMoveBlockReason(summary(), 'stopLoss', 28955)).toMatch(/nad TP/);
    expect(liveLineMoveBlockReason(summary(), 'stopLoss', 28961)).toBeNull(); // tick před trhem (12. 12.: pojistka 8 ticků odstupu pryč)
    expect(liveLineMoveBlockReason(summary({ mark: 28965, target: 28900 }), 'stopLoss', 28960)).toBeNull(); // 20 ticků za trhem = zavřít
    expect(liveLineMoveBlockReason(summary({ mark: 28965.25, target: 28900 }), 'stopLoss', 28960)).toMatch(/za trhem/);
    expect(liveLineMoveBlockReason(summary(), 'stopLoss', 28970)).toBeNull();
    expect(liveLineMoveBlockReason(summary({ mark: null }), 'stopLoss', 28980)).toMatch(/není známá/);
    expect(liveLineMoveBlockReason(summary({ kind: 'pending' }), 'stopLoss', 28990)).toMatch(/vyplněné/);
  });

  it('BE+2: vstup + 2 ticky do zisku; u trhu i těsně za ním projde (zavře se), dál a bez ceny ne; už na BE', () => {
    expect(liveBreakEven(summary(), 28975.5)).toEqual({ price: 28975, blocked: null });
    expect(liveBreakEven(summary({ mark: 28974 }), 28975.5).blocked).toBeNull();
    expect(liveBreakEven(summary({ mark: 28977 }), 28975.5).blocked).toBeNull(); // 8 ticků za trhem → zavřít
    expect(liveBreakEven(summary({ mark: 28977.25 }), 28975.5).blocked).toMatch(/za trhem/);
    expect(liveBreakEven(summary({ mark: null }), 28975.5).blocked).toMatch(/není známá/);
    expect(liveBreakEven(summary({ stop: 28975 }), 28975.5).blocked).toMatch(/už je na BE\+2/);
    expect(liveBreakEven(summary({ stop: 28970 }), 28975.5).blocked).toMatch(/v zisku za BE\+2/);
    expect(liveBreakEven(summary(), null).blocked).toMatch(/není známý/);
    // Tažení SL (ne BE) smí za trh až 20 ticků (15. 12.); BE zůstává na 8.
    expect(liveLineMoveBlockReason(summary({ mark: 28980 }), 'stopLoss', 28975)).toBeNull();
    expect(liveLineMoveBlockReason(summary({ mark: 28980 }), 'stopLoss', 28974.75)).toMatch(/20 ticků za trhem/);
  });

  it('graf: × a BE jdou přes pojistku čáry (backtest dál přes dvoukrok); cenové čáry se nekreslí dvakrát', () => {
    const overlay = readFileSync('components/BacktestOrderLinesOverlay.tsx', 'utf8');
    expect(overlay).toMatch(/confirmed\(line, cancelConfirmKey\(line\), line\.confirmCancel\)/);
    // Backtest: dvoukrok a neaktivní značka v čisté `orderLineConfirmStep`; živé čáry hlídá tests/liveOneClick.test.ts.
    expect(overlay).toMatch(/sameCancelLine\(live\.key, key\)\s*\? live\.stale === true \|\| live\.key !== key\s*: live\.stale === true && \(live\.key === key \|\| sameLiveCancelOwner\(live\.key, key\)\)/);
    expect(overlay).toMatch(/const next = orderLineConfirmSync\(current, lines\);/);
    // Klíč potvrzení nese akci a cenu: potvrzené „zrušit příkaz“ nikdy nezavře pozici (ani jiný obchod).
    expect(overlay).toMatch(/cancelConfirmKey = \(line: BacktestChartOrderLine\) => `\$\{line\.id\}:cancel:\$\{line\.cancelAction \?\? line\.ownerType\}:\$\{line\.price\}`/);
    // Dvojklik se nepočítá: 2. klik ≥ 350 ms od PŘEDCHOZÍHO kliku (sdílený `liveManageConfirmStep`).
    expect(overlay).toMatch(/const step = liveManageConfirmStep\(live\?\.stale \? null : live, key, now\);/);
    const workspace = readFileSync('components/AlphaTradeChartWorkspace.tsx', 'utf8');
    expect(workspace).toMatch(/target\.root !== liveOrderEntry\?\.executionInstrument/);
    const screen = readFileSync('components/LiveTradingScreen.tsx', 'utf8');
    // „Co jsem viděl“ ze začátku tahu; souběžná změna = nic se neodešle.
    expect(screen).toMatch(/startLine && startLine\.price !== current/);
    // Jeden příkaz naráz: od U10 (3. 11.) zámek drží sdílený runner správy (čáry, zkratky i panel).
    expect(screen).toMatch(/const runLiveManage = manageRunner\.run;/);
    expect(readFileSync('hooks/useLiveManageRunner.ts', 'utf8')).toMatch(/Čeká se na výsledek předchozí změny/);
  });
});

describe('LIVE → Graf: přímé odeslání velkým tlačítkem (Filip 30. 10.)', () => {
  const ticket = readFileSync('components/LiveOrderTicket.tsx', 'utf8');
  it('jedním kliknutím, bez náhledu; brány dál ověří worker; jedno odeslání naráz s novým id', () => {
    // Klik pustí fokus tlačítka (Enter po zkratce nesmí odeslat vyměněný návrh — oponentura vlny B).
    expect(ticket).toMatch(/onClick=\{event => \{ event\.currentTarget\.blur\(\); void sendDirect\(\); \}\}/);
    expect(ticket).toMatch(/directBusyRef\.current\) return;/);
    // Vstup jde přes sdílený zámek jednoho příkazu (`placeEntryLocked` = `runWithCommandLock` + onPlaceEntry).
    expect(ticket).toMatch(/const operationId = `entry:\$\{crypto\.randomUUID\(\)/);
    expect(ticket).toMatch(/placeEntryLocked\(previewDraft, operationId\)/);
    // Blokace náhledu (Market, SL/TP, chyby panelu, zastaralá cena) blokuje i přímé odeslání.
    expect(ticket).toMatch(/previewBlockedReason \?\? \(!previewDraft/);
  });
  it('přijatý vstup zavře návrh (zůstane jen živý příkaz), chyba návrh nechá', () => {
    // Přijatý vstup návrh hned maže; zelené „Přijato“ je jen ozvěna, ne tlačítko.
    expect(ticket).toMatch(/if \(result\.status === 'acknowledged'\) \{\s*setSentFlash\([^;]*\);\s*onDraft\(null\);\s*\}/);
    expect(ticket).toMatch(/\{!draft && sentFlash && <div[\s\S]{0,200}<div role="status"/);
    expect(ticket).toMatch(/if \(placedResult\.status === 'acknowledged'\) onAcknowledged\?\.\(\);/);
  });
  it('read-only localhost (HTTP 405) je „neodesláno“, ne neznámý výsledek — podle stavu, ne textu', () => {
    expect(liveCommandNotSentText(withLiveRelayPhase(new RelayRequestError('Localhost je pro Tradovate pouze read-only.', 405), 'submit'))).toMatch(/z localhostu se k brokerovi nezapisuje/);
    expect(isLiveCommandNotSent(new Error('Localhost je pro Tradovate pouze read-only.'))).toBe(false);
    expect(ticket).toMatch(/isLiveCommandNotSent\(reason\)/);
  });
});

describe('LIVE → Graf: × u pozice a Market (30. 10.)', () => {
  it('× u pozice jen se schopností workeru a za zapnuté kopírky; jinak pozice bez ×', () => {
    const closable = livePositionChartLines(summary(), { ...controls, canClose: true })[0];
    // Zavření jedním kliknutím (Filip 30. 10.).
    expect(closable).toMatchObject({ cancellable: true, cancelAction: 'close-position' });
    expect(closable.confirmCancel).toBeUndefined();
    expect(livePositionChartLines(summary(), controls)[0].cancellable).toBe(false);
    const screen = readFileSync('components/LiveTradingScreen.tsx', 'utf8');
    expect(screen).toMatch(/canClose: manageCloseSupported && copier\.available && copier\.status\?\.armed === true && copier\.status\.shadowMode !== true/);
    // Pozice z přikoupení s rozjetými SL: „co jsem viděl“ = nejochrannější SL od workeru (3. 11.).
    expect(screen).toMatch(/const closeReference = line\.groupLimitStateHash \? summary\?\.leader\?\.entry \?\? summary\?\.entry : summary\?\.stop \?\? entryScaleIn\?\.stopLoss;/);
    expect(screen).toMatch(/runLiveManage\('close-position', closeReference, undefined, undefined, line\.groupLimitStateHash\)/);
  });

  it('Market = skutečný Market u brokera (2. 11. 2026): žádný převod na Limit, cena grafu jen jako referencePrice', () => {
    const ticket = readFileSync('components/LiveOrderTicket.tsx', 'utf8');
    expect(ticket).not.toMatch(/MARKET_GUARD_POINTS/);
    expect(ticket).toMatch(/orderType: 'Market' as const, referencePrice: marketReference!, quoteReceivedAt:/);
    expect(ticket).toMatch(/!entryMarketSupported \? 'Worker zatím neumí nativní Market/);
    expect(ticket).toMatch(/`MKT · ~/);
  });
});


it('fill při posunu limitu okamžitě ukáže skutečnou cenu pozice, ne návrh posunu', () => {
  const [entry] = livePositionChartLines(summary({ kind: 'position', entry: 28975.5 }), {
    ...controls, moveLimit: true, pending: { entry: 28976 },
  });
  expect(entry.price).toBe(28975.5);
  expect(entry.label).not.toContain('odesílám');
  expect(entry.draggable).toBe(false);
});

describe('posun limitu: jen 1 kontrakt', () => {
  it('vícekusový vstup čára netáhne a předkontrola ho odmítne', () => {
    const summary = { kind: 'pending', side: 'long', quantity: 2, entry: 29500, stop: 29480, target: 29560, entryType: 'Limit' } as unknown as LiveChartPositionSummary;
    expect(liveLineMoveBlockReason(summary, 'entry', 29499, { moveLimit: true })).toMatch(/1 kontraktu/);
    expect(liveLineMoveBlockReason({ ...summary, quantity: 1 }, 'entry', 29499, { moveLimit: true })).toBeNull();
  });
});
describe('SL a TP po jedné na čarách', () => {
  const position = (patch = {}) => summary({ side: 'long', quantity: 1, entry: 100, stop: null, target: null, ...patch });
  const lines = (input: ReturnType<typeof position>, bareLegs = true) => livePositionChartLines(input, { manageable: false, entryAvg: 100, pointValue: 2, bareLegs });
  it('čip jen pro chybějící nohu, „Odeslat“ se nenabízí', () => {
    const none = lines(position())[0];
    expect(none.addableBrackets).toEqual(['stopLoss', 'takeProfit']);
    expect(none.actions).toBeUndefined();
    expect(lines(position({ stop: 90 }))[0].addableBrackets).toEqual(['takeProfit']);
    expect(lines(position({ stop: 90, target: 120 }))[0].addableBrackets).toBeUndefined();
  });
  it('noha jde táhnout i zrušit ×; bez capability ne', () => {
    const stop = lines(position({ stop: 90 })).find(line => line.kind === 'stopLoss')!;
    expect(stop).toMatchObject({ draggable: true, cancellable: true, cancelAction: 'remove-bracket' });
    const old = lines(position({ stop: 90 }), false).find(line => line.kind === 'stopLoss')!;
    expect(old.draggable).toBe(false);
    expect(old.cancellable).toBeUndefined();
  });
  it('BE až s SL; čekající vstup se nemění', () => {
    expect(lines(position())[0].actions).toBeUndefined();
    expect(lines(position({ stop: 90 }))[0].actions?.[0].id).toBe('break-even');
    expect(lines(position({ kind: 'pending', entryType: 'Limit' }))[0].addableBrackets).toBeUndefined();
  });
});


describe('DEMO 10. 11. bod 7: skluz Market vstupu je vidět na štítku SL (ochrana se neposouvá)', () => {
  it('fill o 4,75 b horší než viděná cena: SL ukazuje skutečnou vzdálenost od fillu', async () => {
    const { liveFillSlippageNote } = await import('../lib/liveChartPosition');
    const note = liveFillSlippageNote({ kind: 'position', side: 'long', stop: 27_790 }, { orderType: 'Market', side: 'Buy', referencePrice: 27_802, fillAvg: 27_806.75 });
    expect(note).toBe('fill o 4.75 b horší — SL je 16.75 b od fillu (od viděné ceny 12.00 b)');
    expect(liveFillSlippageNote({ kind: 'position', side: 'short', stop: 27_814 }, { orderType: 'Market', side: 'Sell', referencePrice: 27_802, fillAvg: 27_797.25 }))
      .toBe('fill o 4.75 b horší — SL je 16.75 b od fillu (od viděné ceny 12.00 b)');
    // DEMO případ: SL od fillu jen 7,25 b místo 12 (fill na opačné straně reference).
    expect(liveFillSlippageNote({ kind: 'position', side: 'long', stop: 27_790 }, { orderType: 'Market', side: 'Buy', referencePrice: 27_802, fillAvg: 27_797.25 }))
      .toBe('fill o 4.75 b lepší — SL je 7.25 b od fillu (od viděné ceny 12.00 b)');
    // Odchylka pod tick, Limit, jiná strana nebo chybějící data = nic.
    expect(liveFillSlippageNote({ kind: 'position', side: 'long', stop: 27_790 }, { orderType: 'Market', side: 'Buy', referencePrice: 27_802, fillAvg: 27_802.1 })).toBeNull();
    expect(liveFillSlippageNote({ kind: 'position', side: 'long', stop: 27_790 }, { orderType: 'Limit', side: 'Buy', referencePrice: 27_802, fillAvg: 27_806 })).toBeNull();
    expect(liveFillSlippageNote({ kind: 'position', side: 'long', stop: 27_790 }, { orderType: 'Market', side: 'Sell', referencePrice: 27_802, fillAvg: 27_806 })).toBeNull();
    const line = livePositionChartLines(summary({ fillNote: note! }), controls).find(item => item.kind === 'stopLoss')!;
    expect(line.label).toContain('fill o 4.75 b horší');
  });
});

describe('první natažení SL/TP z holé pozice ukazuje USD (8. 12. 2026)', () => {
  it('čára pozice nese bracketLabelAt s výsledkem v USD', () => {
    const lines = livePositionChartLines(summary({ stop: null, target: null }), { ...controls, bareLegs: true });
    const entry = lines.find(line => line.kind === 'entry')!;
    expect(entry.addableBrackets).toEqual(['stopLoss', 'takeProfit']);
    // Short 4 MNQ ze 28975.5: SL o 5 bodů výš = −$40, TP o 10 bodů níž = +$80.
    expect(entry.bracketLabelAt?.('stopLoss', 28980.5)).toBe('SL 4  −$40.00 · 5.00 b');
    expect(entry.bracketLabelAt?.('takeProfit', 28965.5)).toBe('TP 4  +$80.00 · 10.00 b');
  });
});
