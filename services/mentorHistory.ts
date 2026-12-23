import { supabase } from './supabase';
import type { MentorSource } from './mentorTraining';

/** Přípravy, odpovědi a výsledky z ostatních backtest session uživatele. Jen čtení, jen potřebné části stavu. */
export async function loadMentorSources(owner: string | null, exceptRun: string): Promise<MentorSource[]> {
  if (!owner) return [];
  const { data, error } = await supabase.from('backtest_runs')
    .select('id, mentor:runtime_state->mentor, closedTrades:runtime_state->closedTrades')
    .eq('user_id', owner).neq('id', exceptRun).not('runtime_state->mentor', 'is', null);
  if (error) throw error;
  return (data ?? []) as unknown as MentorSource[];
}
