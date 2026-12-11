import { describe, expect, it } from 'vitest';
import { WHATS_NEW, WHATS_NEW_SEEN_KEY, WHATS_NEW_VERSION, isWhatsNewSeen, markWhatsNewSeen, whatsNewItemCount } from '../lib/whatsNew';

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };

describe('whatsNew', () => {
  it('verze a klíč', () => {
    expect(WHATS_NEW_VERSION).toBe('2026-12-11');
    expect(WHATS_NEW_SEEN_KEY).toBe('alphatrade:whats-new:seen');
  });

  it('struktura: skupiny ve správném pořadí, každá položka má název a jednu větu', () => {
    expect(WHATS_NEW.map(g => g.id)).toEqual(['dashboard', 'history', 'journal', 'calendar', 'palette', 'speed']);
    expect(new Set(WHATS_NEW.map(g => g.id)).size).toBe(WHATS_NEW.length);
    for (const g of WHATS_NEW) {
      expect(g.title.length).toBeGreaterThan(0);
      expect(g.where.length).toBeGreaterThan(0);
      expect(g.items.length).toBeGreaterThan(0);
      for (const it of g.items) {
        expect(it.title.trim()).not.toBe('');
        expect(it.text.trim()).toMatch(/[.!]$/);
        expect(it.text.length).toBeLessThan(140);
      }
    }
    const dash = WHATS_NEW[0].items.map(i => i.title);
    for (const t of ['Dnešní briefing', 'Pravidla z dat', 'Automatické postřehy', 'K rozboru', 'Týdenní review', 'Cena chyb', 'Playbook', 'Srovnání účtů']) expect(dash).toContain(t);
    expect(WHATS_NEW[1].items.map(i => i.title)).toEqual(expect.arrayContaining(['Filtr Rizikové chování', 'Podobné obchody']));
    expect(whatsNewItemCount()).toBe(WHATS_NEW.reduce((n, g) => n + g.items.length, 0));
  });

  it('viděno: nové úložiště není viděno, po označení ano', () => {
    const s = mem();
    expect(isWhatsNewSeen(s)).toBe(false);
    markWhatsNewSeen(s);
    expect(s.getItem(WHATS_NEW_SEEN_KEY)).toBe(WHATS_NEW_VERSION);
    expect(isWhatsNewSeen(s)).toBe(true);
  });

  it('starší viděná verze znovu ukáže štítek', () => {
    const s = mem();
    markWhatsNewSeen(s, '2026-11-01');
    expect(isWhatsNewSeen(s)).toBe(false);
    expect(isWhatsNewSeen(s, '2026-11-01')).toBe(true);
  });

  it('bez úložiště nebo s chybou: tváří se jako viděno a nehází', () => {
    expect(isWhatsNewSeen(null)).toBe(true);
    const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
    expect(isWhatsNewSeen(broken)).toBe(true);
    expect(() => markWhatsNewSeen(broken)).not.toThrow();
    expect(() => markWhatsNewSeen(null)).not.toThrow();
  });
});
