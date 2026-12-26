import AtButton from './at-glass/AtButton';
import { Switch } from './at-glass/glassUi';
import { useGlassActive } from './at-glass/glassMode';
import React, { useMemo, useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Trade, DailyPrep, DailyReview, Account, CustomEmotion, PnLDisplayMode, User } from '../types';
import { formatPnL, formatTradePnL, calculateTotalRR, formatRMultiple } from '../utils/formatPnL';
import { tradeRMultiple } from '../utils/tradeRisk';
import { ExchangeRates } from '../services/currencyService';
import ImageZoomModal from './ImageZoomModal';
import CalendarLandscape, { type LandscapeWeek } from './CalendarLandscape';
import CountUpText from './CountUpText';
import CalendarAmount from './CalendarAmount';
import { useWidgets3d } from '../services/widgets3dLook';
import {
   ChevronLeft,
   ChevronRight,
   Calendar as CalendarIcon,
   Star,
   Brain,
   Zap,
   Target,
   X,
   Coffee,
   Moon,
   TrendingUp,
   TrendingDown,
   AlertCircle,
   CheckCircle2,
   Clock,
   ArrowRight,
   BarChart3,
   Maximize2,
   Activity,
   ShieldCheck,
   ShieldAlert,
   History,
   ImageIcon,
   MessageSquare,
   Award,
   FileText,
   ListChecks,
   Info,
   LayoutGrid,
   Layers,
   Sun,
   ClipboardCheck,
   StickyNote,
   AlertOctagon,
   Monitor,
   Edit3,
   Trash2,
   ArrowUpRight,
   ArrowDownRight,
   Cpu,
   Terminal,
   List,
   Trophy,
   AlertTriangle,
   Flame,
   Snowflake,
   Timer,
   Sparkles
} from 'lucide-react';
import { buildDayAnalysisPrompt, buildWeekAnalysisPrompt } from '../services/aiAnalysisPrompts';
import {
   BarChart, Bar, XAxis, YAxis, Tooltip as RechartsTooltip, ResponsiveContainer, Cell, PieChart, Pie, AreaChart, Area, CartesianGrid
} from 'recharts';

const resultTextColor = (pnl: number, mode: PnLDisplayMode, trades: Trade[]) => {
   const metric = mode === 'rr' ? calculateTotalRR(trades) : pnl;
   return metric === null || !Number.isFinite(metric) ? 'text-slate-400' : metric >= 0 ? 'text-emerald-500' : 'text-rose-500';
};

const calendarAccountName = (trade: Trade, accounts: Account[]) => String(trade.id).startsWith('combined_')
   ? 'Kombinovaný obchod' : accounts.find(account => account.id === trade.accountId)?.name || trade.accountId;

interface DashboardCalendarProps {
   trades: Trade[];
   preps: DailyPrep[];
   reviews: DailyReview[];
   theme: 'dark' | 'light' | 'oled';
   accounts: Account[];
   initialBalance: number;
   emotions: CustomEmotion[];
   onDayClick?: (dateStr: string) => void;
   /** Owner dashboard routes to its shared, freshly hydrated trade detail. */
   onOpenTrade?: (trade: Trade) => void;
   pnlFormat?: PnLDisplayMode;
   /** Shared history may hide results even for empty calendar periods. */
   resultsHidden?: boolean;
   user: User;
   exchangeRates: ExchangeRates | null;
   onAnalyzeWithAI?: (prompt: string) => void;
}

interface DayData {
   dateStr: string;
   dateObj: Date;
   dayNum: number;
   pnl: number;
   wins: number;
   losses: number;
   trades: Trade[];
   isWeekend: boolean;
   hasTrades: boolean;
   hasPrep: boolean;
   hasReview: boolean;
   prep?: DailyPrep;
   review?: DailyReview;
   dominantEmotion?: string;
   rating?: number;
}

interface WeekData {
   weekIndex: number;
   pnl: number;
   days: DayData[];
   tradeCount: number;
   winRate: number;
}

interface GridCell {
   // 'ghost' = den ze sousedního měsíce (vizuální návaznost týdne). Nese DayData, ale
   // NIKDY se nepočítá do týdenního ani měsíčního součtu — jen se tlumeně vykreslí.
   type: 'empty' | 'day' | 'summary' | 'ghost';
   data?: DayData;
   summaryData?: WeekData;
}

const Tooltip: React.FC<{ text: string; theme: 'dark' | 'light' | 'oled'; subtext?: string }> = ({ text, theme, subtext }) => (
   <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-3 w-48 p-3 rounded-lg border shadow-[0_20px_50px_rgba(0,0,0,0.5)] backdrop-blur-2xl z-[400] opacity-0 pointer-events-none transition-all duration-200 translate-y-2 scale-95 group-hover:opacity-100 group-hover:translate-y-0 group-hover:scale-100 bg-[var(--bg-card)] border-[var(--border-subtle)] text-[var(--text-primary)]">
      <div className="flex flex-col items-center gap-1">
         <div className="text-[10px] font-semibold opacity-60 text-center">{text}</div>
         {subtext && <div className="text-sm font-black text-center">{subtext}</div>}
      </div>
      <div className={`absolute top-full left-1/2 -translate-x-1/2 border-8 border-transparent ${theme !== 'light' ? 'border-t-slate-700' : 'border-t-slate-200'}`}></div>
   </div>
);

const InfoIcon: React.FC<{ text: string; theme: 'dark' | 'light' | 'oled' }> = ({ text, theme }) => (
   <div className="relative group inline-flex items-center">
      <div className="p-1 -m-1 cursor-help">
         <Info size={14} className="text-slate-500 opacity-40 hover:opacity-100 transition-opacity" />
      </div>
      <Tooltip text="Info" subtext={text} theme={theme} />
   </div>
);

const DashboardCalendar: React.FC<DashboardCalendarProps> = ({
   trades,
   preps,
   reviews,
   theme,
   accounts,
   initialBalance,
   emotions,
   onDayClick,
   onOpenTrade,
   pnlFormat,
   resultsHidden = false,
   user,
   exchangeRates,
   onAnalyzeWithAI,
}) => {
   const isDark = theme !== 'light';
   const targetCurrency = user.currency || 'USD';

   const formatValue = (val: number, mode: PnLDisplayMode = (pnlFormat || 'usd'), bal?: number, rr?: number | null, sign: boolean = true) => {
      return formatPnL(val, mode, bal, rr, sign, targetCurrency, exchangeRates);
   };
   const [currentMonthIndex, setCurrentMonthIndex] = useState(0);
   const [selectedDay, setSelectedDay] = useState<DayData | null>(null);
   const [selectedWeek, setSelectedWeek] = useState<WeekData | null>(null);
   const openTrade = onOpenTrade ? (trade: Trade) => {
      setSelectedDay(null);
      setSelectedWeek(null);
      onOpenTrade(trade);
   } : undefined;

   const monthsData = useMemo(() => {
      const allDates = new Set([
         ...trades.map(t => t.date.substring(0, 7)),
         ...preps.map(p => p.date.substring(0, 7)),
         ...reviews.map(r => r.date.substring(0, 7))
      ]);
      const now = new Date();
      allDates.add(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
      return Array.from(allDates).sort().reverse().map(key => {
         const [year, month] = key.split('-').map(Number);
         const monthTrades = trades.filter(t => t.date.startsWith(key));
         return { year, month, trades: monthTrades };
      });
   }, [trades, preps, reviews]);

   const handlePrevMonth = () => {
      if (currentMonthIndex < monthsData.length - 1) setCurrentMonthIndex(prev => prev + 1);
   };
   const handleNextMonth = () => {
      if (currentMonthIndex > 0) setCurrentMonthIndex(prev => prev - 1);
   };

   // Když se monthsData zkrátí (změna filtru/účtu), stale currentMonthIndex by ukazoval mimo
   // pole → monthsData[idx] undefined → crash na .year. Srovnáme stav zpět do rozsahu.
   useEffect(() => {
      if (currentMonthIndex > monthsData.length - 1) {
         setCurrentMonthIndex(Math.max(0, monthsData.length - 1));
      }
   }, [monthsData.length, currentMonthIndex]);

   // Default na NEJNOVĚJŠÍ měsíc S OBCHODEM (ne aktuální kalendářní měsíc). V backtestu (obchody i 2 roky
   // zpět) by jinak kalendář ukazoval prázdný aktuální měsíc. Přepočítá se jen při změně datové sady
   // (účet/filtr/mód), ne při ruční navigaci uživatele — sig hlídá identitu obchodů.
   const positionedSig = useRef<string>('');
   useEffect(() => {
      const sig = `${trades.length}|${trades[0]?.date ?? ''}|${trades[trades.length - 1]?.date ?? ''}`;
      if (positionedSig.current === sig) return;
      positionedSig.current = sig;
      const idx = monthsData.findIndex(m => m.trades.length > 0);
      setCurrentMonthIndex(idx > 0 ? idx : 0);
   }, [trades, monthsData]);

   if (monthsData.length === 0) return (
      <div className={`p-8 text-center rounded-lg border border-dashed ${theme !== 'light' ? 'border-slate-700 text-slate-500' : 'border-slate-300 text-slate-400'}`}>
         Žádná data pro kalendář.
      </div>
   );

   // Bezpečný index i pro render PŘED tím, než effect výše stihne srovnat stav (jinak crash).
   const safeMonthIndex = Math.min(Math.max(0, currentMonthIndex), monthsData.length - 1);
   const currentData = monthsData[safeMonthIndex];

   return (
      <div className="relative h-full flex flex-col">
         <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 h-full flex flex-col">
            <SingleMonthView
               year={currentData.year}
               month={currentData.month}
               trades={currentData.trades}
               allTrades={trades}
               resultsHidden={resultsHidden}
               preps={preps}
               reviews={reviews}
               theme={theme}
               onPrev={handlePrevMonth}
               onNext={handleNextMonth}
               canPrev={true}
               canNext={true}
               onDayClick={(day) => {
                  if (onDayClick) onDayClick(day.dateStr);
                  else setSelectedDay(day);
               }}
               onWeekClick={setSelectedWeek}
               pnlFormat={pnlFormat as PnLDisplayMode}
               accounts={accounts}
               initialBalance={initialBalance}
               currency={targetCurrency}
               rates={exchangeRates}
            />
         </div>
         {selectedDay && createPortal(
            <DayDeepDiveModal day={selectedDay} theme={theme} onClose={() => setSelectedDay(null)} accounts={accounts} emotions={emotions} pnlFormat={pnlFormat as PnLDisplayMode} initialBalance={initialBalance} currency={targetCurrency} rates={exchangeRates} onAnalyzeWithAI={onAnalyzeWithAI} onOpenTrade={openTrade} />,
            document.body
         )}
         {selectedWeek && createPortal(
            <WeekDetailModal week={selectedWeek} monthName={new Date(currentData.year, currentData.month - 1, 1).toLocaleString('cs-CZ', { month: 'long' })} theme={theme} onClose={() => setSelectedWeek(null)} accounts={accounts} emotions={emotions} pnlFormat={pnlFormat as PnLDisplayMode} initialBalance={initialBalance} currency={targetCurrency} rates={exchangeRates} onAnalyzeWithAI={onAnalyzeWithAI} onOpenTrade={openTrade} />,
            document.body
         )}
      </div>
   );
};

const SingleMonthView: React.FC<SingleMonthViewProps & { currency: any, rates: any }> = ({ year, month, trades, allTrades, preps, reviews, theme, onPrev, onNext, canPrev, canNext, onDayClick, onWeekClick, pnlFormat = 'usd', accounts, initialBalance, currency, rates, resultsHidden = false }) => {
   const formatVal = (val: number, mode: PnLDisplayMode = pnlFormat, bal?: number, rr?: number | null, sign: boolean = true) => {
      return formatPnL(val, mode, bal, rr, sign, currency, rates);
   };
   const gridRows = useMemo(() => {
      const rows: GridCell[][] = [];
      const daysInMonth = new Date(year, month, 0).getDate();
      const firstDayObj = new Date(year, month - 1, 1);

      // Sestaví DayData pro libovolné datum. `source` = odkud brát obchody:
      //  - pro dny aktuálního měsíce `trades` (už profiltrované, rychlé)
      //  - pro ghost dny sousedního měsíce `allTrades` (plné pole)
      const makeDayData = (dateObj: Date, source: Trade[]): DayData => {
         const dateStr = dateObj.toLocaleDateString('en-CA');
         const dayOfWeek = dateObj.getDay();
         const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
         const dayTrades = source.filter(t => t.date.startsWith(dateStr));
         const realTrades = dayTrades.filter(t => t.executionStatus !== 'Missed');
         const pnl = resultsHidden ? Number.NaN : realTrades.reduce((acc, t) => acc + t.pnl, 0);
         const prep = preps.find(p => p.date === dateStr);
         const review = reviews.find(r => r.date === dateStr);
         const emotions = realTrades.flatMap(t => t.emotions || []);
         const emotionCounts: Record<string, number> = {};
         emotions.forEach(e => emotionCounts[e] = (emotionCounts[e] || 0) + 1);
         const dominantEmotion = Object.entries(emotionCounts).sort((a, b) => b[1] - a[1])[0]?.[0];
         return {
            dateStr, dateObj, dayNum: dateObj.getDate(), pnl,
            wins: realTrades.filter(t => t.pnl > 0).length,
            losses: realTrades.filter(t => t.pnl < 0).length,
            trades: dayTrades, // ponech i Missed pro detail modal
            isWeekend,
            hasTrades: realTrades.length > 0, // barva jen když padly reálné obchody
            hasPrep: !!prep, hasReview: !!review, prep, review,
            dominantEmotion, rating: review?.rating
         };
      };

      let currentRow: GridCell[] = [];
      let weekDaysData: DayData[] = [];

      // Leading ghost dny = pracovní dny předchozího měsíce, které dopadnou do prvního
      // řádku (Po/Út když měsíc začíná ve středu). Naváže týden, ale do součtů nejde.
      const jsDay = firstDayObj.getDay();
      const paddingCount = Math.min(jsDay === 0 ? 6 : jsDay - 1, 5);
      for (let i = 0; i < paddingCount; i++) {
         const ghostDate = new Date(year, month - 1, 1 - (paddingCount - i));
         currentRow.push({ type: 'ghost', data: makeDayData(ghostDate, allTrades) });
      }

      for (let day = 1; day <= daysInMonth; day++) {
         const dateObj = new Date(year, month - 1, day);
         const dayOfWeek = dateObj.getDay();
         const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

         if (!isWeekend) {
            const dayData = makeDayData(dateObj, trades);
            currentRow.push({ type: 'day', data: dayData });
            weekDaysData.push(dayData);
         }
         const isSunday = dayOfWeek === 0;
         const isLastDay = day === daysInMonth;
         if (isSunday || isLastDay) {
            // Řádek uzavíráme jen když má aspoň jeden reálný den — čistě ghost řádek
            // (měsíc začíná o víkendu) zahodíme, ať nevznikne prázdný týden „T+0".
            if (weekDaysData.length > 0) {
               // Trailing ghost dny = pracovní dny dalšího měsíce doplňující řádek do pěti.
               let k = 1;
               while (currentRow.length < 5 && k <= 12) {
                  const ghostDate = new Date(year, month - 1, daysInMonth + k);
                  const gd = ghostDate.getDay();
                  if (gd !== 0 && gd !== 6) currentRow.push({ type: 'ghost', data: makeDayData(ghostDate, allTrades) });
                  k++;
               }
               const weekPnl = weekDaysData.reduce((acc, d) => acc + d.pnl, 0);
               const weekTradesCount = weekDaysData.reduce((acc, d) => acc + d.trades.filter(t => t.executionStatus !== 'Missed').length, 0);
               const weekWins = weekDaysData.reduce((acc, d) => acc + d.wins, 0);
               currentRow.push({ type: 'summary', summaryData: { weekIndex: rows.length + 1, pnl: weekPnl, days: [...weekDaysData], tradeCount: weekTradesCount, winRate: weekTradesCount > 0 ? (weekWins / weekTradesCount) * 100 : 0 } });
               rows.push(currentRow);
            }
            currentRow = []; weekDaysData = [];
         }
      }
      return rows;
   }, [year, month, trades, allTrades, preps, reviews, resultsHidden]);

   const monthName = new Date(year, month - 1, 1).toLocaleString('cs-CZ', { month: 'long', year: 'numeric' });

   // Overall month PNL should also exclude missed
   const totalMonthPnl = useMemo(() => {
      return resultsHidden ? Number.NaN : trades.filter(t => t.executionStatus !== 'Missed').reduce((acc, t) => acc + t.pnl, 0);
   }, [trades, resultsHidden]);

   // Metrika pro výběr barvy měsíčního souhrnu — v RR módu RR, jinak USD
   const totalMonthColorMetric = useMemo(() => {
      if (pnlFormat === 'rr') return calculateTotalRR(trades.filter(t => t.executionStatus !== 'Missed'));
      return totalMonthPnl;
   }, [trades, pnlFormat, totalMonthPnl]);
   const monthIsPositive = totalMonthColorMetric !== null && totalMonthColorMetric >= 0;

   const maxDayPnL = useMemo(() => {
      const absolutePnLs = gridRows.flatMap(row => row.map(cell => cell.type === 'day' ? Math.abs(cell.data!.pnl) : 0)).filter(Number.isFinite);
      return Math.max(...absolutePnLs, 1);
   }, [gridRows]);

   const DAY_LABELS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'Týden'];

   // Směr posunu při listování měsíci a dny předchozího měsíce, které při něm odjedou (jen pro animaci).
   const monthKey = year * 12 + month;
   const [nav, setNav] = useState<{ key: number; dir: number; rows: GridCell[][]; max: number; leaving: { rows: GridCell[][]; max: number } | null }>({ key: monthKey, dir: 0, rows: gridRows, max: maxDayPnL, leaving: null });
   if (nav.key !== monthKey) setNav({ key: monthKey, dir: monthKey > nav.key ? 1 : -1, rows: gridRows, max: maxDayPnL, leaving: { rows: nav.rows, max: nav.max } });
   else if (nav.rows !== gridRows) setNav({ ...nav, rows: gridRows, max: maxDayPnL });

   // „Krajina měsíce“: stejná čísla jako plochý kalendář, zisk jako blok a ztráta jako jáma. Se skrytými výsledky se nenabízí.
   const [landscape, setLandscape] = useState(false);
   // Deska zůstane připojená, dokud se dny nevrátí do plochého kalendáře.
   const [landscapeMounted, setLandscapeMounted] = useState(false);
   if (landscape && !landscapeMounted) setLandscapeMounted(true);
   const flatRef = useRef<HTMLDivElement>(null);
   const glassUi = useGlassActive();
   // Vznášející se dny (Nastavení → Vzhled → 3D widgety). Jen vzhled, data i kliknutí jsou stejné.
   const floating = useWidgets3d();
   const floatRef = useRef<HTMLDivElement>(null);
   const tiltCalendar = (event: React.PointerEvent) => {
      const el = floatRef.current;
      if (!el || event.pointerType !== 'mouse') return;
      const box = el.parentElement!.getBoundingClientRect();
      el.style.setProperty('--cal-ry', `${(((event.clientX - box.left) / box.width - 0.5) * 5).toFixed(2)}deg`);
      el.style.setProperty('--cal-rx', `${(-((event.clientY - box.top) / box.height - 0.5) * 6).toFixed(2)}deg`);
   };
   const settleCalendar = () => { floatRef.current?.style.removeProperty('--cal-ry'); floatRef.current?.style.removeProperty('--cal-rx'); };
   const landscapeWeeks = useMemo<LandscapeWeek[]>(() => gridRows.map(row => {
      const summary = row.find(cell => cell.type === 'summary')!.summaryData!;
      const weekTrades = summary.days.flatMap(day => day.trades.filter(t => t.executionStatus !== 'Missed'));
      return {
         label: `T${summary.weekIndex}`,
         amount: formatPnLCompact(summary.pnl, pnlFormat as PnLDisplayMode, weekTrades, initialBalance),
         value: compactValue(summary.pnl, pnlFormat as PnLDisplayMode, weekTrades, initialBalance),
         format: compactText(pnlFormat as PnLDisplayMode),
         tone: Math.sign((pnlFormat === 'rr' ? calculateTotalRR(weekTrades) : summary.pnl) || 0),
         onOpen: () => onWeekClick(summary),
         days: row.filter(cell => cell.type !== 'summary').map(cell => {
            if (cell.type === 'empty' || !cell.data) return null;
            const day = cell.data;
            const dim = cell.type === 'ghost';
            const realTrades = day.trades.filter(t => t.executionStatus !== 'Missed');
            const metric = pnlFormat === 'rr' ? calculateTotalRR(realTrades) : day.pnl;
            const drawable = !dim && day.hasTrades && metric !== null && Number.isFinite(metric) && Number.isFinite(day.pnl);
            return {
               key: `${dim ? 'g' : 'd'}-${day.dateObj.getTime()}`,
               dayNum: day.dayNum,
               dim,
               amount: !dim && day.hasTrades ? formatPnLCompact(day.pnl, pnlFormat as PnLDisplayMode, realTrades, initialBalance) : null,
               value: !dim && day.hasTrades ? compactValue(day.pnl, pnlFormat as PnLDisplayMode, realTrades, initialBalance) : null,
               level: drawable ? Math.sign(metric as number) * Math.max(0.08, Math.min(1, Math.abs(day.pnl) / maxDayPnL)) : 0,
               onOpen: () => onDayClick(day),
            };
         }),
      };
   }), [gridRows, pnlFormat, maxDayPnL, initialBalance, onDayClick, onWeekClick]);
   const showLandscape = landscapeMounted && !resultsHidden;
   const rowsClass = `cal-rows ${floating ? `cal-float ${theme === 'light' ? 'cal-float--light' : ''}` : ''} ${nav.dir > 0 ? 'cal-rows--next' : nav.dir < 0 ? 'cal-rows--prev' : ''} px-3 md:px-4 pb-3 md:pb-4 pt-2 flex-1 min-h-0 flex flex-col gap-1.5 md:gap-2`;
   const renderRows = (rows: GridCell[][], max: number, leaving = false) => rows.map((row, rIdx) => (
      <div key={rIdx} style={{ ['--cal-r' as string]: rIdx }} className="grid grid-cols-6 gap-1.5 md:gap-2 flex-1 min-h-0">
         {row.map((cell, cIdx) => (
            <CalendarCell key={cIdx} floating={floating} leaving={leaving} cell={cell} theme={theme} maxPnL={max} onDayClick={onDayClick} onWeekClick={onWeekClick} pnlFormat={pnlFormat as PnLDisplayMode} accounts={accounts} initialBalance={initialBalance} currency={currency} rates={rates} />
         ))}
      </div>
   ));
   const monthLabel = floating ? <span key={monthKey} className={`inline-block ${nav.dir > 0 ? 'cal-name--next' : nav.dir < 0 ? 'cal-name--prev' : ''}`}>{monthName}</span> : monthName;
   const monthAmount = String(formatVal(totalMonthPnl, pnlFormat as PnLDisplayMode, initialBalance, pnlFormat === 'rr' ? calculateTotalRR(trades.filter(t => t.executionStatus !== 'Missed')) : undefined));

   return (
      <div className="rounded-lg border overflow-visible transition-all flex flex-col h-full bg-[var(--bg-card)] border-[var(--border-subtle)] shadow-[var(--shadow-card)]">
         {/* Plochy z proměnných motivu: ve stylu Aurora sklo, v OLED čistá černá. */}
         {/* Mobile compact header */}
         <div className={`px-4 pt-4 pb-3 md:hidden border-b border-[var(--border-subtle)]`}>
            <div className="flex items-center justify-between">
               <div className="flex items-center gap-2 select-none">
                  <button onClick={onPrev} disabled={!canPrev} className={`w-8 h-8 flex items-center justify-center rounded-lg transition-all active:scale-90 ${!canPrev ? 'opacity-20 pointer-events-none' : 'bg-[var(--bg-page)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'}`}><ChevronLeft size={16} /></button>
                  <span className={`text-base font-extrabold capitalize tracking-tight text-[var(--text-primary)]`}>{monthLabel}</span>
                  <button onClick={onNext} disabled={!canNext} className={`w-8 h-8 flex items-center justify-center rounded-lg transition-all active:scale-90 ${!canNext ? 'opacity-20 pointer-events-none' : 'bg-[var(--bg-page)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'}`}><ChevronRight size={16} /></button>
               </div>
               <div className="flex flex-col items-end">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)]">Měsíční P&amp;L</span>
                  <span className={`text-lg font-mono font-bold tracking-tight leading-tight ${totalMonthColorMetric === null || !Number.isFinite(totalMonthColorMetric) ? 'text-slate-400' : monthIsPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
                     {floating ? <CountUpText key={pnlFormat} text={monthAmount} duration={650} /> : monthAmount}
                  </span>
               </div>
            </div>
         </div>

         {/* Desktop header */}
         <div className={`hidden md:flex px-6 py-3 border-b flex-row justify-between items-center gap-4 border-[var(--border-subtle)]`}>
            <div className="flex flex-col gap-4">
               <h3 className="text-[13px] font-bold flex items-center gap-2 text-[var(--text-primary)]">
                  <LayoutGrid size={14} className="text-blue-500" /> Obchodní kalendář
                  <InfoIcon text="Denní přehled výsledků v kalendářním zobrazení. Nevzaté obchody neovlivňují statistiky ani barvu." theme={theme} />
               </h3>
               <div className="flex items-center gap-3 select-none ml-0.5">
                  <AtButton aria-label="Předchozí měsíc" onClick={onPrev} disabled={!canPrev} className={`p-1.5 rounded-lg transition-all ${!canPrev ? 'opacity-20 pointer-events-none' : 'bg-[var(--bg-page)] hover:text-[var(--text-primary)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'}`}><ChevronLeft size={18} /></AtButton>
                  <div className="min-w-[130px]"><h3 className={`text-xl font-extrabold capitalize leading-none tracking-tight text-[var(--text-primary)]`}>{monthLabel}</h3></div>
                  <AtButton aria-label="Další měsíc" onClick={onNext} disabled={!canNext} className={`p-1.5 rounded-lg transition-all ${!canNext ? 'opacity-20 pointer-events-none' : 'bg-[var(--bg-page)] hover:text-[var(--text-primary)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'}`}><ChevronRight size={18} /></AtButton>
                  {!resultsHidden && glassUi && (
                     <Switch size="sm" theme={theme !== 'light' ? 'dark' : 'light'} label="3D" checked={landscape} onChange={setLandscape} />
                  )}
                  {!resultsHidden && !glassUi && (
                     <button type="button" onClick={() => setLandscape(value => !value)} aria-pressed={landscape} title="Měsíc ve 3D: zisk vystupuje, ztráta je zapuštěná, tažením se nakloní"
                        className={`h-[30px] px-2.5 rounded-lg border text-[11px] font-bold transition-colors ${landscape ? 'bg-[var(--bg-card)] border-[var(--text-secondary)] text-[var(--text-primary)]' : 'bg-[var(--bg-page)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}>3D</button>
                  )}
               </div>
            </div>
            <div className="flex flex-col items-end gap-1 px-5 py-3 rounded-lg border bg-[var(--bg-page)] border-[var(--border-subtle)]">
               <span className="text-[11px] font-semibold text-[var(--text-secondary)]">Měsíční P&amp;L</span>
               <span className={`text-2xl font-mono font-bold tracking-tight ${totalMonthColorMetric === null || !Number.isFinite(totalMonthColorMetric) ? 'text-slate-400' : monthIsPositive ? 'text-emerald-500' : 'text-rose-500'}`}>
                  <CountUpText key={floating ? pnlFormat : undefined} text={monthAmount} />
               </span>
            </div>
         </div>

         <div className="relative flex-1 min-h-0 flex flex-col">
         <div ref={flatRef} className="flex-1 min-h-0 flex flex-col">
         <div className="grid grid-cols-6 gap-1.5 md:gap-2 px-3 md:px-4 pt-3 md:pt-4 pb-0">
            {DAY_LABELS.map((label, idx) => (
               <div key={label} className={`py-1 text-center text-[11px] md:text-xs font-semibold ${idx === 5 ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
                  {label}
               </div>
            ))}
         </div>

         <div className={`relative flex-1 min-h-0 flex flex-col ${floating ? 'overflow-x-clip' : ''}`}>
         {floating && nav.leaving && !landscapeMounted && (
            <div key={`leave-${monthKey}`} aria-hidden="true" onAnimationEnd={event => { if (event.target === event.currentTarget) setNav(now => ({ ...now, leaving: null })); }}
               className={`${rowsClass} cal-leave absolute inset-0`}>{renderRows(nav.leaving.rows, nav.leaving.max, true)}</div>
         )}
         <div key={monthKey} ref={floatRef} onPointerMove={floating ? tiltCalendar : undefined} onPointerLeave={floating ? settleCalendar : undefined} className={rowsClass}>
            {renderRows(gridRows, maxDayPnL)}
         </div>
         </div>
         </div>
         {showLandscape && <CalendarLandscape weeks={landscapeWeeks} light={theme === 'light'} month={monthKey} open={landscape} flat={flatRef} onClosed={() => setLandscapeMounted(false)} />}
         </div>
      </div>
   );
};

const tradeWord = (count: number) => count === 1 ? 'obchod' : count >= 2 && count <= 4 ? 'obchody' : 'obchodů';

/** Hodnota dne nebo týdne ve zvolené jednotce; null = nedá se určit. */
const compactValue = (val: number, mode: PnLDisplayMode, trades?: Trade[], initialBalance?: number): number | null => {
   if (mode === 'rr') return trades ? calculateTotalRR(trades) : null;
   if (!Number.isFinite(val)) return null;
   if (mode === 'percent') return initialBalance && initialBalance > 0 ? (val / initialBalance) * 100 : 0;
   return val;
};

const COMPACT_TEXT = {
   rr: (value: number) => `${value >= 0 ? '+' : ''}${formatRMultiple(value, 1)}R`,
   percent: (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`,
   usd: (value: number) => {
      const abs = Math.abs(value);
      const sign = value >= 0 ? '+' : '-';
      if (abs >= 10000) return `${sign}$${(abs / 1000).toFixed(0)}k`;
      if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(1)}k`;
      return `${sign}$${abs.toFixed(0)}`;
   },
};
const compactText = (mode: PnLDisplayMode) => mode === 'rr' ? COMPACT_TEXT.rr : mode === 'percent' ? COMPACT_TEXT.percent : COMPACT_TEXT.usd;

const formatPnLCompact = (val: number, mode: PnLDisplayMode, trades?: Trade[], initialBalance?: number): string => {
   const value = compactValue(val, mode, trades, initialBalance);
   return value === null ? '—' : compactText(mode)(value);
};

const CalendarCell: React.FC<{ floating?: boolean; leaving?: boolean; cell: GridCell; theme: 'dark' | 'light' | 'oled'; maxPnL: number; onDayClick: (day: DayData) => void; onWeekClick: (week: WeekData) => void; pnlFormat?: PnLDisplayMode; accounts: Account[]; initialBalance: number; currency: any, rates: any }> = ({ floating = false, leaving = false, cell, theme, maxPnL, onDayClick, onWeekClick, pnlFormat = 'usd', accounts, initialBalance, currency, rates }) => {
   const formatVal = (val: number, mode: PnLDisplayMode = pnlFormat, bal?: number, rr?: number | null, sign: boolean = true) => {
      return formatPnL(val, mode, bal, rr, sign, currency, rates);
   };
   if (cell.type === 'empty') return <div className="opacity-0"></div>;
   if (cell.type === 'summary') {
      const week = cell.summaryData!;
      const { pnl, weekIndex } = week;
      // V RR módu rozhoduj barvu podle RR (ne USD) — RR a USD se mohou rozcházet znaménkem
      const weekTrades = week.days.flatMap(d => d.trades);
      const colorMetric = pnlFormat === 'rr' ? calculateTotalRR(weekTrades) : pnl;
      const isPositive = colorMetric !== null && colorMetric > 0;
      const isNegative = colorMetric !== null && colorMetric < 0;
      const summaryTone = isPositive
         ? 'border-emerald-500/25 bg-emerald-500/[0.045] hover:bg-emerald-500/[0.08]'
         : isNegative
            ? 'border-rose-500/25 bg-rose-500/[0.045] hover:bg-rose-500/[0.08]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-page)]';
      const summaryPnlColor = isPositive ? 'text-emerald-500' : isNegative ? 'text-rose-500' : 'text-slate-400';
      return (
         <div onClick={() => onWeekClick(week)} className={`cal-cell rounded-lg flex flex-col items-center justify-center p-2 border transition-colors cursor-pointer relative overflow-hidden group text-[var(--text-secondary)] ${summaryTone}`}>
            <span className="text-[10px] font-semibold opacity-70 mb-0.5">T{weekIndex}</span>
            <span className={`font-semibold font-mono text-[11px] md:text-sm leading-tight ${summaryPnlColor}`}>
               {floating ? <CalendarAmount text={formatPnLCompact(pnl, pnlFormat, weekTrades, initialBalance)} value={compactValue(pnl, pnlFormat, weekTrades, initialBalance)} unit={pnlFormat} format={compactText(pnlFormat)} still={leaving} /> : formatPnLCompact(pnl, pnlFormat, weekTrades, initialBalance)}
            </span>
         </div>
      );
   }
   // Ghost den (sousední měsíc) — tlumený, přerušovaný okraj, P&L v poloviční sytosti.
   // Klik funguje (otevře detail dne), ale vizuálně je jasně „vedlejší".
   if (cell.type === 'ghost') {
      const gday = cell.data!;
      const gColorMetric = pnlFormat === 'rr' ? calculateTotalRR(gday.trades.filter(t => t.executionStatus !== 'Missed')) : gday.pnl;
      const gIsPositive = gColorMetric !== null && gColorMetric >= 0;
      const gPnlCompact = gday.hasTrades ? formatPnLCompact(gday.pnl, pnlFormat, gday.trades, initialBalance) : null;
      return (
         <div
            onClick={() => onDayClick(gday)}
            title={`${gday.dateObj.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'long' })} (jiný měsíc)`}
            className={`rounded-lg p-1 md:p-3 flex flex-col cursor-pointer border border-dashed relative overflow-hidden transition-all opacity-40 hover:opacity-70 border-[var(--border-subtle)] bg-transparent`}
         >
            <div className="flex justify-end">
               <span className={`font-mono text-[9px] md:text-xs font-black leading-none ${theme !== 'light' ? 'text-slate-600' : 'text-slate-400'}`}>{gday.dayNum}</span>
            </div>
            <div className="flex-1 flex items-center justify-center py-0.5">
               {gPnlCompact && (
                  <span className={`font-semibold text-[10px] md:text-[13px] tracking-tight leading-none text-center ${gColorMetric === null || !Number.isFinite(gColorMetric) ? 'text-slate-400' : gIsPositive ? 'text-emerald-500/50' : 'text-rose-500/50'}`}>
                     {gPnlCompact}
                  </span>
               )}
            </div>
         </div>
      );
   }
   const day = cell.data!;
   // V RR módu rozhoduj barvu podle součtu RR (ne USD) — mohou se rozcházet znaménkem
   const dayColorMetric = pnlFormat === 'rr' ? calculateTotalRR(day.trades.filter(t => t.executionStatus !== 'Missed')) : day.pnl;
   const dayIsPositive = dayColorMetric !== null && dayColorMetric >= 0;
   const intensity = day.hasTrades && dayColorMetric !== null && Number.isFinite(dayColorMetric) && Number.isFinite(day.pnl) ? Math.max(0.15, Math.min(1, Math.abs(day.pnl) / maxPnL)) : 0;
   let bgStyle = {};
   let borderClass = 'border-[var(--border-subtle)]';
   let floatClass = '';
   if (day.hasTrades && dayColorMetric !== null && Number.isFinite(dayColorMetric) && Number.isFinite(day.pnl)) {
      const color = dayIsPositive ? '16, 185, 129' : '244, 63, 94';
      // Tón roste s velikostí výsledku, ale nikdy není plný — buňka zůstává sklem
      // a číslo se čte v barvě výsledku (P&L vždy zelená/červená).
      bgStyle = { backgroundColor: `rgba(${color}, ${(0.08 + 0.32 * intensity).toFixed(3)})` };
      borderClass = dayIsPositive ? 'border-emerald-500/30' : 'border-rose-500/30';
      if (floating && dayColorMetric !== 0) {
         // Zisk vystupuje, ztráta ustupuje; výška podle velikosti výsledku. Barvy drží CSS.
         floatClass = dayIsPositive ? 'cal-up' : 'cal-down';
         bgStyle = { ['--cal-z' as string]: `${((dayIsPositive ? 1 : -1) * (6 + 16 * intensity)).toFixed(1)}px` };
      }
   }
   const pnlCompact = day.hasTrades ? formatPnLCompact(day.pnl, pnlFormat, day.trades, initialBalance) : null;
   const textColor = dayColorMetric === null || !Number.isFinite(dayColorMetric) ? 'text-slate-400' : dayIsPositive ? (theme === 'light' ? 'text-emerald-700' : 'text-emerald-300') : (theme === 'light' ? 'text-rose-700' : 'text-rose-300');
   return (
      <div onClick={() => onDayClick(day)} className={`cal-cell cal-lift ${floatClass} rounded-lg p-1 md:p-3 flex flex-col cursor-pointer border relative overflow-hidden transition-all active:scale-95 md:hover:ring-2 md:hover:ring-slate-500/20 ${borderClass} bg-[var(--bg-page)]`} style={bgStyle}>
         {/* Day number */}
         <div className="flex justify-end">
            <span className={`font-mono text-[9px] md:text-xs font-semibold leading-none ${!day.hasTrades ? (theme !== 'light' ? 'text-slate-600' : 'text-slate-400') : 'text-[var(--text-secondary)]'}`}>{day.dayNum}</span>
         </div>
         {/* PNL centered — compact k-format on mobile */}
         <div className="flex-1 flex items-center justify-center py-0.5">
            {(floating || pnlCompact) && (
               <span className={`font-bold text-[11px] md:text-sm tracking-tight leading-none text-center tabular-nums ${textColor}`}>
                  {floating ? <CalendarAmount text={pnlCompact ?? ''} value={day.hasTrades ? compactValue(day.pnl, pnlFormat, day.trades, initialBalance) : null} unit={pnlFormat} format={compactText(pnlFormat)} still={leaving} /> : pnlCompact}
               </span>
            )}
         </div>
         {/* Prep / Review dots at bottom */}
         {(day.hasPrep || day.hasReview) && (
            <div className="flex gap-0.5 justify-center pb-0.5">
               {day.hasPrep && <div className="w-1 h-1 rounded-full bg-blue-400 shadow-[0_0_4px_rgba(96,165,250,0.9)]" />}
               {day.hasReview && <div className="w-1 h-1 rounded-full bg-violet-400 shadow-[0_0_4px_rgba(167,139,250,0.9)]" />}
            </div>
         )}
         <div className="absolute inset-0 bg-white/0 hover:bg-white/5 transition-colors duration-200" />
      </div>
   );
};

const WeekDetailModal: React.FC<{ week: WeekData; monthName: string; theme: 'dark' | 'light' | 'oled'; onClose: () => void; accounts: Account[]; emotions: CustomEmotion[]; pnlFormat?: PnLDisplayMode; initialBalance: number; currency: any, rates: any, onAnalyzeWithAI?: (prompt: string) => void; onOpenTrade?: (trade: Trade) => void }> = ({ week, monthName, theme, onClose, accounts, emotions, pnlFormat = 'usd', initialBalance, currency, rates, onAnalyzeWithAI, onOpenTrade }) => {
   const formatVal = (val: number, mode: PnLDisplayMode = pnlFormat, bal?: number, rr?: number | null, sign: boolean = true) => {
      return formatPnL(val, mode, bal, rr, sign, currency, rates);
   };
   const isDark = theme !== 'light';
   const [activeTab, setActiveTab] = useState<'overview' | 'trades'>('overview');
   const [selectedTrade, setSelectedTrade] = useState<Trade | null>(null);

   // Aggregate all trades for the week
   const allWeekTrades = useMemo(() => {
      return week.days.flatMap(d => d.trades).sort((a, b) => b.timestamp - a.timestamp);
   }, [week]);

   // --- STATISTICAL INTELLIGENCE ---
   // Statistics should exclude missed
   const realWeekTrades = useMemo(() => allWeekTrades.filter(t => t.executionStatus !== 'Missed'), [allWeekTrades]);
   const resultsKnown = realWeekTrades.length > 0 && realWeekTrades.every(t => Number.isFinite(t.pnl));
   const wins = realWeekTrades.filter(t => t.pnl > 0).length;
   const losses = realWeekTrades.filter(t => t.pnl < 0).length;
   const validTrades = realWeekTrades.filter(t => t.executionStatus === 'Valid').length;
   const invalidTrades = realWeekTrades.filter(t => t.executionStatus === 'Invalid').length;

   // Extremes
   const sortedByPnL = (!resultsKnown || pnlFormat === 'rr' && calculateTotalRR(realWeekTrades) === null ? [] : [...realWeekTrades])
      .sort((a, b) => pnlFormat === 'rr' ? tradeRMultiple(b)! - tradeRMultiple(a)! : b.pnl - a.pnl);
   const maxWin = sortedByPnL[0]?.pnl > 0 ? sortedByPnL[0] : null;
   const maxLoss = sortedByPnL[sortedByPnL.length - 1]?.pnl < 0 ? sortedByPnL[sortedByPnL.length - 1] : null;

   // Best/Worst Day (already excludes missed in hasTrades)
   const daysWithTrades = (resultsKnown ? week.days : []).filter(d => d.hasTrades).sort((a, b) => b.pnl - a.pnl);
   const bestDay = daysWithTrades[0];
   const worstDay = daysWithTrades[daysWithTrades.length - 1];

   // Best/Worst Session
   const sessionStats = useMemo(() => {
      const map = new Map<string, number>();
      realWeekTrades.forEach(t => {
         const s = t.session || 'Unknown';
         map.set(s, (map.get(s) || 0) + t.pnl);
      });
      const sorted = Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
      return {
         best: sorted[0],
         worst: sorted[sorted.length - 1]
      };
   }, [realWeekTrades]);

   // Stat Card Component
   const StatCard = ({ icon, label, value, subValue, color, subColor }: any) => (
      <div className={`p-4 rounded-2xl border flex flex-col justify-between bg-[var(--bg-page)] border-[var(--border-subtle)]`}>
         <div className="flex justify-between items-start mb-2">
            <p className="text-[11px] font-semibold text-slate-500">{label}</p>
            <div className={`p-1.5 rounded-lg bg-[var(--bg-page)] ${color}`}>{icon}</div>
         </div>
         <div>
            <p className={`text-lg font-black tracking-tight ${color}`}>{value}</p>
            {subValue && <p className={`text-[10px] font-bold ${subColor || 'text-slate-500'}`}>{subValue}</p>}
         </div>
      </div>
   );

   return (
      <>
         <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-theme-page-95 backdrop-blur-xl animate-in fade-in duration-300">
            <div data-at-modal="" className={`w-full max-w-6xl h-[85vh] rounded-[32px] overflow-hidden shadow-2xl flex flex-col border bg-[var(--bg-card)] border-[var(--border-subtle)]`}>
               <div className={`h-20 shrink-0 border-b flex items-center justify-between px-8 border-[var(--border-subtle)] bg-[var(--bg-card)]`}>
                  <div className="flex items-center gap-4">
                     <div className="p-2.5 rounded-xl bg-blue-600 text-white shadow-lg shadow-blue-500/20"><CalendarIcon size={20} /></div>
                     <div>
                        <h2 className={`text-xl font-extrabold tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>Týden {week.weekIndex}</h2>
                        <p className="text-[10px] font-bold text-slate-500">Přehled · {monthName}</p>
                     </div>
                  </div>
                  <div className="flex items-center gap-4">
                     {onAnalyzeWithAI && allWeekTrades.length > 0 && (
                        <button
                           onClick={() => {
                              const daysWithTradesData = week.days.filter(d => d.hasTrades).map(d => ({
                                 date: d.dateObj,
                                 pnl: d.pnl,
                                 tradeCount: d.trades.filter(t => t.executionStatus !== 'Missed').length,
                                 wins: d.wins,
                              }));
                              const prompt = buildWeekAnalysisPrompt(week.weekIndex, monthName, allWeekTrades, daysWithTradesData);
                              onAnalyzeWithAI(prompt);
                              onClose();
                           }}
                           className="flex items-center gap-2 px-3 py-2 rounded-xl bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 text-[11px] font-semibold transition-all hover:scale-105 border border-blue-500/30"
                           title="Otevře AI Coach s analýzou tohoto týdne"
                        >
                           <Sparkles size={14} />
                           Analyzovat s AI
                        </button>
                     )}
                     <div className="text-right">
                        <p className="text-[11px] font-semibold text-slate-500">Čistý výsledek</p>
                        <p className={`text-3xl font-black font-mono leading-none ${resultTextColor(week.pnl, pnlFormat, allWeekTrades)}`}>
                           {formatPnL(
                              week.pnl,
                              pnlFormat,
                              initialBalance,
                              pnlFormat === 'rr' ? calculateTotalRR(week.days.flatMap(d => d.trades)) : undefined
                           )}
                        </p>
                     </div>
                     <button onClick={onClose} className="p-2.5 hover:bg-white/10 rounded-full transition-all text-slate-500 hover:text-white"><X size={24} /></button>
                  </div>
               </div>

               <div className="flex-1 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
                  <div className={`w-full lg:w-[40%] lg:overflow-y-auto custom-scrollbar border-r p-6 flex flex-col gap-6 bg-[var(--bg-page)] border-[var(--border-subtle)]`}>
                     <div className="grid grid-cols-2 gap-4">
                        <div className="col-span-2 p-5 rounded-[24px] border border-blue-500/20 bg-blue-500/5 relative overflow-hidden">
                           <div className="flex justify-between items-center mb-4 relative z-10">
                              <span className="text-[10px] font-semibold text-blue-400 flex items-center gap-2"><Target size={14} /> Exekuce</span>
                              <span className="text-xs font-bold text-[var(--text-primary)]">{week.tradeCount} {tradeWord(week.tradeCount)}</span>
                           </div>
                           <div className="grid grid-cols-2 gap-4 relative z-10">
                              <div>
                                 <p className="text-[11px] font-bold text-slate-500">Validní</p>
                                 <p className="text-xl font-black text-emerald-500">{validTrades}</p>
                              </div>
                              <div>
                                 <p className="text-[11px] font-bold text-slate-500">Nevalidní</p>
                                 <p className="text-xl font-black text-rose-500">{invalidTrades}</p>
                              </div>
                              <div className="col-span-2 h-2 rounded-full bg-slate-900 overflow-hidden flex">
                                 <div style={{ width: `${week.tradeCount > 0 ? (validTrades / week.tradeCount) * 100 : 0}%` }} className="bg-emerald-500 h-full" />
                                 <div style={{ width: `${week.tradeCount > 0 ? (invalidTrades / week.tradeCount) * 100 : 0}%` }} className="bg-rose-500 h-full" />
                              </div>
                           </div>
                        </div>
                        <StatCard icon={<TrendingUp size={16} />} label="Výhry" value={resultsKnown ? wins : '—'} color="text-emerald-500" subValue={resultsKnown ? `${((wins / week.tradeCount) * 100).toFixed(0)} %` : '—'} subColor="text-emerald-500/60" />
                        <StatCard icon={<TrendingDown size={16} />} label="Ztráty" value={resultsKnown ? losses : '—'} color="text-rose-500" subValue={resultsKnown ? `${((losses / week.tradeCount) * 100).toFixed(0)} %` : '—'} subColor="text-rose-500/60" />
                        <StatCard icon={<Trophy size={16} />} label="Největší výhra" value={maxWin ? formatTradePnL(maxWin, pnlFormat, accounts.find(a => a.id === maxWin.accountId)?.initialBalance, tradeRMultiple(maxWin), true, currency, rates) : '-'} color="text-emerald-400" subValue={maxWin?.instrument} />
                        <StatCard icon={<Trophy size={16} />} label="Největší ztráta" value={maxLoss ? formatTradePnL(maxLoss, pnlFormat, accounts.find(a => a.id === maxLoss.accountId)?.initialBalance, tradeRMultiple(maxLoss), true, currency, rates) : '-'} color="text-rose-400" subValue={maxLoss?.instrument} />
                     </div>
                  </div>

                  <div className={`lg:flex-1 flex flex-col lg:overflow-hidden bg-[var(--bg-page)]`}>
                     <div className={`flex p-1 mx-6 mt-6 mb-2 rounded-xl border bg-[var(--bg-page)] border-[var(--border-subtle)]`}>
                        <button onClick={() => setActiveTab('overview')} className={`flex-1 py-2 rounded-lg text-[10px] font-semibold transition-all flex items-center justify-center gap-2 ${activeTab === 'overview' ? 'bg-blue-600 text-white' : 'text-slate-500 hover:text-slate-300'}`}><LayoutGrid size={12} /> Přehled dnů</button>
                        <button onClick={() => setActiveTab('trades')} className={`flex-1 py-2 rounded-lg text-[10px] font-semibold transition-all flex items-center justify-center gap-2 ${activeTab === 'trades' ? 'bg-blue-600 text-white' : 'text-slate-500 hover:text-slate-300'}`}><List size={12} /> Obchody ({allWeekTrades.length})</button>
                     </div>
                     <div className="lg:flex-1 lg:overflow-y-auto custom-scrollbar p-6 pt-2">
                        {activeTab === 'overview' ? (
                           <div className="space-y-2">
                              {week.days.map((day) => (
                                 <div key={day.dateStr} className={`p-4 rounded-2xl border flex items-center justify-between transition-all hover:scale-[1.01] bg-[var(--bg-card)] border-[var(--border-subtle)]`}>
                                    <div className="flex items-center gap-4">
                                       <div className={`w-12 h-12 rounded-xl flex flex-col items-center justify-center border font-black ${day.hasTrades && Number.isFinite(day.pnl) && (pnlFormat !== 'rr' || calculateTotalRR(day.trades) !== null) ? ((pnlFormat === 'rr' ? calculateTotalRR(day.trades)! : day.pnl) >= 0 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500' : 'bg-rose-500/10 border-rose-500/20 text-rose-500') : (isDark ? 'bg-slate-800 border-slate-700 text-slate-500' : 'bg-slate-100 border-slate-200 text-slate-400')}`}>
                                          <span className="text-[10px] leading-none">{day.dateObj.toLocaleString('cs-CZ', { weekday: 'short' })}</span>
                                          <span className="text-xs leading-none mt-0.5">{day.dayNum}</span>
                                       </div>
                                       <div>
                                          <div className="flex items-center gap-2"><span className="text-xs font-semibold tracking-tight">{day.trades.filter(t => t.executionStatus !== 'Missed').length} {tradeWord(day.trades.filter(t => t.executionStatus !== 'Missed').length)}</span>{day.hasPrep && day.hasReview && <CheckCircle2 size={12} className="text-blue-500" />}</div>
                                          <p className="text-[10px] text-slate-500 truncate max-w-[200px] italic">{day.review?.mainTakeaway || (day.prep?.goals[0] ? `Cíl: ${day.prep.goals[0]}` : "Bez poznámek")}</p>
                                       </div>
                                    </div>
                                    <div className="text-right"><span className={`text-lg font-black font-mono ${day.hasTrades ? resultTextColor(day.pnl, pnlFormat, day.trades) : 'text-slate-500'}`}>
                                       {day.hasTrades ? formatPnL(day.pnl, pnlFormat, initialBalance, pnlFormat === 'rr' ? calculateTotalRR(day.trades) : undefined) : ''}
                                    </span></div>
                                 </div>
                              ))}
                           </div>
                        ) : (
                           <div className="space-y-2">
                              {allWeekTrades.length > 0 ? allWeekTrades.map((trade) => (
                                 <button type="button" aria-label={`Otevřít obchod ${calendarAccountName(trade, accounts)} · ${trade.instrument}`} key={trade.id} onClick={() => onOpenTrade ? onOpenTrade(trade) : setSelectedTrade(trade)} className={`w-full text-left p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-all hover:scale-[1.01] hover:border-blue-500/30 bg-[var(--bg-card)] border-[var(--border-subtle)] ${trade.executionStatus === 'Missed' ? 'opacity-60' : ''}`}>
                                    <div className="flex items-center gap-3">
                                       <div className={`w-10 h-10 rounded-lg flex items-center justify-center border ${trade.executionStatus === 'Missed' ? 'bg-blue-500/10 border-blue-500/20 text-blue-400' : (trade.pnl >= 0 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500' : 'bg-rose-500/10 border-rose-500/20 text-rose-500')}`}>{trade.executionStatus === 'Missed' ? <Clock size={16} /> : (trade.direction === 'Long' ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />)}</div>
                                       <div>
                                          <div className="flex items-center gap-2"><span className="text-xs font-semibold">{trade.instrument}</span><span className="text-[9px] font-mono text-slate-500">{new Date(trade.timestamp).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}</span></div><p className="text-[9px] text-slate-500">{calendarAccountName(trade, accounts)}</p>
                                          <div className="flex gap-1 mt-0.5">{trade.executionStatus === 'Missed' && <span className="text-[11px] bg-blue-500/20 text-blue-400 px-1.5 rounded font-bold">Nevzatý</span>}{trade.mistakes && trade.mistakes.length > 0 && <span className="text-[11px] bg-rose-500/20 text-rose-500 px-1.5 rounded font-bold">Chyba</span>}</div>
                                       </div>
                                    </div>
                                    <div className="text-right"><span className={`text-sm font-black font-mono ${trade.executionStatus === 'Missed' ? 'text-blue-400' : resultTextColor(trade.pnl, pnlFormat, [trade])}`}>
                                       {formatTradePnL(trade, pnlFormat, accounts.find(a => a.id === trade.accountId)?.initialBalance, tradeRMultiple(trade), true, currency, rates)}
                                    </span></div>
                                 </button>
                              )) : <div className="text-center py-10 opacity-30"><p className="text-[10px] font-semibold">Tento týden bez obchodů</p></div>}
                           </div>
                        )}
                     </div>
                  </div>
               </div>
            </div>
         </div>
         {selectedTrade && <TradeDetailOverlay trade={selectedTrade} theme={theme} onClose={() => setSelectedTrade(null)} accounts={accounts} emotions={emotions} pnlFormat={pnlFormat || 'usd'} currency={currency} rates={rates} />}
      </>
   );
};

const DayDeepDiveModal: React.FC<{ day: DayData; theme: 'dark' | 'light' | 'oled'; onClose: () => void; accounts: Account[]; emotions: CustomEmotion[]; pnlFormat?: PnLDisplayMode; initialBalance: number; currency: any, rates: any, onAnalyzeWithAI?: (prompt: string) => void; onOpenTrade?: (trade: Trade) => void }> = ({ day, theme, onClose, accounts, emotions, pnlFormat = 'usd', initialBalance, currency, rates, onAnalyzeWithAI, onOpenTrade }) => {
   const formatVal = (val: number, mode: PnLDisplayMode = pnlFormat, bal?: number, rr?: number | null, sign: boolean = true) => {
      return formatPnL(val, mode, bal, rr, sign, currency, rates);
   };
   const { dateObj, pnl, trades, prep, review, dominantEmotion, hasTrades } = day;
   const isDark = theme !== 'light';
   const formattedDate = dateObj.toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
   const [zoomImg, setZoomImg] = useState<string | null>(null);
   const [fullscreenImg, setFullscreenImg] = useState<string | null>(null);
   const [activeTab, setActiveTab] = useState<'narrative' | 'trades'>('narrative');
   const [selectedTrade, setSelectedTrade] = useState<Trade | null>(null);

   const screenshots = [
      ...(prep?.scenarios.scenarioImages || []),
      ...(prep?.scenarios.bullishImage ? [prep.scenarios.bullishImage] : []),
      ...(prep?.scenarios.bearishImage ? [prep.scenarios.bearishImage] : []),
      ...trades.flatMap(t => t.screenshots && t.screenshots.length > 0 ? t.screenshots : (t.screenshot ? [t.screenshot] : []))
   ];

   const realDayTrades = trades.filter(t => t.executionStatus !== 'Missed');

   return (
      <>
         <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-theme-page-95 backdrop-blur-xl animate-in fade-in duration-300">
            <div data-at-modal="" className={`w-full max-w-7xl h-[85vh] rounded-[32px] overflow-hidden shadow-2xl flex flex-col border bg-[var(--bg-card)] border-[var(--border-subtle)]`}>
               <div className={`h-20 shrink-0 border-b flex items-center justify-between px-8 border-[var(--border-subtle)] bg-[var(--bg-card)]`}>
                  <div className="flex items-center gap-4">
                     <div className={`p-2.5 rounded-xl text-white shadow-lg ${hasTrades && Number.isFinite(pnl) && (pnlFormat !== 'rr' || calculateTotalRR(trades) !== null) ? ((pnlFormat === 'rr' ? calculateTotalRR(trades)! : pnl) >= 0 ? 'bg-emerald-500 shadow-emerald-500/20' : 'bg-rose-500 shadow-rose-500/20') : 'bg-slate-700'}`}>
                        <Activity size={20} />
                     </div>
                     <div>
                        <h2 className={`text-lg font-bold tracking-tight first-letter:uppercase ${isDark ? 'text-white' : 'text-slate-900'}`}>{formattedDate}</h2>
                        <div className="flex items-center gap-2">{review?.rating && <div className="flex gap-0.5">{[1, 2, 3, 4, 5].map(s => <div key={s} className={`w-1 h-1 rounded-full ${s <= review.rating ? 'bg-yellow-500' : 'bg-slate-700'}`} />)}</div>}<span className="text-[11px] font-bold text-slate-500">Denní záznam</span></div>
                     </div>
                  </div>
                  <div className="flex items-center gap-4">
                     {onAnalyzeWithAI && hasTrades && (
                        <button
                           onClick={() => {
                              const prompt = buildDayAnalysisPrompt(dateObj, trades, prep, review);
                              onAnalyzeWithAI(prompt);
                              onClose();
                           }}
                           className="flex items-center gap-2 px-3 py-2 rounded-xl bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 text-[11px] font-semibold transition-all hover:scale-105 border border-blue-500/30"
                           title="Otevře AI Coach s analýzou tohoto dne"
                        >
                           <Sparkles size={14} />
                           Analyzovat s AI
                        </button>
                     )}
                     <div className="text-right">
                        <p className="text-[11px] font-semibold text-slate-500">Denní P&amp;L</p>
                        <p className={`text-3xl font-black font-mono leading-none ${hasTrades ? resultTextColor(pnl, pnlFormat, trades) : 'text-slate-500'}`}>
                           {hasTrades ? formatVal(day.pnl, pnlFormat, initialBalance, pnlFormat === 'rr' ? calculateTotalRR(day.trades) : undefined) : ''}
                        </p>
                     </div>
                     <button onClick={onClose} className="p-2.5 hover:bg-white/10 rounded-full transition-all text-slate-500 hover:text-white"><X size={24} /></button>
                  </div>
               </div>

               <div className="flex-1 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
                  <div className={`w-full lg:w-[35%] flex flex-col border-r bg-[var(--bg-page)] border-[var(--border-subtle)]`}>
                     <div className={`grid grid-cols-2 border-b ${isDark ? 'border-white/5' : 'border-slate-200'}`}>
                        <div className={`p-4 border-r text-center ${isDark ? 'border-white/5' : 'border-slate-200'}`}><p className="text-[11px] font-semibold text-slate-500 mb-1">Obchody</p><p className="text-xl font-black">{realDayTrades.length}</p></div>
                        <div className="p-4 text-center"><p className="text-[11px] font-semibold text-slate-500 mb-1">Úspěšnost</p><p className="text-xl font-black text-blue-500">{realDayTrades.length > 0 && realDayTrades.every(t => Number.isFinite(t.pnl)) ? `${((realDayTrades.filter(t => t.pnl > 0).length / realDayTrades.length) * 100).toFixed(0)}%` : '—'}</p></div>
                     </div>
                     <div className={`flex p-1 border-b border-[var(--border-subtle)] bg-[var(--bg-page)]`}>
                        <button onClick={() => setActiveTab('narrative')} className={`flex-1 py-2 text-[11px] font-semibold rounded-lg transition-all ${activeTab === 'narrative' ? 'bg-blue-600 text-white' : 'text-slate-500 hover:text-slate-300'}`}>Příprava a review</button>
                        <button onClick={() => setActiveTab('trades')} className={`flex-1 py-2 text-[11px] font-semibold rounded-lg transition-all ${activeTab === 'trades' ? 'bg-blue-600 text-white' : 'text-slate-500 hover:text-slate-300'}`}>Obchody ({trades.length})</button>
                     </div>
                     <div className="lg:flex-1 lg:overflow-y-auto custom-scrollbar p-6 space-y-6">
                        {activeTab === 'narrative' ? (
                           <>{prep && (() => {
                              const sessions = prep.scenarios?.sessions || [];
                              const hasContent = prep.bias || prep.scenarios?.bullish || prep.scenarios?.bearish || prep.mindsetState || (prep.goals && prep.goals.length > 0) || sessions.some(s => s.plan?.trim());
                              // Hide overall "Neutral" bias when sessions specify their own — it's redundant noise.
                              const hasSessionBias = sessions.some(s => s.bias && s.bias !== 'Neutral');
                              const showOverallBias = prep.bias && !(prep.bias === 'Neutral' && hasSessionBias);
                              return (
                                 <div className="space-y-3">
                                    <p className="text-[11px] font-semibold text-blue-500 flex items-center gap-2"><Sun size={12} /> Ranní příprava</p>
                                    <div className={`p-4 rounded-xl text-xs leading-relaxed border space-y-2 ${isDark ? 'bg-blue-500/5 border-blue-500/10 text-slate-300' : 'bg-blue-500/5 border-blue-100 text-slate-600'}`}>
                                       {showOverallBias && <div><span className="font-black text-blue-500">Bias:</span> {prep.bias}</div>}
                                       {typeof prep.confidence === 'number' && prep.confidence > 0 && <div><span className="font-black text-blue-500">Sebevědomí:</span> {prep.confidence}/100</div>}
                                       {prep.goals && prep.goals.length > 0 && <div><span className="font-black text-blue-500">Cíle:</span> {prep.goals.join(' · ')}</div>}
                                       {prep.mindsetState && <div className="italic">{prep.mindsetState}</div>}
                                       {prep.scenarios?.bullish && <div><span className="font-black text-emerald-500">Bullish:</span> <span className="italic">{prep.scenarios.bullish}</span></div>}
                                       {prep.scenarios?.bearish && <div><span className="font-black text-rose-500">Bearish:</span> <span className="italic">{prep.scenarios.bearish}</span></div>}
                                       {sessions.filter(s => s.plan?.trim()).map(s => (
                                          <div key={s.id} className="border-t border-blue-500/10 pt-2 mt-2 first-of-type:border-t-0 first-of-type:pt-0 first-of-type:mt-0">
                                             <div className="font-black text-blue-500 mb-1 flex items-center gap-2">{s.label}{s.bias && <span className="text-[9px] opacity-70">({s.bias})</span>}</div>
                                             <div className="italic">{s.plan}</div>
                                          </div>
                                       ))}
                                       {!hasContent && <span className="opacity-60">Bez poznámek.</span>}
                                    </div>
                                 </div>
                              );
                           })()}{review && (() => {
                              const breakdowns = review.sessionBreakdowns || [];
                              const hasContent = review.mainTakeaway || review.lessons || review.rating || (review.mistakes && review.mistakes.length > 0 && review.mistakes[0]) || breakdowns.some(b => b.notes?.trim());
                              return (
                                 <div className="space-y-3">
                                    <p className="text-[11px] font-semibold text-indigo-500 flex items-center gap-2"><Moon size={12} /> Večerní review</p>
                                    <div className={`p-4 rounded-xl text-xs leading-relaxed border space-y-2 ${isDark ? 'bg-indigo-500/5 border-indigo-500/10 text-slate-300' : 'bg-indigo-500/5 border-indigo-100 text-slate-600'}`}>
                                       {review.rating > 0 && <div><span className="font-black text-indigo-500">Hodnocení:</span> {review.rating}/5</div>}
                                       {review.scenarioResult && <div><span className="font-black text-indigo-500">Výsledek scénáře:</span> {review.scenarioResult}</div>}
                                       {review.mainTakeaway && <div className="italic">{review.mainTakeaway}</div>}
                                       {review.lessons && <div><span className="font-black text-indigo-500">Lekce:</span> <span className="italic">{review.lessons}</span></div>}
                                       {breakdowns.filter(b => b.notes?.trim()).map(b => (
                                          <div key={b.sessionId} className="border-t border-indigo-500/10 pt-2 mt-2">
                                             <div className="font-black text-indigo-500 mb-1">{b.sessionLabel}</div>
                                             <div className="italic">{b.notes}</div>
                                          </div>
                                       ))}
                                       {!hasContent && <span className="opacity-60">Bez review.</span>}
                                    </div>
                                    {review.mistakes.length > 0 && review.mistakes[0] && (
                                       <div className="flex flex-wrap gap-2 pt-2">{review.mistakes.map(m => <span key={m} className="px-2 py-1 rounded bg-rose-500/10 text-rose-500 text-[11px] font-semibold border border-rose-500/20">{m}</span>)}</div>
                                    )}
                                 </div>
                              );
                           })()}{!prep && !review && <div className="text-center opacity-30 mt-10"><FileText size={32} className="mx-auto mb-2" /><p className="text-[11px] font-semibold">Žádná data</p></div>}</>
                        ) : (
                           <div className="space-y-2">
                              {trades.map((t) => (
                                 <button type="button" aria-label={`Otevřít obchod ${calendarAccountName(t, accounts)} · ${t.instrument}`} key={t.id} onClick={() => onOpenTrade ? onOpenTrade(t) : setSelectedTrade(t)} className={`w-full text-left p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-all hover:scale-[1.02] bg-[var(--bg-page)] border-[var(--border-subtle)] hover:shadow-md ${t.executionStatus === 'Missed' ? 'opacity-60' : ''}`}>
                                    <div className="flex items-center gap-3">
                                       <span className={`text-[9px] font-black px-1.5 py-0.5 rounded ${t.executionStatus === 'Missed' ? 'bg-blue-500/20 text-blue-400' : (t.direction === 'Long' ? 'bg-emerald-500/20 text-emerald-500' : 'bg-rose-500/20 text-rose-500')}`}>{t.executionStatus === 'Missed' ? 'Nevzatý' : t.direction}</span>
                                       <div><p className="text-[10px] font-semibold">{t.instrument}</p><p className="text-[9px] text-slate-500">{calendarAccountName(t, accounts)}</p><p className="text-[9px] text-slate-500 font-mono">{t.duration}</p></div>
                                    </div>
                                    <div className="flex items-center gap-3"><span className={`text-sm font-black font-mono ${t.executionStatus === 'Missed' ? 'text-blue-400' : resultTextColor(t.pnl, pnlFormat, [t])}`}>{formatTradePnL(t, pnlFormat, accounts.find(a => a.id === t.accountId)?.initialBalance, tradeRMultiple(t), true, currency, rates)}</span><ArrowRight size={12} className="text-slate-600" /></div>
                                 </button>
                              ))}
                           </div>
                        )}
                     </div>
                  </div>
                  <div className={`lg:flex-1 relative flex flex-col h-[60vh] lg:h-auto bg-[var(--bg-page)]`}>
                     <div className="flex-1 relative overflow-hidden flex items-center justify-center p-4 group/mainimg">{screenshots.length > 0 ? (<><img src={zoomImg || screenshots[0]} className="max-w-full max-h-full object-contain rounded-xl shadow-2xl cursor-pointer" onClick={() => setFullscreenImg(zoomImg || screenshots[0])} /><div className="absolute top-6 right-6 opacity-0 group-hover/mainimg:opacity-100 transition-opacity"><button onClick={() => setFullscreenImg(zoomImg || screenshots[0])} className="p-3 rounded-xl bg-black/50 backdrop-blur-md text-white border border-white/10 hover:bg-blue-600 transition-colors shadow-xl"><Maximize2 size={18} /></button></div></>) : (<div className="text-center opacity-20"><ImageIcon size={64} className="mx-auto mb-4" /><p className="text-xs font-semibold">Bez snímku</p></div>)}</div>
                     {screenshots.length > 1 && (<div className={`h-24 border-t shrink-0 flex items-center gap-3 px-4 overflow-x-auto bg-[var(--bg-card)] border-[var(--border-subtle)]`}>{screenshots.map((src, i) => (<div key={i} onClick={() => setZoomImg(src)} className={`h-16 aspect-video rounded-lg border overflow-hidden cursor-pointer transition-all ${src === (zoomImg || screenshots[0]) ? 'ring-2 ring-blue-500' : 'opacity-50 hover:opacity-100'}`}><img src={src} className="w-full h-full object-cover" /></div>))}</div>)}
                  </div>
               </div>
            </div>
         </div>
         {selectedTrade && <TradeDetailOverlay trade={selectedTrade} theme={theme} onClose={() => setSelectedTrade(null)} accounts={accounts} emotions={emotions} pnlFormat={pnlFormat || 'usd'} currency={currency} rates={rates} />}
         {fullscreenImg && <ImageZoomModal src={fullscreenImg} onClose={() => setFullscreenImg(null)} />}
      </>
   );
};

const TradeDetailOverlay: React.FC<{ trade: Trade, theme: 'dark' | 'light' | 'oled', onClose: () => void, accounts: Account[], emotions: CustomEmotion[], pnlFormat: PnLDisplayMode, currency: any, rates: any }> = ({ trade, theme, onClose, accounts, emotions, pnlFormat, currency, rates }) => {
   const formatVal = (val: number, mode: PnLDisplayMode = pnlFormat, bal?: number, rr?: number | null, sign: boolean = true) => {
      return formatPnL(val, mode, bal, rr, sign, currency, rates);
   };
   const isDark = theme !== 'light';
   const [isZoomed, setIsZoomed] = useState(false);
   const [activeImageIndex, setActiveImageIndex] = useState(0);

   const images = trade.screenshots && trade.screenshots.length > 0
      ? trade.screenshots
      : (trade.screenshot ? [trade.screenshot] : []);

   const entryPrice = parseFloat(String(trade.entryPrice || 0));
   const exitPrice = parseFloat(String(trade.exitPrice || 0));
   const stopLoss = parseFloat(String(trade.stopLoss || 0));
   const takeProfit = parseFloat(String(trade.takeProfit || 0));
   const riskAmount = parseFloat(String(trade.riskAmount || 0));
   const riskMultiple = tradeRMultiple(trade);
   const realRRR = riskMultiple === null ? '—' : formatRMultiple(riskMultiple);
   const holdTime = trade.duration || (Math.round(trade.durationMinutes || 0) + 'm');

   const isMissed = trade.executionStatus === 'Missed';
   const pnlColor = isMissed ? 'text-blue-400' : resultTextColor(trade.pnl, pnlFormat, [trade]);
   const directionColor = isMissed ? 'text-blue-400 bg-blue-500/10 border-blue-500/20' : (trade.direction === 'Long' ? 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20' : 'text-orange-500 bg-orange-500/10 border-orange-500/20');

   const MetricCell = ({ label, value, color = 'text-[var(--text-primary)]' }: { label: string, value: string | number, color?: string }) => (
      <div className={`p-4 border-r border-b ${isDark ? 'border-white/5' : 'border-slate-100'} flex flex-col justify-center`}>
         <span className="text-[11px] font-semibold text-slate-500 mb-1">{label}</span>
         <span className={`text-sm font-black font-mono tracking-tight ${color}`}>{value}</span>
      </div>
   );

   return (
      <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-theme-page-95 backdrop-blur-xl animate-in fade-in duration-300">
         <div className={`w-full max-w-7xl h-[85vh] rounded-[32px] overflow-hidden shadow-2xl flex flex-col border bg-[var(--bg-card)] border-[var(--border-subtle)]`}>
            <div className={`h-20 shrink-0 border-b flex items-center justify-between px-6 lg:px-8 border-[var(--border-subtle)] bg-[var(--bg-card)]`}>
               <div className="flex items-center gap-6">
                  <div className={`px-3 py-1.5 rounded-lg border flex items-center gap-2 ${directionColor}`}>
                     {isMissed ? <Clock size={14} /> : (trade.direction === 'Long' ? <ArrowUpRight size={14} strokeWidth={3} /> : <ArrowDownRight size={14} strokeWidth={3} />)}
                     <span className="text-[10px] font-semibold">{isMissed ? 'Nevzatý' : trade.direction}</span>
                  </div>
                  <div>
                     <h2 className={`text-lg font-black tracking-tighter ${isDark ? 'text-white' : 'text-slate-900'}`}>{trade.instrument}</h2>
                     <p className="text-[11px] font-bold text-slate-500">{new Date(trade.date).toLocaleString('cs-CZ')}</p>
                  </div>
               </div>
               <div className={`text-3xl font-black font-mono tracking-tighter ${pnlColor}`}>{formatTradePnL(trade, pnlFormat, accounts.find(a => a.id === trade.accountId)?.initialBalance, tradeRMultiple(trade), true, currency, rates)}{isMissed && <span className="ml-1 text-sm font-semibold opacity-70">kdyby</span>}</div>
               <button onClick={onClose} className="p-2.5 hover:bg-white/10 rounded-full transition-all text-slate-500 hover:text-white"><X size={20} /></button>
            </div>

            <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
               <div className={`w-full lg:w-[30%] flex flex-col overflow-y-auto custom-scrollbar border-r bg-[var(--bg-page)] border-[var(--border-subtle)]`}>
                  <div className={`grid grid-cols-2 border-b border-[var(--border-subtle)] bg-[var(--bg-card)]`}>
                     <MetricCell label="Vstup" value={entryPrice || '-'} />
                     <MetricCell label="Výstup" value={exitPrice || '-'} />
                     <MetricCell label="Stop Loss" value={stopLoss || '-'} color="text-rose-500" />
                     <MetricCell label="Take Profit" value={takeProfit || '-'} color="text-emerald-500" />
                     <MetricCell label="Velikost" value={trade.positionSize || 1} />
                     <MetricCell label="Doba" value={holdTime} color="text-blue-400" />
                     <MetricCell label="Risk" value={riskMultiple === null ? '—' : formatVal(riskAmount, 'usd')} color="text-slate-400" />
                     <MetricCell label="Realizované RR" value={riskMultiple === null ? '—' : `${realRRR}R`} color={parseFloat(realRRR) > 1 ? 'text-emerald-500' : 'text-slate-400'} />
                  </div>
                  <div className="p-6 space-y-6">
                     <div className="space-y-3">
                        <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-2"><Monitor size={12} /> Kontext</p>
                        <div className="flex flex-wrap gap-2">
                           {trade.htfConfluence?.length ? trade.htfConfluence.map(t => <span key={t} className="px-2 py-1 rounded-md bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[11px] font-bold">{t}</span>) : <span className="text-[10px] text-slate-600 ">Bez HTF kontextu</span>}
                        </div>
                     </div>
                     <div className="space-y-3">
                        <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-2"><Brain size={12} /> Psychika</p>
                        <div className="flex flex-wrap gap-2">
                           {trade.emotions?.length ? trade.emotions.map(e => {
                              const det = emotions.find(em => em.id === e) || { label: e };
                              return <span key={e} className="px-2 py-1 rounded-md bg-purple-500/10 border border-purple-500/20 text-purple-400 text-[11px] font-bold">{det.label}</span>
                           }) : null}
                           {trade.mistakes?.length ? trade.mistakes.map(m => <span key={m} className="px-2 py-1 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-500 text-[11px] font-bold">{m}</span>) : null}
                        </div>
                     </div>
                     <div className="space-y-3">
                        <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-2"><FileText size={12} /> Poznámky</p>
                        <div className={`p-4 rounded-xl border text-xs font-medium leading-relaxed bg-[var(--bg-page)] border-[var(--border-subtle)] ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{trade.notes || "Bez poznámek."}</div>
                     </div>
                  </div>
               </div>
               <div className={`flex-1 relative flex items-center justify-center overflow-hidden group bg-[var(--bg-page)]`}>
                  <div className="flex-1 relative overflow-hidden flex items-center justify-center p-4">
                     {images.length > 0 ? (
                        <>
                           <img src={images[activeImageIndex]} className="w-full h-full object-contain" />
                           <div className="absolute top-4 right-4 flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button onClick={() => setIsZoomed(true)} className="p-3 rounded-xl bg-black/50 backdrop-blur-md text-white border border-white/10 hover:bg-blue-600 transition-colors shadow-xl">
                                 <Maximize2 size={18} />
                              </button>
                           </div>
                        </>
                     ) : (
                        <div className="text-center opacity-30">
                           <ImageIcon size={64} className="mx-auto mb-4 text-slate-500" />
                           <p className="text-xs font-semibold text-slate-500">Bez snímku</p>
                        </div>
                     )}
                  </div>
                  {images.length > 1 && (<div className={`h-24 border-t shrink-0 flex items-center gap-3 px-4 overflow-x-auto bg-[var(--bg-card)] border-[var(--border-subtle)]`}>{images.map((src, i) => (<div key={i} onClick={() => setActiveImageIndex(i)} className={`h-16 aspect-video rounded-lg border overflow-hidden cursor-pointer transition-all ${activeImageIndex === i ? 'ring-2 ring-blue-500 opacity-100' : 'opacity-50 hover:opacity-100'}`}><img src={src} className="w-full h-full object-cover" /></div>))}</div>)}
               </div>
            </div>
         </div>
         {isZoomed && images.length > 0 && (<ImageZoomModal src={images[activeImageIndex]} onClose={() => setIsZoomed(false)} />)}
      </div>
   );
};

interface SingleMonthViewProps { resultsHidden?: boolean; year: number; month: number; trades: Trade[]; allTrades: Trade[]; preps: DailyPrep[]; reviews: DailyReview[]; theme: 'dark' | 'light' | 'oled'; onPrev: () => void; onNext: () => void; canPrev: boolean; canNext: boolean; onDayClick: (day: DayData) => void; onWeekClick: (week: WeekData) => void; pnlFormat?: PnLDisplayMode; accounts: Account[]; initialBalance: number; }

export default DashboardCalendar;
