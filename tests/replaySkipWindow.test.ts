import { describe, expect, it } from 'vitest';
import type { BacktestSkipNote } from '../services/backtestSessionNotes';
import { localView, mentorContext, mentorPrompt, type Turn } from '../services/replayMentor';
import { skipWindow } from '../services/replaySkipWindow';

const t = Date.parse('2026-12-17T14:31Z') / 1000;
const note: BacktestSkipNote = {
  kind: 'skip', marketTime: t, notedAtCursor: t, recordedAt: 50, id: 's',
  side: 'buy', price: 100, stopLoss: 98, reasons: [], text: 'Čekal jsem na potvrzení',
};
const bar = (minute: number, high = 101, low = 99, open = 100) =>
  ({ time: t + minute * 60, open, high, low, close: 100 });
const bars = Array.from({ length: 17 }, (_, i) => bar(i));
bars[0] = bar(0, 110, 90);
bars[1] = bar(1, 102);
bars[15] = bar(15, 104);
bars[16] = bar(16, 9999);
const states = (data = bars, item = note, cursor = t + 960) =>
  skipWindow(item, data, cursor).results.map(r => r.state);
const plan = (time: number, price: string, created: number): Turn => ({
  id: 'p' + created, time, created, symbol: 'MNQ', text: '', reply: '', source: 'pravidla',
  plan: { watch: 'Test', why: '', invalid: '', rule: { minutes: 1, relation: 'above', price } },
});
const plans = [plan(t - 120, '99', 10), plan(t - 60, '101', 20)];
const context = (at: number, data = bars, rows = [note]) =>
  mentorContext(t + at * 60, 'MNQ', data, rows, plans);

describe('Vynechání na close · horizont 15 minut', () => {
  it('ignores the entry range and minute 16, includes equality on minute 15', () => {
    expect(states()).toEqual(['hit', 'hit', 'timeout']);
    expect(skipWindow(note, bars, t + 900).results[1]).toMatchObject({ time: t + 900, minute: 15, price: 104 });
    expect(states(bars, note, t)).toEqual(['pending', 'pending', 'pending']);
  });

  it('tests each R separately up to the first stop, including shorts', () => {
    expect(states([bars[0], bars[1], bar(2, 104, 98), bar(3, 110)])).toEqual(['hit','tie','stop']);
    expect(states([bars[0], bar(1, 101, 96), bar(2, 102, 95)], { ...note, side: 'sell', stopLoss: 102 }))
      .toEqual(['hit', 'hit', 'stop']);
  });

  it('uses the opening print when it resolves both touches, without assuming a fill', () => {
    expect(states([bars[0], bar(1, 109, 96, 104)])).toEqual(['hit', 'hit', 'tie']);
    expect(states([bars[0], bar(1, 109, 96, 97)])).toEqual(['stop', 'stop', 'stop']);
  });

  it('does not bridge gaps, duplicate candles, malformed bars or non-tick prices', () => {
    for (const bad of [[], [bar(2),bar(2)], [bar(2, 99)], [bar(2, 104.1)], [bar(2, Infinity)]])
      expect(states([bars[0], bars[1], ...bad, bar(3, 110)])).toEqual(['hit','missing','missing']);
  });

  it('rejects retrospective, unstamped, shifted, wrong-side and non-close entries', () => {
    for (const patch of [{ late: true }, { replayed: true }, { notedAtCursor: undefined },
      { notedAtCursor: t + 60 }, { price: 101 }, { stopLoss: 101 }, { stopLoss: 98.1 }, { stopLoss: undefined }])
      expect(skipWindow({ ...note, ...patch }, bars, t + 900).reason).toBeTruthy();
    expect(context(15, bars, [note, note]).study.summary()).not.toContain('1/1');
  });

  it('leaves early hits out of totals until the complete window has elapsed', () => {
    expect(context(1).study.summary()).toContain('čeká na 15 minut 1');
    expect(context(14).study.summary()).not.toContain('1/1');
    expect(context(15).study.summary()).toContain('1R 1/1 · 2R 1/1 · 3R 0/1');
    expect(context(15).study.summary()).toContain('Potvrzení jen v přípravě');
    expect(context(15, [bars[0], bar(1, 102, 98)]).study.summary()).toContain('1R — (nejisté 1) · 2R 0/1');
  });

  it('is identical to truncating the tape at every cursor, including a cached later outcome', () => {
    const cached: BacktestSkipNote = { ...note, outcome: {
      complete: true, horizonTime: t + 960, result: 'tp', mfeR: 9999, tpR: 9999, top: null,
    } };
    for (let i = 0; i <= 15; i++) {
      const current = context(i, bars, [cached]);
      expect(mentorPrompt(current, '?')).toBe(mentorPrompt(context(i, bars.slice(0, i + 1)), '?'));
      expect(mentorPrompt(current, '?')).not.toContain('9999');
    }
    expect(context(-1).study.byDecision.size).toBe(0);
    expect(context(15, bars, [{ ...note, replayed: true }]).study.byDecision.size).toBe(0);
  });

  it('answers in Czech with the correct chart minute and keeps horizons separate', () => {
    expect(localView(context(15), 'chat', 'Dal poslední nevzatý obchod 1,5R za 15 minut?').reply)
      .toContain('umím porovnat');
    expect(localView(context(15), 'recap', '').reply).toContain('15 minut od close');
    const ask = 'Dal poslední vynechaný obchod 2R za 15 minut?';
    expect(localView(context(14), 'chat', ask).reply).toContain('zatím bez zásahu');
    expect(localView(context(15), 'chat', ask).reference).toBe(t + 900);
    expect(localView(context(15), 'chat', 'Kolik nevzatých dalo 3R po změně podmínky oproti přípravě?').reply)
      .toContain('Potvrzení jen v přípravě · 3R 0/1');
    expect(localView(context(15), 'chat', 'Dal poslední nevzatý obchod 2R za 30 minut?').reply)
      .toContain('umím porovnat');
  });
});

describe('Srovnání podle důvodu vynechání', () => {
  const tagged = { ...note, reasons: ['Pozdě', 'Choppy', 'Pozdě'] };
  const other = { ...note, id: 'other', reasons: ['Choppy'], side: 'sell' as const, stopLoss: 102 };
  const untagged = { ...note, id: 'text', reasons: [], text: 'Pozdě' };
  const ask = 'Kolik nevzatých obchodů s důvodem Pozdě dosáhlo 2R?';
  const review = context(15, bars, [tagged, other, untagged]);
  it('counts once per group, ignoring free text and duplicated labels', () => {
    const report = review.study.compareReason('Pozdě', 2);
    expect(report.groups[0]).toMatchObject({ total: 1, hits: 1, known: 1 });
    expect(report.groups[1]).toMatchObject({ total: 1, stops: 1, known: 1 });
    expect(report.caveat).toContain('mimo srovnání 1×');
    expect(review.study.compareReason('Choppy', 2).groups.map(g => g.total)).toEqual([2, 0]);
    expect(review.study.summary()).toContain('2R 2/3');
    expect(localView(review, 'chat', ask).reply).toContain('Pozdě · 1/1');
    expect(localView(review, 'chat', 'kolik nevzatych pozde dalo 2 r?').reply).toContain('Jiné štítky bez vybraného · 0/1');
    expect(JSON.parse(mentorPrompt(review, ask)).skipWindow15.reasonComparisons[0].results).toContain('Pozdě · 1/1');
  });
  it('does not silently report all skips when filters are absent or unsupported', () => {
    for (const tag of ['Proti biasu', 'Není čistý spouštěč', 'Nevím', 'Malý poměr'])
      expect(localView(review, 'chat', ask.replace('Pozdě', tag)).reply).toContain('zatím nemám');
    expect(localView(review, 'chat', ask.replace('Pozdě', 'FOMO')).reply).toContain('Použij název');
    expect(localView(review, 'chat', ask.replace('Pozdě', 'Pozdě a Choppy')).reply).toContain('jeden štítek');
    expect(localView(review, 'chat', 'Nevím, kolik nevzatých dalo 2R?').reply).toContain('Celá session');
    expect(localView(review, 'chat', 'Kolik nevzatých pozdě dalo 1R nebo 2R?').reply).not.toContain('3R');
  });
  it('uses the last tagged skip across the full session, not the last 20 decisions', () => {
    const later = Array.from({ length: 22 }, (_, i) => ({ ...other, id: 'x'+i, recordedAt: 51+i }));
    const ctx = context(15, bars, [tagged, ...later]);
    expect(ctx.firstComparisons.some(c => c.id === tagged.id)).toBe(false);
    const answer = localView(ctx, 'chat', 'Dal poslední nevzatý obchod se štítkem Pozdě 2R?');
    expect(answer.reply).toContain('cíl před SL');
    expect(answer.reference).toBe(t + 900);
    expect(ctx.study.compareReason('Pozdě', 2).groups[1].known).toBe(22);
  });
  it('never classifies delayed, duplicate or replayed notes as a contemporaneous tag', () => {
    for (const rows of [[tagged, tagged], [{ ...tagged, notedAtCursor: undefined }],
        [{ ...tagged, notedAtCursor: t + 60 }], [{ ...tagged, replayed: true }], [{ ...tagged, late: true }]])
      expect(context(15, bars, rows).study.reasons).toEqual([]);
  });
  it('respects the time boundary in both groups and never backfills skipped prices', () => {
    const future = { ...other, marketTime: t + 960, notedAtCursor: t + 960 };
    for (let i = 0; i <= 15; i++) {
      const actual = context(i, bars, [tagged, future]);
      const past = context(i, bars.slice(0, i+1), [tagged]);
      expect(mentorPrompt(actual, ask)).toBe(mentorPrompt(past, ask));
      const picked = actual.study.compareReason('Pozdě', 1).groups[0];
      expect(picked.waiting).toBe(i < 15 ? 1 : 0);
      expect(picked.known).toBe(i < 15 ? 0 : 1);
    }
    const tie = context(15, [bars[0],bar(1,104,97)], [tagged]);
    expect(tie.study.compareReason('Pozdě', 2).groups[0]).toMatchObject({ unknown: 1, known: 0 });
  });
  it('uses the first and click-time directions, not a later revision', () => {
    const revisions = [...plans, plan(t + 60, '98', 80)].map((p,i) => ({
      ...p, plan: { ...p.plan!, bias: i === 1 ? 'short' as const : 'long' as const },
    }));
    const data = mentorContext(t + 900, 'MNQ', bars, [tagged,other], revisions);
    expect(data.study.compareReason('Pozdě', 2).direction).toContain('první plán 1/1, při rozhodnutí 0/1');
  });
});

describe('Změna směru plánu u vynechaných obchodů', () => {
  const change = (at: number, when: number, bias: 'long' | 'short' | 'neutral'): Turn => ({
    ...plan(at, '99', when), plan: { ...plans[0].plan!, bias },
  });
  const first = change(t - 120, 10, 'long');
  const second = change(t, 40, 'short');
  const sell = { ...note, id: 'opp', side: 'sell' as const, stopLoss: 102, recordedAt: 55 };
  const ask = 'Kolik nevzatých po změně směru dalo 2R?';
  const review = (items = [first, second], rows = [note, sell], minute = 15, tape = bars) =>
    mentorContext(t + minute * 60, 'MNQ', tape, rows, items);
  it('separates opposite decisions on one candle even when both aggregate alignment rates are 1/2', () => {
    const ctx = review();
    const result = ctx.study.compareTurn(2);
    expect(result.groups).toMatchObject([{ known: 1, hits: 1 }, { known: 1, stops: 1 }]);
    expect(result.selected.map(c => c.turn)).toEqual([
      'Long → Short · shoda jen při rozhodnutí', 'Long → Short · shoda jen s prvním plánem',
    ]);
    const answer = localView(ctx, 'chat', ask);
    expect(answer.reply).toContain('Shoda jen s prvním plánem · 1/1');
    expect(answer.reply).toContain('Shoda jen při rozhodnutí · 0/1');
    expect(answer.reference).toBe(t);
    expect(answer.reply).not.toContain('3R');
    expect(JSON.parse(mentorPrompt(ctx, ask)).skipWindow15.biasReversals).toContain(answer.reply.split('\n')[1]);
  });
  it('only uses versions saved strictly before each click, even at the same market time', () => {
    const at = (created: number) => review([first, change(t,created,'short')]).study.compareTurn(2);
    expect(at(51).selected.map(c => c.row.id)).toEqual(['opp']);
    expect(at(50).direction).toContain('Bez spolehlivého srovnání 1×');
    expect(at(56).selected).toHaveLength(0);
    expect(review([first,second,change(t,45,'long')]).study.compareTurn(2).selected).toHaveLength(0);
    expect(review([first,second,change(t,56,'long')]).study.compareTurn(2).selected).toHaveLength(2);
    expect(review([first,change(t,40,'neutral')]).study.compareTurn(2).selected).toHaveLength(0);
  });
  it('keeps duplicates, replayed and unstamped cases out, and reports missing risk separately', () => {
    for (const rows of [[note,note],[{ ...note, notedAtCursor: undefined }],[{ ...note, replayed:true }],
      [{ ...note, notedAtCursor: t+60 }],[{ ...note, late:true }]])
      expect(review(undefined, rows).study.compareTurn(1).selected).toHaveLength(0);
    const bad = review(undefined, [{ ...note, stopLoss: undefined }]);
    expect(bad.study.compareTurn(1).groups[0]).toMatchObject({ excluded: 1, known: 0 });
    const tie = review(undefined,[note],15,[bars[0],bar(1,104,97)]);
    expect(tie.study.compareTurn(2).groups[0]).toMatchObject({ unknown: 1, known: 0 });
  });
  it('is invariant to unseen prices and later revisions at every cursor', () => {
    for (let i=0; i<=15; i++) {
      const current = review([first,second,change(t+960,70,'long')],undefined,i);
      const sliced = review(undefined,undefined,i,bars.slice(0,i+1));
      expect(mentorPrompt(current,ask)).toBe(mentorPrompt(sliced,ask));
      expect(localView(current,'chat',ask)).toEqual(localView(sliced,'chat',ask));
      expect(current.study.compareTurn(1).groups[0].known).toBe(i===15 ? 1 : 0);
    }
  });
  it('finds the last matching decision beyond the detail limit and refuses mixed filters', () => {
    const later = Array.from({length:21},(_,i)=>({...sell,id:'z'+i,recordedAt:100+i}));
    const ctx = review([first,second,change(t,80,'long')],[note,...later]);
    const answer = localView(ctx,'chat','Dal poslední nevzatý po změně biasu 2R?');
    expect(answer.reference).toBe(t+900);
    expect(answer.reply).toContain('Long → Short');
    expect(localView(ctx,'chat',ask.replace('po','Pozdě po')).reply).toContain('samostatně');
    expect(localView(ctx,'chat',ask.replace('po','bez')).reply).toContain('samostatně');
    expect(localView(review([first]),'chat',ask).reply).toContain('nemám doložený');
  });
});

describe('Výsledek nevzatých při společné shodě směru a close', () => {
  const versions: Turn[] = [plan(t - 120, '99', 10), plan(t - 60, '99', 20)].map((item, i) => ({
    ...item, plan: { ...item.plan!, bias: i ? 'short' : 'long' },
  }));
  const short: BacktestSkipNote = {
    ...note, id: 'opp', side: 'sell', stopLoss: 102, recordedAt: 55, text: 'Short',
  };
  const study = (minute = 15, rows = [note, short], tape = bars, items = versions) =>
    mentorContext(t + minute * 60, 'MNQ', tape, rows, items);
  const lost = 'Kolik nevzatých dalo 2R, když směr i close seděly jen podle původního plánu?';
  const gained = 'Kolik vynechaných dalo 2R, když směr i close seděly až po změně?';
  it('uses the requested group instead of the whole session or the most recent skip', () => {
    const ctx = study();
    expect(ctx.study.compareJoint(2).groups).toMatchObject([
      { total: 1, hits: 1, known: 1 }, { total: 1, hits: 0, stops: 1, known: 1 },
      { total: 0 }, { total: 0 },
    ]);
    const result = localView(ctx, 'chat', lost);
    expect(result.reply).toContain('Jen podle prvního plánu · 1/1');
    expect(result.reply).not.toMatch(/Celá session|Jen po změně|3R/);
    expect(localView(ctx, 'chat', gained).reply).toContain('Jen po změně · 0/1 · SL dřív 1×');
    expect(localView(ctx, 'chat', lost.replace('Kolik nevzatých dalo', 'Dal poslední nevzatý')).reference).toBe(t + 900);
    expect(localView(ctx, 'chat', gained.replace('Kolik vynechaných dalo', 'Dal poslední vynechaný')).reference).toBe(t + 60);
    const model = JSON.parse(mentorPrompt(ctx, lost)).skipWindow15;
    expect(model.latest.action).toContain('long');
    expect(model.joint).toContain('Jen podle prvního plánu · 1/1');
    expect(model.joint).not.toContain('Jen po změně');
  });
  it('can change the result on price alone and separates both and neither', () => {
    const priceOnly: Turn[] = plans.map(p => ({ ...p, plan: { ...p.plan!, bias: 'long' } }));
    const ctx = study(15, [note, short], bars, priceOnly);
    expect(ctx.study.compareJoint(2).groups.map(g => g.total)).toEqual([1, 0, 0, 1]);
    expect(localView(ctx, 'chat', gained).reference).toBeUndefined();
    expect(localView(ctx, 'chat', gained).reply).toContain('Nemám odpovídající');
    const stable = study(15, [note, short], bars, [versions[0]]);
    expect(localView(stable, 'chat', 'Kolik nevzatých se shodou směru a close podle obou verzí dalo 1R?').reply)
      .toContain('Podle obou verzí · 1/1');
    expect(localView(stable, 'chat', 'Kolik nevzatých bez shody směru a close podle žádné verze dalo 2R?').reply)
      .toContain('Podle žádné verze · 0/1');
  });
  it('never counts advance knowledge, duplicate or replayed decisions as valid observations', () => {
    for (const ctx of [study(15, [note, note]), study(15, [{ ...note, replayed: true }]),
      study(15, [note], bars, [versions[0], { ...versions[1], time: t }]), study(15, [note], bars, plans)]) {
      expect(ctx.study.compareJoint(2).selected).toHaveLength(0);
      expect(localView(ctx, 'chat', lost).reference).toBeUndefined();
    }
  });
  it('distinguishes an uncertain sequence from a bad entry and an unexpired window', () => {
    expect(study(1).study.compareJoint(1).groups[0]).toMatchObject({ waiting: 1, known: 0 });
    for (const tape of [[bars[0], bar(1,104,98)], [bars[0], bars[2]]])
      expect(study(15, [note], tape).study.compareJoint(2).groups[0]).toMatchObject({ unknown: 1, known: 0 });
    for (const bad of [ { ...note, stopLoss: undefined }, { ...note, price: 99 }, { ...note, notedAtCursor: t + 60 } ])
      expect(study(15, [bad]).study.compareJoint(2).groups[0]).toMatchObject({ excluded: 1, known: 0 });
    expect(study(15, [note], [{ ...bars[0], high: 110.1 }, ...bars.slice(1)]).study.compareJoint(2).groups[0])
      .toMatchObject({ excluded: 1, known: 0 });
  });
  it('matches a truncated tape including on rewind and omits later revisions', () => {
    const later = { ...versions[0], id: 'future', created: 90, time: t + 960 };
    for (const i of [...Array.from({ length: 16 }, (_, j) => j), 3, 0, -1]) {
      const current = study(i, undefined, bars, [...versions, later]);
      const cut = study(i, undefined, bars.slice(0, i + 1));
      expect(mentorPrompt(current, lost)).toEqual(mentorPrompt(cut, lost));
      expect(localView(current, 'chat', lost)).toEqual(localView(cut, 'chat', lost));
      expect(current.study.compareJoint(1).groups[0].known).toBe(i === 15 ? 1 : 0);
    }
  });
  it('does not silently mix incompatible requests', () => {
    for (const extra of ['se štítkem Pozdě', 'podle přípravy NY', 'bez změny'])
      expect(localView(study(), 'chat', lost + ' ' + extra).reply).toContain('samostatně');
    expect(localView(study(), 'chat', lost.replace('2R','4R')).reply).toContain('umím porovnat');
  });
});

describe('Rozdíl mezi shodou s prvním plánem a výhradní shodou', () => {
  it('counts shared cases once in each inclusive query without adding them to the exclusive one', () => {
    const versions: Turn[] = [plan(t - 120, '99', 10), plan(t - 60, '101', 20)].map(p => ({
      ...p, plan: { ...p.plan!, bias: 'long' },
    }));
    // Before the revision the same rule applies on both sides. The second
    // skip occurs after the revision and only passes the first threshold.
    const early = { ...note, marketTime: t - 60, notedAtCursor: t - 60, recordedAt: 15, id: 'early' };
    const compare = (next: typeof bars[number]) =>
      mentorContext(t + 900, 'MNQ', [bar(-1), next, ...bars.slice(1)], [early, note], versions);
    // Both touches in the minute following the early skip are ambiguous.
    expect(compare(bars[0]).study.compareJoint(2, 'original').groups[0])
      .toMatchObject({ total: 2, hits: 1, known: 1, unknown: 1 });
    const ctx = compare(bar(0, 101, 97));
    const ask = (filter: string) => localView(ctx, 'chat', 'Kolik nevzatých dalo 2R, když seděl směr i close ' + filter + '?').reply;
    expect(ask('podle původního plánu')).toContain('včetně shody s oběma verzemi · 1/2');
    expect(ask('jen podle původního plánu')).toContain('Jen podle prvního plánu · 1/1');
    expect(ask('podle upraveného plánu')).toContain('včetně shody s oběma verzemi · 0/1');
    expect(ask('jen po změně')).toContain('Nemám odpovídající');
  });
});
