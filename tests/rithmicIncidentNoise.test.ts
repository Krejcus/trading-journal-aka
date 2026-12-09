// Incidenty jen na skutečné riziko (Filip 9. 12. 2026): šum jde jen do logu, blokující druhy nikdy.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isNoiseIncident } from '../services/rithmic/incidentNoise';

describe('šum mezi incidenty', () => {
  it('zrušení/změna už hotového příkazu je šum (8. 12. 2026: 4× „Order is complete“)', () => {
    expect(isNoiseIncident({ kind: 'cancel-failed', message: 'CANCELLATION_FAILED u příkazu 314577662: Cancellation rejected by the Order Management System - Order is complete. Further cancellations on this order may lead to logoff/disable' })).toBe(true);
    expect(isNoiseIncident({ kind: 'modify-failed', message: 'MODIFICATION_FAILED u příkazu 313348605: Modification rejected by the Order Management System - Order is complete.' })).toBe(true);
  });
  it('nepovedená změna pracujícího příkazu šum NENÍ (SL se neposunul)', () => {
    expect(isNoiseIncident({ kind: 'modify-failed', message: 'MODIFICATION_FAILED u příkazu 313351872: Atomic order operation in progress' })).toBe(false);
    expect(isNoiseIncident({ kind: 'cancel-failed', message: 'CANCELLATION_FAILED u příkazu 1: bez důvodu' })).toBe(false);
  });
  it('pomalé čtení a opožděný řádek snímku jsou šum; ostatní upozornění ne', () => {
    expect(isNoiseIncident({ kind: 'attention', message: 'pomalé čtení (příkazy): 3603 ms, ve frontě 0 ms' })).toBe(true);
    expect(isNoiseIncident({ kind: 'late-snapshot-row', message: 'řádek snímku příkazu 1 dorazil mimo svůj požadavek' })).toBe(true);
    expect(isNoiseIncident({ kind: 'attention', message: 'pozice MNQZ6 bez množství — neznámá, ne nulová' })).toBe(false);
  });
  it('blokující druhy šum nejsou nikdy', () => {
    for (const kind of ['bracket-legs-missing', 'flatten-orders-remain', 'state-undetermined', 'unknown-order-in-snapshot', 'fill-missing', 'forced-logout'] as const) {
      expect(isNoiseIncident({ kind, message: 'Order is complete' })).toBe(false);
    }
  });
});

describe('zapojení ve službě', () => {
  const source = readFileSync(new URL('../scripts/rithmic/devTradeServer.ts', import.meta.url), 'utf8');
  it('šum se do appky nepředá', () => {
    expect(source).toMatch(/if \(isNoiseIncident\(incident\)\) \{[\s\S]{0,200}return;/);
  });
  it('potvrzení z telefonu jen s ověřeným flat stavem (všechny tři cesty)', () => {
    expect(source.match(/if \(!access\.local\) \{ full\(\); const problem = phoneAckProblem\(\)/g)).toHaveLength(2);
    expect(source).toContain("if (rawCommand.op === 'ack' && !access.local) { const problem = phoneAckProblem(); if (problem) throw new Error(phoneAckRefusal(problem)); }");
    expect(source).not.toMatch(/jde potvrdit jen na Macu, kde služba běží/);
  });
  it('samočinné uzavření nechává neznámý stav adaptéru na člověku', () => {
    const kinds = /const AUTO_CLEAR_KINDS = \[([^\]]*)\]/.exec(source)?.[1] ?? '';
    for (const kind of ['state-undetermined', 'forced-logout', 'fill-missing', 'unknown-order-in-snapshot', 'entry-uncertain', 'previous-run-unsafe']) expect(kinds).not.toContain(`'${kind}'`);
    expect(kinds).toContain("'bracket-legs-missing'");
  });
});
