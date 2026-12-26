
import React, { useMemo } from 'react';
import { DailyPrep, DailyReview, Trade, IronRule } from '../types';
import { Flame, Target, Info } from 'lucide-react';
import { shortDate } from '../lib/kpiSeries';
import { useWidgets3d } from '../services/widgets3dLook';
import { SpatialGraph } from './KpiArt';
import { SpatialPanel, SpatialRows } from './SpatialWidgets';

interface DisciplineDashboardProps {
  theme: 'dark' | 'light' | 'oled';
  preps: DailyPrep[];
  reviews: DailyReview[];
  trades: Trade[];
  ironRules: IronRule[];
}

const DisciplineDashboard: React.FC<DisciplineDashboardProps> = ({ theme, preps, reviews, trades, ironRules = [] }) => {
  const stats = useMemo(() => {
    const getLocalDate = (offset = 0) => {
      const d = new Date();
      d.setDate(d.getDate() - offset);
      return d.toLocaleDateString('en-CA');
    };

    const todayStr = getLocalDate(0);
    // Get last 45 days to ensure we have enough weekdays for a good history
    const lastDates = Array.from({ length: 45 }, (_, i) => getLocalDate(44 - i));

    // Filter out weekends (0 = Sunday, 6 = Saturday)
    const weekdaysOnly = lastDates.filter(date => {
      const day = new Date(date).getUTCDay();
      return day !== 0 && day !== 6;
    }).slice(-30); // Keep last 30 weekdays

    // Prep/review se počítá jako "hotový" podle OBSAHU, ne jen podle `completed` flagu.
    // V2 inline editace flag `completed` nenastavuje (jen patchuje rituály/cíle/atd.),
    // takže bez tohoto by dnešek blikal červeně i když máš přípravu vyplněnou.
    const prepDone = (p: any) => !!(p && (
      p.completed
      || p.ritualCompletions?.some((c: any) => c.status === 'Pass')
      || (Array.isArray(p.goals) && p.goals.some((g: any) => g && String(g).trim()))
      || p.mindsetState
      || p.scenarios?.sessions?.length
    ));
    const reviewDone = (r: any) => !!(r && (
      r.completed
      || (r.mainTakeaway && r.mainTakeaway.trim())
      || (r.mistakes && r.mistakes.length)
      || (r.lessons && r.lessons.trim())
      || (r.sessionBreakdowns && r.sessionBreakdowns.some((b: any) => b.notes && b.notes.trim()))
      || r.quickNotes?.length
      || r.rating
    ));

    // Celkový streak rituálů
    let currentStreak = 0;
    const sortedDatesForStreak = [...weekdaysOnly].reverse();

    for (const date of sortedDatesForStreak) {
      const hasPrep = preps.some(p => p.date === date && prepDone(p));
      const hasReview = reviews.some(r => r.date === date && reviewDone(r));
      const hasTrades = trades.some(t => t.date.startsWith(date));
      const isToday = date === todayStr;

      if ((hasPrep && hasReview) || (isToday && hasPrep)) {
        currentStreak++;
      } else if (hasTrades) {
        break;
      } else if (!isToday && new Date(date) < new Date(todayStr)) {
        // If not today (and in past) and missing prep/review -> break
        // Unless it's today (handled above) or future (not possible here)
        break;
      } else {
        // Today but no prep/review yet -> don't break streak from yesterday? 
        // The logic above: if (isToday && hasPrep) streak++. 
        // If isToday and NO prep:
        // We shouldn't break streak if we just haven't done it YET today?
        // Original logic: "else if (!isToday) break". 
        // So if it IS today and we fail conditions, we just don't increment, but we continue to check yesterday?
        // No, "else break" would run.
        // Let's stick to original logic structure but simplified for weekdays
        if (isToday) continue; // Don't break on today if missing, just don't count it yet
        break;
      }
    }

    // Výpočet rule streaks (Elite Trackers)
    const ruleStreaks: Record<string, { streak: number, label: string, type: 'ritual' | 'trading' }> = {};

    // Získáme unikátní pravidla z historie + aktuální definice
    const allRuleIds = new Set<string>();
    if (Array.isArray(ironRules)) {
      ironRules.forEach(r => { if (r && r.id) allRuleIds.add(r.id); });
    }
    preps.forEach(p => p.ritualCompletions?.forEach(c => { if (c && c.ruleId) allRuleIds.add(c.ruleId); }));
    reviews.forEach(r => r.ruleAdherence?.forEach(a => { if (a && a.ruleId) allRuleIds.add(a.ruleId); }));

    allRuleIds.forEach(ruleId => {
      if (!ruleId) return;
      let rStreak = 0;
      for (const date of sortedDatesForStreak) {
        const prep = preps.find(p => p.date === date);
        const review = reviews.find(r => r.date === date);
        const hasTrades = trades.some(t => t.date.startsWith(date));
        const isToday = date === todayStr;

        const ritualComp = prep?.ritualCompletions?.find(c => c.ruleId === ruleId);
        const ruleAdh = review?.ruleAdherence?.find(a => a.ruleId === ruleId);

        const isPassed = ritualComp?.status === 'Pass' || ruleAdh?.status === 'Pass';
        const isPendingToday = isToday && ritualComp?.status === 'Pass';

        if (isPassed || isPendingToday) {
          rStreak++;
        } else if (hasTrades || ritualComp?.status === 'Fail' || ruleAdh?.status === 'Fail') {
          break;
        } else if (!isToday && new Date(date) < new Date(todayStr)) {
          break;
        }
      }

      const ruleDef = Array.isArray(ironRules) ? ironRules.find(r => r.id === ruleId) : null;
      // Skip orphaned rule IDs that no longer have a definition
      if (!ruleDef) return;

      ruleStreaks[ruleId] = { streak: rStreak, label: ruleDef.label, type: ruleDef.type };
    });

    const heatmapData = weekdaysOnly.map(date => {
      const hasPrep = preps.some(p => p.date === date && prepDone(p));
      const hasReview = reviews.some(r => r.date === date && reviewDone(r));
      const hasTrades = trades.some(t => t.date.startsWith(date));
      let status: 'full' | 'partial' | 'trades-only' | 'none' = 'none';
      if (hasPrep && hasReview) status = 'full';
      else if (hasPrep || hasReview) status = 'partial';
      else if (hasTrades) status = 'trades-only';
      return { date, status };
    });

    return { currentStreak, heatmapData, ruleStreaks, disciplineScore: Math.min(100, Math.round((heatmapData.filter(d => d.status === 'full').length / heatmapData.length) * 100)) };
  }, [preps, reviews, trades, ironRules]);

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'full': return 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.4)]';
      case 'partial': return 'bg-amber-500';
      case 'trades-only': return 'bg-rose-500 animate-pulse';
      default: return theme !== 'light' ? 'bg-[var(--border-subtle)]' : 'bg-slate-200';
    }
  };

  const spatial = useWidgets3d();
  if (spatial) {
    const tones = { full: ['win', 'příprava i review'], partial: ['warn', 'jen část'], 'trades-only': ['loss', 'obchod bez přípravy'], none: ['muted', 'nic nevyplněno'] } as const;
    const ruleRows = Object.entries(stats.ruleStreaks), full = stats.heatmapData.filter(day => day.status === 'full').length;
    return (
      <SpatialPanel title="Rituály" aside={<span className="text-[11px] font-semibold tabular-nums text-[var(--text-secondary)]">v řadě <span className="text-[13px] font-bold text-[var(--text-primary)]">{stats.currentStreak}</span></span>}>
        <div className="flex min-h-0 flex-1 flex-col gap-4 @2xl:flex-row @2xl:gap-8">
          <div className="flex shrink-0 flex-col @2xl:flex-1">
            <p className="text-2xl font-bold leading-none tracking-tight tabular-nums lg:text-[28px]">{stats.disciplineScore} %</p>
            <SpatialGraph className="mt-3 min-h-[76px] flex-1" format={String} summary={`${full} z ${stats.heatmapData.length} dnů s přípravou i review`}
              shape={{ kind: 'cells', cell: 30, cells: stats.heatmapData.map(day => ({ tone: tones[day.status][0], hint: `${shortDate(day.date)} ${tones[day.status][1]}` })) }}
              foot={`${full} z ${stats.heatmapData.length} dnů s přípravou i review`} />
          </div>
          {ruleRows.length === 0
            ? <p className="flex flex-1 items-center justify-center text-center text-[11px] text-[var(--text-secondary)]">Pravidla přidáš v Nastavení.</p>
            : <SpatialRows className="overflow-y-auto overflow-x-hidden" rows={ruleRows.map(([id, rule]) => ({
              // Pravidla z AI Coache mají na začátku značku a checklist má položky na dalších řádcích.
              key: id, label: rule.label.split('\n')[0].replace(/^(📋|⏱)\s*(\[[^\]]*\]\s*)?/u, ''), value: `${rule.streak} ${rule.streak === 1 ? 'den' : rule.streak > 1 && rule.streak < 5 ? 'dny' : 'dní'}`,
              beams: [{ from: 0, to: Math.min(1, rule.streak / 30), tone: rule.type === 'ritual' ? 'win' as const : 'even' as const }], groove: true,
            }))} />}
        </div>
      </SpatialPanel>
    );
  }

  return (
    <div className={`p-5 rounded-[32px] border transition-all flex flex-col h-full overflow-hidden bg-[var(--bg-card)] border-[var(--border-subtle)] backdrop-blur-xl`}>

      {/* Header Widgetu */}
      <div className="flex justify-between items-center mb-4 shrink-0">
        <h3 className="text-[11px] font-semibold flex items-center gap-2">
          <Target size={14} className="text-blue-500" /> Rituály
        </h3>
        <div className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full ${theme !== 'light' ? 'bg-[var(--bg-page)]/50 border border-[var(--border-subtle)]' : 'bg-slate-50 border border-slate-200'}`}>
          <Flame size={10} className={stats.currentStreak > 0 ? 'text-orange-500' : 'text-slate-600'} />
          <span className="text-[11px] font-semibold text-slate-400">Streak: <span className={theme !== 'light' ? 'text-white' : 'text-slate-900'}>{stats.currentStreak}</span></span>
        </div>
      </div>

      <div className="flex flex-col flex-1 min-h-0 gap-5">

        {/* Top Section: Heatmap & Score - Stacked for Sidebar */}
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            {/* Score Circle - Mini */}
            <div className="shrink-0">
              <div className={`w-14 h-14 rounded-full border-4 flex items-center justify-center relative ${theme !== 'light' ? 'border-[var(--bg-page)]' : 'border-slate-100'}`}>
                <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 64 64">
                  <circle cx="32" cy="32" r="28" fill="none" stroke={theme !== 'light' ? 'var(--bg-card)' : '#f1f5f9'} strokeWidth="4" />
                  <circle
                    cx="32" cy="32" r="28" fill="none"
                    stroke={stats.disciplineScore > 75 ? '#10b981' : '#3b82f6'}
                    strokeWidth="4"
                    strokeDasharray={`${(stats.disciplineScore / 100) * 175} 175`}
                    strokeLinecap="round"
                    className="transition-all duration-1000"
                  />
                </svg>
                <div className="text-center">
                  <p className="text-xs font-black leading-none">{stats.disciplineScore}</p>
                  <p className="text-[6px] font-bold text-slate-500">Score</p>
                </div>
              </div>
            </div>

            {/* Stats Summary */}
            <div className="flex-1 text-right">
              <p className="text-[11px] font-semibold text-blue-500">Disciplína</p>
              <p className="text-[11px] font-bold text-slate-500 tracking-tighter">Posledních 30 dní</p>
            </div>
          </div>

          {/* Heatmap Area */}
          <div className="w-full">
            <div className="grid grid-cols-[repeat(15,minmax(0,1fr))] gap-1">
              {stats.heatmapData.slice(-30).map((d, i) => {
                const label = d.status === 'full' ? '✓ Den hotový'
                  : d.status === 'partial' ? 'Částečně'
                  : d.status === 'trades-only' ? 'Bez přípravy'
                  : 'Žádná aktivita';
                const dateFmt = new Date(d.date).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' });
                const weekday = new Date(d.date).toLocaleDateString('cs-CZ', { weekday: 'short' });
                return (
                  <div key={i} className="relative group aspect-square w-full">
                    <div className={`w-full h-full rounded-[2px] transition-all group-hover:scale-125 cursor-help ${getStatusColor(d.status)}`} />
                    <div className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2 py-1 rounded-lg bg-slate-900 text-white text-[9px] font-bold whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity z-30 shadow-lg">
                      {weekday} {dateFmt} · {label}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Divider */}
        <div className={`h-px w-full ${theme !== 'light' ? 'bg-[var(--border-subtle)]' : 'bg-slate-100'}`}></div>

        {/* Bottom Section: Kompaktní rule streak list */}
        <div className="flex-1">
          <div className="space-y-1.5">
            {Object.entries(stats.ruleStreaks).map(([id, data]: [string, any]) => {
              const isActive = data.streak > 0;
              const colorHex = data.type === 'ritual' ? '#3b82f6' : '#f59e0b'; // Blue vs Amber

              return (
                <div key={id} className={`flex items-center gap-2 p-2 rounded-lg border transition-all hover:bg-[var(--text-primary)]/5 ${theme !== 'light' ? 'bg-[var(--bg-page)]/30 border-[var(--border-subtle)]' : 'bg-slate-50 border-slate-100'
                  }`}>
                  {/* Streak number */}
                  <div className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${isActive ? '' : 'opacity-40'}`} style={{ backgroundColor: isActive ? `${colorHex}20` : (theme !== 'light' ? 'var(--bg-card)' : '#e2e8f0') }}>
                    <span className={`text-[10px] font-black tracking-tighter`} style={{ color: isActive ? colorHex : '#94a3b8' }}>{data.streak}</span>
                  </div>

                  {/* Label */}
                  <p className={`text-[11px] font-semibold tracking-tighter leading-tight flex-1 min-w-0 truncate ${isActive ? (theme !== 'light' ? 'text-slate-200' : 'text-slate-700') : 'text-slate-500'}`}>
                    {data.label}
                  </p>
                </div>
              );
            })}
          </div>
          {Object.keys(stats.ruleStreaks).length === 0 && (
            <div className="text-center py-4 opacity-40 text-[11px] font-semibold text-slate-500">
              Definuj pravidla v nastavení pro aktivaci trackerů
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default DisciplineDashboard;
