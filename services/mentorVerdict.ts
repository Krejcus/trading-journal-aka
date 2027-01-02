/**
 * Mentorův verdikt ke vstupu: jasné „beru“ nebo „neberu“, které stojí na začátku odpovědi,
 * a počítání, jak často měl pravdu. Verdikt zapisuje appka hned, takže ho výsledek obchodu nezmění.
 */
export type Verdict = 'take' | 'skip';
export const VERDICT_WORD: Record<Verdict, string> = { take: 'Beru', skip: 'Neberu' };

/** Slovo a hned za ním interpunkce nebo konec. „Beru to zpátky“ ani „Beru, ale“ verdikt není. */
const HEAD = /^[^\p{L}]*(ne)?beru\s*(?:[.!:–—-]+\s*|$)/iu;
export function readVerdict(text: string): { verdict?: Verdict; rest: string } {
  const found = HEAD.exec(text);
  return found ? { verdict: found[1] ? 'skip' : 'take', rest: text.slice(found[0].length).trim() } : { rest: text };
}

/** Co by mentor udělal s otevřenou pozicí. Bez jednoho z těch slov na začátku k ní nemá co říct. */
export type Manage = 'hold' | 'exit' | 'flip';
export const readManage = (text: string): Manage | undefined => {
  const word = /^[^\p{L}]*(drž|ven|otočit)\s*[.!:–—,-]/iu.exec(text)?.[1].toLowerCase();
  return word === 'drž' ? 'hold' : word === 'ven' ? 'exit' : word ? 'flip' : undefined;
};

/** Kolem nuly (BE, ruční zavření u vstupu) neříká, jestli měl mentor pravdu. */
const EVEN = 0.3;
export interface VerdictScore { n: number; right: number; even: number; r: number }
export type VerdictScores = Record<Verdict, VerdictScore>;
export const noScores = (): VerdictScores => ({ take: { n: 0, right: 0, even: 0, r: 0 }, skip: { n: 0, right: 0, even: 0, r: 0 } });
export function countVerdict(scores: VerdictScores, verdict: Verdict, r: number): void {
  const row = scores[verdict], even = Math.abs(r) < EVEN;
  row.n += 1; row.r += r;
  if (even) row.even += 1; else if (r > 0 === (verdict === 'take')) row.right += 1;
}
/** „měl jsem pravdu u 7 z 11 vstupů“. Bez rozhodnutého obchodu nic. */
export function scoreText(scores: VerdictScores): string {
  const n = scores.take.n + scores.skip.n, even = scores.take.even + scores.skip.even, decided = n - even;
  return decided ? `Zatím jsem měl pravdu u ${scores.take.right + scores.skip.right} z ${decided} ${decided === 1 ? 'vstupu' : 'vstupů'}${even ? `, ${even} skončilo kolem nuly` : ''}.` : '';
}
/** Totéž pro model, aby poznal, že moc přikyvuje. */
export const scoreData = ({ take, skip }: VerdictScores) => (take.n + skip.n === 0 ? undefined : Object.fromEntries(([['beru', take], ['neberu', skip]] as const)
  .map(([name, row]) => [name, { n: row.n, melJsiPravdu: row.right, kolemNuly: row.even, soucetR: Math.round(row.r * 10) / 10 }])));

export const VERDICT_TASK = [
  'Ke vstupu, který jsem zadal, začni say jedním slovem s tečkou: „Beru.“ nebo „Neberu.“ Potom jedna krátká věta do 90 znaků: u Neberu důvod, který rozhodl, u Beru největší riziko. Nejvýš jedna cena, žádný druhý důvod, bez počítání.',
  'Rozhoduj, jako bys riskoval svoje peníze: napřed najdi nejsilnější důvod proti a teprve potom řekni verdikt. Neberu platí, když vstup porušuje rules, po ztrátě jde o stejný směr bez nového zlomu, je proti mému plánu v den a sám jsi ho předtím neporadil, nebo důvody proti převažují a sám čekáš, že spíš nevyjde. Jediný level v cestě ani TP mimo level samy na Neberu nestačí: cena levely bere, řekni je jen jako důvod proti.',
  '„Beru, ale až“ neexistuje: když by ses přidal teprve po změně, je to Neberu a řekni tu změnu. SL přesně na swingu nebo o pár ticků vedle není důvod ani námitka, nezmiňuj to.',
  'verdikty říkají, jak často jsi měl zatím pravdu. Když ti beru nevychází, buď přísnější. Názor máš jediný: nepiš, že se hlídač, kód nebo kontrola plete, prostě řekni svůj.',
].join(' ');

/** Odpověď na vstup má být na jeden pohled. Co přeteče, schová se za „Víc“. */
const GLANCE = 200;
export function glance(text: string, limit = GLANCE): { lead: string; more: string } {
  if (text.length <= limit + 40) return { lead: text, more: '' };
  // Tečka v ceně nebo času konec věty není, za větou je mezera a velké písmeno nebo emoji.
  const ends = [...text.matchAll(/[.!?…](?:\s*\p{Extended_Pictographic}\ufe0f?)*(?=\s+(?:\p{Lu}|\p{Extended_Pictographic}))|\n/gu)].map(m => m.index + m[0].length);
  const cut = ends.findLast(end => end <= limit) ?? ends[0];
  return cut && cut < text.length ? { lead: text.slice(0, cut).trim(), more: text.slice(cut).trim() } : { lead: text, more: '' };
}
