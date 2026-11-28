/**
 * Trvalý stav místní služby Rithmicu na PEVNÉ cestě (ne vedle skriptu) a záznam běhu.
 *
 * Proč: služba spuštěná z jiného checkoutu (nebo jednou z připnutého vydání pod launchd) musí vidět TENTÝŽ
 * souhlas, záznam ochrany a výsledky — jinak by měla jiný stav ochrany než předchozí běh. A start musí poznat,
 * že předchozí obchodní běh skončil pádem nebo s otevřeným rizikem (INV-DEFAULT-03: incident přežije restart,
 * smaže ho jen ruční potvrzení). Návrh: docs/reviews/rithmic-service-no-terminal-design-20261128.md (fáze 2-0).
 *
 * Čisté funkce + malé rozhraní na soubory (testy bez disku).
 */
import { join } from 'node:path';

export function rithmicStateDir(home: string): string {
  return join(home, 'Library', 'Application Support', 'AlphaTrade', 'rithmic');
}

export function systemSlug(system: string): string {
  return system.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
}

/** Jména bezpečnostních souborů služby (stejná jako dřív v `results`, aby šla migrace soubor po souboru). */
export const SERVICE_STATE_FILES = {
  consent: 'live-trading-consent.json',
  token: 'dev-token',
  protection: (system: string) => (system === 'Rithmic Test' ? 'dev-protection.json' : `dev-protection-${systemSlug(system)}.json`),
  replaceMarker: (system: string) => `protect-replace-${systemSlug(system)}.json`,
  closesPrefix: 'closes-',
} as const;

export interface MigrateFs {
  read(path: string): Buffer | null; // null = neexistuje; jiná chyba = výjimka
  /** Atomický zápis (tmp + fsync + rename). */
  writeAtomic(path: string, data: Buffer): void;
  rename(from: string, to: string): void;
  list(dir: string): string[]; // [] když složka neexistuje
}

export type MigrateOutcome =
  | { file: string; action: 'none' | 'moved' | 'retired-identical' }
  | { file: string; action: 'conflict'; oldPath: string; newPath: string };

/**
 * Přesune jeden soubor ze staré složky do nové. Nikdy nevybírá mezi dvěma různými verzemi — to je `conflict`
 * a služba se nespustí. Stará kopie se nemaže, jen přejmenuje (`.moved-<čas>`), aby ji nic dál nečetlo.
 */
export function migrateStateFile(fs: MigrateFs, oldDir: string, newDir: string, name: string, now: number): MigrateOutcome {
  const oldPath = join(oldDir, name);
  const newPath = join(newDir, name);
  const old = fs.read(oldPath);
  if (old === null) return { file: name, action: 'none' };
  const current = fs.read(newPath);
  const retired = `${oldPath}.moved-${new Date(now).toISOString().replace(/[:.]/g, '-')}`;
  if (current === null) {
    fs.writeAtomic(newPath, old);
    fs.rename(oldPath, retired);
    return { file: name, action: 'moved' };
  }
  if (current.equals(old)) {
    fs.rename(oldPath, retired);
    return { file: name, action: 'retired-identical' };
  }
  return { file: name, action: 'conflict', oldPath, newPath };
}

/** Všechny bezpečnostní soubory jednoho systému ve staré složce (výsledky obchodů po účtech podle předpony). */
export function stateFilesToMigrate(fs: MigrateFs, oldDir: string, system: string): string[] {
  const closes = fs.list(oldDir).filter((name) => name.startsWith(SERVICE_STATE_FILES.closesPrefix) && name.endsWith('.json'));
  return [SERVICE_STATE_FILES.consent, SERVICE_STATE_FILES.token, SERVICE_STATE_FILES.protection(system), SERVICE_STATE_FILES.replaceMarker(system), ...closes];
}

// ── Záznam běhu ──────────────────────────────────────────────────────────────────────────────────────────────────

/** `test` = zápisy na Rithmic Test (simulované peníze): záznam ano, trvalý incident ne (noční sada potvrzuje sama). */
export type ServiceRunMode = 'read' | 'trade' | 'close' | 'test';
export type ServiceRunState = 'starting' | 'running' | 'ended-clean' | 'ended-exposed' | 'ended-start-failed';
export interface ServiceRun {
  runId: string;
  pid: number;
  mode: ServiceRunMode;
  startedAt: number;
  state: ServiceRunState;
  endedAt?: number;
  detail?: string;
}
export interface ServiceRunIncident { id: string; at: number; message: string; count: number }
export interface ServiceRunRecord {
  version: 1;
  lastRun: ServiceRun | null;
  /** Trvalý incident po nebezpečném konci obchodního běhu. Smaže ho jen potvrzení právě tohoto incidentu na Macu. */
  openIncident: ServiceRunIncident | null;
  /** Nebezpečné konce obchodu/zavírání v řadě (čtení řadu nepřeruší ani nezvětší) — pro fázi 2b. */
  unsafeEndStreak: number;
}

export const EMPTY_RUN_RECORD: ServiceRunRecord = { version: 1, lastRun: null, openIncident: null, unsafeEndStreak: 0 };

const RUN_MODES = ['read', 'trade', 'close', 'test'];
const RUN_STATES = ['starting', 'running', 'ended-clean', 'ended-exposed', 'ended-start-failed'];
/** Režimy, jejichž nebezpečný konec je trvalý incident (skutečný účet). */
const guarded = (mode: ServiceRunMode): boolean => mode === 'trade' || mode === 'close';

/** Nečitelný nebo neznámý tvar = nedá se doložit, že předchozí běh skončil čistě. */
export function parseRunRecord(raw: unknown): ServiceRunRecord | 'invalid' {
  if (!raw || typeof raw !== 'object') return 'invalid';
  const record = raw as Partial<ServiceRunRecord>;
  if (record.version !== 1) return 'invalid';
  const run = record.lastRun;
  if (run !== null && (typeof run !== 'object' || typeof run.runId !== 'string' || !Number.isFinite(run.startedAt)
    || !RUN_MODES.includes(run.mode as string) || !RUN_STATES.includes(run.state as string))) return 'invalid';
  const incident = record.openIncident;
  if (incident !== null && (typeof incident !== 'object' || typeof incident.id !== 'string' || typeof incident.message !== 'string'
    || !Number.isFinite(incident.at) || !Number.isSafeInteger(incident.count))) return 'invalid';
  const streak = record.unsafeEndStreak;
  if (!Number.isSafeInteger(streak) || (streak as number) < 0) return 'invalid';
  return { version: 1, lastRun: run ?? null, openIncident: incident ?? null, unsafeEndStreak: streak as number };
}

const MODE_LABEL: Record<ServiceRunMode, string> = { read: 'čtení', trade: 'obchod', close: 'zavírání', test: 'Rithmic Test' };

function raise(record: ServiceRunRecord, id: string, at: number, message: string): ServiceRunIncident {
  // Další nebezpečný konec před potvrzením: nové id (staré potvrzení ho nesmaže), počet roste, text je ten nejnovější.
  return { id, at, message, count: (record.openIncident?.count ?? 0) + 1 };
}

/**
 * Nový záznam při startu (stav `starting`). Volat AŽ se zámkem služby: předchozí běh, který se dostal do `running`
 * a nezapsal konec, skončil pádem / SIGKILL / vypnutím Macu — u obchodu a zavírání je to incident. Běh, který
 * skončil ještě ve `starting` (překlep věty, Ctrl+C na výzvě, chyba kontraktu), nepřijal žádný příkaz ani
 * nespustil automatiku → incident ne. Existující incident se nikdy neztratí.
 */
export function beginRun(previous: ServiceRunRecord | 'invalid' | null, run: Omit<ServiceRun, 'state'>, now: number): ServiceRunRecord {
  if (previous === 'invalid') {
    return {
      version: 1,
      lastRun: { ...run, state: 'starting' },
      openIncident: { id: `${run.runId}:invalid`, at: now, message: 'záznam předchozího běhu služby nejde přečíst — zkontroluj účet (pozice a příkazy) a potvrď', count: 1 },
      unsafeEndStreak: 1,
    };
  }
  const base = previous ?? EMPTY_RUN_RECORD;
  const last = base.lastRun;
  if (last && guarded(last.mode) && last.state === 'running') {
    return {
      version: 1,
      lastRun: { ...run, state: 'starting' },
      openIncident: raise(base, `${last.runId}:crash`, now, `předchozí běh (${MODE_LABEL[last.mode]}, od ${new Date(last.startedAt).toISOString()}) skončil bez řádného ukončení — zkontroluj účet (pozice a příkazy) a potvrď`),
      unsafeEndStreak: base.unsafeEndStreak + 1,
    };
  }
  return { version: 1, lastRun: { ...run, state: 'starting' }, openIncident: base.openIncident, unsafeEndStreak: base.unsafeEndStreak };
}

/** Těsně před prvním příkazem a automatikou: od teď je pád nebezpečný konec. */
export function markRunning(record: ServiceRunRecord, runId: string): ServiceRunRecord {
  if (!record.lastRun || record.lastRun.runId !== runId || record.lastRun.state !== 'starting') return record;
  return { ...record, lastRun: { ...record.lastRun, state: 'running' } };
}

/**
 * Konec běhu. Ve `starting` = `ended-start-failed` (bez incidentu). U obchodu a zavírání v `running`: nečistý konec
 * založí incident (počet roste), čistý vynuluje řadu. Čtení a test incident ani řadu nemění.
 */
export function endRun(record: ServiceRunRecord, runId: string, outcome: { exposed: boolean; detail?: string }, now: number): ServiceRunRecord {
  const run = record.lastRun;
  if (!run || run.runId !== runId || run.state.startsWith('ended')) return record; // záznam mezitím převzal jiný běh — nepřepisovat
  if (run.state === 'starting') return { ...record, lastRun: { ...run, state: 'ended-start-failed', endedAt: now, ...(outcome.detail ? { detail: outcome.detail } : {}) } };
  if (!guarded(run.mode)) return { ...record, lastRun: { ...run, state: 'ended-clean', endedAt: now } };
  if (!outcome.exposed) return { ...record, lastRun: { ...run, state: 'ended-clean', endedAt: now }, unsafeEndStreak: 0 };
  const detail = outcome.detail ?? 'neznámé';
  return {
    version: 1,
    lastRun: { ...run, state: 'ended-exposed', endedAt: now, detail },
    openIncident: raise(record, `${runId}:exposed`, now, `běh (${MODE_LABEL[run.mode]}) skončil s otevřeným rizikem: ${detail} — zkontroluj účet (pozice a příkazy) a potvrď`),
    unsafeEndStreak: record.unsafeEndStreak + 1,
  };
}

/** Potvrzení na Macu: smaže incident jen když `id` sedí (zastaralá stránka nesmaže novější incident). */
export function acknowledgeRunIncident(record: ServiceRunRecord, id: string): ServiceRunRecord | null {
  if (!record.openIncident || record.openIncident.id !== id) return null;
  return { ...record, openIncident: null };
}

/** Popis rizika při ukončení (null = čistý konec). Neznámý stav je riziko (INV-UI-01). */
export function exposureDetail(input: { connected: boolean; canRestart: boolean; activeCommands: number; uncertainWrite: boolean; recentWriteMs?: number | null }): string | null {
  const parts: string[] = [];
  if (!input.connected) parts.push('stav účtu neznámý (bez spojení)');
  else if (!input.canRestart) parts.push('pozice, čekající příkazy nebo rozpracovaná ochrana');
  if (input.activeCommands > 0) parts.push(`${input.activeCommands} příkaz(ů) právě odchází`);
  if (input.uncertainWrite) parts.push('zápis s nejistým výsledkem');
  // Vyplnění odeslaného příkazu může být ještě na cestě — čerstvý zápis se za čistý konec nepovažuje.
  if (input.recentWriteMs !== undefined && input.recentWriteMs !== null && input.recentWriteMs < 5_000) parts.push('příkaz před chvílí odešel (výsledek může být na cestě)');
  return parts.length ? parts.join('; ') : null;
}
