import { snapMarks } from './mentorSnap';
import type { caseData } from './mentorCases';
import { VERDICT_TASK, readVerdict, scoreData, type Verdict, type VerdictScores } from './mentorVerdict';
import type { MentorBar, MentorFacts, MentorSide } from './mentorFacts';
import { DAY_TASK, dayData, type MentorDay } from './mentorDay';
import type { MentorStep } from './mentorJournal';
import type { GhostBar, InkMark, InkStory, MentorClock } from './mentorTalk';
import { ORDER_TASK, readOrder, type OrderOffer } from './mentorOrder';
import { HUNT_TASK, readHuntOffer, type MentorHunt } from './mentorHunt';
import { readPlanOffer, type DrawnPlan, type PlanOffer } from './mentorPlan';
import type { MentorExample, MentorPrep, MentorRule, MentorStrategy } from './mentorTraining';
import { HTF_TASK, type htfData } from './mentorHtf';
import { HINDSIGHT_NOTE, HINDSIGHT_TASK, type hindsightData } from './mentorHindsight';
import { CHECK_TASK, REVIEW_TASK, readRuleCheck, ruleFit, whyNot, type MeasuredEntry, type RuleCheck } from './mentorLearning';

/**
 * Rozhovor s mentorem přes model z předplatného. Tady jen skládání podkladů a čtení odpovědi,
 * volání dělá `replayCloud`. Model dostane výhradně svíčky do `cut` a nic neovládá: smí mluvit,
 * nakreslit značky a navrhnout pravidlo, které platí až po Filipově potvrzení.
 */
export type ChatTrigger = 'hindsight' | 'message' | 'entry' | 'market' | 'view' | 'plan' | 'review' | 'loss' | 'open' | 'lesson';
export interface ChatReply { say: string | null; /** Skrytý tip, co Filip s událostí udělá. */ guess?: boolean; /** Poučení z neshody. */ lesson?: string; verdict?: Verdict; story?: InkStory; rule?: RuleProposal; plan?: PlanOffer; order?: OrderOffer; hunt?: Omit<MentorHunt, 'id'>; /** Mentor chtěl přijít s pravidlem sám, ale data na něj nestačí. */ held?: string }
export interface RuleProposal { text: string; replaces?: string; check?: RuleCheck }

/** Kolik textu se vejde do jedné zprávy: přenos dovolí 3 000 znaků i s pokyny. */
export const MAX_MESSAGE = 1_200;
export const MAX_RULE = 280;
const MAX_CONTEXT = 46_000;
/** U kolika nejnovějších pravidel jde s textem i příklad. */
const EXAMPLES = 12;

const GUIDE = [
  'Jsi můj obchodní parťák u replaye a učíš se vidět trh jako já. Mluv česky, tykej, o sobě jako muž, nejvýš 2 krátké věty, víc jen na vysvětlení, bez Markdownu, klidně s 1 až 3 emoji v say. První věta je tvůj názor nebo odpověď. Neopakuj, co jsem řekl nebo co na grafu vidím, a neodškrtávej podmínky, které sedí. Řekni to jedno, co rozhoduje. Když to jde doložit z mine, dej číslo i počet vstupů a malý vzorek přiznej.',
  'Ceny a časy ber jen z dat. rules jsou moje potvrzená pravidla, řiď se jimi a když je poruším, řekni to. facts spočítal kód a může se plést v tom, co znamenají. Když se liší od mého vysvětlení, platí moje.',
  '„Deviace“ jsou pásma VWAP v bands. Zeptej se, jen když bez odpovědi nejde dál. Jsi oponent, chybu řekni natvrdo s důvodem („Ne, protože…“).',
  'Odpověz jen JSON a say piš jako první: {"say": text, "draw": [], "rule": null, "replaces": null}.',
  'draw je nejvýš 6 značek k tomu, o čem mluvíš: {"kind":"line|zone|candle|break","from":"HH:MM","to":"HH:MM","top":cena,"bottom":cena,"label":"do 24 znaků"}. Časy jen z m1. break je čára zlomu od swingu ke svíčce, která ho prorazila. Když mluvíš o levelu nebo pásmu z facts, dej line na jeho cenu a do label přesně jeho jméno: appka rozsvítí čáru, která v grafu už je. example u pravidla ukazuje, co jsem k němu tehdy kreslil.',
  'Když tě žádám o ukázku, nakresli svíčky do sim podle pole simulace. Vstup připrav podle pole prikaz, hlídání podle pole hlidani.',
  `rule vyplň, jen když jsem vysvětlil něco, co má platit i příště: jedna ověřitelná věta mými slovy do ${MAX_RULE} znaků. Když opravuje dřívější pravidlo, dej jeho id do replaces. Když řeknu, ať si něco pamatuješ, rule vyplň vždy.`,
].join(' ');
/** Na začátku okna mluví mentor první. Filip chce vidět, jestli mentor přemýšlí jako on, proto jeho plán v datech schválně není. */
export const OPEN_TASK = [
  'Začíná okno a první mluvíš ty: ukaž vlastní rozbor dřív, než Filip řekne svůj. Jeho dnešní plán jsi schválně nedostal, neptej se na něj.',
  'Řekni, kterým směrem dnes jdeš, odkud bys vstupoval a co to zruší. Nejvýš 2 krátké věty do 200 znaků. Mysli jako on: vezmi si rules, before (jeho dřívější plány) a rozbory (kde ses ráno lišil a proč).',
  'Nakresli k tomu, o co se opíráš: level nebo pásmo, kde čekáš vstup, a případně zlom nebo FVG. Pošli i plán se směrem a místy k hlídání. Je to jen tvůj návrh, platit začne, až ho Filip potvrdí.',
].join(' ');
/** Jedna věta, kterou může Filip hned opravit. */
export const LESSON_TASK = [
  'Filip právě řekl, proč se na situaci dívá jinak než ty. Odpověz jediným řádkem „Příště: …“: co si z toho bereš pro podobnou situaci. Jedna ověřitelná věta v první osobě do 140 znaků, obecně, bez cen, časů a dat.',
  'Drž se jeho důvodu, nic nepřidávej a nehodnoť ho. Když z něj nic obecného neplyne, odpověz pomlčkou.',
].join(' ');
const TASK: Record<ChatTrigger, string> = {
  message: 'Moje zpráva: ',
  entry: 'Právě jsem zadal vstup, je v orders. Řiď se polem verdikt v datech. Událost: ',
  market: 'Neptám se, ty sleduješ trh. Řiď se polem udalost v datech. Událost: ',
  loss: 'Řiď se polem task v datech. ',
  plan: 'Řiď se polem task v datech. Moje zpráva: ',
  review: 'Řiď se polem task v datech.',
  hindsight: 'Řiď se polem task v datech. Místo: ',
  open: `${OPEN_TASK} `,
  lesson: `${LESSON_TASK} Situace: `,
  view: 'Nakresli do draw, na co bych teď koukal já podle rules a jejich příkladů, a řekni proč a co čekáš, že bude dál. Co z pravidel nevyplývá, označ jako svůj odhad. ',
};
/** Mlčení je výchozí. Kreslí se jen vstup, který by mentor sám vzal, ne každá změna struktury. */
export const MARKET_TASK = [
  'Bez otevřené pozice v orders se ozvi, jen když bys ten vstup sám vzal za svoje peníze: začni „Beru.“ a jednou větou řekni proč zrovna tenhle, co se tu stalo důležitého. Samotný zlom struktury a FVG nestačí, musí být na důležitém místě a nejít proti mému plánu. Jistotu mít nemusíš: když to sedí a umíš říct, proč tady, ozvi se. Řeknu ti, proč ne, a z toho se učíš. Mlč, když máš konkrétní důvod proti.',
  'S otevřenou pozicí neříkej Beru ani Neberu. Ozvi se, jen když událost něco mění: „Drž.“, „Ven.“ nebo „Otočit.“ a jedna věta s důvodem. Otočit znamená hned zavřít a vzít opačný směr, řekni obojí. Jinak mlč.',
].join(' ');
export const LOSS_TASK = 'Můj obchod právě skončil stopem, výsledek je v den. Jedna krátká věta do 110 znaků: co bylo na tom vstupu špatně, nebo že byl v pořádku a jen nevyšel. Mluv o setupu, ne o pocitech, neomlouvej se. Když jsem ke vstupu nic nenapsal, skonči jednou konkrétní otázkou na to, co jsem v něm viděl.';
/** Delší zadání jde v podkladech, v otázce by ubralo místo Filipově zprávě. */
export const PLAN_TASK = [
  'Začíná moje okno a připravujeme se na něj spolu. plans jsou šipky, které jsem nakreslil do budoucna: jak čekám, že se cena pohne. Víc cest jsou většinou varianty podle toho, kam cena půjde dřív. structure u bodu je moje čárka: zlom tohohle swingu je změna struktury, na kterou čekám.',
  'Plán mi nepřevyprávěj, nakreslil jsem ho já. Řekni jen největší slabinu, kterou v něm podle dat a rules vidíš, a co bys s ní udělal. Když žádná není, řekni „Sedí mi to.“ a na co budeš čekat první. Otázku polož, jen když bez odpovědi nevíš, kdy by vstup platil. Celé nejvýš 2 věty do 200 znaků.',
  'Když jsme plán už probrali, neopakuj ho celý a reaguj jen na to nové. Když plans chybí a nic jsem nenapsal, řekni jednou větou svůj pohled a zeptej se na můj. before jsou moje dřívější plány, zmiň je, jen když pomůžou.',
  'Do odpovědi přidej klíč plan: {"bias":"long|short|neutral","watch":[{"level":název z levels nebo bands, jinak null,"price":cena,"side":"long|short","why":"moje potvrzení a cíl do 120 znaků"}]}. Ber jen to, co jsem nakreslil nebo řekl. Dvě varianty jsou neutral a dvě položky. Pošli ho v každé odpovědi celý, jak platí teď. Dej null, jen když ještě není co hlídat nebo jsem plán odvolal.',
].join(' ');
/** Stojí v podkladech, protože otázka má pevný strop. */
export const SIM_TASK = 'Do odpovědi přidej klíč sim: {"level":cena nebo null,"name":název levelu,"bars":[[open,high,low,close,popisek nebo null]]}. Je to 5 až 20 vymyšlených 1m svíček, které se nakreslí za poslední svíčku jako ukázka, ne předpověď. První open navazuje na price, každý další na předchozí close. Velikosti drž podle pace (průměrný rozsah minuty) a skutečných svíček v m1, ať je poznat, co je velké tělo, dlouhý knot nebo slabý průraz. Popisky dej jen ke 2 až 4 důležitým svíčkám, do 24 znaků. V say řekni, na čem je to vidět, a zeptej se, jestli to sedí. Když ukazuješ vstup, přidej do sim i "trade":{"side":"long|short","entry":cena,"stop":cena,"target":cena,"swing":pořadí svíčky,"break":pořadí svíčky}, pořadí od 1. swing je svíčka, jejíž high (u shortu low) zlom prorazí, break je svíčka, která za ním zavře. Box, FVG i čáru zlomu z toho nakreslí appka. Když rules neříkají jinak, vstup po průrazu vypadá takhle: velké tělo zavře za levelem, návrat level udrží bez close zpět, zlom struktury, svíčka zlomu nechá 1m FVG, limit je na jeho bližší hraně a některá další svíčka ho vezme, stop těsně za swingem z návratu, target na dalším pásmu z bands. lastSim je tvoje minulá ukázka: když ji opravuji, změň ji podle mě a neopakuj stejnou.';
const MAX_SIM = 24;
type SimBar = [number, number, number, number, string | null];
const simMark = (steps: readonly MentorStep[]): InkMark | undefined => {
  const step = steps.findLast(s => s.kind === 'astra' && !!s.story?.marks.some(m => m.id === 'sim'));
  return step?.kind === 'astra' ? step.story!.marks.find(m => m.id === 'sim') : undefined;
};
/**
 * Obchod v ukázce. Zlom, FVG i svíčku, která limit vezme, ověří kód z nakreslených svíček:
 * co v nich není, to se nenakreslí. Bez vzatého limitu není ani box.
 */
function simTrade(raw: unknown, ghosts: readonly GhostBar[], high: number, low: number): Pick<InkMark, 'ghostTrade' | 'ghostGap' | 'ghostBreak'> {
  if (!raw || typeof raw !== 'object') return {};
  const { side, entry, stop, target, swing, break: broke } = raw as Record<string, unknown>;
  if ((side !== 'long' && side !== 'short') || ![entry, stop, target].every(v => typeof v === 'number' && v <= high && v >= low)) return {};
  const dir = side === 'long' ? 1 : -1, e = entry as number, s = stop as number, t = target as number;
  if ((e - s) * dir <= 0 || (t - e) * dir <= 0) return {};
  const ahead = (g: GhostBar) => (dir > 0 ? g.high : g.low), behind = (g: GhostBar) => (dir > 0 ? g.low : g.high);
  const a = ghosts[Number(swing) - 1], b = ghosts[Number(broke) - 1];
  const valid = !!a && !!b && b.slot > a.slot && (b.close - ahead(a)) * dir > 0 && ghosts.slice(a.slot, b.slot - 1).every(g => (g.close - ahead(a)) * dir <= 0);
  // FVG = mezera mezi první a třetí svíčkou, limit sedí na její bližší hraně.
  const gaps = ghosts.slice(2).flatMap((third, i) => ((behind(third) - ahead(ghosts[i])) * dir > 0 ? [{ first: ghosts[i], third, off: Math.abs(behind(third) - e) }] : []));
  const gap = gaps.filter(g => g.off <= Math.abs(e - s) * 0.25).sort((x, y) => x.off - y.off)[0];
  const ready = Math.max(valid ? b.slot : 0, gap ? gap.third.slot : 0);
  const fill = ghosts.find(g => g.slot > ready && (behind(g) - e) * dir <= 0);
  return {
    ...(valid ? { ghostBreak: { from: a.slot, to: b.slot, price: ahead(a), label: 'zlom' } } : {}),
    ...(gap ? { ghostGap: { slot: gap.first.slot, top: Math.max(behind(gap.third), ahead(gap.first)), bottom: Math.min(behind(gap.third), ahead(gap.first)) } } : {}),
    ...(ready && fill ? { ghostTrade: { from: fill.slot, to: Math.max(ghosts.length, fill.slot + 4), side, entry: e, stop: s, target: t } } : {}),
  };
}
/** Poslední předvedené svíčky, aby na ně šlo navázat a aby se uložily k pravidlu, které z nich vzešlo. */
export const lastSim = (steps: readonly MentorStep[]): SimBar[] | undefined => {
  return simMark(steps)?.ghosts!.map((g): SimBar => [g.open, g.high, g.low, g.close, g.label ?? null]);
};
export const chatQuestion = (trigger: ChatTrigger, text: string): string => `${GUIDE}\n\n${TASK[trigger]}${text.trim().slice(0, MAX_MESSAGE)}`;

const fitOf = (check: RuleCheck, entries: readonly MeasuredEntry[]) => { const { n, ok, kept, broken } = ruleFit(check, entries); return { n, ok, r: round(kept.r), rBroken: round(broken.r) }; };
const round = (value: number) => Math.round(value * 100) / 100;
const frame = (bars: readonly MentorBar[], minutes: number, keep: number, clock: MentorClock) => {
  const size = minutes * 60, rows: MentorBar[] = [];
  for (const bar of bars) {
    const time = Math.floor(bar.time / size) * size, last = rows.at(-1);
    if (last?.time === time) { last.high = Math.max(last.high, bar.high); last.low = Math.min(last.low, bar.low); last.close = bar.close; }
    else rows.push({ time, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
  }
  return rows.slice(-keep).map(b => [clock(b.time), b.open, b.high, b.low, b.close]);
};

/** Co už v rozhovoru zaznělo. Události trhu tu nejsou, ty nesou `facts`. */
const talk = (steps: readonly MentorStep[], clock: MentorClock) => steps.flatMap((step): { who: string; at: string; text: string }[] => {
  const at = clock(step.time);
  if (step.kind === 'said' || step.kind === 'reply') return [{ who: 'já', at, text: step.text }];
  if (step.kind === 'astra') return [{ who: 'ty', at, text: step.text }];
  if (step.kind === 'note') return [{ who: 'ty', at, text: `${step.note.title}. ${step.note.lead} ${step.note.question}` }];
  if (step.kind === 'review') return [{ who: 'výsledek', at, text: step.r === null ? 'obchod bez SL' : `${round(step.r)} R` }];
  return [];
}).slice(-16);

/** Zpětně označené místo: co Filip řekl, co bylo vidět těsně předtím a co přišlo. */
export interface HindsightSpot { misto: object; facts: MentorFacts; htf?: ReturnType<typeof htfData>; potom?: object }
export interface ChatInput {
  symbol: string; bars: readonly MentorBar[]; facts: MentorFacts; steps: readonly MentorStep[]; rules: readonly MentorRule[]; clock: MentorClock;
  orders: readonly { side: MentorSide; entry: number; stop?: number; target?: number; state: string; /** O kolik bodů je pozice teď v zisku. */ ted?: number }[];
  prep?: { bias: string; watch: { name: string; price: number; why: string; tags: string[] }[] } | null;
  drawings?: readonly unknown[]; frame?: string; hunts?: readonly MentorHunt[];
  plans?: readonly DrawnPlan[]; before?: readonly Pick<MentorPrep, 'day' | 'session' | 'bias' | 'watch' | 'plans'>[]; trigger?: ChatTrigger;
  /** Všechny změřené vstupy a návrhy, které Filip odmítl. */
  verdicts?: VerdictScores;
  day?: MentorDay;
  /** Podle čeho Filip v tomhle backtestu obchoduje a pohled vyšších rámců. */
  strategy?: Pick<MentorStrategy, 'name' | 'text'> | null; htf?: ReturnType<typeof htfData>;
  /** Zpětné názory a místo, o kterém je zrovna řeč. */
  hindsights?: ReturnType<typeof hindsightData>; spot?: HindsightSpot;
  /** Podobné případy z minulosti a dřívější neshody v ranním rozboru. */
  cases?: ReturnType<typeof caseData>; preps?: readonly { jak: string; filip?: string; pouceni?: string }[];
  entries?: readonly MeasuredEntry[]; refused?: readonly string[]; review?: WindowReview;
}

/** Co se v okně stalo: Filipovy vstupy a situace, které viděl hlídač. */
export interface WindowReview {
  window: MentorFacts['window'];
  entries: { at: string; side: MentorSide; entry: number; stop?: number; target?: number; /** Výsledek a nejdál, kam cena došla pro a proti, v R. */ r: number | null; best?: number; worst?: number; said?: string; watcher?: string; measure?: MeasuredEntry['measure'] }[];
  signals: string[];
}
const compact = ({ measure: { start: _start, ...measure }, r }: MeasuredEntry) => ({ ...measure, r: r === null ? undefined : round(r) });

/** Jak Filipovi vycházely vstupy podle toho, co na nich bylo. Počítá kód, model by se v součtech pletl. */
function mineOf(entries: readonly MeasuredEntry[] = []) {
  const done = entries.filter(entry => entry.r !== null);
  if (!done.length) return undefined;
  const groups = new Map<string, number[]>();
  for (const { measure, r } of done) {
    for (const f of ['side', 'window', 'bounce', 'fvg', 'target'] as const) {
      const key = `${f}=${measure[f] ?? 'mimo okno'}`;
      groups.set(key, [...(groups.get(key) ?? []), r!]);
    }
  }
  const row = (list: readonly number[]) => ({ n: list.length, won: list.filter(r => r > 0).length, avgR: round(list.reduce((sum, r) => sum + r, 0) / list.length) });
  return { all: row(done.map(entry => entry.r!)), ...Object.fromEntries([...groups].map(([key, list]) => [key, row(list)])) };
}

/** Trh v číslech, jak ho spočítal kód. */
const factsData = (facts: MentorFacts, clock: MentorClock) => ({
  levels: facts.levels.map(l => [l.name, round(l.price)]), bands: facts.bands.map(b => [b.name, round(b.price)]),
  trend: facts.trend && {
    side: facts.trend.side, breaks: facts.trend.breaks.slice(-4).map(b => [b.type, clock(b.time), round(b.level)]),
    fvg1m: facts.trend.gap && { from: clock(facts.trend.gap.middle), top: facts.trend.gap.top, bottom: facts.trend.gap.bottom, touched: !!facts.trend.touch },
    bounce: facts.trend.bounce && [facts.trend.bounce.band, clock(facts.trend.bounce.time)],
  },
  sweeps: facts.setups.slice(-4).map(s => ({ level: s.level.name, at: clock(s.sweep.time), back: s.back && clock(s.back.time), breakout: !!s.broken })),
});

/** Co model o chvíli ví. Nic po `facts.time`: svíčky se tu řežou znovu, i kdyby volající poslal víc. */
export function chatData(input: ChatInput, minutes: number, rules: number) {
  const { facts, clock } = input;
  const seen = input.bars.filter(bar => bar.time <= facts.time);
  return {
    task: input.trigger === 'plan' ? PLAN_TASK : input.trigger === 'review' ? REVIEW_TASK : input.trigger === 'loss' ? LOSS_TASK : input.trigger === 'hindsight' ? HINDSIGHT_TASK : undefined, udalost: input.trigger === 'market' ? `${MARKET_TASK} Mlčet znamená say null.` : undefined,
    den: input.day && dayData(input.day, clock, facts.pace), listek: `${DAY_TASK} Po ztrátě rozeber setup, neomlouvej se a nic neber na sebe. S otevřenou pozicí v orders řiď napřed ji, opačný vstup řekni jen i s jejím zavřením.`,
    strategie: input.strategy ? { nazev: input.strategy.name, popis: input.strategy.text || undefined } : undefined, zpetne: input.hindsights, vysvetlivky: input.trigger === 'hindsight' ? undefined : [input.htf && HTF_TASK, input.hindsights && HINDSIGHT_NOTE].filter(Boolean).join(' ') || undefined,
    misto: input.spot?.misto, tehdy: input.spot && { ...factsData(input.spot.facts, clock), price: input.spot.facts.price, htf: input.spot.htf, m1: frame(seen.filter(bar => bar.time <= input.spot!.facts.time).slice(-30), 1, 30, clock) }, potom: input.spot?.potom,
    verdikt: VERDICT_TASK, verdikty: input.verdicts && scoreData(input.verdicts), mereni: CHECK_TASK, review: input.review, refused: input.trigger === 'review' ? input.refused?.slice(-20) : undefined,
    all: input.trigger === 'review' ? input.entries?.slice(-40).map(compact) : undefined,
    pripady: input.cases?.pripady, podobne: input.cases?.podobne, rozbory: input.preps?.length ? input.preps : undefined,
    mine: input.trigger === 'message' || input.trigger === 'entry' ? mineOf(input.entries) : undefined,
    prikaz: ORDER_TASK, hlidani: HUNT_TASK, hlidam: input.hunts?.length ? input.hunts.map(h => [h.place ?? 'deviace', h.side, `do ${clock(h.until)}`]) : undefined, simulace: SIM_TASK, lastSim: lastSim(input.steps), lastTrade: simMark(input.steps)?.ghostTrade, pace: round(facts.pace),
    cursor: facts.time, symbol: input.symbol, now: clock(facts.time), price: facts.price, window: facts.window,
    rules: input.rules.slice(-rules).map((rule, i, all) => ({ id: rule.id, text: rule.text, check: rule.check, fit: rule.check && input.entries ? fitOf(rule.check, input.entries) : undefined, example: i >= all.length - EXAMPLES ? rule.example : undefined })),
    facts: { ...factsData(facts, clock), htf: input.htf },
    plans: input.plans?.length ? input.plans : undefined,
    // Bez cen: mohly by být ze dne, který je v replayi teprve před námi.
    before: input.trigger === 'plan' || input.trigger === 'open' || input.trigger === 'view' ? input.before?.slice(-8).map(p => ({ window: p.session, bias: p.bias, watch: p.watch.map(w => [w.name, w.side, w.why]), plans: p.plans })) : undefined,
    prep: input.prep ?? undefined, orders: input.orders, chart: { frame: input.frame, drawings: input.drawings },
    talk: talk(input.steps, clock),
    m1: frame(seen.slice(-minutes), 1, minutes, clock), m5: frame(seen.slice(-400), 5, 60, clock), m15: frame(seen.slice(-900), 15, 48, clock),
  };
}

/** Podklady jako jeden balík pro model bez nástrojů. */
export function chatContext(input: ChatInput): string {
  // Přenos má pevný strop. Napřed se zkrátí minutové svíčky, pravidla až nakonec.
  for (const [minutes, rules] of [[150, 80], [90, 80], [60, 50], [45, 25]]) {
    const text = JSON.stringify(chatData(input, minutes, rules));
    if (text.length <= MAX_CONTEXT) return text;
  }
  throw new Error('Podklady jsou moc velké. Smaž pár kreseb a zkus to znovu.');
}

/** Kresby a trh ve chvíli vysvětlení, krátce a čitelně, aby šly uložit k pravidlu. */
export function chatExample({ facts, clock }: Pick<ChatInput, 'facts' | 'clock'>, drawings: readonly { tool: string; points: readonly (readonly number[])[] }[] = [], plans: readonly DrawnPlan[] = [], sim?: readonly SimBar[]): MentorExample {
  const { trend } = facts, day = new Date(facts.time * 1000).toISOString().slice(0, 10);
  return {
    at: `${day} ${clock(facts.time)}`, price: facts.price, window: facts.window,
    drawings: [...(sim ? [`Tvoje ukázka (open, high, low, close): ${sim.map(([o, h, l, c, label]) => `${o} ${h} ${l} ${c}${label ? ` ${label}` : ''}`).join(', ')}`] : []), ...plans.map(p => `Plán: ${p.points.map(x => `${x.at} ${x.price}${x.near.length ? ` ${x.near.join('+')}` : ''}${x.turn ? ` ${x.turn}` : ''}${x.structure ? ' zlom' : ''}`).join(', ')}`), ...drawings.slice(-6).map(d => `${d.tool} ${d.points.slice(0, 4).map(([time, price]) => `${clock(time)} ${round(price)}`).join(', ')}`)],
    market: [
      trend && `${trend.breaks.length}× zlom ${trend.side}`, trend?.gap && `1m FVG ${trend.gap.bottom} až ${trend.gap.top}`,
      trend?.bounce && `odraz ${trend.bounce.band}`, ...facts.bands.map(b => `${b.name} ${round(b.price)}`), ...facts.setups.slice(-2).map(s => `${s.broken ? 'průraz' : 'sebráno'} ${s.level.name}`),
    ].filter(Boolean).join(', '),
  };
}

const text = (value: unknown, limit: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : null);

/** Text odpovědi, který už dorazil. JSON ještě není celý, proto se `say` čte znak po znaku. */
export function partialSay(raw: string): string {
  const start = /^[^{]*\{\s*"say"\s*:\s*"/.exec(raw);
  if (!start) return '';
  const body = /^(?:[^"\\]|\\(?:u[\da-fA-F]{4}|["\\/bfnrt]))*/.exec(raw.slice(start[0].length))![0];
  try { return (JSON.parse(`"${body.replace(/[\u0000-\u001f]/g, ' ')}"`) as string).slice(0, 1_500); } catch { return ''; }
}

/**
 * Přečte odpověď modelu. Značka se vezme, jen když její čas je mezi odkrytými svíčkami a cena
 * v jejich okolí. Vymyšlenou značku je lepší zahodit než nakreslit.
 */
export function readChatReply(raw: string, input: Pick<ChatInput, 'bars' | 'facts' | 'clock' | 'rules' | 'trigger' | 'entries'>): ChatReply {
  const from = raw.indexOf('{'), to = raw.lastIndexOf('}');
  let data: Record<string, unknown> | null = null;
  try { data = JSON.parse(raw.slice(from, to + 1)) as Record<string, unknown>; } catch { /* Model odpověděl prostým textem. */ }
  if (!data || typeof data !== 'object') return { say: from >= 0 ? null : text(raw, 1_500) };
  const seen = input.bars.filter(bar => bar.time <= input.facts.time).slice(input.trigger === 'hindsight' ? -900 : -150);
  const times = new Map(seen.map(bar => [input.clock(bar.time), bar.time]));
  const high = Math.max(...seen.map(b => b.high)), low = Math.min(...seen.map(b => b.low)), room = Math.max(high - low, input.facts.pace * 10);
  const marks: InkMark[] = [];
  for (const item of Array.isArray(data.draw) ? data.draw.slice(0, 6) as Record<string, unknown>[] : []) {
    const kind = item?.kind, start = times.get(String(item?.from)), end = times.get(String(item?.to ?? item?.from)), a = Number(item?.top), b = Number(item?.bottom ?? item?.top);
    if ((kind !== 'line' && kind !== 'zone' && kind !== 'candle' && kind !== 'break') || start === undefined || end === undefined) continue;
    const bar = kind === 'candle' ? seen.find(row => row.time === start)! : null;
    const top = bar ? bar.high : Math.max(a, b), bottom = bar ? bar.low : kind === 'line' || kind === 'break' ? top : Math.min(a, b);
    if (!Number.isFinite(top) || !Number.isFinite(bottom) || top > high + room || bottom < low - room) continue;
    marks.push({ id: `ai${marks.length}`, kind, from: Math.min(start, end), to: bar ? start : Math.max(start, end), top, bottom, label: text(item.label, 24) ?? undefined, step: marks.length + 1 });
  }
  // Model vybírá, co ukázat. Přesné body jsou ve svíčkách.
  marks.splice(0, marks.length, ...snapMarks(marks, seen, input.facts));
  // Ukázka vlastních svíček. Rozbitá nebo daleko od trhu se zahodí celá, půlka tvaru by lhala.
  const sim = data.sim as { level?: unknown; name?: unknown; bars?: unknown; trade?: unknown } | null | undefined;
  const rows = Array.isArray(sim?.bars) ? (sim.bars as unknown[]).slice(0, MAX_SIM) : [];
  const ghosts = rows.flatMap((row, i): GhostBar[] => {
    if (!Array.isArray(row)) return [];
    const [open, h, l, close] = row.slice(0, 4).map(value => (typeof value === 'number' ? value : NaN));
    const top = Math.max(open, h, l, close), bottom = Math.min(open, h, l, close), label = text(row[4], 24) ?? undefined;
    return Number.isFinite(top) && Number.isFinite(bottom) && top <= high + room && bottom >= low - room ? [{ slot: i + 1, open, close, high: top, low: bottom, label, below: label ? close < open : undefined }] : [];
  });
  const now = input.facts.time;
  if (ghosts.length >= 3 && ghosts.length === rows.length) {
    const shape = simTrade(sim!.trade, ghosts, high + room, low - room), box = shape.ghostTrade ? [shape.ghostTrade.stop, shape.ghostTrade.target] : [];
    marks.push({ id: 'sim', kind: 'ghost', from: now, to: now + (ghosts.length + 2) * 60, top: Math.max(...ghosts.map(g => g.high), ...box), bottom: Math.min(...ghosts.map(g => g.low), ...box), ghosts, up: ghosts.at(-1)!.close >= ghosts[0].open, ...shape });
    const level = typeof sim!.level === 'number' && sim!.level <= high + room && sim!.level >= low - room ? sim!.level : null;
    // Stejný level často pošle i v draw. Dvě čáry a dva popisky přes sebe nejdou přečíst.
    if (level !== null && !marks.some(m => m.kind === 'line' && (Math.abs(m.top - level) <= 1 || (!!m.label && m.label === text(sim!.name, 24))))) marks.push({ id: 'level', kind: 'line', from: now - 14 * 60, to: now + (ghosts.length + 2) * 60, top: level, bottom: level, label: text(sim!.name, 24) ?? undefined });
  }
  const plan = readPlanOffer(data.plan, input.facts, { high: high + room, low: low - room });
  // K události od hlídače patří jeho vlastní příkaz, druhý vedle něj by mátl.
  const past = input.trigger === 'market' || input.trigger === 'hindsight', order = past ? undefined : readOrder(data.order, input.facts, { high: high + room, low: low - room }), lost = !!data.order && !past && !order;
  const hunt = past ? undefined : readHuntOffer(data.hunt, input.facts);
  const rule = text(data.rule, MAX_RULE), replaces = input.rules.find(known => known.id === data.replaces)?.id, check = rule ? readRuleCheck(data.check) : undefined;
  // Co mentor vymyslí sám, musí napřed sedět na datech. Co vysvětlil Filip, platí i bez nich.
  const fit = check && ruleFit(check, input.entries ?? []), alone = input.trigger === 'review';
  const problem = fit ? whyNot(fit) : 'na tvých vstupech ho neumím změřit';
  const held = alone && rule && problem ? `Napadlo mě pravidlo „${rule}“, ale ${problem}. Zatím ho nenavrhuju.` : undefined;
  const said = text(data.say, 1_500), verdict = said ? readVerdict(said).verdict : undefined;
  return {
    say: said,
    ...(verdict ? { verdict } : {}),
    ...(plan ? { plan } : {}),
    ...(order ? { order } : {}),
    ...(hunt ? { hunt } : {}),
    ...(marks.length ? { story: { from: Math.min(...marks.map(m => m.from)) - 5 * 60, to: Math.max(now + 8 * 60, ...marks.map(m => m.to + 60)), marks } } : {}),
    ...(lost ? { held: 'Příkaz jsem nepřipravil, ceny k teď nesedí.' } : {}),
    ...(held ? { held } : rule ? { rule: { text: rule, ...(replaces ? { replaces } : {}), ...(check ? { check } : {}) } } : {}),
  };
}
