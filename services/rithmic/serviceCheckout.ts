/**
 * Jediný kanonický checkout služby pro SKUTEČNÝ účet (obchod i zavírání).
 *
 * Trvalý bezpečnostní stav služby (záznam ochrany a rozdělaných zavírání, značka výměny ochrany, souhlas, výsledky)
 * leží ve `scripts/rithmic/results/` vedle skriptu služby. Služba spuštěná odjinud by viděla jiný (prázdný) stav —
 * opakované zavření by pak mohlo odejít znovu, ochrana předchozího běhu by chyběla. Místo přesouvání stavu (Codex
 * 28. 11.: přesun mění chování nouzového zavření a je to velký zásah do jádra) se skutečný účet smí spustit JEN ze
 * složky skriptu v kanonickém checkoutu. Rithmic Test a režim jen pro čtení odkudkoli.
 * Návrh: docs/reviews/rithmic-service-no-terminal-design-20261128.md („Krok 2“).
 *
 * - Porovnává se SLOŽKA SKRIPTU (vedle ní je `results/`), ne kořen repa: kopie nebo bundle o dvě úrovně níž by jinak
 *   prošla s prázdným stavem (oponentura 28. 11., P2-1).
 * - Domov ze systémového účtu (`os.userInfo().homedir`), ne z `$HOME`: přepis proměnné + symlink by z jiného checkoutu
 *   udělal „kanonický“ (P3-1). Kanonická cesta nesmí být symlink jinam (P3-2).
 */
import { join } from 'node:path';

export const canonicalServiceRepo = (home: string): string => join(home, 'alphatrade-worktrees', 'rithmic');
export const canonicalServiceDir = (home: string): string => join(canonicalServiceRepo(home), 'scripts', 'rithmic');

const CLOSE_ELSEWHERE = 'Pozici jde zavřít v platformě brokera (R|Trader / Lucid), nebo oprav kanonický checkout a spusť znovu.';

/** Proč službu z této složky na skutečném účtu nespustit; null = smí. `realpath` vyhodí, když cesta neexistuje. */
export function liveCheckoutProblem(input: {
  system: string; readOnly: boolean; scriptDir: string; home: string;
  realpath: (path: string) => string; isSymlink: (path: string) => boolean;
}): string | null {
  if (input.system === 'Rithmic Test' || input.readOnly) return null;
  const repo = canonicalServiceRepo(input.home);
  const canonical = canonicalServiceDir(input.home);
  let want: string;
  try {
    if (input.isSymlink(repo)) return `kanonický checkout služby ${repo} je symbolický odkaz — skutečný účet jde spustit jen ze skutečné složky. ${CLOSE_ELSEWHERE}`;
    want = input.realpath(canonical);
  } catch { return `kanonický checkout služby ${repo} neexistuje — skutečný účet jde spustit jen z něj. ${CLOSE_ELSEWHERE}`; }
  let have: string;
  try { have = input.realpath(input.scriptDir); } catch { return `nejde ověřit, odkud služba běží (${input.scriptDir}). ${CLOSE_ELSEWHERE}`; }
  if (have !== want) return `skutečný účet jde spustit jen z ${canonical} (tam je stav ochrany a souhlasu); tahle služba běží z ${have}. ${CLOSE_ELSEWHERE}`;
  return null;
}
