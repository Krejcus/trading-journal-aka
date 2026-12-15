import { describe, expect, it } from 'vitest';
import { calendarFrontContract, chooseFrontContract, inUsCashSession, nextQuarter, rollRestartTarget, startContractCandidates } from '../services/rithmic/contractRoll';

describe('kontrakt služby podle kalendáře rolování CME', () => {
  it('prosinec 2026: rolování ve čtvrtek 10. 12., expirace 18. 12.', () => {
    expect(calendarFrontContract('MNQ', Date.UTC(2026, 11, 9, 23, 59))).toBe('MNQZ6');
    expect(calendarFrontContract('MNQ', Date.UTC(2026, 11, 10, 0, 0))).toBe('MNQH7');
    expect(calendarFrontContract('NQ', Date.UTC(2026, 11, 15, 8))).toBe('NQH7');
    expect(calendarFrontContract('ES', Date.UTC(2027, 2, 1))).toBe('ESH7');
    expect(calendarFrontContract('ES', Date.UTC(2027, 2, 11))).toBe('ESM7');
  });

  it('Rithmic vrací dožívající kontrakt → bere se další čtvrtletí', () => {
    // Skutečný případ: služba startovala 14. 12. 2026 15:56 UTC a Rithmic vrátil MNQZ6.
    expect(chooseFrontContract('MNQ', 'MNQZ6', Date.UTC(2026, 11, 14, 15, 56))).toEqual({ contract: 'MNQH7', rolled: true });
  });

  it('před rolováním a při shodě nic nemění', () => {
    expect(chooseFrontContract('MNQ', 'MNQZ6', Date.UTC(2026, 11, 1))).toEqual({ contract: 'MNQZ6', rolled: false });
    expect(chooseFrontContract('MNQ', 'MNQH7', Date.UTC(2026, 11, 20))).toEqual({ contract: 'MNQH7', rolled: false });
  });

  it('nikdy nejde zpět a neznámý tvar nechá být', () => {
    // Rithmic už je dál než kalendář (např. jiná pravidla) — zůstává Rithmic.
    expect(chooseFrontContract('MNQ', 'MNQH7', Date.UTC(2026, 11, 1))).toEqual({ contract: 'MNQH7', rolled: false });
    expect(chooseFrontContract('MNQ', 'MNQF7', Date.UTC(2026, 11, 14))).toEqual({ contract: 'MNQF7', rolled: false });
    expect(chooseFrontContract('MNQ', 'MNQZ26', Date.UTC(2026, 11, 14))).toEqual({ contract: 'MNQZ26', rolled: false });
  });

  it('přelom desetiletí: Z9 → H0', () => {
    expect(chooseFrontContract('MNQ', 'MNQZ9', Date.UTC(2029, 11, 14))).toEqual({ contract: 'MNQH0', rolled: true });
  });
});

describe('start a samočinný restart při rolování', () => {
  const at = (d: number, h = 3) => Date.UTC(2026, 11, d, h);

  it('jen bezprostředně další čtvrtletí (hodiny o rok napřed neskočí na nelikvidní kontrakt)', () => {
    expect(nextQuarter('MNQ', 'MNQZ6', at(15))).toBe('MNQH7');
    expect(chooseFrontContract('MNQ', 'MNQZ6', Date.UTC(2027, 11, 15))).toEqual({ contract: 'MNQZ6', rolled: false });
  });

  it('čistý minulý běh: po dni rolování kandidát další čtvrtletí', () => {
    expect(startContractCandidates({ root: 'MNQ', rithmicFront: 'MNQZ6', nowMs: at(15), previousUnclean: false, lastContract: 'MNQZ6' }))
      .toMatchObject({ candidates: ['MNQH7'], fallback: 'MNQZ6' });
  });

  it('nečistý minulý běh: zůstat na kontraktu minulého běhu, v obou směrech', () => {
    // Pád po rolování: běh byl na H7, Rithmic vrací Z6 → H7 (pozice na H7 musí zůstat vidět).
    expect(startContractCandidates({ root: 'MNQ', rithmicFront: 'MNQZ6', nowMs: at(16), previousUnclean: true, lastContract: 'MNQH7' }))
      .toMatchObject({ candidates: ['MNQH7'], fallback: 'MNQZ6', pinned: true });
    // Starý zapomenutý záznam (vypršený nebo vzdálený kontrakt) se nepřipne.
    expect(startContractCandidates({ root: 'MNQ', rithmicFront: 'MNQZ6', nowMs: at(16), previousUnclean: true, lastContract: 'MNQH6' }))
      .toMatchObject({ candidates: [], pinned: false });
    expect(startContractCandidates({ root: 'MNQ', rithmicFront: 'MNQZ6', nowMs: at(16), previousUnclean: true, lastContract: 'MNQM7' }))
      .toMatchObject({ candidates: [], pinned: false });
    // Pád před rolováním: běh byl na Z6 → Z6, žádné rolování.
    expect(startContractCandidates({ root: 'MNQ', rithmicFront: 'MNQZ6', nowMs: at(16), previousUnclean: true, lastContract: 'MNQZ6' }))
      .toMatchObject({ candidates: [], fallback: 'MNQZ6' });
    // Neznámý minulý kontrakt → dnešní chování (Rithmic, bez rolování).
    expect(startContractCandidates({ root: 'MNQ', rithmicFront: 'MNQZ6', nowMs: at(16), previousUnclean: true, lastContract: 'NQH7' }))
      .toMatchObject({ candidates: [], fallback: 'MNQZ6' });
  });

  it('restart: jen po dni rolování, mimo hlavní seanci, po čistém startu a ne dokola', () => {
    const base = { root: 'MNQ', current: 'MNQZ6', previousUnclean: false, lastAttempt: null };
    expect(rollRestartTarget({ ...base, nowMs: Date.UTC(2026, 11, 8, 3) })).toBeNull();
    expect(rollRestartTarget({ ...base, nowMs: at(15, 3) })).toBe('MNQH7');
    expect(rollRestartTarget({ ...base, nowMs: at(15, 15) })).toBeNull(); // úterý 15:00 UTC = hlavní seance
    expect(rollRestartTarget({ ...base, nowMs: at(15, 3), previousUnclean: true })).toBeNull();
    expect(rollRestartTarget({ ...base, nowMs: at(15, 3), lastAttempt: { to: 'MNQH7', at: at(15, 1) } })).toBeNull();
    expect(rollRestartTarget({ ...base, nowMs: at(15, 3), lastAttempt: { to: 'MNQH7', at: at(14, 1) } })).toBe('MNQH7');
    expect(rollRestartTarget({ ...base, current: 'MNQH7', nowMs: at(15, 3) })).toBeNull();
  });

  it('hlavní seance o víkendu neplatí', () => {
    expect(inUsCashSession(Date.UTC(2026, 11, 19, 15))).toBe(false);
    expect(inUsCashSession(Date.UTC(2026, 11, 18, 15))).toBe(true);
  });
});
