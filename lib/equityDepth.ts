/** Do kolika bodů se křivka kreslí jako jednotlivé dílky; nad tím by se slily do proužků. */
export const RELIEF_MAX_POINTS = 60;

export type EquityDepthView = 'relief' | 'ribbon';
export type StepTone = 'up' | 'down' | 'flat';

/** Krátké období = Reliéf (dílek na obchod), delší = Stuha. Počítají se kroky, ne počáteční bod. */
export const equityDepthView = (points: number): EquityDepthView => (points - 1 <= RELIEF_MAX_POINTS ? 'relief' : 'ribbon');

/** Barva dílku. Výplata není ztráta z obchodu, proto je neutrální. */
export const stepTone = (from: number, to: number, eventKind?: string): StepTone => {
  if (eventKind === 'payout') return 'flat';
  return to > from ? 'up' : to < from ? 'down' : 'flat';
};

/** Index bodu nejblíž pozici kurzoru; `null` mimo graf. V reliéfu patří každému kroku celý sloupec. */
export const pointAt = (x: number, left: number, width: number, count: number, view: EquityDepthView): number | null => {
  if (count < 2 || width <= 0 || x < left - 12 || x > left + width + 12) return null;
  const at = ((x - left) / width) * (count - 1);
  const index = view === 'relief' ? Math.floor(at) + 1 : Math.round(at);
  return Math.max(view === 'relief' ? 1 : 0, Math.min(count - 1, index));
};
