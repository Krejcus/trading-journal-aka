import React, { useEffect, useRef, useState } from 'react';
import { chartGlassBar, chartGlassButton, chartGlassMenu, chartGlassRow, chartGlassSelected } from '../services/chartGlass';
import type { DrawingEngine, DrawingStyle } from '@getcandlekit/charts';
import { ChevronDown, GripVertical, ListChecks, Settings, Timer, Trash2, X, Zap } from 'lucide-react';
import { drawingDialogLayerClass, drawingDialogSectionClass } from '../lib/drawingDialogLayout';
import ChartColorPicker, { colorWithAlpha, splitColorAlpha } from './ChartColorPicker';
import IndicatorTemplateMenu from './IndicatorTemplateMenu';
import { useFloatingToolbarDrag } from '../hooks/useFloatingToolbarDrag';
import {
  calculatePositionMetrics,
  normalizePositionSettings,
  normalizePositionStyleTemplate,
  positionStyleDefaults,
  type PositionDrawing,
  type PositionDrawingSettings,
  type PositionDrawingStyle,
} from '../services/chartPositionDrawing';
import { rememberDrawingStyleDefault, updateDrawingStyleAndDefault } from '../services/chartDrawingStyleDefaults';

type Tab = 'inputs' | 'style' | 'visibility';
const DIALOG_WIDTH = 500;
const clone = <T,>(value: T): T => typeof structuredClone === 'function'
  ? structuredClone(value)
  : JSON.parse(JSON.stringify(value));

const Numeric: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = props => <input
  {...props}
  type="number"
  onWheel={event => { event.stopPropagation(); event.currentTarget.blur(); }}
  className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-right text-[13px] text-slate-900 outline-none focus:border-[#2962ff]"
/>;

interface Props {
  engine: DrawingEngine;
  drawing: PositionDrawing;
  onClose: () => void;
}

export const PositionDrawingFloatingToolbar: React.FC<Props & {
  onOpenSettings: () => void;
  onQuickOrder?: () => void;
  quickOrderDisabled?: boolean;
  quickOrderTitle?: string;
  /** Uložit box jako nevzatý obchod („co by kdyby“) — jen deník, nic se neodesílá. */
  onMissedTrade?: () => void;
  isDark?: boolean;
}> = ({
  engine, drawing, onOpenSettings, onQuickOrder, quickOrderDisabled = false, quickOrderTitle, onMissedTrade, isDark = false,
}) => {
  const glassButton = `flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${chartGlassButton(isDark)}`;
  const { toolbarRef, position: toolbarPosition, style: toolbarStyle, startDrag } = useFloatingToolbarDrag<HTMLDivElement>();
  const [labelsOpen, setLabelsOpen] = useState(false);
  const labelsRef = useRef<HTMLDivElement>(null);
  const settings = normalizePositionSettings(drawing.style.position);
  const setPosition = (patch: Partial<PositionDrawingSettings>) => updateDrawingStyleAndDefault(engine, drawing, {
    position: { ...settings, ...patch },
  } as Partial<DrawingStyle>);
  useEffect(() => {
    if (!labelsOpen) return;
    const close = (event: PointerEvent) => {
      if (!labelsRef.current?.contains(event.target as Node)) setLabelsOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [labelsOpen]);
  const labelOptions: Array<[keyof PositionDrawingSettings, string]> = [
    ['showTargetPercent', 'Target %'],
    ['showTargetTicks', 'Target ticks'],
    ['showTargetAmount', 'Target amount'],
    ['showTargetPnl', 'Target P&L'],
    ['showOpenPnl', 'Open P&L'],
    ['showQuantity', 'Quantity'],
    ['showRiskReward', 'Risk/reward'],
    ['showStopPercent', 'Stop %'],
    ['showStopTicks', 'Stop ticks'],
    ['showStopAmount', 'Stop amount'],
    ['showStopPnl', 'Stop P&L'],
  ];
  return <div
    role="toolbar"
    aria-label={`${drawing.tool === 'LongPosition' ? 'Long' : 'Short'} position tools`}
    data-chart-overlay-menu
    ref={toolbarRef}
    className={`absolute z-[121] flex items-center gap-0.5 rounded-xl p-1 ${toolbarPosition ? '' : 'left-1/2 top-1 -translate-x-1/2'} ${chartGlassBar(isDark)}`}
    style={toolbarStyle}
    onPointerDown={event => event.stopPropagation()}
  >
    <button
      type="button"
      aria-label="Přesunout nástroje pozice"
      title="Přesunout"
      onPointerDown={startDrag}
      className={`flex h-7 w-5 min-w-5 cursor-move touch-none items-center justify-center rounded-lg ${isDark ? 'text-slate-600 hover:bg-white/5 hover:text-slate-300' : 'text-slate-400 hover:bg-white/60 hover:text-slate-700'}`}
    ><GripVertical size={13} strokeWidth={1.5} /></button>
    <IndicatorTemplateMenu
      compact
      placement="bottom"
      indicator={`drawing:${drawing.tool}`}
      value={drawing.style}
      defaultValue={positionStyleDefaults(drawing.style)}
      onApply={value => updateDrawingStyleAndDefault(engine, drawing, normalizePositionStyleTemplate(value, drawing.style))}
    />
    <ChartColorPicker compact value={splitColorAlpha(settings.targetColor).color} opacity={splitColorAlpha(settings.targetColor).opacity} label="Target color" onChange={(color, opacity) => setPosition({ targetColor: colorWithAlpha(color, opacity) })} />
    <ChartColorPicker compact value={splitColorAlpha(settings.stopColor).color} opacity={splitColorAlpha(settings.stopColor).opacity} label="Stop color" onChange={(color, opacity) => setPosition({ stopColor: colorWithAlpha(color, opacity) })} />
    <div ref={labelsRef} className="relative">
      <button
        type="button"
        className={`flex h-7 items-center gap-0.5 rounded-lg px-1.5 transition-colors ${labelsOpen ? chartGlassSelected(isDark) : chartGlassButton(isDark)}`}
        onClick={() => setLabelsOpen(open => !open)}
        aria-label="Position label fields"
        aria-haspopup="menu"
        aria-expanded={labelsOpen}
      ><ListChecks size={14} strokeWidth={1.35} /><ChevronDown size={10} strokeWidth={1.5} /></button>
      {labelsOpen && <div role="menu" className={`absolute left-1/2 top-[calc(100%+6px)] z-[160] grid w-44 -translate-x-1/2 gap-0.5 rounded-xl p-1.5 text-[12px] ${chartGlassMenu(isDark)}`}>
        {labelOptions.map(([key, label]) => <label key={key} role="menuitemcheckbox" aria-checked={Boolean(settings[key])} className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 ${chartGlassRow(isDark)}`}>
          <input type="checkbox" checked={Boolean(settings[key])} onChange={event => setPosition({ [key]: event.target.checked } as Partial<PositionDrawingSettings>)} className="h-3.5 w-3.5 accent-[#2962ff]" />
          <span>{label}</span>
        </label>)}
      </div>}
    </div>
    {onQuickOrder && <button
      type="button"
      className="flex h-7 w-7 items-center justify-center rounded-lg text-amber-500 hover:bg-amber-500/10 hover:text-amber-600 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
      onClick={onQuickOrder}
      disabled={quickOrderDisabled}
      aria-label="Quick Order z position boxu"
      title={quickOrderTitle ?? 'Quick Order — okamžitě vytvořit objednávku z position boxu'}
    ><Zap size={14} strokeWidth={1.5} fill="currentColor" /></button>}
    {onMissedTrade && <button
      type="button"
      className={`flex h-7 items-center gap-1 rounded-lg px-1.5 text-[11.5px] font-semibold text-blue-500 transition-colors hover:bg-blue-500/10 ${isDark ? 'text-blue-400' : ''}`}
      onClick={onMissedTrade}
      aria-label="Uložit jako nevzatý obchod"
      title="Nevzatý obchod — uložit box do deníku jako „co by kdyby“ (appka dopočítá SL/TP)"
    ><Timer size={14} strokeWidth={1.5} /><span className="hidden sm:inline">Nevzatý</span></button>}
    <button type="button" className={glassButton} onClick={onOpenSettings} aria-label="Position settings"><Settings size={14} strokeWidth={1.35} /></button>
    <button type="button" className={glassButton} onClick={() => engine.remove(drawing.id)} aria-label="Delete position"><Trash2 size={14} strokeWidth={1.35} /></button>
  </div>;
};

const PositionDrawingSettingsDialog: React.FC<Props & { fullScreen?: boolean }> = ({ engine, drawing, onClose, fullScreen = false }) => {
  const originalStyle = useRef(clone(drawing.style));
  const originalPoints = useRef(clone(drawing.points));
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [tab, setTab] = useState<Tab>('inputs');
  const [style, setStyleState] = useState<PositionDrawingStyle>(() => clone(drawing.style));
  const [points, setPointsState] = useState(() => clone(drawing.points));
  const [position, setPosition] = useState(() => ({
    left: Math.max(12, Math.round((window.innerWidth - DIALOG_WIDTH) / 2)),
    top: Math.max(12, Math.round((window.innerHeight - 600) / 2)),
  }));
  const settings = normalizePositionSettings(style.position);
  const metrics = calculatePositionMetrics({ points, style });

  const setStyle = (patch: Partial<PositionDrawingSettings>) => {
    const next = { ...style, position: { ...settings, ...patch } };
    setStyleState(next);
    engine.setStyle(drawing.id, { position: next.position } as Partial<DrawingStyle>);
  };
  const setPointPrice = (index: number, price: number) => {
    if (!Number.isFinite(price)) return;
    const snappedPrice = Math.round(price / settings.tickSize) * settings.tickSize;
    const next = points.map((point, pointIndex) => pointIndex === index ? { ...point, price: snappedPrice } : point);
    setPointsState(next);
    engine.setPoints(drawing.id, next);
  };
  const cancel = () => {
    engine.setStyle(drawing.id, originalStyle.current);
    engine.setPoints(drawing.id, originalPoints.current);
    onClose();
  };
  const apply = () => {
    rememberDrawingStyleDefault(drawing.tool, style as DrawingStyle);
    onClose();
  };

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!drag.current) return;
      setPosition({
        left: Math.max(0, Math.min(window.innerWidth - DIALOG_WIDTH, drag.current.left + event.clientX - drag.current.x)),
        top: Math.max(0, Math.min(window.innerHeight - 80, drag.current.top + event.clientY - drag.current.y)),
      });
    };
    const stop = () => { drag.current = null; };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
  }, []);

  const color = (key: 'lineColor' | 'targetColor' | 'stopColor' | 'textColor', label: string) => {
    const current = splitColorAlpha(settings[key]);
    return <ChartColorPicker value={current.color} opacity={current.opacity} label={label} onChange={(next, opacity) => setStyle({ [key]: colorWithAlpha(next, opacity) })} />;
  };
  const tabButton = (id: Tab, label: string) => <button type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`relative h-11 text-[13px] font-semibold ${tab === id ? 'text-slate-950 after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:bg-[#2962ff]' : 'text-slate-600'}`}>{label}</button>;
  const field = (label: string, node: React.ReactNode) => <div className="grid grid-cols-[1fr_190px] items-center gap-4"><span className="text-[13px] text-slate-800">{label}</span>{node}</div>;
  const checkbox = (label: string, key: keyof PositionDrawingSettings) => <label className="flex items-center gap-3 text-[13px] text-slate-800"><input type="checkbox" checked={Boolean(settings[key])} onChange={event => setStyle({ [key]: event.target.checked } as Partial<PositionDrawingSettings>)} className="h-4 w-4 accent-[#2962ff]" />{label}</label>;

  return <div className={drawingDialogLayerClass(fullScreen)} data-chart-settings-dialog="true">
    <section role="dialog" aria-label={`${drawing.tool === 'LongPosition' ? 'Long' : 'Short'} position settings`} className={drawingDialogSectionClass(fullScreen, "pointer-events-auto absolute flex max-h-[min(680px,calc(100vh-24px))] w-[500px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-lg border border-slate-300 bg-white text-slate-950 shadow-2xl")} style={fullScreen ? undefined : position} onPointerDown={event => event.stopPropagation()} onWheelCapture={event => event.stopPropagation()}>
      <header className="flex h-14 shrink-0 cursor-move items-center gap-2 px-4" onPointerDown={event => {
        if ((event.target as Element).closest('button,input,select')) return;
        drag.current = { x: event.clientX, y: event.clientY, ...position };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}><GripVertical size={16} className="-ml-2 text-slate-400" /><h2 className="text-[19px] font-bold">{drawing.tool === 'LongPosition' ? 'Long position' : 'Short position'}</h2><button type="button" onClick={cancel} className="ml-auto flex h-9 w-9 items-center justify-center rounded hover:bg-slate-100" aria-label="Close position settings"><X size={23} /></button></header>
      <nav role="tablist" className="flex h-11 shrink-0 gap-8 border-b border-slate-200 px-4">{tabButton('inputs', 'Inputs')}{tabButton('style', 'Style')}{tabButton('visibility', 'Visibility')}</nav>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {tab === 'inputs' && <>
          {field('Account size', <Numeric value={settings.accountSize} onChange={event => setStyle({ accountSize: Number(event.target.value) })} />)}
          {field('Lot size', <Numeric value={settings.lotSize} step="0.01" onChange={event => setStyle({ lotSize: Number(event.target.value) })} />)}
          {field('Risk', <div className="grid grid-cols-[1fr_68px] gap-2"><Numeric value={settings.risk} onChange={event => setStyle({ risk: Number(event.target.value) })} /><select value={settings.riskMode} onChange={event => setStyle({ riskMode: event.target.value as PositionDrawingSettings['riskMode'] })} className="rounded-md border border-slate-300 bg-white px-2 text-[13px]"><option value="USD">USD</option><option value="percent">%</option></select></div>)}
          {field('Entry price', <Numeric value={points[0]?.price ?? 0} step={settings.tickSize} onChange={event => setPointPrice(0, Number(event.target.value))} />)}
          {field('Leverage', <Numeric value={settings.leverage} step="1" onChange={event => setStyle({ leverage: Number(event.target.value) })} />)}
          <div className="border-t border-slate-200 pt-3 text-[12px] font-semibold text-slate-500">Profit level</div>
          {field('Ticks', <Numeric value={metrics?.targetTicks.toFixed(0) ?? 0} readOnly />)}
          {field('Price', <Numeric value={points[1]?.price ?? 0} step={settings.tickSize} onChange={event => setPointPrice(1, Number(event.target.value))} />)}
          <div className="border-t border-slate-200 pt-3 text-[12px] font-semibold text-slate-500">Stop level</div>
          {field('Ticks', <Numeric value={metrics?.stopTicks.toFixed(0) ?? 0} readOnly />)}
          {field('Price', <Numeric value={points[2]?.price ?? 0} step={settings.tickSize} onChange={event => setPointPrice(2, Number(event.target.value))} />)}
          {field('QTY precision', <select value={settings.qtyPrecision ?? 'default'} onChange={event => setStyle({ qtyPrecision: event.target.value === 'default' ? null : Number(event.target.value) })} className="h-9 rounded-md border border-slate-300 bg-white px-2 text-[13px]"><option value="default">Default</option>{[0,1,2,3,4,5].map(value => <option key={value} value={value}>{value}</option>)}</select>)}
        </>}
        {tab === 'style' && <>
          {field('Lines', color('lineColor', 'Line color'))}
          {field('Stop', color('stopColor', 'Stop color'))}
          {field('Target', color('targetColor', 'Target color'))}
          {field('Text', <div className="flex gap-2">{color('textColor', 'Text color')}<select value={settings.fontSize} onChange={event => setStyle({ fontSize: Number(event.target.value) })} className="h-9 rounded-md border border-slate-300 bg-white px-2 text-[13px]">{[9,10,11,12,14,16].map(value => <option key={value}>{value}</option>)}</select></div>)}
          <div className="space-y-3 border-t border-slate-200 pt-4">{checkbox('Price labels', 'priceLabels')}{checkbox('Stats', 'stats')}{checkbox('Compact stats mode', 'compactStats')}{checkbox('Always show stats', 'alwaysShowStats')}</div>
          <div className="border-t border-slate-200 pt-4">
            <div className="mb-3 text-[12px] font-semibold text-slate-500">Displayed statistics</div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3">
              {checkbox('Target %', 'showTargetPercent')}{checkbox('Target ticks', 'showTargetTicks')}
              {checkbox('Target amount', 'showTargetAmount')}{checkbox('Target P&L', 'showTargetPnl')}
              {checkbox('Open P&L', 'showOpenPnl')}{checkbox('Quantity', 'showQuantity')}
              {checkbox('Risk/reward', 'showRiskReward')}{checkbox('Stop %', 'showStopPercent')}
              {checkbox('Stop ticks', 'showStopTicks')}{checkbox('Stop amount', 'showStopAmount')}
              {checkbox('Stop P&L', 'showStopPnl')}
            </div>
          </div>
        </>}
        {tab === 'visibility' && <div className="space-y-3"><label className="flex items-center gap-3 text-[13px] text-slate-800"><input type="checkbox" checked readOnly className="h-4 w-4 accent-[#2962ff]" />All intervals</label><p className="text-[12px] text-slate-500">Position je viditelná na všech timeframes uloženého layoutu.</p></div>}
      </div>
      <footer className="flex h-16 shrink-0 items-center border-t border-slate-200 px-4"><IndicatorTemplateMenu indicator={`drawing:${drawing.tool}`} value={style} defaultValue={positionStyleDefaults(originalStyle.current)} onApply={value => { const next = normalizePositionStyleTemplate(value, originalStyle.current); setStyleState(next); engine.setStyle(drawing.id, next); }} /><button type="button" onClick={cancel} className="ml-auto h-10 rounded-md border border-slate-300 px-5 text-[13px] font-semibold">Cancel</button><button type="button" onClick={apply} className="ml-2 h-10 rounded-md bg-[#2962ff] px-5 text-[13px] font-semibold text-white">Ok</button></footer>
    </section>
  </div>;
};

export default PositionDrawingSettingsDialog;
