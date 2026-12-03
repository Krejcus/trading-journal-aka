// Volba tónů (vyplnění, SL, TP) stejná na PC i v telefonu. Místní kopie je v předvolbách automatiky grafu
// (localStorage), pravda na serveru v `live_sound_settings`. Hlasitost a zapnutí zvuku zůstávají na zařízení.
// Jen zvuk — nic odsud nesahá na příkazy.
import { parseSyncedTones, sameTones, type SyncedTones } from '../lib/alertSoundSyncPlan';
import { isAlertTone } from '../lib/priceAlertTones';
import { getLiveChartAutomation, setLiveChartAutomation, subscribeLiveChartAutomation } from './liveChartAutomation';
import { syncCustomAlertSounds } from './priceAlertSounds';
import { supabase } from './supabase';

const TABLE = 'live_sound_settings';
const localTones = (): SyncedTones => { const { fillTone, slTone, tpTone } = getLiveChartAutomation(); return { fillTone, slTone, tpTone }; };
const anyTone = (tones: SyncedTones) => tones.fillTone !== null || tones.slTone !== null || tones.tpTone !== null;

let started = false;
let known: SyncedTones | null = null;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let lastPullAt = 0;

const userId = async (): Promise<string | null> => {
  try { return (await supabase.auth.getSession()).data.session?.user?.id ?? null; } catch { return null; }
};

const push = async (tones: SyncedTones): Promise<void> => {
  try {
    const id = await userId();
    if (!id) return;
    const { error } = await supabase.from(TABLE).upsert({ user_id: id, tones, updated_at: new Date().toISOString() });
    if (!error) known = tones;
  } catch { /* bez sítě: zkusí se při další změně nebo při dalším otevření */ }
};

const pull = async (): Promise<void> => {
  if (Date.now() - lastPullAt < 60_000) return;
  lastPullAt = Date.now();
  try {
    const id = await userId();
    if (!id) return;
    const { data, error } = await supabase.from(TABLE).select('tones').eq('user_id', id).maybeSingle();
    if (error) return;
    const remote = parseSyncedTones(data?.tones, isAlertTone);
    const local = localTones();
    if (!remote) {
      // Server o volbě ještě neví: první zařízení s nastavenými tóny ji tam uloží.
      known = { fillTone: null, slTone: null, tpTone: null };
      if (anyTone(local)) await push(local);
      return;
    }
    known = remote;
    if (!sameTones(remote, local)) setLiveChartAutomation(remote);
  } catch { /* bez sítě: zůstává místní volba */ }
};

/** Spustí se s LIVE grafem (PC i telefon); opakované volání nic nedělá. */
export function startLiveSoundSync(): void {
  void syncCustomAlertSounds();
  void pull();
  if (started || typeof window === 'undefined') return;
  started = true;
  subscribeLiveChartAutomation(() => {
    const tones = localTones();
    // Změna, kterou právě přinesl server, se zpátky neposílá; před prvním načtením ze serveru se neposílá nic.
    if (known === null || sameTones(tones, known)) return;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { pushTimer = null; void push(localTones()); }, 600);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    void syncCustomAlertSounds();
    void pull();
  });
}
