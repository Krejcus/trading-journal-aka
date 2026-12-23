import type { PlaybookView, PlaybookData } from './replayPlaybook';

// Deliberately a closed vocabulary. A reusable rule can never carry a day,
// direction for that day, price, outcome, identifier or user/model text.
// Textual explanations and their revisions always stay on the replay clock.
export const principles = {
  bias5: ['Kontext', 'Směr čtu z 5m struktury.', /\b(?:5\s*m(?:in\w*)?|petimin\w*)\b/],
  bias15: ['Kontext', 'Směr ověřuji na 15m.', /\b15\s*m(?:in\w*)?\b/],
  bias1h: ['Kontext', 'Sleduji i hodinovou strukturu.', /\b(?:1h|hodinov\w*)\b/],
  ny: ['Kontext', 'Pracuji s plánem pro New York.', /\b(?:ny|new york)\b/],
  dev1: [
    'Kontext',
    'Sleduji reakci na první odchylku VWAP.',
    /(?:\b(?:1\.?|prvni|jedn\w*)\s*(?:devia|odchyl|sigma|σ)|[±+\-]1σ)/,
  ],
  dev2: [
    'Kontext',
    'Sleduji reakci na druhou odchylku VWAP.',
    /(?:\b(?:2\.?|druh\w*)\s*(?:devia|odchyl|sigma|σ)|[±+\-]2σ)/,
  ],
  sweep: ['Kontext', 'Sleduji výběr likvidity.', /sweep|vybr\w* likvid|vyber likvid|vybran\w* (?:high|low)/],
  fractal: ['Kontext', 'Sleduji potvrzené fraktály n = 2.', /fraktal|fractal/],
  trend: ['Kontext', 'Trendová čára vymezuje moji strukturu.', /trendov|trend\s*line/],
  box: ['Kontext', 'Ručně zakreslený box značí oblast zájmu.', /zon\w* zajmu|oblast\w* zajmu|\bpoi\b/],
  horizontal: ['Kontext', 'Vodorovná linka označuje úroveň likvidity.', /link\w*.*likvid|likvid\w*.*link/],
  choch: ['Potvrzení', 'Čekám na změnu struktury (CHoCH).', /choch|zmen\w* (?:trzni )?struktur|\bmss\b/],
  bos: ['Potvrzení', 'Čekám na průraz struktury (BOS).', /\bbos\b|pruraz\w* struktur/],
  close: [
    'Potvrzení',
    'Čekám na uzavření potvrzující svíčky.',
    /(?:cek\w*|po|az) (?:na )?(?:close|uzavren|zavren)/,
  ],
  trigger1: ['Vstup', 'Vstup hledám na 1m.', /\b1\s*m(?:in\w*)?\b/],
  fvg: ['Vstup', 'Pro vstup hledám návrat do FVG.', /\bfvg\b|fair value gap/],
  fvg5: ['Vstup', 'Zónu FVG vybírám na 5m.', /\b(?:5\s*m\s*fvg|fvg (?:na )?5\s*m)\b/],
  retest: ['Vstup', 'Vstupuji až při retestu úrovně.', /\bretest|zpetn\w* test/],
  noLate: ['Filtr', 'Vynechávám opožděné vstupy.', /pozd\w*|nestih|ujel/],
  noCounter: ['Filtr', 'Vynechávám vstupy proti směru vyššího rámce.', /proti (?:trend|smer|bias)/],
  stopSwing: [
    'Riziko',
    'SL dávám za strukturu nebo swing.',
    /(?:\bsl\b|stop\w*)[^.,\n]{0,32}(?:struktur|swing|fraktal|high|low)/,
  ],
  stopZone: ['Riziko', 'SL dávám za hranici zóny.', /(?:\bsl\b|stop\w*)[^.,\n]{0,25}(?:zon|fvg)/],
  tpVwap: [
    'Cíl',
    'Jako cíl používám VWAP.',
    /(?:\btp\b|cil\w*|target\w*|profit\w*)[^.,\n]{0,32}vwap|vwap (?:jako |je )?(?:cil|tp)\b/,
  ],
  tpLiquidity: [
    'Cíl',
    'Cíl hledám u likvidity.',
    /(?:\btp\b|cil\w*|target\w*)[^.,\n]{0,32}(?:likvid|high|low)/,
  ],
} as const;
export type Principle = keyof typeof principles;
export const principleKeys = Object.keys(principles) as Principle[];
export function isMethod(value: unknown): value is Principle[] {
  return (
    Array.isArray(value) &&
    value.length <= principleKeys.length &&
    value.every((k) => typeof k === 'string' && Object.hasOwn(principles, k)) &&
    new Set(value).size === value.length
  );
}
export function methodText(keys?: Principle[]) {
  if (!keys?.length || !isMethod(keys)) return;
  return principleKeys.filter((k) => keys.includes(k)).map((k) => principles[k][1]);
}
export function setMethod(data: PlaybookData, keys: Principle[], add: boolean) {
  if (!isMethod(keys) || !keys.length) return data;
  const before = data.method ?? [];
  const method = principleKeys.filter((k) => (keys.includes(k) ? add : before.includes(k)));
  return { ...data, method };
}
export function normalizeReason(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}
export function mentions(text: string) {
  const clean = normalizeReason(text);
  return principleKeys.filter((k) => principles[k][2].test(clean));
}
export function candidates(view: PlaybookView) {
  const source = view.groups.flatMap((g) => g.examples.map((e) => ({ e, keys: mentions(e.reason) })));
  const rules = [view.general, ...view.groups.map((g) => g.rule)].flatMap((r) => (r ? mentions(r.text) : []));
  return principleKeys.map((key) => {
    const examples = source.filter((s) => s.keys.includes(key)).map((s) => s.e);
    const distinct = (skip: boolean) =>
      new Set(examples.filter((e) => (e.origin === 'skip') === skip).map((e) => [e.time, e.side].join('/')))
        .size;
    const taken = distinct(false),
      skipped = distinct(true);
    const status = view.method?.includes(key)
      ? 'Potvrzeno'
      : skipped
        ? 'Upřesnit'
        : taken || rules.includes(key)
          ? 'Hypotéza'
          : 'Volitelné';
    return { key, taken, skipped, status };
  });
}
