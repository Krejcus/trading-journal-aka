import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalServiceDir, canonicalServiceRepo, liveCheckoutProblem } from '../services/rithmic/serviceCheckout';

/** Skutečný souborový systém: domov s kanonickým checkoutem a dalšími místy. */
function fixture() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'svc-checkout-')));
  mkdirSync(canonicalServiceDir(home), { recursive: true });
  const other = join(home, 'Documents', 'trading-journal-aka', 'scripts', 'rithmic');
  mkdirSync(other, { recursive: true });
  const bundle = join(canonicalServiceRepo(home), 'dist', 'rithmic');
  mkdirSync(bundle, { recursive: true });
  return { home, other, bundle };
}
const fs = { realpath: (path: string) => realpathSync.native(path), isSymlink: (path: string) => lstatSync(path).isSymbolicLink() };
const check = (home: string, scriptDir: string, system = 'LucidTrading', readOnly = false) => liveCheckoutProblem({ system, readOnly, scriptDir, home, ...fs });

describe('skutečný účet jen ze složky skriptu v kanonickém checkoutu', () => {
  it('kanonická složka skriptu (i přes symlink na ni a s „..“) smí', () => {
    const { home } = fixture();
    expect(check(home, canonicalServiceDir(home))).toBeNull();
    expect(check(home, join(canonicalServiceDir(home), '..', 'rithmic'))).toBeNull();
    const link = join(home, 'link-to-service');
    symlinkSync(canonicalServiceDir(home), link);
    expect(check(home, link)).toBeNull();
  });

  it('jiný checkout i kopie/bundle uvnitř kanonického checkoutu (jiná složka results) = odmítnuto, i zavírání', () => {
    const { home, other, bundle } = fixture();
    expect(check(home, other)).toMatch(/jen z .*alphatrade-worktrees\/rithmic\/scripts\/rithmic.*platformě brokera/);
    expect(check(home, bundle)).toMatch(/jen z/); // dřív (kořen repa) by prošlo s prázdným stavem
  });

  it('kanonický checkout jako symlink jinam nebo chybějící = nespouštět', () => {
    const { home, other } = fixture();
    const fakeHome = realpathSync(mkdtempSync(join(tmpdir(), 'svc-checkout-fake-')));
    mkdirSync(join(fakeHome, 'alphatrade-worktrees'), { recursive: true });
    symlinkSync(join(home, 'Documents', 'trading-journal-aka'), canonicalServiceRepo(fakeHome));
    expect(check(fakeHome, other)).toMatch(/symbolický odkaz/);
    const empty = realpathSync(mkdtempSync(join(tmpdir(), 'svc-checkout-none-')));
    expect(check(empty, other)).toMatch(/neexistuje/);
  });

  it('Rithmic Test a čtení odkudkoli', () => {
    const { home, other } = fixture();
    expect(check(home, other, 'Rithmic Test')).toBeNull();
    expect(check(home, other, 'LucidTrading', true)).toBeNull();
  });
});

describe('zapojení pojistky', () => {
  const server = readFileSync('scripts/rithmic/devTradeServer.ts', 'utf8');
  const lucid = readFileSync('scripts/rithmic/lucid.sh', 'utf8');
  const grant = readFileSync('scripts/rithmic/grantLiveTrading.ts', 'utf8');
  it('služba to ověří ze složky skriptu, s domovem ze systému, dřív než zámek, přihlášení a souhlas', () => {
    const guard = server.indexOf('const problem = liveCheckoutProblem({');
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(server.indexOf('const instanceKey ='));
    expect(guard).toBeLessThan(server.indexOf("live-trading-consent.json'), 'utf8')"));
    expect(server.slice(guard, guard + 400)).toContain('scriptDir: dirname(fileURLToPath(import.meta.url)), home: userInfo().homedir');
    expect(server).not.toMatch(/process\.env\.[A-Z_]*SERVICE_REPO/);
  });
  it('lucid.sh odmítne jiný checkout (domov z dscl); souhlas jde vydat jen z kanonického, odvolat odkudkoli s ověřením', () => {
    expect(lucid).toContain('NFSHomeDirectory');
    expect(lucid.indexOf('CANONICAL=')).toBeLessThan(lucid.indexOf('ENV_FILE='));
    expect(grant).toContain("const FILE = join(canonicalServiceDir(home), 'results', 'live-trading-consent.json');");
    expect(grant.indexOf("process.argv.includes('--revoke')")).toBeLessThan(grant.indexOf('Souhlas jde vydat jen z kanonického checkoutu'));
    expect(grant).toContain('if (existsSync(FILE)) { console.error(`Souhlas se NEPODAŘILO smazat');
  });
});
