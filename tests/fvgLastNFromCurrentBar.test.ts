import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// FVG = posledních N od aktuální svíčky (Filip, 6. 12.): výběr nezávisí na záběru grafu
// a posun grafu FVG nepřepočítává, jen překreslí vrstvu.
const source = readFileSync(new URL('../components/CandleKitTradeChart.tsx', import.meta.url), 'utf8');
const derive = source.slice(source.indexOf('const deriveRenderedFvgs ='), source.indexOf('const deriveRenderedFvgsRef'));

describe('FVG posledních N od aktuální svíčky', () => {
  it('výběr nečte viditelný rozsah grafu', () => {
    expect(derive.length).toBeGreaterThan(100);
    expect(derive).not.toContain('getVisibleRange');
    expect(derive).not.toContain('viewport');
    expect(derive).toContain('.slice(-activeFvgLimit * 2)');
    expect(derive).toContain('.slice(-htfLimit * 2)');
  });

  it('posun grafu FVG nepřepočítává', () => {
    const handler = source.slice(source.indexOf('const handleVisibleRangeChange'), source.indexOf('if (expandingWindowRef.current) return;'));
    expect(handler).toContain('fvgPrimitiveRequestUpdateRef.current?.()');
    expect(handler).not.toContain('deriveRenderedFvgsRef');
  });
});
