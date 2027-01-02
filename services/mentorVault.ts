import { archiveSources, type ArchivedRow, type MentorScene } from './mentorArchive';
import { DIARY_LABEL, aliveMemories, clockOf, dayOf, diaryDays } from './mentorDiary';
import { DIGEST_PARTS, digestOf, readDigests } from './mentorDigest';
import { aftermathText } from './mentorHindsight';
import type { MentorHindsight } from './mentorTraining';
import { casesOf } from './mentorCases';
import { placeTitle } from './mentorRecap';
import { UNDONE, readMemories, type MentorMemory } from './mentorMemory';

/**
 * Poznámky pro Obsidian: z archivu mentora složí soubory Markdown. Čistý kód, zápis dělá `mentorVaultFolder`.
 * Je to pohled pro Filipa, ne pro model, proto ukazuje i dny za kurzorem.
 */
const ZONE = 'Europe/Prague';
const writtenFormat = new Intl.DateTimeFormat('cs-CZ', { timeZone: ZONE, day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const titleFormat = new Intl.DateTimeFormat('cs-CZ', { timeZone: ZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const number = (value: number) => value.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });
const signed = (r: number) => `${r > 0 ? '+' : ''}${number(r)} R`;

const PLACES = 'Vzal bych a nevzal bych';
const quote = (text: string) => text.trim().split(/\r?\n/).map(line => `> ${line}`).join('\n');
const market = (scene: MentorScene) => [`cena ${number(scene.price)}`, ...[...scene.bands, ...scene.levels].map(([name, price]) => `${name} ${number(price)}`)].join(', ');
const yaml = (value: string) => JSON.stringify(value);
/** Značka odstavce, na kterou v Obsidianu vede odkaz ze shrnutí. */
const anchor = (id: string) => id.replace(/[^a-zA-Z0-9]+/g, '-');

/** Složka každého backtestu. Drží první název, protože po přejmenování by poznámky začaly jinde. Stejné názvy rozliší pořadí vzniku. */
function folders(rows: readonly ArchivedRow[]): Map<string, { folder: string; name: string }> {
  const found = new Map<string, { folder: string; name: string }>(), taken = new Set(['dny']);
  for (const row of [...rows].sort((a, b) => a.seq - b.seq)) {
    if (row.kind === 'digest') continue;
    const known = found.get(row.run_id);
    if (known) { known.name = row.run_name || known.name; continue; }
    const base = row.run_name.replace(/[\\/:*?"<>|#^[\]%]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').slice(0, 80).trim() || 'Backtest';
    let folder = base;
    for (let n = 2; taken.has(folder.toLowerCase()); n += 1) folder = `${base} ${n}`;
    taken.add(folder.toLowerCase()); found.set(row.run_id, { folder, name: row.run_name || folder });
  }
  return found;
}

/** Cesta souboru ve složce → obsah. Stejný archiv dá vždy stejné soubory. Každý backtest má svoje dny, i když jde o stejné datum. */
export function vaultFiles(rows: readonly ArchivedRow[]): Map<string, string> {
  const sources = archiveSources(rows), digests = readDigests(rows), runs = folders(rows);
  // Co Filip nechal zapomenout v jednom backtestu, neplatí ani v ostatních.
  const memories = readMemories(sources), alive = aliveMemories(rows);
  const files = new Map<string, string>(), overview: string[] = [], together = new Map<string, string[]>();
  const lasting = (path: string, title: string, empty: string, list: readonly MentorMemory[], link: (day: string) => string) => {
    files.set(`${path}.md`, [`# ${title}`, ...(list.length ? [...list].sort((a, b) => a.at - b.at).map(item => `${quote(item.text)}\n\n*${writtenFormat.format(item.at)}, v replayi ${link(dayOf(item.time))} ${clockOf(item.time)}*`) : [empty])].join('\n\n'));
  };
  for (const [run, { folder, name }] of runs) {
    const own = rows.filter(row => row.run_id === run), source = sources.filter(item => item.id === run), days: string[] = [];
    const link = (day: string) => `[[${folder}/Dny/${day}|${day}]]`;
    let sum = 0, closed = 0;
    const cases = casesOf(source.map(({ positions: _open, ...item }) => item)).filter(item => item.lesson || item.again || (item.mine !== undefined && item.mine !== item.take && item.sure)), mornings = source.flatMap(item => item.mentor.flatMap(record => (record.kind === 'myprep' && (record.diff || record.agree) ? [record] : [])));
    /** Čím se mentor ten den od Filipa lišil a co si z toho vzal. */
    const learned = (day: string) => [
      ...mornings.filter(item => dayOf(item.time) === day).map(item => `- ${clockOf(item.time)} před session, mentor: ${item.text.replace(/\s+/g, ' ')} ${item.diff ? `Filip: ${item.diff.replace(/\s+/g, ' ')}` : 'Filip to viděl stejně.'}${item.lesson ? ` **Příště: ${item.lesson}**` : ''}`),
      ...cases.filter(item => dayOf(item.time) === day).map(item => `- ${clockOf(item.time)} ${item.side}: ${placeTitle(item)}.${item.why ? ` Důvod: ${item.why.replace(/\s+/g, ' ')}.` : ''}${item.lesson ? ` **Příště: ${item.lesson}**` : ''}${item.again ? ` Zpětně: ${item.again.take ? 'vzal bych' : 'nevzal bych'}${item.again.text ? `, ${item.again.text.replace(/\s+/g, ' ')}` : ''}.` : ''}`),
    ];
    for (const [day, list] of [...diaryDays(own, alive)].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const said = list.filter(item => item.kind === 'said' || item.kind === 'mentor').length;
      const entries = list.filter(item => item.kind === 'entry').length, results = list.filter(item => item.r !== undefined && !item.text.endsWith(UNDONE));
      const total = results.length ? Math.round(results.reduce((all, item) => all + item.r!, 0) * 100) / 100 : null;
      const digest = digestOf(digests, run, day, list), present = new Set(list.map(item => item.id)), cited = new Set(digest?.points.flatMap(point => point.from) ?? []);
      const at = new Map(list.map(item => [item.id, clockOf(item.time)]));
      const summary = !digest ? [] : ['## Shrnutí', ...DIGEST_PARTS.flatMap(([part, title]) => {
        const points = digest.points.filter(point => point.part === part);
        return points.length ? [`**${title}**`, points.map(point => `- ${point.text}${point.from.filter(id => present.has(id)).map(id => ` [[#^${anchor(id)}|${at.get(id)}]]`).join('')}`).join('\n')] : [];
      })];
      const body = list.map(item => [
        `### ${clockOf(item.time)} ${DIARY_LABEL[item.kind]}`, quote(item.text),
        item.kind === 'result' ? (cited.has(item.id) ? `^${anchor(item.id)}` : '') : `*Napsáno ${writtenFormat.format(item.at)}${item.scene ? ` · ${market(item.scene)}` : ''}*${cited.has(item.id) ? ` ^${anchor(item.id)}` : ''}`,
      ].filter(Boolean).join('\n\n'));
      files.set(`${folder}/Dny/${day}.md`, [
        ['---', `den: ${day}`, `backtest: ${yaml(name)}`, `zprav: ${said}`, `vstupu: ${entries}`, ...(total === null ? [] : [`vysledek_r: ${total}`]), 'tags: [replay]', '---'].join('\n'),
        `# ${titleFormat.format(list[0].time * 1000)}`, `Backtest ${name}. Časy v nadpisech jsou z replaye. [[${folder}/Přehled|Přehled]], [[Pravidla]], [[${folder}/Vysvětlení|Vysvětlení]]`, ...summary, ...(learned(day).length ? ['## Kde jsme se lišili', learned(day).join('\n')] : []), '## Průběh', ...body,
      ].join('\n\n'));
      const line = `zpráv ${said}, vstupů ${entries}${total === null ? '' : `, výsledek ${signed(total)}`}`;
      if (total !== null) { sum += total; closed += results.length; }
      days.push(`- ${link(day)}: ${line}`);
      together.set(day, [...(together.get(day) ?? []), `- [[${folder}/Dny/${day}|${name}]]: ${line}`]);
    }
    lasting(`${folder}/Vysvětlení`, 'Vysvětlení', 'Zatím žádné vysvětlení.', readMemories(source).filter(memory => memory.kind === 'answer' && alive.has(memory.id) && !memory.id.startsWith('hindsight:')), link);
    const places = source.flatMap(item => item.mentor.filter((record): record is MentorHindsight => record.kind === 'hindsight')).sort((a, b) => a.place.from - b.place.from);
    if (places.length) files.set(`${folder}/${PLACES}.md`, [`# ${PLACES}`, 'Místa označená po session, když už bylo vidět, jak to dopadlo. K obchodům se nepočítají.', ...places.map(({ place, take, text, market: then, after, time }) => [
      `### ${dayOf(place.from)} ${clockOf(place.from)} ${take ? 'Vzal bych' : 'Nevzal bych'} ${place.side}`, quote(text),
      `*${[`vstup ${number(place.entry)}`, place.stop !== undefined && `SL ${number(place.stop)}`, place.target !== undefined && `TP ${number(place.target)}`, after && aftermathText(after), then].filter(Boolean).join(' · ')}, ${link(dayOf(time))}*`,
    ].join('\n\n'))].join('\n\n'));
    const result = closed ? `, výsledek ${signed(Math.round(sum * 100) / 100)}` : '';
    files.set(`${folder}/Přehled.md`, [`# ${name}`, `[[Pravidla]], [[${folder}/Vysvětlení|Vysvětlení]]${places.length ? `, [[${folder}/${PLACES}|${PLACES}]]` : ''}`, `## Dny v replayi`, days.join('\n') || 'Zatím žádný den.'].join('\n\n'));
    overview.push(`- [[${folder}/Přehled|${name}]]: dnů ${days.length}${result}`);
  }
  // Rozcestník na místě dřívějších společných dnů. Filipův text pod čarou v nich zůstane.
  for (const [day, list] of together) files.set(`Dny/${day}.md`, [`# ${day}`, 'Stejný den ve všech backtestech.', list.join('\n')].join('\n\n'));
  lasting('Pravidla', 'Pravidla', 'Zatím žádné potvrzené pravidlo.', memories.filter(memory => memory.kind === 'rule'), day => `[[Dny/${day}|${day}]]`);
  // Dřív bylo vysvětlení společné. Ať ve starém souboru nezůstane zastaralý obsah.
  files.set('Vysvětlení.md', ['# Vysvětlení', 'Každý backtest má svoje.', [...runs.values()].map(({ folder, name }) => `- [[${folder}/Vysvětlení|${name}]]`).join('\n') || 'Zatím žádný backtest.'].join('\n\n'));
  files.set('Přehled.md', ['# Paměť mentora', '[[Pravidla]]', '## Backtesty', overview.join('\n') || 'Zatím žádný backtest.'].join('\n\n'));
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
