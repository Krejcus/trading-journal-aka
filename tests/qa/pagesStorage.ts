export * from '../../services/storageService';
import { sessions, trades } from './pagesData';
// QA: žádná síť. Neznámé metody vrací prázdný výsledek.
const known: Record<string, (...args: unknown[]) => unknown> = {
  getBacktestSessions: async () => structuredClone(sessions),
  getLabExperiments: async () => [],
  getTradesWithDataByAccounts: async () => structuredClone(trades),
};
export const storageService = new Proxy({}, { get: (_t, key: string) => known[key] ?? (async () => []) }) as never;

