/**
 * Více grafů vedle sebe: buňky layoutu z appky, dělicí čáry k tažení, synchronizace mezi grafy,
 * výběr startu replaye a lišta s nastavením vybrané kresby.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DrawingEngine } from '@getcandlekit/charts';
import GenericDrawingFloatingToolbar from '../../components/GenericDrawingFloatingToolbar';
import GenericDrawingSettingsDialog from '../../components/GenericDrawingSettingsDialog';
import FibDrawingSettingsDialog, { FibDrawingFloatingToolbar } from '../../components/FibDrawingSettingsDialog';
import PositionDrawingSettingsDialog, { PositionDrawingFloatingToolbar } from '../../components/PositionDrawingSettingsDialog';
import { isPositionDrawing, type PositionDrawing } from '../../services/chartPositionDrawing';
import type { FibDrawing } from '../../services/chartFibDrawing';
import type { Bar } from './data';
import type { Replay } from './engine';
import { ReplayChart, type ChartHandle, type Hover, type LegendRow, type PanelApi } from './Chart';
import { arrange, engineView, type PanelState, type Workspace } from './workspace';

export type ContextAt = { x: number; y: number; price: number | null; panel: number };
type PanelView = { state: PanelState; bar: Bar; prev: Bar | null; rows: LegendRow[]; panel: number };

export function ChartGrid({ replay, ws, setCuts, active, setActive, maximized, engines, light, lens, barTop, barLeft, pickPrice, onPick, onHover, onHandle, apis, selecting, onStart, onContext, legend, children }: {
  replay: Replay; ws: Workspace; setCuts: (c: Record<string, number>) => void; active: number; setActive: (i: number) => void; maximized: boolean;
  engines: DrawingEngine[]; light: boolean; lens: boolean; barTop: number; barLeft: number; pickPrice: boolean; onPick: (p: number) => void;
  onHover: (h: Hover) => void; onHandle: (i: number, h: ChartHandle | null) => void; apis: React.RefObject<(PanelApi | null)[]>;
  selecting: boolean; onStart: (time: number) => void; onContext: (at: ContextAt) => void; legend: (v: PanelView) => ReactNode; children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { cells, splitters } = useMemo(() => arrange(ws.layout, ws.cuts), [ws.layout, ws.cuts]);
  // Synchronizuje jen graf pod myší. Ostatní na přenesený kurzor nebo výřez nesmí odpovědět, jinak by se točily v kruhu.
  const under = useRef<number | null>(null);
  const others = (i: number) => (apis.current ?? []).flatMap((a, k) => (a && k !== i && k < cells.length ? [a] : []));
  const drag = (key: string, axis: 'x' | 'y', min: number, max: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    const r = box.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const v = axis === 'x' ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height;
      setCuts({ ...ws.cuts, [key]: Math.max(min, Math.min(max, v)) });
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  return (
    <div ref={box} className="absolute inset-0 overflow-hidden">
      {cells.map(raw => {
        const i = raw.panel - 1, on = i === active, full = maximized && on;
        const c = full ? { x: 0, y: 0, width: 1, height: 1 } : raw;
        const top = c.y < 0.001 ? barTop : 0, left = c.x < 0.001 ? barLeft : 0;
        return (
          <div key={i} data-panel={i + 1} className={`chart-cell absolute ${on && cells.length > 1 && !maximized ? 'is-active' : ''}`}
            style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.width * 100}%`, height: `${c.height * 100}%`, visibility: maximized && !on ? 'hidden' : undefined, '--bar-top': `${top}px`, '--bar-left': `${left}px` } as React.CSSProperties}
            onPointerDownCapture={() => { if (!on) setActive(i); }}
            onPointerEnter={() => { under.current = i; }}
            onPointerLeave={() => { under.current = null; if (ws.sync.crosshair) others(i).forEach(a => a.crosshair(null)); }}>
            <ChartPanel key={ws.sync.drawings ? 'shared' : 'own'} index={i} state={ws.panels[i]} replay={replay} engine={engines[ws.sync.drawings ? 0 : i]} light={light} lens={lens && on} active={on} topInset={top}
              pickPrice={pickPrice && on} onPick={onPick} legend={legend} selecting={selecting} onStart={onStart} onContext={onContext}
              onHover={h => { if (under.current === i || cells.length === 1) onHover(h); }}
              onHandle={h => onHandle(i, h)} onApi={a => { apis.current![i] = a; }}
              onCross={at => { if (under.current === i && ws.sync.crosshair) others(i).forEach(a => a.crosshair(at)); }}
              onRange={() => { const r = under.current === i && ws.sync.dateRange ? apis.current![i]?.visible() : null; if (r) others(i).forEach(a => a.range(r)); }}
              onPoint={t => { if (ws.sync.time && !ws.sync.dateRange) others(i).forEach(a => a.center(t)); }}>
              {on && children}
            </ChartPanel>
          </div>
        );
      })}
      {!maximized && splitters.map(s => (
        <div key={s.key} role="separator" aria-label="Změnit velikost grafů" aria-orientation={s.axis === 'x' ? 'vertical' : 'horizontal'} className={`chart-split chart-split-${s.axis}`}
          onPointerDown={drag(s.key, s.axis, s.min, s.max)} onDoubleClick={() => { const { [s.key]: _, ...rest } = ws.cuts; setCuts(rest); }}
          style={s.axis === 'x' ? { left: `${s.at * 100}%`, top: `${s.from * 100}%`, height: `${(s.to - s.from) * 100}%` } : { top: `${s.at * 100}%`, left: `${s.from * 100}%`, width: `${(s.to - s.from) * 100}%` }} />
      ))}
    </div>
  );
}

function ChartPanel({ index, state, replay, engine, light, lens, active, topInset, pickPrice, onPick, legend, selecting, onStart, onContext, onHover, onHandle, onApi, onCross, onRange, onPoint, children }: {
  index: number; state: PanelState; replay: Replay; engine: DrawingEngine; light: boolean; lens: boolean; active: boolean; topInset: number;
  pickPrice: boolean; onPick: (p: number) => void; legend: (v: PanelView) => ReactNode; selecting: boolean; onStart: (t: number) => void; onContext: (at: ContextAt) => void;
  onHover: (h: Hover) => void; onHandle: (h: ChartHandle | null) => void; onApi: (a: PanelApi | null) => void;
  onCross: (at: { time: number; price: number } | null) => void; onRange: () => void; onPoint: (t: number) => void; children?: ReactNode;
}) {
  const [hover, setHover] = useState<Hover>(null);
  const [rows, setRows] = useState<LegendRow[]>([]);
  const [shade, setShade] = useState<number | null>(null);
  const api = useRef<PanelApi | null>(null);
  const down = useRef<{ x: number; y: number } | null>(null);
  const tf = Number(state.tf), minutes = useRef(tf);
  minutes.current = tf;
  const dark = useRef(!light);
  dark.current = !light;
  const view = useMemo(() => engineView(engine, () => minutes.current, () => dark.current), [engine]);
  const out = useRef({ onHandle, onApi });
  out.current = { onHandle, onApi };
  useEffect(() => () => { out.current.onHandle(null); out.current.onApi(null); }, []);
  const at = (e: React.MouseEvent) => { const r = e.currentTarget.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  return (
    <div className="absolute inset-0"
      onPointerDown={e => { down.current = e.button === 0 ? at(e) : null; }}
      onClick={e => {
        const p = at(e), d = down.current;
        if (!d || Math.hypot(p.x - d.x, p.y - d.y) > 4 || engine.getActiveTool() || !(e.target as Element).closest('canvas')) return;
        const t = api.current?.timeAt(p.x);
        if (t) onPoint(t);
      }}
      onContextMenu={e => {
        if (!(e.target as Element).closest('canvas')) return;
        e.preventDefault();
        onContext({ x: e.clientX, y: e.clientY, price: api.current?.priceAt(at(e).y) ?? null, panel: index });
      }}>
      <ReplayChart replay={replay} tf={tf} overlays={state.ov} indicators={state.ind} light={light} lens={lens} drawEngine={view} topInset={topInset}
        look={light ? state.look.light : state.look.dark} symbol={state.symbol} active={active} onReady={onHandle} onPanel={a => { api.current = a; onApi(a); }} onCross={onCross} onRange={onRange}
        onLegend={r => setRows(r)} pickPrice={pickPrice} onPick={onPick} onHover={h => { setHover(h); onHover(h); }}>
        {legend({ state, bar: hover?.bar ?? replay.lastBarFor(tf), prev: hover?.prev ?? null, rows, panel: index })}
        {children}
        {selecting && (
          <div className="absolute inset-0 z-[25] cursor-crosshair" aria-label="Vybrat svíčku startu"
            onPointerMove={e => setShade(at(e).x)} onPointerLeave={() => setShade(null)}
            onClick={e => { const t = api.current?.timeAt(at(e).x); if (t) onStart(t); }}>
            {shade !== null && <div className="start-shade" style={{ left: shade }} />}
          </div>
        )}
      </ReplayChart>
    </div>
  );
}

/** Plovoucí lišta a okno nastavení vybrané kresby: komponenty z appky. */
export function DrawingTools({ engine, light, quickOrder, onQuickOrder, quickOrderBlocked, onSkip }: {
  engine: DrawingEngine; light: boolean; quickOrder: boolean; onQuickOrder: (d: PositionDrawing) => void; quickOrderBlocked: string | null; onSkip: (d: PositionDrawing) => void;
}) {
  const [, tick] = useState(0);
  const [settings, setSettings] = useState<string | null>(null);
  useEffect(() => engine.onChange(() => tick(n => n + 1)), [engine]);
  const id = engine.getSelectedId();
  const found = id && !engine.getActiveTool() ? engine.getById(id) : undefined;
  if (!found) return null;
  const d = { ...found };
  const open = settings === d.id, close = () => setSettings(null), show = () => setSettings(d.id);
  if (isPositionDrawing(d)) return (<>
    <PositionDrawingFloatingToolbar engine={engine} drawing={d} isDark={!light} onClose={close} onOpenSettings={show}
      onQuickOrder={quickOrder ? () => onQuickOrder(d) : undefined} quickOrderDisabled={!!quickOrderBlocked}
      quickOrderTitle={quickOrderBlocked ?? 'Quick Order: hned zadat Market / Limit / Stop z position boxu'} onMissedTrade={() => onSkip(d)} />
    {open && <PositionDrawingSettingsDialog engine={engine} drawing={d} onClose={close} />}
  </>);
  if (d.tool === 'FibRetracement') return (<>
    <FibDrawingFloatingToolbar engine={engine} drawing={d as FibDrawing} isDark={!light} onOpenSettings={show} />
    {open && <FibDrawingSettingsDialog engine={engine} drawing={d as FibDrawing} onClose={close} />}
  </>);
  return (<>
    <GenericDrawingFloatingToolbar engine={engine} drawing={d} isDark={!light} onOpenSettings={show} />
    {open && <GenericDrawingSettingsDialog key={d.id} engine={engine} drawing={d} onClose={close} />}
  </>);
}
