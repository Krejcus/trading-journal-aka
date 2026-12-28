import { describe, expect, it } from 'vitest';
import { glance, noScores, countVerdict, readVerdict, scoreData, scoreText } from '../services/mentorVerdict';
import { mentorHistory, trimMentorRecords, type MentorRecord } from '../services/mentorTraining';
import { chatQuestion, readChatReply } from '../services/mentorChat';
import { AGENT_SYSTEM } from '../services/mentorAgentChat';
import { checkLine } from '../services/mentorCheck';

describe('verdikt ke vstupu', () => {
  it('pozná jen jasné slovo na začátku', () => {
    expect(readVerdict('Neberu. TP nestojí na levelu.')).toEqual({ verdict: 'skip', rest: 'TP nestojí na levelu.' });
    expect(readVerdict('🎯 Beru! Pozor na VWAP.')).toEqual({ verdict: 'take', rest: 'Pozor na VWAP.' });
    expect(readVerdict('BERU').verdict).toBe('take');
    for (const text of ['Beru to zpátky, byl to můj omyl.', 'Beru, ale až po zlomu', 'Tenhle long beru.', 'Neberu ho kvůli ztrátě', 'Nebral bych ho.']) expect(readVerdict(text)).toEqual({ rest: text });
  });
  it('kolem nuly se do pravdy nepočítá', () => {
    const scores = noScores();
    for (const r of [2, -1, -1, 0.02]) countVerdict(scores, 'take', r);
    for (const r of [-1, 1.5]) countVerdict(scores, 'skip', r);
    expect(scores.take).toMatchObject({ n: 4, right: 1, even: 1 }); expect(scores.skip).toMatchObject({ n: 2, right: 1, even: 0 });
    expect(scoreText(scores)).toBe('Zatím jsem měl pravdu u 2 z 5 vstupů, 1 skončilo kolem nuly.');
    expect(scoreData(scores)).toMatchObject({ beru: { n: 4, melJsiPravdu: 1 }, neberu: { n: 2, melJsiPravdu: 1 } });
    expect(scoreText(noScores())).toBe(''); expect(scoreData(noScores())).toBeUndefined();
  });
  it('dlouhou odpověď zkrátí na konci věty, cenu nerozdělí', () => {
    const first = `Cíl 25 793.75 je blízko a ${'x'.repeat(120)}.`, text = `${first} Potom ${'y'.repeat(200)}.`;
    expect(glance(text)).toEqual({ lead: first, more: text.slice(first.length + 1) });
    expect(glance('Krátce.')).toEqual({ lead: 'Krátce.', more: '' });
  });

  const verdict = (orderId: string, value: 'take' | 'skip', extra = {}): MentorRecord => ({ id: `verdict:${orderId}`, kind: 'verdict', time: 100, at: 1, orderId, verdict: value, text: '', ...extra });
  const trade = (positionId: string, pnl: number) => ({ positionId, pnl, riskAmount: 100, entryTime: 100 });
  it('spočítá pravdu ze všech backtestů, kopii jednou a otevřenou pozici vůbec', () => {
    const run = { id: 'a', mentor: [verdict('1', 'take', { replayed: true }), verdict('2', 'skip'), verdict('3', 'take'), verdict('4', 'take')], closedTrades: [trade('1', 200), trade('2', -100), trade('3', 50)], positions: [{ positionId: '3' }] };
    const { verdicts } = mentorHistory([run, { ...run, id: 'kopie' }]);
    expect(verdicts.take).toEqual({ n: 1, right: 1, even: 0, r: 2 }); expect(verdicts.skip).toEqual({ n: 1, right: 1, even: 0, r: -1 });
  });
  it('přetočení zpět smaže verdikt ke zrušenému vstupu', () => {
    const records = [verdict('1', 'take'), verdict('2', 'skip')];
    expect(trimMentorRecords(records, 200, new Set(['1']))).toEqual([records[0]]);
    expect(trimMentorRecords(records, 50, new Set(['1', '2']))).toEqual([]);
  });
  it('verdikt vyčte z odpovědi a text nechá celý, ať zůstane i v archivu', () => {
    const facts = { time: 60, price: 100, pace: 5, bands: [], levels: [], setups: [], window: null } as never;
    const reply = readChatReply('{"say":"Neberu. TP nestojí na levelu."}', { bars: [{ time: 60, open: 100, high: 101, low: 99, close: 100 }], facts, clock: String, rules: [] });
    expect(reply).toMatchObject({ say: 'Neberu. TP nestojí na levelu.', verdict: 'skip' });
  });
  it('oba modely dostanou stejné zadání a vejde se do přenosu', () => {
    expect(AGENT_SYSTEM).toContain('Ke vstupu, který Filip zadal, začni odpověď jedním slovem');
    expect(chatQuestion('entry', 'x'.repeat(5_000)).length).toBeLessThanOrEqual(3_000);
  });
  it('s připojeným mentorem box neříká vlastní názor', () => {
    const result = { verdict: 'good' as const, advice: 'Sedí to na tvůj model, za mě v pořádku.', con: ['15m struktura jde proti'] };
    expect(checkLine({ result, linked: true })).toBe('Sedí na tvůj model. Proti: 15m struktura jde proti.');
    expect(checkLine({ result: { ...result, no: 'Třetí long ze stejného místa.' }, linked: true })).toBe('Tohle bych nebral. Třetí long ze stejného místa.');
    expect(checkLine({ result })).toBe('Dobrý obchod. Sedí to na tvůj model, za mě v pořádku.');
  });
});
