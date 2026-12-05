#!/usr/bin/env node
// Pojistka po buildu: v souborech, které jdou do prohlížeče / iOS appky, nesmí
// být tajný klíč. Vite vkládá každou `VITE_*` hodnotu přímo do bundle, takže
// stačí jedna špatně pojmenovaná proměnná ve Vercelu a klíč vidí každý návštěvník
// (tak dopadl starý VITE_GROQ_API_KEY i dřívější define pro Gemini).
//
// Použití: node scripts/check-client-secrets.mjs [složka...]   (výchozí: dist)
// Nález = exit 1 a build selže. Hodnoty se nikdy nevypisují, jen soubor a druh.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.html', '.css', '.json', '.map', '.txt', '.webmanifest', '.svg']);

// Prefixy jsou dost specifické, aby nechytaly běžný kód knihoven.
export const SECRET_PATTERNS = [
  { kind: 'Groq API klíč', re: /(?<![A-Za-z0-9_])gsk_[A-Za-z0-9]{20,}/ },
  { kind: 'Google / Gemini API klíč', re: /AIza[0-9A-Za-z_-]{35}/ },
  { kind: 'Anthropic API klíč', re: /(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,}/ },
  { kind: 'OpenAI API klíč', re: /(?<![A-Za-z0-9_-])sk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{40,}/ },
  { kind: 'Supabase secret klíč', re: /sb_secret_[A-Za-z0-9_-]{10,}/ },
  { kind: 'Stripe live klíč', re: /(?<![A-Za-z0-9_])(?:sk|rk)_live_[A-Za-z0-9]{16,}/ },
  { kind: 'Slack token', re: /xox[abpr]-[A-Za-z0-9-]{10,}/ },
  { kind: 'privátní klíč (PEM)', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{16,}/g;

// Supabase anon JWT do klienta patří (role "anon"). service_role nikdy.
function privilegedJwtRole(text) {
  for (const m of text.matchAll(JWT_RE)) {
    try {
      const payload = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
      if (payload && typeof payload.role === 'string' && payload.role !== 'anon' && payload.role !== 'authenticated') {
        return payload.role;
      }
    } catch { /* není JWT, ignorovat */ }
  }
  return null;
}

export function findSecrets(text) {
  const hits = [];
  for (const { kind, re } of SECRET_PATTERNS) if (re.test(text)) hits.push(kind);
  const role = privilegedJwtRole(text);
  if (role) hits.push(`JWT s rolí ${role}`);
  return hits;
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (TEXT_EXT.has(path.extname(name).toLowerCase())) yield p;
  }
}

export function scanDirs(dirs) {
  const findings = [];
  let files = 0;
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const file of walk(dir)) {
      files++;
      const hits = findSecrets(readFileSync(file, 'utf8'));
      for (const kind of hits) findings.push({ file, kind });
    }
  }
  return { files, findings };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dirs = process.argv.slice(2);
  const targets = dirs.length ? dirs : ['dist'];
  const missing = targets.filter((d) => !existsSync(d));
  if (missing.length === targets.length) {
    console.error(`[check-client-secrets] složka neexistuje: ${missing.join(', ')}`);
    process.exit(1);
  }
  const { files, findings } = scanDirs(targets);
  if (findings.length) {
    console.error('[check-client-secrets] V klientském buildu je tajný klíč. Build zastaven.');
    for (const f of findings) console.error(`  - ${f.kind}: ${f.file}`);
    console.error('Klíč patří jen na server (proměnná bez VITE_ prefixu) a uniklý klíč je nutné zneplatnit.');
    process.exit(1);
  }
  console.log(`[check-client-secrets] OK, ${files} souborů bez tajných klíčů.`);
}
