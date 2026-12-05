/**
 * Pojistka proti ozvěně kreseb mezi panely.
 *
 * Kresbu do grafu propisují dvě cesty: přímé zrcadlení mezi panely layoutu
 * (`chartDrawingSync`) a sdílená vrstva (`chartDrawingLayer`). Změna, kterou
 * do enginu zapsala jedna z nich, není úprava uživatele — nesmí se znovu
 * zapsat do vrstvy ani zrcadlit dál. Jinak se při rychlém tažení starší poloha
 * z jiného panelu vrátila do panelu, kde uživatel táhne: kresba se zasekla,
 * uskočila zpět a pak dojela za myší.
 */
let depth = 0;

export const runExternalDrawingApply = <T,>(apply: () => T): T => {
  depth += 1;
  try {
    return apply();
  } finally {
    depth -= 1;
  }
};

/** Probíhá právě zápis kresby, který neudělal uživatel (zrcadlení / vrstva)? */
export const externalDrawingApplyActive = (): boolean => depth > 0;
