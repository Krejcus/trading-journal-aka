const FRAME = 16;   // čočka stihne vyjet dřív, než se začne vykreslovat stránka
const SERIES = 600; // kratší odstup = rychlé překlikávání
const SETTLE = 240; // po sérii se přepne, až klikání na chvíli ustane

/** Za kolik ms po kliknutí v docku přepnout stránku, podle odstupu od předchozího kliknutí. */
export const switchDelay = (sinceLast: number) => (sinceLast < SERIES ? SETTLE : FRAME);
