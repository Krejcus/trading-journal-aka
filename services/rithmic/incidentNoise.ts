// Incidenty adaptéru, které obsluze nic neříkají (Filip 9. 12. 2026: „incidenty jen na ty nejhorší věci").
// Zapíšou se jen do logu služby a deníku příkazů; v appce se neukážou a nic neblokují.
import type { RithmicIncident } from './rithmicBroker';

/**
 * Šum = nic se nestalo s pozicí ani s ochranou:
 * - zrušení/změna příkazu, který už byl hotový („Order is complete“) — souběh s vyplněním, příkaz už nepracuje;
 * - pomalé čtení stavu (diagnostika rychlosti, ne riziko);
 * - opožděný řádek snímku (kniha ho nikdy nepoužije; neznámý příkaz má vlastní, blokující incident).
 * Blokující druhy (BLOCKING v LocalExec) šum nikdy nejsou.
 */
export function isNoiseIncident(incident: Pick<RithmicIncident, 'kind' | 'message'>): boolean {
  if ((incident.kind === 'cancel-failed' || incident.kind === 'modify-failed') && /order is complete/i.test(incident.message)) return true;
  if (incident.kind === 'attention' && incident.message.startsWith('pomalé čtení')) return true;
  if (incident.kind === 'late-snapshot-row') return true;
  return false;
}

/**
 * Vypnutí kopírky, o kterém musí obsluha vědět hned (upozornění do telefonu). Ne: vypnutí, které zvolila sama
 * (ručně, kill switch, zámek dne) nebo které je plánované (konec obchodního dne, restart služby).
 */
export function copierDisarmNeedsAlert(reason: string): boolean {
  return !/^(ručně|kill switch|zámek dne|konec obchodního dne|probíhá restart)/.test(reason);
}
