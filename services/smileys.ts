/** Napsané smajlíky jako v chatu. Delší tvary napřed, ať „:-)“ nezbyde napůl. */
const FACES: readonly [string, string][] = [
  [String.raw`:'-?\(+`, '😢'], [String.raw`:-?\)+`, '🙂'], [String.raw`:-?D+`, '😃'], [String.raw`[xX]-?D+`, '😆'], [String.raw`;-?[)D]+`, '😉'], [String.raw`:-?\(+`, '🙁'],
  [String.raw`:-?[pP]+`, '😛'], [String.raw`:-?[oO]`, '😮'], [String.raw`:-?\/`, '😕'], [String.raw`:-?\*`, '😘'], ['<3', '❤️'],
];
const rules = FACES.map(([face, emoji]) => [new RegExp(String.raw`(^|\s)${face}(?=$|[\s.,!?])`, 'g'), emoji] as const);
/** Smajlík musí stát samostatně, takže čas „9:30“, poměr „1:3“ ani odkaz se nezmění. */
export const toEmoji = (text: string): string => rules.reduce((now, [face, emoji]) => now.replace(face, `$1${emoji}`), text);
/** Při psaní se mění až po mezeře, aby šlo dopsat „:))“ nebo slovo za dvojtečkou. */
export const typingEmoji = (text: string): string => (/\s$/.test(text) ? toEmoji(text) : text);
