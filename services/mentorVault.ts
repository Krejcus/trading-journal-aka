import { archiveSources, type ArchivedRow, type MentorScene } from './mentorArchive';
import { DIARY_LABEL, clockOf, dayOf, diaryDays } from './mentorDiary';
import { DIGEST_PARTS, readDigests } from './mentorDigest';
import { readMemories, type MemoryKind } from './mentorMemory';

/**
 * Poznámky pro Obsidian: z archivu mentora složí soubory Markdown. Čistý kód, zápis dělá `mentorVaultFolder`.
 * Je to pohled pro Filipa, ne pro model, proto ukazuje i dny za kurzorem.
 */
const ZONE = 'Europe/Prague';
const writtenFormat = new Intl.DateTimeFormat('cs-CZ', { timeZone: ZONE, day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const titleFormat = new Intl.DateTimeFormat('cs-CZ', { timeZone: ZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const number = (value: number) => value.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });
const signed = (r: number) => `${r > 0 ? '+' : ''}${number(r)} R`;

const quote = (text: string) => text.trim().split(/\r?\n/).map(line => `> ${line}`).join('\n');
const market = (scene: MentorScene) => [`cena ${number(scene.price)}`, ...[...scene.bands, ...scene.levels].map(([name, price]) => `${name} ${number(price)}`)].join(', ');
const yaml = (value: string) => JSON.stringify(value);
/** Značka odstavce, na kterou v Obsidianu vede odkaz ze shrnutí. */
const anchor = (id: string) => id.replace(/[^a-zA-Z0-9]+/g, '-');

/** Cesta souboru ve složce → obsah. Stejný archiv dá vždy stejné soubory. */
export function vaultFiles(rows: readonly ArchivedRow[]): Map<string, string> {
  const memories = readMemories(archiveSources(rows)), days = diaryDays(rows), digests = readDigests(rows);

  const files = new Map<string, string>(), overview: string[] = [];
  for (const [day, list] of [...days].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const runs = [...new Set(list.map(item => item.run))], said = list.filter(item => item.kind === 'said' || item.kind === 'mentor').length;
    const entries = list.filter(item => item.kind === 'entry').length, results = list.filter(item => item.r !== undefined && !item.text.endsWith('(zrušeno přetočením)'));
    const total = results.length ? Math.round(results.reduce((sum, item) => sum + item.r!, 0) * 100) / 100 : null;
    const digest = digests.get(day), present = new Set(list.map(item => item.id)), cited = new Set(digest?.points.flatMap(point => point.from) ?? []);
    const at = new Map(list.map(item => [item.id, clockOf(item.time)]));
    const summary = !digest ? [] : ['## Shrnutí', ...DIGEST_PARTS.flatMap(([part, title]) => {
      const points = digest.points.filter(point => point.part === part);
      return points.length ? [`**${title}**`, points.map(point => `- ${point.text}${point.from.filter(id => present.has(id)).map(id => ` [[#^${anchor(id)}|${at.get(id)}]]`).join('')}`).join('\n')] : [];
    })];
    const body = runs.flatMap(run => [`## ${run}`, ...list.filter(item => item.run === run).map(item => [
      `### ${clockOf(item.time)} ${DIARY_LABEL[item.kind]}`, quote(item.text),
      item.kind === 'result' ? (cited.has(item.id) ? `^${anchor(item.id)}` : '') : `*Napsáno ${writtenFormat.format(item.at)}${item.scene ? ` · ${market(item.scene)}` : ''}*${cited.has(item.id) ? ` ^${anchor(item.id)}` : ''}`,
    ].filter(Boolean).join('\n\n'))]);
    files.set(`Dny/${day}.md`, [
      ['---', `den: ${day}`, `backtest: [${runs.map(yaml).join(', ')}]`, `zprav: ${said}`, `vstupu: ${entries}`, ...(total === null ? [] : [`vysledek_r: ${total}`]), 'tags: [replay]', '---'].join('\n'),
      `# ${titleFormat.format(list[0].time * 1000)}`, 'Časy v nadpisech jsou z replaye. [[Přehled]], [[Pravidla]], [[Vysvětlení]]', ...summary, ...body,
    ].join('\n\n'));
    overview.push(`- [[${day}]]: zpráv ${said}, vstupů ${entries}${total === null ? '' : `, výsledek ${signed(total)}`}`);
  }
  const lasting = (title: string, kind: MemoryKind, empty: string) => {
    const list = memories.filter(memory => memory.kind === kind).sort((a, b) => a.at - b.at);
    files.set(`${title}.md`, [`# ${title}`, ...(list.length ? list.map(item => `${quote(item.text)}\n\n*${writtenFormat.format(item.at)}, v replayi [[${dayOf(item.time)}]] ${clockOf(item.time)}*`) : [empty])].join('\n\n'));
  };
  lasting('Pravidla', 'rule', 'Zatím žádné potvrzené pravidlo.');
  lasting('Vysvětlení', 'answer', 'Zatím žádné vysvětlení.');
  files.set('Přehled.md', ['# Paměť mentora', '[[Pravidla]], [[Vysvětlení]]', '## Dny v replayi', overview.join('\n') || 'Zatím žádný den.'].join('\n\n'));
  return files;
}

// Nad značkou píše appka, pod ní Filip. Otisk ve značce pozná, že do horní části někdo zasáhl.
const MARK = /\n\n%% AlphaTrade ([0-9a-z]+)[^%]*%%\n/;
const stamp = (text: string) => { let h = 5381; for (let i = 0; i < text.length; i += 1) h = Math.imul(h, 33) ^ text.charCodeAt(i); return (h >>> 0).toString(36); };
const joined = (made: string, own: string) => `${made}\n\n%% AlphaTrade ${stamp(made)}: pod tuhle čáru si piš svoje, appka ji nepřepíše %%\n${own}`;

/** Nový obsah souboru. Co Filip dopsal nebo změnil, se nikdy neztratí. */
export function mergeNote(made: string, old: string | null): string {
  if (old === null || !old.trim()) return joined(made, '');
  const found = MARK.exec(old);
  if (!found) return joined(made, `\n## Původní obsah souboru\n\n${old}`);
  const above = old.slice(0, found.index), own = old.slice(found.index + found[0].length);
  if (stamp(above) === found[1]) return joined(made, own);
  return joined(made, `${own.trimEnd()}\n\n## Tvoje úprava horní části\n\n${above.trim()}\n`);
}
