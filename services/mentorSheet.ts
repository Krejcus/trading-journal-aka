/**
 * Rozhovor na telefonu: jedna hodnota `open` (1 otevřeno, 0 v hlavě mentora) řídí tvar skla, obsah i graf.
 * Tady jsou jen výpočty, kreslení je v components/mentorGlass.ts a tah prstem v components/MentorSheet.tsx.
 */
export const clamp = (value: number, low = 0, high = 1): number => Math.max(low, Math.min(high, value));
export const mix = (a: number, b: number, part: number): number => a + (b - a) * part;
export const smooth = (from: number, to: number, value: number): number => { const q = clamp((value - from) / (to - from)); return q * q * (3 - 2 * q); };

/** Místo otevřeného rozhovoru a střed hlavy sbaleného mentora, oboje v souřadnicích vrstvy. */
export interface SheetFrame { left: number; top: number; right: number; bottom: number; headX: number; headY: number }
export interface SheetShape { x: number; y: number; w: number; h: number; r: number }
export const HEAD_R = 34;

/** Horní hrana jde s prstem, boky se stahují až ke konci a spodek se zvedne naposledy. */
export function sheetShape(open: number, frame: SheetFrame): SheetShape {
  const c = clamp(open), R = HEAD_R, sides = 1 - (1 - c) ** 2.6;
  const y = mix(frame.headY - R, frame.top, open), x = mix(frame.headX - R, frame.left, sides), right = mix(frame.headX + R, frame.right, sides);
  const bottom = Math.max(mix(frame.headY + R, frame.bottom, 1 - (1 - c) ** 4), y + 2 * R), w = right - x, h = bottom - y;
  return { x, y, w, h, r: Math.min(mix(R, 22, smooth(0.25, 0.9, c)) + 26 * Math.sin(Math.PI * c), w / 2, h / 2) };
}

export interface SheetMotion { open: number; push: number }
/** Pružina k cíli. Vrátí `true`, jakmile dojela. */
export function settle(motion: SheetMotion, to: number, dt: number): boolean {
  for (let i = 0; i < 4; i++) {
    motion.push += (-240 * (motion.open - to) - 21 * motion.push) * dt / 4;
    motion.open += motion.push * dt / 4;
  }
  if (Math.abs(motion.open - to) >= 0.0008 || Math.abs(motion.push) >= 0.01) return false;
  motion.open = to; motion.push = 0;
  return true;
}

/** Kolik je otevřeno, když prst ujel o `moved` pixelů dolů. Za krajem klade odpor. */
export function pulled(from: number, moved: number, path: number): number {
  const open = from - moved / Math.max(1, path);
  return open > 1 ? 1 + (open - 1) * 0.18 : open < 0 ? open * 0.18 : open;
}
/** Po puštění rozhodne poloha i rychlost prstu. */
export const staysOpen = (open: number, push: number): boolean => open + push * 0.16 >= 0.5;
