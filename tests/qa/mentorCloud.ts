// Mac a model pro zkušební stránku. `?ai=1` = připojeno, odpovědi jsou předepsané. Nic se nikam neposílá.
/** Odkaz na náhled parametry nést neumí, proto má sestavený soubor výchozí stav z `VITE_QA_QUERY` a za # jde připsat třeba `light`. */
export const query = new URLSearchParams(location.search || import.meta.env.VITE_QA_QUERY || '');
if (location.hash === '#light') query.set('theme', 'light');
export const macEvent = 'alphatrade:astra-desktop-change', personalOrigin = '', chartOrigin = '';
export const disconnectMac = () => {};
export const forgetMac = () => {};
export const resumeMac = async () => on();
export const openMac = async () => ({ owner: '' });
const on = () => query.has('ai');
export const hasMac = on;
export const canLink = on;
export class MentorFailure extends Error {}
export const cloudError = (reason: unknown) => (reason instanceof Error ? reason.message : 'Spojení se přerušilo.');
export const mentorStatus = async () => ({ configured: on(), plan: true, aside: on(), agent: query.has('agent') });
export const sendAgentData = async (_owner: string | null, _session: string, data: object, _signal: AbortSignal, mode = 'data') => { Object.assign(window, { [mode]: data }); return 0; };
/** `?ai=1&agent=1`: agent s Claudem. Napřed názor, potom výpočet a kresba. */
export async function askAgent(_owner: string | null, question: { message: string }, _signal: AbortSignal, show: (now: { text: string; tools: { name: string; input: Record<string, unknown> }[]; working?: string }) => void) {
  (window as unknown as { asked: object[] }).asked = [...((window as unknown as { asked?: object[] }).asked ?? []), question];
  const state = JSON.parse(/^Stav: (.*)$/m.exec(question.message)![1]), last = state.m1.at(-1), start = state.m1.at(-12);
  const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
  if (/Odpověz jediným řádkem/.test(question.message)) { await wait(700); return { text: 'Příště: bez odrazu od levelu nechám první zlom být.', tools: [] }; }
  const wish = /(?:čekám|chci) (long|short)/i.exec(question.message.split('Filip píše: ').at(-1)!)?.[1].toLowerCase();
  if (wish) return { text: `Beru to tak, že dnes chceš jen ${wish}y. Co ten plán zruší?`, tools: [{ name: 'navrhni_plan', input: { bias: wish, watch: [{ level: 'Asie low', side: wish, why: 'zlom struktury a 1m FVG' }] } }] };
  if (/Filip píše: .*bullish/.test(question.message)) return { text: 'Jo, ale long až po zavření nad posledním high.', tools: [{ name: 'navrhni_plan', input: { bias: 'long', watch: [] } }] };
  if (/Začíná okno a první mluvíš ty/.test(question.message)) { await wait(1500); return { text: 'Dnes bych šel long od Asie low, až se sebere a struktura se zlomí nahoru. Close pod ním to ruší.', tools: [{ name: 'navrhni_plan', input: { bias: 'long', watch: [{ level: 'Asie low', side: 'long', why: 'zlom struktury a 1m FVG' }] } }, { name: 'nakresli', input: { draw: [{ kind: 'zone', from: start[0], to: last[0], top: start[2], bottom: start[3], label: 'tady čekám' }] } }] }; }
  if (/Filip se neptá/.test(question.message) && query.has('bere')) return { text: 'Filip: vezme\nBeru. Odraz od VWAP a hned zlom, tohle bych si pustil 👀', tools: [] };
  if (/Filip se neptá|teprve otevřel/.test(question.message)) { await wait(400); show({ text: 'Filip: ne', tools: [] }); return { text: 'Filip: nevezme\n-', tools: [] }; }
  if (/připrav/i.test(question.message.split('Filip píše: ')[1] ?? '')) {
    const price = state.price, up = !/short/i.test(question.message), dir = up ? 1 : -1;
    return { text: 'Připravil jsem limit na hranu FVG, SL za swing a TP na deviaci 🎯 Zadat ho musíš ty.', tools: [{ name: 'nakresli', input: { order: { side: up ? 'long' : 'short', entry: price - dir * 6, stop: price - dir * 15, target: price + dir * 14 } } }] };
  }
  if (/právě zadal vstup|vstup teprve chystá/.test(question.message)) {
    await wait(2400); // tak dlouho čeká na první slovo skutečný Claude na Macu
    const say = query.has('beru') ? 'Beru. Nejvíc mi vadí VWAP v cestě, je už po 1,2R.' : 'Neberu. Do první deviace je to jen 0,6R a za ní tě nic nedrží.';
    for (let end = 3; end < say.length; end += 3) { show({ text: say.slice(0, end), tools: [] }); await wait(30); }
    return { text: say, tools: [] };
  }
  if (/procházíme ji zpětně/.test(question.message)) return { text: `Taky bych to vzal, ale kvůli zlomu, ne kvůli tomu, kam to došlo 👀 Bereš ${state.misto.side} i bez odrazu od levelu?`, tools: [] };
  let text = '';
  const type = async (words: string) => { for (const word of words.split(' ')) { text += `${word} `; show({ text, tools: [] }); await wait(40); } };
  await wait(900);
  await type('Nech vstup nahoře, ze 25 výher se jich 14 na spodní FVG vůbec nevrátilo.');
  return { text: text.trim(), tools: [{ name: 'nakresli', input: { draw: [{ kind: 'zone', from: start[0], to: last[0], top: start[2], bottom: start[3], label: 'spodní FVG' }] } }] };
}
/** Shrnutí dne. Poslední bod má schválně vymyšlený zdroj. */
export const askAside = async (_owner: string | null, task: { message: string }) => {
  const page = window as unknown as { asides?: string[] };
  page.asides = [...(page.asides ?? []), task.message];
  return JSON.stringify({ points: [{ part: 'topic', text: 'Řešili jste, kdy dávat BE.', from: [1, 2] }, { part: 'lesson', text: 'BE dáváš až po vybrání dHigh.', from: [3] }, { part: 'open', text: 'Vymyšlený zdroj', from: [99] }] });
};
export const planAction = async () => undefined;
export const checkChartImage = async () => '';
export const exchangeOffer = async () => '';
/** Odpověď chodí po kouscích, stejně jako ze skutečného modelu. */
export async function askChatGPT(owner: string | null, question: string, sight: { context: string; image?: string }, _signal: AbortSignal, show: (text: string) => void) {
  const text = await answer(owner, question, sight);
  for (let end = 24; end < text.length; end += 24) { show(text.slice(0, end)); await new Promise(done => setTimeout(done, 60)); }
  return text;
}
async function answer(_owner: string | null, question: string, sight: { context: string; image?: string }) {
  const context = JSON.parse(sight.context), bar = context.m1.at(-8), last = context.m1.at(-1);
  (window as unknown as { sent: unknown[] }).sent = [...((window as unknown as { sent?: unknown[] }).sent ?? []), { question, size: sight.context.length, image: !!sight.image, context }];
  await new Promise(done => setTimeout(done, 1800));
  if (context.review) {
    const n = context.review.entries.length;
    return JSON.stringify({ say: `Prošla jsem tvoje vstupy v tomhle okně: ${n}. SL dáváš těsně za swing a držíš se ho. Jeden signál od hlídače jsi nechal být, ten bych brala.`, draw: [], rule: 'SL dávám nejvýš 2 body za poslední swing.', check: { when: [], must: [['stop', '>=', 0], ['stop', '<=', 2]] } });
  }
  if (question.split('zpráva: ')[1]?.includes('deviac')) {
    const mark = ([name, price]: [string, number]) => ({ kind: 'line', from: bar[0], to: last[0], top: price, bottom: price, label: name });
    return JSON.stringify({ say: 'Koukám na +1. deviaci a na low Londýna. Mezi nimi čekám, kam cena půjde dřív.', draw: [...context.facts.bands.filter((b: [string, number]) => b[0].startsWith('+1')), ...context.facts.levels.filter((l: [string, number]) => /low londýna/i.test(l[0]))].map(mark) });
  }
  if (question.split('zpráva: ')[1]?.includes('vstoupil')) {
    // Vymyšlené svíčky: průraz, návrat, zlom a limit na hraně FVG.
    const p = last[4], k = context.pace / 5, at = (v: number) => p + (v - 92) * k;
    const bars = ([[92, 95.6, 91.4, 95], [95, 99, 94.4, 98], [98, 98.6, 95.8, 96.5], [96.5, 109, 96, 108, 'silný průraz'], [108, 111.5, 107.2, 110.5], [110.5, 111, 106.4, 107], [107, 107.8, 103.4, 104], [104, 106, 103.6, 105.5], [105.5, 105.7, 100.6, 102, 'level drží'], [102, 103.6, 101.4, 103], [103, 109.5, 102.8, 109], [109, 111, 106.4, 110], [110, 110.4, 106, 107], [107, 111.6, 106.7, 111], [111, 115.8, 110.4, 115], [115, 119.8, 114.5, 119.4]] as [number, number, number, number, string?][])
      .map(([o, h, l, c, label]) => [at(o), at(h), at(l), at(c), label ?? null]);
    return JSON.stringify({ say: 'Nevstoupil bych na průrazu, SL by byl daleko. Počkal bych na návrat, zlom a dal limit na hranu 1m FVG. Sedí to?', draw: [], sim: { level: at(100), name: 'level', bars, trade: { side: 'long', entry: at(106.4), stop: at(100.2), target: at(119), swing: 8, break: 11 } } });
  }
  if (question.split('zpráva: ')[1]?.includes('ukaž')) {
    const p = last[4], k = context.pace, row = (o: number, c: number, up: number, down: number, label: string | null = null) => [p + o * k, p + Math.max(o, c) * k + up * k, p + Math.min(o, c) * k - down * k, p + c * k, label];
    return JSON.stringify({ say: 'Silné proražení vidím takhle: velké tělo zavře celé za levelem a další svíčka ho nevrátí. Sedí to?', draw: [{ kind: 'line', from: bar[0], to: last[0], top: p + 1.6 * k, label: 'Asie high' }], sim: { level: p + 1.6 * k, name: 'Asie high', bars: [row(0, 0.5, 0.2, 0.2), row(0.5, 0.9, 0.3, 0.2), row(0.9, 0.7, 0.4, 0.3), row(0.7, 3.4, 0.2, 0.1, 'silný průraz'), row(3.4, 3.1, 0.4, 0.4), row(3.1, 2.6, 0.2, 0.5, 'level drží'), row(2.6, 3.9, 0.3, 0.2), row(3.9, 4.5, 0.4, 0.2)] } });
  }
  if (question.includes('polem task')) {
    const own = question.split('Moje zpráva: ')[1]?.trim(), seen = (context.plans ?? []).map((plan: { points: { price: number; near: string[]; turn?: string }[] }) => plan.points.map(p => `${p.price}${p.near.length ? ` (${p.near.join(', ')})` : ''}${p.turn ? ` ${p.turn}` : ''}`).join(' → ')).join(' | ');
    return JSON.stringify({ say: own ? 'Rozumím, vstup až po zlomu struktury. Dotek pásma sám nestačí.' : `Čtu to takhle: ${seen || 'nic jsi nenakreslil'}. Čekáš na zlom struktury, nebo vstupuješ už na druhém high?`, draw: [], rule: own ? 'Na pásmu VWAP vstupuju až po změně struktury, ne na dotek.' : null,
      plan: { bias: 'neutral', watch: [{ level: '+1. deviace', side: 'short', why: 'po zlomu struktury, cíl VWAP' }, { level: 'VWAP', side: 'long', why: 'po zlomu struktury, cíl +1. deviace' }] } });
  }
  if (question.includes('Neptám se')) return JSON.stringify({ say: 'Tohle je přesně tvoje pravidlo: druhý zlom a čerstvá FVG.', draw: [], rule: null });
  if (question.includes('Právě jsem zadal vstup')) return JSON.stringify({ say: 'Vstup na hraně FVG sedí. Jen nevím, proč míříš TP právě sem. Je tam deviace, nebo level?', draw: [] });
  if (question.includes('Nakresli do draw')) return JSON.stringify({ say: 'Podle tvého pravidla bych čekala tady. Cena se vrací do FVG a struktura drží nahoru. Že dojde až na další deviaci, je můj odhad.', draw: [{ kind: 'zone', from: bar[0], to: last[0], top: bar[2], bottom: bar[3], label: 'FVG' }, { kind: 'break', from: context.m1.at(-20)[0], to: bar[0], top: context.m1.at(-20)[2], label: 'BoS' }] });
  return JSON.stringify({
    say: 'Rozumím, bereš druhý zlom struktury a limit na hraně 1m FVG. Musí předtím přijít odraz od deviace, nebo stačí samotná struktura?',
    draw: [{ kind: 'zone', from: bar[0], to: last[0], top: bar[2], bottom: bar[3], label: 'tady čekám' }, { kind: 'line', from: 'zítra', to: last[0], top: 1, bottom: 1, label: 'vymyšlené' }],
    rule: 'Po druhém BOS ve stejném směru vstupuju limitem na hranu čerstvé 1m FVG, TP na další deviaci VWAP.',
  });
}
