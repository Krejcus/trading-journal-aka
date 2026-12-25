import { supabase } from './supabase';
import type { MentorSource } from './mentorTraining';

/** Přípravy, odpovědi, výsledky a obchodované dny z ostatních backtest session uživatele. Jen čtení, jen potřebné části stavu. */
export async function loadMentorSources(owner: string | null, exceptRun: string): Promise<MentorSource[]> {
  if (!owner) return [];
  const { data, error } = await supabase.from('backtest_runs')
    .select('id, name, mentor:runtime_state->mentor, closedTrades:runtime_state->closedTrades, positions:runtime_state->positions')
    .eq('user_id', owner).neq('id', exceptRun);
  if (error) throw error;
  return (data ?? []) as unknown as MentorSource[];
}
