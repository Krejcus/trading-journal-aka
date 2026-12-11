import React, { useMemo } from 'react';
import { ShieldCheck, ShieldAlert, OctagonX } from 'lucide-react';
import type { Trade } from '../../types';
import { sessionGuard, stopRuleAnalysis, type SessionGuardLimits } from '../../lib/edgeInsights';
import { fmtMoney } from './EdgeWidgets';

const STYLE = {
  ok: { ring: 'border-emerald-500/30', glow: 'rgba(16,185,129,0.18)', text: 'text-emerald-400', icon: ShieldCheck },
  caution: { ring: 'border-amber-500/35', glow: 'rgba(245,158,11,0.18)', text: 'text-amber-400', icon: ShieldAlert },
  stop: { ring: 'border-rose-500/45', glow: 'rgba(244,63,94,0.22)', text: 'text-rose-400', icon: OctagonX },
} as const;

/**
 * Strážce session: dnešní stav proti tvým vlastním datům. Jen ukazatel —
 * nic neblokuje, neposílá ani nemění; riziko dál hlídá jen broker.
 */
const SessionGuardHud: React.FC<{ todayTrades: Trade[]; historyTrades: Trade[]; limits?: SessionGuardLimits; compact?: boolean }> = ({ todayTrades, historyTrades, limits, compact }) => {
  const history = useMemo(() => stopRuleAnalysis(historyTrades), [historyTrades]);
  const g = useMemo(() => sessionGuard(todayTrades, history, limits), [todayTrades, history, limits]);
  const st = STYLE[g.level];
  const Icon = st.icon;
  return (
    <div className={`rounded-2xl border ${st.ring} bg-[#0b1018]/90 backdrop-blur-md px-3.5 py-3 text-slate-200 shadow-2xl transition-colors`}
      style={{ backgroundImage: `radial-gradient(120% 90% at 0% 0%, ${st.glow}, transparent 70%)` }} data-level={g.level}>
      <div className="flex items-center gap-2">
        <Icon size={16} className={st.text} />
        <span className={`text-[12.5px] font-bold ${st.text}`}>{g.headline}</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center">
        <div><div className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold">Dnes</div><div className={`text-[14px] font-black tabular-nums ${g.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{fmtMoney(g.net)}</div></div>
        <div><div className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold">Obchodů</div><div className="text-[14px] font-black tabular-nums">{g.trades}</div></div>
        <div><div className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold">Ztrát v řadě</div><div className={`text-[14px] font-black tabular-nums ${g.lossStreak >= 2 ? 'text-rose-400' : ''}`}>{g.lossStreak}</div></div>
      </div>
      {!compact && g.reasons.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-white/[0.06] pt-2">
          {g.reasons.map(r => <li key={r} className="text-[11px] leading-snug text-slate-300">• {r}</li>)}
        </ul>
      )}
    </div>
  );
};

export default SessionGuardHud;
