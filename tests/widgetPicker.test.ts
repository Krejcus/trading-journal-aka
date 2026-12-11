import { describe, it, expect } from 'vitest';
import { initialWidgetSelection, groupWidgetsByCategory, toggleWidgetSelection, orderedSelection } from '../lib/widgetPicker';

describe('widgetPicker', () => {
  it('předvybere jen chybějící doporučené widgety v pořadí nabídky', () => {
    expect(initialWidgetSelection(['underwater', 'weekly_review', 'trader_score', 'hold_time'])).toEqual(['weekly_review', 'trader_score']);
    expect(initialWidgetSelection(['underwater'])).toEqual([]);
  });
  it('seskupí podle kategorie a zachová pořadí', () => {
    const g = groupWidgetsByCategory([
      { id: 'a', label: 'A', category: 'Analýza' }, { id: 'b', label: 'B', category: 'Chování' }, { id: 'c', label: 'C', category: 'Analýza' },
    ]);
    expect(g.map(x => x.category)).toEqual(['Analýza', 'Chování']);
    expect(g[0].items.map(x => x.id)).toEqual(['a', 'c']);
  });
  it('přepíná výběr a vrací ho v pořadí nabídky bez cizích id', () => {
    let s = toggleWidgetSelection([], 'c');
    s = toggleWidgetSelection(s, 'a');
    expect(orderedSelection(['a', 'b', 'c'], [...s, 'zz'])).toEqual(['a', 'c']);
    expect(toggleWidgetSelection(s, 'c')).toEqual(['a']);
  });
});
