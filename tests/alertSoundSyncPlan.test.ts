import { describe, expect, it } from 'vitest';
import { parseSyncedTones, planSoundSync, sameTones } from '../lib/alertSoundSyncPlan';
import { isAlertTone } from '../lib/priceAlertTones';

const remote = (id: string) => ({ id, name: `zvuk ${id}`, path: `u/${id}` });

describe('synchronizace vlastních zvuků mezi zařízeními', () => {
  it('nové zařízení stáhne všechno ze serveru', () => {
    const plan = planSoundSync([], [remote('a'), remote('b')], []);
    expect(plan.download.map(item => item.id)).toEqual(['a', 'b']);
    expect(plan.upload).toEqual([]);
    expect(plan.removeLocal).toEqual([]);
  });

  it('zvuky z doby před synchronizací se nahrají, nic se nemaže', () => {
    const plan = planSoundSync([{ id: 'starý', name: 'Starý' }], [], []);
    expect(plan.upload.map(item => item.id)).toEqual(['starý']);
    expect(plan.removeLocal).toEqual([]);
  });

  it('zvuk smazaný na jiném zařízení zmizí i tady, nenahraje se znovu', () => {
    const plan = planSoundSync([{ id: 'a', name: 'A', synced: true }, { id: 'b', name: 'B', synced: true }], [remote('b')], []);
    expect(plan.removeLocal).toEqual(['a']);
    expect(plan.upload).toEqual([]);
    expect(plan.download).toEqual([]);
  });

  it('smazání bez spojení se dožene: server zvuk ztratí a zpátky se nestáhne', () => {
    const plan = planSoundSync([], [remote('a')], ['a']);
    expect(plan.removeRemote.map(item => item.id)).toEqual(['a']);
    expect(plan.download).toEqual([]);
  });

  it('stejný zvuk na obou stranách se jen označí, nic se nepřenáší', () => {
    const plan = planSoundSync([{ id: 'a', name: 'A' }], [remote('a')], []);
    expect(plan).toEqual({ download: [], upload: [], markSynced: ['a'], removeLocal: [], removeRemote: [] });
  });
});

describe('volba tónů pro všechna zařízení', () => {
  it('čte jen platné tóny, zbytek je „bez volby“', () => {
    expect(parseSyncedTones({ fillTone: 'custom:abc', slTone: 'neexistuje', tpTone: 7 }, isAlertTone)).toEqual({ fillTone: 'custom:abc', slTone: null, tpTone: null });
    expect(parseSyncedTones(null, isAlertTone)).toBeNull();
    expect(parseSyncedTones('x', isAlertTone)).toBeNull();
  });
  it('porovnání voleb', () => {
    const a = { fillTone: null, slTone: 'custom:x', tpTone: null };
    expect(sameTones(a, { ...a })).toBe(true);
    expect(sameTones(a, { ...a, tpTone: 'custom:y' })).toBe(false);
  });
});
