import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

// Přechod na nové klíče Supabase (5. 12. 2026): staré `anon` / `service_role` půjdou vypnout.
// Každá funkce musí brát nejdřív nový klíč (SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS)
// a starý jen jako zálohu. Jediná výjimka: stabilní kořen odvození klíče archivu order flow.
const root = path.resolve(__dirname, '../supabase/functions');
const files = readdirSync(root)
  .map((name) => path.join(root, name, 'index.ts'))
  .filter((file) => existsSync(file));

describe('Supabase funkce a nové klíče', () => {
  it('žádná funkce nečte starý klíč bez nového před ním', () => {
    const offenders: string[] = [];
    for (const file of files) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        for (const [legacy, modern] of [['SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS'], ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS']]) {
          if (!line.includes(`Deno.env.get('${legacy}')`)) continue;
          if (line.includes(modern) || line.includes('ARCHIVE_KEY_ROOT')) continue;
          offenders.push(`${path.relative(root, file)}:${i + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it('žádná funkce neposílá serverový klíč v Authorization (nový klíč není JWT)', () => {
    const offenders = files.filter((file) => /Bearer \$\{(SERVICE_KEY|SERVICE_ROLE_KEY|ANON_KEY|SUPABASE_ANON_KEY)\}/.test(readFileSync(file, 'utf8')));
    expect(offenders.map((f) => path.relative(root, f))).toEqual([]);
  });
});
