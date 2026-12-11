/** Čistá logika výběru nových widgetů v banneru (bez Reactu). */
export interface PickerWidget { id: string; label: string; category: string; description?: string }

/** Doporučené widgety, které banner předvybere (jen ty, které na ploše chybí). */
export const RECOMMENDED_WIDGET_IDS = ['today_briefing', 'trader_score', 'data_rules', 'auto_insights', 'review_queue', 'weekly_review'] as const;

/** Výchozí výběr: doporučené widgety, které jsou mezi chybějícími, v pořadí nabídky. */
export function initialWidgetSelection(missing: readonly string[]): string[] {
  const rec = new Set<string>(RECOMMENDED_WIDGET_IDS);
  return missing.filter(id => rec.has(id));
}

/** Seskupí widgety podle kategorie; pořadí kategorií i widgetů drží pořadí vstupu. */
export function groupWidgetsByCategory<T extends PickerWidget>(widgets: readonly T[]): { category: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const w of widgets) {
    const list = groups.get(w.category);
    if (list) list.push(w); else groups.set(w.category, [w]);
  }
  return [...groups].map(([category, items]) => ({ category, items }));
}

/** Přepne jeden widget ve výběru. */
export function toggleWidgetSelection(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id];
}

/** Vybrané id seřazené podle pořadí nabídky a jen z nabídky (to se předá do addWidgetsAtEnd). */
export function orderedSelection(options: readonly string[], selected: readonly string[]): string[] {
  const set = new Set(selected);
  return options.filter(id => set.has(id));
}
