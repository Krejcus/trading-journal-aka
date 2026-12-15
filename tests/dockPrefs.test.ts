import { describe, expect, it } from 'vitest';
import { DEFAULT_DOCK, DOCK_PAGES, dockAutoHides, moveInOrder, parseDockPrefs } from '../components/at-glass/dockPrefs';

const ids = DOCK_PAGES.map(p => p.id as string);

describe('nastavení skleněného docku', () => {
  it('bez uložené nebo s poškozenou hodnotou platí výchozí dock', () => {
    for (const raw of [null, '', '{', 'null', '5', '{"order":"x","hidden":3}']) expect(parseDockPrefs(raw)).toEqual(DEFAULT_DOCK);
  });
  it('neznámé a dvojité stránky zahodí, chybějící (nové) přidá na konec', () => {
    const r = parseDockPrefs('{"order":["lab","neznama","lab","dashboard"],"hidden":["live","neznama"],"autoHide":true}');
    expect(r.order.slice(0, 2)).toEqual(['lab', 'dashboard']);
    expect([...r.order].sort()).toEqual([...ids].sort());
    expect(r.hidden).toEqual(['live']);
    expect(r.autoHide).toBe(true);
  });
  it('nejde skrýt všechno', () => {
    expect(parseDockPrefs(JSON.stringify({ hidden: ids })).hidden).toEqual(DEFAULT_DOCK.hidden);
  });
  it('pořadí se mění po jednom místě a na krajích zůstane', () => {
    expect(moveInOrder(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveInOrder(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(moveInOrder(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
  });
  it('schovávání neplatí na LIVE, AI Coach a v Deníku', () => {
    const on = { ...DEFAULT_DOCK, autoHide: true };
    expect(['live', 'ai', 'journal'].some(p => dockAutoHides(on, p))).toBe(false);
    expect(dockAutoHides(on, 'dashboard')).toBe(true);
    expect(dockAutoHides(DEFAULT_DOCK, 'dashboard')).toBe(false);
  });
});
