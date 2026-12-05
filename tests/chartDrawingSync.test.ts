import { describe, expect, it, vi } from 'vitest';
import type { Drawing } from '@getcandlekit/charts';
import { DRAFT_PREVIEW_ID, installWorkspaceDrawingSync } from '../services/chartDrawingSync';
import { runExternalDrawingApply } from '../lib/drawingApplyGuard';

const drawing = (id: string, price = 100): Drawing => ({
  id,
  tool: 'TrendLine',
  points: [{ time: 60, price }, { time: 120, price: price + 1 }],
  style: { color: '#2962ff', width: 1, dashed: false, fill: 'transparent' },
});

const engine = (initial: Drawing[] = []) => {
  let drawings = initial;
  let draft: Drawing | null = null;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach(listener => listener());
  return {
    getDrawings: () => drawings,
    getDraft: () => draft,
    getById: (id: string) => drawings.find(item => item.id === id),
    setPoints: vi.fn((id: string, points: Drawing['points']) => {
      const found = drawings.find(item => item.id === id);
      if (!found) return;
      found.points = points;
      emit();
    }),
    remove: (id: string) => {
      drawings = drawings.filter(item => item.id !== id);
      emit();
    },
    import: vi.fn((json: string) => {
      drawings = JSON.parse(json) as Drawing[];
      emit();
    }),
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    mutate(next: Drawing[]) {
      drawings = next;
      emit();
    },
    /** Napodobuje rozkreslenou kresbu: engine emituje při každém pohybu. */
    setDraft(next: Drawing | null) {
      draft = next;
      emit();
    },
  };
};

describe('workspace drawing sync', () => {
  it('merges existing manual drawings when sync is enabled', () => {
    const first = engine([drawing('first')]);
    const second = engine([drawing('second')]);

    const cleanup = installWorkspaceDrawingSync([first, second]);

    expect(first.getDrawings().map(item => item.id)).toEqual(['first', 'second']);
    expect(second.getDrawings().map(item => item.id)).toEqual(['first', 'second']);
    cleanup();
  });

  it('mirrors create, edit and delete changes to every chart', () => {
    const first = engine();
    const second = engine();
    const cleanup = installWorkspaceDrawingSync([first, second]);

    first.mutate([drawing('shared')]);
    expect(second.getDrawings()).toEqual([drawing('shared')]);

    second.mutate([drawing('shared', 125)]);
    expect(first.getDrawings()).toEqual([drawing('shared', 125)]);

    first.mutate([]);
    expect(second.getDrawings()).toEqual([]);
    cleanup();
  });

  it('preserves generated overlays independently on each chart', () => {
    const firstAuto = drawing('auto-first');
    const secondAuto = drawing('auto-second');
    const first = engine([firstAuto]);
    const second = engine([secondAuto]);
    const cleanup = installWorkspaceDrawingSync([first, second]);

    first.mutate([firstAuto, drawing('manual')]);

    expect(first.getDrawings().map(item => item.id)).toEqual(['auto-first', 'manual']);
    expect(second.getDrawings().map(item => item.id)).toEqual(['auto-second', 'manual']);
    cleanup();
  });

  it('ukazuje rozkreslenou kresbu v ostatních panelech už během kreslení', () => {
    const first = engine();
    const second = engine();
    const cleanup = installWorkspaceDrawingSync([first, second]);

    first.setDraft({ ...drawing('draft-1'), points: [{ time: 60, price: 100 }, { time: 90, price: 105 }] });

    expect(second.getDrawings().map(item => item.id)).toEqual([DRAFT_PREVIEW_ID]);
    expect(second.getDrawings()[0].points).toEqual([{ time: 60, price: 100 }, { time: 90, price: 105 }]);

    // Další pohyb myší už jen posune body, panel se nepřenačítá celý.
    second.import.mockClear();
    first.setDraft({ ...drawing('draft-1'), points: [{ time: 60, price: 100 }, { time: 120, price: 111 }] });

    expect(second.setPoints).toHaveBeenCalledWith(DRAFT_PREVIEW_ID, [{ time: 60, price: 100 }, { time: 120, price: 111 }]);
    expect(second.import).not.toHaveBeenCalled();
    cleanup();
  });

  it('po dokreslení nahradí náhled skutečnou kresbou', () => {
    const first = engine();
    const second = engine();
    const cleanup = installWorkspaceDrawingSync([first, second]);

    first.setDraft(drawing('draft-1'));
    expect(second.getDrawings().map(item => item.id)).toEqual([DRAFT_PREVIEW_ID]);

    // Engine při commitu zahodí draft a přidá hotovou kresbu.
    first.mutate([drawing('hotova')]);
    first.setDraft(null);

    expect(second.getDrawings().map(item => item.id)).toEqual(['hotova']);
    cleanup();
  });

  it('zrušené kreslení náhled odstraní', () => {
    const first = engine();
    const second = engine([drawing('vlastni')]);
    const cleanup = installWorkspaceDrawingSync([first, second]);

    first.setDraft(drawing('draft-1'));
    expect(second.getDrawings().map(item => item.id)).toEqual(['vlastni', DRAFT_PREVIEW_ID]);

    first.setDraft(null);

    expect(second.getDrawings().map(item => item.id)).toEqual(['vlastni']);
    cleanup();
  });

  it('náhled se nesynchronizuje zpět jako kresba uživatele', () => {
    const first = engine();
    const second = engine();
    const third = engine();
    const cleanup = installWorkspaceDrawingSync([first, second, third]);

    first.setDraft(drawing('draft-1'));

    expect(first.getDrawings()).toEqual([]);
    expect(second.getDrawings().map(item => item.id)).toEqual([DRAFT_PREVIEW_ID]);
    expect(third.getDrawings().map(item => item.id)).toEqual([DRAFT_PREVIEW_ID]);
    cleanup();
  });

  it('úklid synchronizace smaže i zapomenutý náhled', () => {
    const first = engine();
    const second = engine();
    const cleanup = installWorkspaceDrawingSync([first, second]);

    first.setDraft(drawing('draft-1'));
    cleanup();

    expect(second.getDrawings()).toEqual([]);
  });

  it('rozdílný intervalSeconds u pozic nespustí kolotoč mezi panely', () => {
    // Každý panel si interval srovnává na svůj timeframe. Kdyby ho otisk bral
    // jako změnu kresby, panely by si úpravu donekonečna přeposílaly.
    const positionAt = (intervalSeconds: number): Drawing => ({
      id: 'pozice',
      tool: 'LongPosition',
      points: [{ time: 60, price: 100 }],
      style: {
        color: '#787b86', width: 1, dashed: false, fill: null,
        position: { intervalSeconds, initialBars: 6 },
      },
    } as unknown as Drawing);

    const first = engine([positionAt(60)]);
    const second = engine([positionAt(300)]);
    const cleanup = installWorkspaceDrawingSync([first, second]);

    (second.import as ReturnType<typeof vi.fn>).mockClear();
    // Panel si po synchronizaci srovnal interval na svůj — to druhý panel
    // zajímat nesmí.
    first.mutate([positionAt(60)]);

    expect(second.import).not.toHaveBeenCalled();
    cleanup();
  });

  it('skutečná změna pozice se přenese i tak', () => {
    const positionAt = (price: number): Drawing => ({
      id: 'pozice',
      tool: 'LongPosition',
      points: [{ time: 60, price }],
      style: {
        color: '#787b86', width: 1, dashed: false, fill: null,
        position: { intervalSeconds: 60, initialBars: 6 },
      },
    } as unknown as Drawing);

    const first = engine([positionAt(100)]);
    const second = engine([positionAt(100)]);
    const cleanup = installWorkspaceDrawingSync([first, second]);

    (second.import as ReturnType<typeof vi.fn>).mockClear();
    first.mutate([positionAt(250)]);

    // Kontrakt je propagace, ne mechanismus: posun bodů smí jet i levnou
    // cestou přes setPoints místo plného importu.
    expect(second.getDrawings()[0].points[0].price).toBe(250);
    cleanup();
  });
});
describe('rychlá cesta pro tažení', () => {
  it('posun bodů existující kresby zrcadlí přes setPoints, ne plným importem', () => {
    const first = engine([drawing('shared')]);
    const second = engine([drawing('shared')]);
    const cleanup = installWorkspaceDrawingSync([first, second]);
    first.import.mockClear();
    second.import.mockClear();
    second.setPoints.mockClear();

    // Simulace tažení: 30 pohybů myši, mění se jen body.
    for (let step = 1; step <= 30; step += 1) {
      first.mutate([drawing('shared', 100 + step)]);
    }

    expect(second.getDrawings()[0].points[0].price).toBe(130);
    expect(second.import).not.toHaveBeenCalled();
    expect(second.setPoints).toHaveBeenCalledTimes(30);
    cleanup();
  });

  it('změna stylu nebo přidání kresby jde dál plným importem', () => {
    const first = engine([drawing('shared')]);
    const second = engine([drawing('shared')]);
    const cleanup = installWorkspaceDrawingSync([first, second]);
    second.import.mockClear();

    const restyled = drawing('shared');
    restyled.style = { ...restyled.style, color: '#ff0000' };
    first.mutate([restyled]);
    expect(second.import).toHaveBeenCalledTimes(1);
    expect(second.getDrawings()[0].style.color).toBe('#ff0000');

    first.mutate([restyled, drawing('another')]);
    expect(second.import).toHaveBeenCalledTimes(2);
    expect(second.getDrawings().map(item => item.id)).toEqual(['shared', 'another']);
    cleanup();
  });

  it('kresba chybějící v cílovém panelu vynutí plný import, ne ztracený setPoints', () => {
    const first = engine([drawing('shared')]);
    const second = engine([drawing('shared')]);
    const cleanup = installWorkspaceDrawingSync([first, second]);
    // Cíl o kresbu přišel mimo sync (např. neúspěšný import) — fast path nesmí
    // poslat setPoints do prázdna.
    second.mutate?.([]);
    second.import.mockClear();
    first.mutate([drawing('shared', 111)]);
    expect(second.getDrawings().map(item => item.id)).toEqual(['shared']);
    cleanup();
  });
});

describe('panely se sdílenou vrstvou kreseb (structural: false)', () => {
  const now = (flush: () => void) => { flush(); return () => undefined; };

  it('neslévá ani neimportuje celé sady — přidání a mazání nechá na vrstvě', () => {
    const first = engine([drawing('a')]);
    const second = engine([]);
    const cleanup = installWorkspaceDrawingSync([first, second], now, { structural: false });
    expect(second.getDrawings()).toEqual([]);
    first.mutate([drawing('a'), drawing('b')]);
    first.mutate([drawing('b')]);
    expect(second.import).not.toHaveBeenCalled();
    expect(second.getDrawings()).toEqual([]);
    cleanup();
  });

  it('rozkreslenou kresbu ukáže v ostatních panelech hned', () => {
    const first = engine([]);
    const second = engine([]);
    const cleanup = installWorkspaceDrawingSync([first, second], now, { structural: false });
    first.setDraft(drawing('rozkreslena', 200));
    expect(second.getById(DRAFT_PREVIEW_ID)?.points[0].price).toBe(200);
    first.setDraft(null);
    expect(second.getById(DRAFT_PREVIEW_ID)).toBeUndefined();
    cleanup();
  });

  it('tah bodů posune kresbu jen v panelech, které ji mají', () => {
    const first = engine([drawing('a', 100)]);
    const second = engine([drawing('a', 100)]);
    const narrow = engine([]);
    const cleanup = installWorkspaceDrawingSync([first, second, narrow], now, { structural: false });
    first.mutate([drawing('a', 150)]);
    expect(second.getById('a')?.points[0].price).toBe(150);
    expect(second.import).not.toHaveBeenCalled();
    expect(narrow.setPoints).not.toHaveBeenCalled();
    expect(narrow.getDrawings()).toEqual([]);
    cleanup();
  });
});

describe('ozvěna při rychlém tažení', () => {
  const now = (flush: () => void) => { flush(); return () => undefined; };

  it('změnu, kterou do panelu zapsala vrstva, nezrcadlí zpět do taženého panelu', () => {
    const dragged = engine([drawing('box', 100)]);
    const other = engine([drawing('box', 100)]);
    const cleanup = installWorkspaceDrawingSync([dragged, other], now, { structural: false });
    dragged.mutate([drawing('box', 150)]);
    expect(other.getById('box')?.points[0].price).toBe(150);
    dragged.mutate([drawing('box', 180)]);
    // Vrstva doručí do druhého panelu svou (starší) polohu.
    runExternalDrawingApply(() => other.setPoints('box', drawing('box', 150).points));
    expect(dragged.getById('box')?.points[0].price).toBe(180);
    cleanup();
  });
});
