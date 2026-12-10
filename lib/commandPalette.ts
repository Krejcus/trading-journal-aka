import type { Trade } from '../types';

/**
 * Paleta příkazů (⌘K / Ctrl+K): fuzzy hledání stránek, akcí a obchodů.
 * Jen navigace a otevírání — paleta nikdy neposílá příkazy brokerovi.
 */

export interface PaletteCommand {
  id: string;
  group: 'Stránky' | 'Akce' | 'Obchody';
  title: string;
  subtitle?: string;
  keywords?: string;
  shortcut?: string;
}

/** Odstraní diakritiku a velikost písmen. */
export const normalizeText = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Skóre shody: celé slovo / začátek slova > podřetězec > písmena v pořadí.
 * 0 = žádná shoda. Dotaz s víc slovy musí sedět každým slovem.
 */
export function matchScore(query: string, haystack: string): number {
  const q = normalizeText(query).trim();
  if (!q) return 1;
  const h = normalizeText(haystack);
  let total = 0;
  for (const word of q.split(/\s+/)) {
    const index = h.indexOf(word);
    if (index >= 0) {
      const atWordStart = index === 0 || /[\s\-·/(]/.test(h[index - 1]);
      total += atWordStart ? 3 : 2;
      continue;
    }
    // Písmena v pořadí (zkratky typu „dsh“ → dashboard).
    let at = 0;
    for (const ch of word) { at = h.indexOf(ch, at); if (at < 0) return 0; at += 1; }
    total += 1;
  }
  return total;
}

export function rankCommands<T extends PaletteCommand>(commands: readonly T[], query: string, limit = 50): T[] {
  if (!query.trim()) return commands.filter(c => c.group !== 'Obchody').slice(0, limit);
  return commands
    .map((command, index) => ({ command, index, score: matchScore(query, `${command.title} ${command.subtitle ?? ''} ${command.keywords ?? ''}`) }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score || groupRank(a.command.group) - groupRank(b.command.group) || a.index - b.index)
    .slice(0, limit)
    .map(x => x.command);
}

const groupRank = (g: PaletteCommand['group']) => (g === 'Stránky' ? 0 : g === 'Akce' ? 1 : 2);

const money = (n: number) => `${n >= 0 ? '+' : '−'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;

/** Obchody jako příkazy (nejnovější první, nevzaté se označí). */
export function tradeCommands(trades: readonly Trade[], max = 400): Array<PaletteCommand & { tradeId: string | number }> {
  return [...trades]
    .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
    .slice(0, max)
    .map(t => {
      const day = typeof t.date === 'string' ? t.date.slice(0, 10) : '';
      const [y, m, d] = day.split('-');
      const czDay = y && m && d ? `${Number(d)}. ${Number(m)}. ${y}` : day;
      const symbol = (t.instrument || t.symbol || '').toUpperCase();
      const missed = t.executionStatus === 'Missed';
      return {
        id: `trade:${t.id}`,
        tradeId: t.id,
        group: 'Obchody' as const,
        title: `${symbol || 'Obchod'} ${t.direction === 'Short' ? 'Short' : 'Long'} ${missed ? '(nevzatý)' : money(t.pnl || 0)}`,
        subtitle: [czDay, t.time, t.signal].filter(Boolean).join(' · '),
        keywords: [day, t.signal, ...(t.emotions ?? []), ...(t.mistakes ?? []), ...(t.tags ?? []), t.pnl > 0 ? 'win vyhra zisk' : t.pnl < 0 ? 'loss ztrata' : 'be'].filter(Boolean).join(' '),
      };
    });
}
