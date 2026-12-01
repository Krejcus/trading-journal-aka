/**
 * Vydá (nebo zruší) souhlas s obchodováním na SKUTEČNÉM systému Rithmicu pro místní službu.
 *
 * Spouští JEN člověk v terminálu: skript chce interaktivní terminál a opsání věty s číslem účtu.
 * Automat (skript, agent, roura) ho nespustí — bez terminálu hned skončí. Nic neposílá, nikam se
 * nepřihlašuje; jen zapíše soubor, který služba čte při startu a před každým vstupem.
 *
 *   npx tsx scripts/rithmic/grantLiveTrading.ts --system "LucidTrading" --user "LT-…" --account "LFE…" [--followers "LFE2…,LFE3…"] [--hours 12] [--max-quantity 1] [--allow-no-stop]
 *   npx tsx scripts/rithmic/grantLiveTrading.ts --revoke
 */
import { createInterface } from 'node:readline';
import { spawnSync } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalServiceDir, liveCheckoutProblem } from '../../services/rithmic/serviceCheckout';
import { LIVE_CONSENT_MAX_HOURS, liveConsentPhrase, liveTradingConsentProblem, type LiveTradingConsent } from '../../services/rithmic/liveTradingConsent';

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : undefined; };
// Souhlas leží VŽDY v kanonickém checkoutu služby (jen odtud smí běžet skutečný účet — services/rithmic/serviceCheckout.ts).
// Odvolat jde odkudkoli (jen snižuje riziko); VYDAT jen z kanonického checkoutu (kód jiné verze nesmí připravit souhlas
// pro kanonickou službu, a holá složka by obešla kontrolu „checkout neexistuje“ — oponentura 28. 11., P3-5).
const home = userInfo().homedir;
const FILE = join(canonicalServiceDir(home), 'results', 'live-trading-consent.json');
const HERE = dirname(fileURLToPath(import.meta.url));
const LOCAL = resolve(HERE, 'results', 'live-trading-consent.json');

if (process.argv.includes('--revoke')) {
  // Kanonický nejdřív; starou kopii v tomto checkoutu (z doby před 28. 11.) taky. Ověřit a říct, co se stalo (P3-4).
  if (!existsSync(canonicalServiceDir(home))) { console.error(`Kanonický checkout služby (${canonicalServiceDir(home)}) neexistuje — nic jsem neověřil. Zkontroluj, odkud služba běží.`); process.exit(1); }
  const had = existsSync(FILE);
  rmSync(FILE, { force: true });
  if (LOCAL !== FILE) rmSync(LOCAL, { force: true });
  if (existsSync(FILE)) { console.error(`Souhlas se NEPODAŘILO smazat (${FILE}).`); process.exit(1); }
  console.log(`${had ? 'Souhlas zrušen' : 'Žádný platný souhlas nebyl'} (${FILE}). Služba spuštěná se souhlasem (lucid.sh obchod) nový vstup nepustí do 10 s (zavření a správa ochrany fungují dál).`);
  // Stálý obchod (launchd) souhlas nepoužívá: odvolání tedy zapne i nouzové zastavení (návrh B) a ověří ho u služby.
  const halt = spawnSync(process.execPath, ['--import', 'tsx', join(HERE, 'haltTrading.ts'), 'on'], { stdio: 'inherit' });
  if (halt.status !== 0) { console.error('Nouzové zastavení stálého obchodu se nepotvrdilo (viz výše) — zkontroluj: npx tsx scripts/rithmic/haltTrading.ts on'); process.exit(halt.status ?? 1); }
  process.exit(0);
}
{
  const problem = liveCheckoutProblem({ system: 'LucidTrading', readOnly: false, scriptDir: HERE, home, realpath: (path) => realpathSync.native(path), isSymlink: (path) => lstatSync(path).isSymbolicLink() });
  if (problem) { console.error(`Souhlas jde vydat jen z kanonického checkoutu služby: ${problem}`); process.exit(2); }
}
if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('Souhlas smí vydat jen člověk v terminálu (tenhle běh nemá interaktivní terminál). Nic se nezapsalo.');
  process.exit(2);
}
const system = arg('system');
const user = arg('user');
const account = arg('account');
const hours = Number(arg('hours') ?? '12');
const maxQuantity = process.argv.includes('--max-quantity') ? Number(arg('max-quantity')) : 'rms';
if (!system || !user || !account) { console.error('Chybí --system, --user nebo --account.'); process.exit(2); }
if (!(hours > 0 && hours <= LIVE_CONSENT_MAX_HOURS)) { console.error(`--hours musí být 0–${LIVE_CONSENT_MAX_HOURS}.`); process.exit(2); }
if (maxQuantity !== 'rms' && (!Number.isSafeInteger(maxQuantity) || maxQuantity < 1 || maxQuantity > 2_147_483_647)) { console.error('--max-quantity musí být kladné celé množství.'); process.exit(2); }
const requireStop = !process.argv.includes('--allow-no-stop');
// Kopírka (29. 11. 2026): followeři na stejném přihlášení přes --followers "ÚČET2,ÚČET3" → souhlas verze 3 se všemi účty.
const followers = (arg('followers') ?? '').split(',').map((item) => item.trim()).filter(Boolean);
const accounts = [account, ...followers];
if (new Set(accounts).size !== accounts.length) { console.error('Účet je v seznamu dvakrát.'); process.exit(2); }
const multi = followers.length > 0;
const phrase = liveConsentPhrase(multi ? accounts : account);

console.log('\nSOUHLAS S OBCHODOVÁNÍM NA SKUTEČNÉM ÚČTU (místní služba AlphaTrade → Rithmic)');
console.log(`  systém:   ${system}`);
console.log(`  uživatel: ${user}`);
console.log(`  účet:     ${account}${multi ? ` (graf, leader)\n  followeři: ${followers.join(', ')}` : ''}`);
console.log(`  platnost: ${hours} h   ·   strop: ${maxQuantity === 'rms' ? 'podle RMS účtu a produktu' : maxQuantity + ' ks, nejvýše podle RMS'}   ·   SL u vstupu: ${requireStop ? 'povinný' : 'NEPOVINNÝ'}`);
console.log('\nPo vydání bude služba spuštěná s --live-trading posílat na tento účet SKUTEČNÉ příkazy, které zadáš v appce.');
console.log('Riziko pravidel propky i ztrát neseš ty. Zrušení: --revoke (nebo smazat soubor).');
const rl = createInterface({ input: process.stdin, output: process.stdout });
rl.question(`\nPro potvrzení opiš přesně:  ${phrase}\n> `, (answer) => {
  rl.close();
  if (answer.trim() !== phrase) { console.error('Věta nesouhlasí — nic se nezapsalo.'); process.exit(1); }
  const now = Date.now();
  const consent: LiveTradingConsent = { version: multi ? 3 : 2, system, user, account, ...(multi ? { accounts } : {}), grantedAt: now, expiresAt: now + hours * 3_600_000, maxQuantity, requireStop, phrase };
  const problem = liveTradingConsentProblem(consent, { system, user, accounts, now });
  if (problem) { console.error(`Souhlas by nebyl platný: ${problem}`); process.exit(1); }
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(`${FILE}.tmp`, JSON.stringify(consent, null, 2), { mode: 0o600 });
  renameSync(`${FILE}.tmp`, FILE);
  console.log(`\nSouhlas vydán do ${new Date(consent.expiresAt).toLocaleString('cs-CZ')}. Službu spusť v terminálu s --live-trading (bez --read-only); při startu větu potvrdíš ještě jednou.`);
});
