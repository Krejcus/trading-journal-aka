import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { copierLeaders, KNOWN_ACCOUNTS_MAX_AGE_MS, parseKnownAccounts, resolveDefaultAccount, tradedAccounts } from '../services/rithmic/tradingConfig';

const now = 1_800_000_000_000;
const known = (accounts: string[], at = now - 60_000) => ({ accounts, at });

describe('výchozí účet služby při točení účtů (8. 12. 2026)', () => {
  it('nainstalovaný účet platí, dokud ho přihlášení vidí', () => {
    expect(resolveDefaultAccount({ installed: 'A', known: known(['A', 'B']), leaders: ['B'], now })).toEqual({ account: 'A', replaced: false });
  });
  it('zrušený účet nahradí leader skupiny kopírky, kterého přihlášení vidí (v pořadí skupin)', () => {
    expect(resolveDefaultAccount({ installed: 'A', known: known(['B', 'C', 'D']), leaders: ['X', 'C', 'B'], now })).toEqual({ account: 'C', replaced: true, reason: 'leader' });
  });
  it('nikdy první účet přihlášení: bez viditelného leadera zůstává nainstalovaný (služba stojí jako dřív)', () => {
    expect(resolveDefaultAccount({ installed: 'A', known: known(['B', 'C']), leaders: ['X'], now })).toEqual({ account: 'A', replaced: false, ask: ['B', 'C'] });
    expect(resolveDefaultAccount({ installed: 'A', known: known(['B', 'C']), leaders: [], now })).toEqual({ account: 'A', replaced: false, ask: ['B', 'C'] });
  });
  it('bez čerstvého seznamu účtů nic nemění; leader viditelný víckrát se nebere', () => {
    expect(resolveDefaultAccount({ installed: 'A', known: null, leaders: ['B'], now })).toEqual({ account: 'A', replaced: false });
    expect(resolveDefaultAccount({ installed: 'A', known: known(['B'], now - KNOWN_ACCOUNTS_MAX_AGE_MS - 1), leaders: ['B'], now })).toEqual({ account: 'A', replaced: false });
    expect(resolveDefaultAccount({ installed: 'A', known: known([]), leaders: ['B'], now })).toEqual({ account: 'A', replaced: false });
    expect(resolveDefaultAccount({ installed: 'A', known: known(['B', 'B']), leaders: ['B'], now })).toEqual({ account: 'A', replaced: false });
  });
  it('čtení uloženého seznamu a leaderů je přísné', () => {
    expect(parseKnownAccounts({ accounts: ['A'], at: 5 })).toEqual({ accounts: ['A'], at: 5 });
    expect(parseKnownAccounts({ accounts: [1], at: 5 })).toBeNull();
    expect(parseKnownAccounts(null)).toBeNull();
    expect(copierLeaders({ groups: [{ leader: 'L1' }, { leader: '' }, {}, { leader: 'L2' }] })).toEqual(['L1', 'L2']);
    expect(copierLeaders({})).toEqual([]);
  });
  it('bez leadera: jediný účet, jinak poslední obchodovaný, jinak se zeptat (1. 1. 2027)', () => {
    const base = { installed: 'A', leaders: [] as string[], now };
    expect(resolveDefaultAccount({ ...base, known: known(['N']) })).toEqual({ account: 'N', replaced: true, reason: 'only' });
    expect(resolveDefaultAccount({ ...base, known: known(['N', 'B', 'C']), traded: ['A', 'C', 'B'] })).toEqual({ account: 'C', replaced: true, reason: 'last-traded' });
    expect(resolveDefaultAccount({ ...base, known: known(['N', 'M']), traded: ['A'] })).toEqual({ account: 'A', replaced: false, ask: ['N', 'M'] });
  });
  it('účet vybraný v appce má přednost, ale jen když nainstalovaný chybí a vybraný přihlášení vidí', () => {
    const base = { installed: 'A', leaders: ['B'], chosen: 'C', now };
    expect(resolveDefaultAccount({ ...base, known: known(['B', 'C']) })).toEqual({ account: 'C', replaced: true, reason: 'chosen' });
    expect(resolveDefaultAccount({ ...base, known: known(['A', 'C']) })).toEqual({ account: 'A', replaced: false });
    expect(resolveDefaultAccount({ ...base, known: known(['B', 'D']) })).toEqual({ account: 'B', replaced: true, reason: 'leader' });
  });
  it('poslední obchodované účty ze záznamu: podle času zavření, jen stejný systém, vadné řádky nevadí', () => {
    const row = (account: string, closedAt: unknown, system = 'S') => JSON.stringify({ system, account, closedAt });
    expect(tradedAccounts([row('A', 5), row('B', 9), '', '{nedopsan', row('A', 7), row('X', 99, 'Jiný'), row('C', 'x'), 'null'].join('\n'), 'S')).toEqual(['B', 'A']);
    expect(tradedAccounts('', 'S')).toEqual([]);
  });
  it('dotaz v appce: volba jde jen ze skutečné nabídky, až po kontrole rozsahu zařízení, a nic neposílá k brokerovi', () => {
    const server = readFileSync('scripts/rithmic/devTradeServer.ts', 'utf8');
    const start = server.indexOf("if (rawCommand.op === 'default-account') {");
    const op = server.slice(start, server.indexOf('// Potvrzení incidentu uvolňuje', start));
    expect(server.lastIndexOf('scopeProblem(access.scope, rawCommand.op)', start)).toBeGreaterThan(0);
    expect(op).toContain("!defaultAccountChoices().includes(wanted) || !sessionAccounts().includes(wanted)");
    expect(op).not.toMatch(/broker\.|exec|copier/);
    for (const file of ['components/RithmicLiveChart.tsx', 'components/RithmicPhoneChart.tsx']) expect(readFileSync(file, 'utf8')).toContain('<RithmicDefaultAccountPrompt choices={trading.defaultChoices}');
  });
});
