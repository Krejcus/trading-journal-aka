import { describe, expect, it } from 'vitest';
import { toEmoji, typingEmoji } from '../services/smileys';

describe('smajlíky', () => {
  it('změní samostatné smajlíky', () => {
    expect(toEmoji('dobrý :) jdem :D')).toBe('dobrý 🙂 jdem 😃');
    expect(toEmoji(':)) ;) :-( xD <3 :DDD')).toBe('🙂 😉 🙁 😆 ❤️ 😃');
    expect(toEmoji('jo :), dík')).toBe('jo 🙂, dík');
    expect(toEmoji(":'( :P")).toBe('😢 😛');
  });
  it('nechá časy, poměry, odkazy a závorky', () => {
    for (const text of ['open 9:30 a RRR 1:3', 'https://a.cz :Dneska', 'levely (PDH: 25708)', 'FVG:D', 'cíl :DO']) expect(toEmoji(text)).toBe(text);
  });
  it('při psaní čeká na mezeru', () => {
    expect(typingEmoji('jo :)')).toBe('jo :)');
    expect(typingEmoji('jo :) ')).toBe('jo 🙂 ');
  });
});
