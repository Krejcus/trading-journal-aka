import { runs } from './pagesData';
export * from './runService';
export const listBacktestRuns = async () => structuredClone(runs);
