// Horní lišta nového vzhledu replaye (široké okno): jeden pruh matného skla, ovládání v kapkách.
// Všechny akce patří grafu (AlphaTradeChartWorkspace), tady je jen jejich rozložení a nabídky.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Camera, ChevronDown, ChevronLeft, Download, Flag, FolderOpen, History, Keyboard, Layers, Maximize2, Minimize2,
  MoveRight, Paintbrush, Redo2, RotateCcw, Save, Search, Settings2, SquareFunction, Star, Undo2, Upload,
} from 'lucide-react';
import { blurAfterClick } from '../services/blurAfterClick';
import './replayTopBar.css';
import type { IndicatorController } from '@getcandlekit/charts/react';
import {
  SHARED_INDICATOR_SETTINGS_EVENT, readOrderFlowIndicators, toggleOrderFlowIndicator,
  type WorkspaceIndicatorControls, type WorkspaceIndicatorTemplateControls,
} from './CandleKitTradeChart';
import {
  GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle,
  GlassMenu, GlassMenuCheckboxItem, GlassMenuContent, GlassMenuGroup, GlassMenuItem, GlassMenuLabel,
  GlassMenuRadioGroup, GlassMenuRadioItem, GlassMenuSeparator, GlassMenuShortcut, GlassMenuTrigger,
} from './at-glass/glassUi';
import { ChartLayoutGlyph } from './ChartLayoutPicker';
import { ReplayTimeframeBar } from './ReplayTimeframeBar';
import type { MarketTimeframe } from '../services/marketData';
import { CHART_WORKSPACE_LAYOUT_ROWS, getChartWorkspaceLayout, type ChartWorkspaceLayoutId } from '../services/chartWorkspaceLayouts';
import type { ChartWorkspaceSyncSettings } from '../services/chartWorkspaceSync';
import { chartTemplateId, chartTemplates, saveChartTemplate, subscribeChartTemplates, type ChartTemplateRecord } from '../services/chartTemplateStore';
import {
  INDICATOR_SET_TEMPLATE_KEY, indicatorSetTemplateBadge, indicatorSetTemplateMeta, normalizeIndicatorSetTemplate, withIndicatorSetTemplateMeta,
} from '../services/chartIndicatorSetTemplates';

const MENU = 'replay-options rf-menu !z-[805]';
const SYNC: [keyof ChartWorkspaceSyncSettings, string][] = [
  ['symbol', 'Symbol'], ['interval', 'Interval'], ['crosshair', 'Kurzor'], ['time', 'Čas po kliknutí'], ['dateRange', 'Posun a přiblížení'], ['drawings', 'Kresby'],
];
const SHORTCUTS: [string, string][] = [
  ['Mezerník', 'Přehrát / pauza'], ['→ / ←', 'Svíčka dopředu / zpět'], ['N', 'Nevzatý obchod'], ['⌥T ⌥H ⌥J', 'Trend, horizontála, paprsek'],
  ['⌥V ⌥C', 'Vertikála, kříž'], ['⌥R', 'Srovnat graf'], ['⌥↩', 'Zvětšit aktivní graf'], ['⌘Z / ⇧⌘Z', 'Zpět / dopředu'], ['Esc', 'Zrušit nástroj'],
];

const useIndicatorTemplates = () => {
  const [records, setRecords] = useState<ChartTemplateRecord[]>(chartTemplates);
  useEffect(() => subscribeChartTemplates(setRecords), []);
  return useMemo(() => records
    .filter(record => record.indicator === INDICATOR_SET_TEMPLATE_KEY)
    .flatMap(record => {
      const state = normalizeIndicatorSetTemplate(record.value);
      return state ? [{ record, state, meta: indicatorSetTemplateMeta(record.value) }] : [];
    })
    .sort((a, b) => a.record.name.localeCompare(b.record.name, 'cs')), [records]);
};
type IndicatorTemplate = ReturnType<typeof useIndicatorTemplates>[number];

const useOrderFlowToggles = () => {
  const [state, setState] = useState(readOrderFlowIndicators);
  useEffect(() => {
    const sync = () => setState(readOrderFlowIndicators());
    window.addEventListener(SHARED_INDICATOR_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(SHARED_INDICATOR_SETTINGS_EVENT, sync);
  }, []);
  return state;
};

function IndicatorDialog({ open, onOpenChange, controller, layers, templates, onTemplate }: {
  open: boolean; onOpenChange: (open: boolean) => void; controller: IndicatorController;
  layers: { label: string; detail: string; on: boolean; toggle: () => void }[];
  templates: IndicatorTemplate[]; onTemplate: (template: IndicatorTemplate) => void;
}) {
  const [query, setQuery] = useState('');
  const [, refresh] = useState(0);
  const groups = useMemo(() => Object.values(controller.available()).flat().reduce<Record<string, { name: string; title: string }[]>>((all, item) => {
    (all[item.category] ??= []).push(item);
    return all;
  }, {}), [controller]);
  const active = controller.activeNames();
  const wanted = query.trim().toLocaleLowerCase('cs');
  const fits = (...texts: string[]) => !wanted || texts.some(text => text.toLocaleLowerCase('cs').includes(wanted));
  const item = (key: string, title: string, detail: string, on: boolean, toggle: () => void) => (
    <button key={key} type="button" role="checkbox" aria-checked={on} onClick={() => { toggle(); refresh(value => value + 1); }} className="rf-ind">
      <i aria-hidden="true" /><span><b>{title}</b><small>{detail}</small></span>
    </button>
  );
  const shownLayers = layers.filter(layer => fits(layer.label, layer.detail));
  return (
    <GlassDialog open={open} onOpenChange={onOpenChange}>
      <GlassDialogContent data-chart-overlay-menu="" className="rf-dialog !z-[820] w-[min(94vw,560px)]">
        <GlassDialogTitle>Indikátory a vrstvy</GlassDialogTitle>
        <GlassDialogDescription>Platí pro aktivní graf. Nastavení je v seznamu indikátorů v rohu grafu.</GlassDialogDescription>
        {/* Psaní do hledání nesmí spustit zkratky grafu. */}
        <div className="flex min-h-0 flex-col gap-3" onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }}>
          {templates.length > 0 && <div className="flex flex-wrap gap-1.5">{templates.map(template => (
            <button key={template.record.id} type="button" className="rf-chip" onClick={() => { onTemplate(template); onOpenChange(false); }}>{template.record.name}</button>
          ))}</div>}
          <label className="rf-field flex items-center gap-2"><Search size={14} aria-hidden="true" />
            <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Hledat (EMA, RSI, FVG…)" aria-label="Hledat indikátor" className="min-w-0 flex-1 bg-transparent outline-none" />
          </label>
          <div className="max-h-[46vh] overflow-y-auto pr-1">
            {shownLayers.length > 0 && <><h4 className="rf-ind-head">Tvůj setup</h4><div className="grid grid-cols-2 gap-1">{shownLayers.map(layer => item(layer.label, layer.label, layer.detail, layer.on, layer.toggle))}</div></>}
            {Object.entries(groups).map(([category, list]) => {
              const shown = list.filter(entry => fits(entry.name, entry.title));
              return shown.length > 0 && <div key={category}><h4 className="rf-ind-head">{category}</h4><div className="grid grid-cols-2 gap-1">
                {shown.map(entry => item(entry.name, entry.title, entry.name, active.includes(entry.name), () => controller.toggle(entry.name)))}
              </div></div>;
            })}
          </div>
        </div>
        <GlassDialogFooter><GlassDialogClose>Hotovo</GlassDialogClose></GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

function TemplateMenu({ templates, layers, controls }: {
  templates: IndicatorTemplate[]; controls: WorkspaceIndicatorTemplateControls;
  layers: { label: string; on: boolean; toggle: () => void }[];
}) {
  const [name, setName] = useState('');
  const save = () => {
    const wanted = name.trim();
    if (!wanted) return;
    // Stejný název přepíše starou šablonu a nechá jí hvězdičku i ikonu.
    const existing = templates.find(item => item.record.name.trim().toLocaleLowerCase('cs') === wanted.toLocaleLowerCase('cs'));
    void saveChartTemplate({
      id: existing?.record.id ?? chartTemplateId(), indicator: INDICATOR_SET_TEMPLATE_KEY, name: wanted,
      value: withIndicatorSetTemplateMeta(structuredClone(controls.getState()), existing?.meta ?? { favorite: false, icon: null }),
      updatedAt: new Date().toISOString(),
    });
    setName('');
  };
  return (
    <GlassMenu modal={false}>
      <GlassMenuTrigger aria-label="Šablony a vrstvy" className="rf-drop"><Layers /><span className="fold-tpl">Šablony</span></GlassMenuTrigger>
      <GlassMenuContent align="start" data-chart-overlay-menu="" className={`${MENU} min-w-64`}>
        <GlassMenuGroup>
          <GlassMenuLabel>Šablony indikátorů</GlassMenuLabel>
          {templates.length === 0 && <div className="px-3.5 pb-1 text-[12px] opacity-60">Zatím žádná. Ulož si současnou sadu.</div>}
          {templates.map(({ record, state, meta }) => (
            <div key={record.id} className="flex items-center gap-1">
              <GlassMenuItem className="flex-1" onSelect={() => controls.applyState(structuredClone(state))}>{meta.icon ? `${meta.icon} ` : ''}{record.name}</GlassMenuItem>
              <GlassMenuItem closeOnSelect={false} aria-label={`${meta.favorite ? 'Odebrat z horní lišty' : 'Přidat do horní lišty'}: ${record.name}`}
                className={`!px-2.5 ${meta.favorite ? '!text-amber-400' : 'opacity-45'}`}
                onSelect={() => { void saveChartTemplate({ ...record, value: withIndicatorSetTemplateMeta(state, { ...meta, favorite: !meta.favorite }), updatedAt: new Date().toISOString() }); }}>
                <Star className="!size-3.5" fill={meta.favorite ? 'currentColor' : 'none'} />
              </GlassMenuItem>
            </div>
          ))}
        </GlassMenuGroup>
        <form className="flex items-center gap-1.5 px-2 pb-1 pt-0.5" onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }} onSubmit={event => { event.preventDefault(); save(); }}>
          <input value={name} maxLength={60} onChange={event => setName(event.target.value)} placeholder="Uložit současné jako…" aria-label="Název nové šablony" className="rf-field min-w-0 flex-1 outline-none" />
          <button type="submit" disabled={!name.trim()} aria-label="Uložit šablonu" className="grid size-8 shrink-0 place-items-center rounded-full bg-current/10 disabled:opacity-30"><Save size={14} /></button>
        </form>
        <GlassMenuSeparator />
        <GlassMenuGroup>
          <GlassMenuLabel>Vrstvy setupu</GlassMenuLabel>
          {layers.map(layer => <GlassMenuCheckboxItem key={layer.label} value={layer.label} closeOnSelect={false} checked={layer.on} onCheckedChange={layer.toggle}>{layer.label}</GlassMenuCheckboxItem>)}
        </GlassMenuGroup>
      </GlassMenuContent>
    </GlassMenu>
  );
}

/** Lupa: skleněná čočka jede za kurzorem a zvětšuje svíčky pod sebou. */
export function ReplayLens({ area }: { area: () => HTMLElement | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const host = area(), lens = canvas.current, context = lens?.getContext('2d');
    if (!host || !lens || !context) return;
    const size = 160, zoom = 1.6, ratio = Math.min(2, window.devicePixelRatio || 1);
    lens.width = lens.height = size * ratio;
    let at: { x: number; y: number } | null = null, frame = 0;
    // Překresluje se každý snímek, dokud je lupa nad grafem: při přehrávání se svíčky mění i bez myši.
    const draw = () => {
      frame = 0;
      if (!at) return;
      const area = size / zoom, left = at.x - area / 2, top = at.y - area / 2;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, lens.width, lens.height);
      for (const source of host.querySelectorAll('canvas')) {
        if (source === lens || !source.width || !source.height) continue;
        const box = source.getBoundingClientRect();
        if (!box.width || !box.height || box.right < left || box.left > left + area || box.bottom < top || box.top > top + area) continue;
        const scale = zoom * ratio;
        context.drawImage(source, (box.left - left) * scale, (box.top - top) * scale, box.width * scale, box.height * scale);
      }
      const frameBox = host.getBoundingClientRect();
      lens.style.transform = `translate3d(${at.x - frameBox.left - size / 2}px, ${at.y - frameBox.top - size / 2}px, 0)`;
      lens.style.opacity = '1';
      frame = requestAnimationFrame(draw);
    };
    const move = (event: PointerEvent) => { at = { x: event.clientX, y: event.clientY }; frame ||= requestAnimationFrame(draw); };
    const leave = () => { at = null; lens.style.opacity = '0'; };
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', leave);
    return () => {
      cancelAnimationFrame(frame);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', leave);
    };
  }, [area]);
  return <canvas ref={canvas} data-replay-lens="" aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-[654] size-40 rounded-full opacity-0" />;
}

export interface ReplayTopBarProps {
  onClose: () => void;
  root: string;
  roots: readonly string[];
  onRoot: (root: string) => void;
  timeframe: MarketTimeframe;
  onTimeframe: (timeframe: MarketTimeframe) => void;
  indicators: { controller: IndicatorController; count: number; custom: WorkspaceIndicatorControls; templates: WorkspaceIndicatorTemplateControls } | null;
  history: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean; undoLabel?: string | null; redoLabel?: string | null };
  layout: { id: ChartWorkspaceLayoutId; sync: ChartWorkspaceSyncSettings; maximized: boolean; onLayout: (id: ChartWorkspaceLayoutId) => void; onSync: (key: keyof ChartWorkspaceSyncSettings, on: boolean) => void; onMaximize: () => void };
  workspace: { onSave: () => void; onLoad: () => void; onExport: () => void; onImport: () => void; onReset: () => void; onRecover: () => void; onAdoptStyle?: () => void; onOldLook: () => void; newMentor?: { on: boolean; onChange: (on: boolean) => void } };
  lens: boolean;
  onLens: () => void;
  onLatest: () => void;
  onSnapshot: () => void;
  onSettings: () => void;
  mentor?: { open: boolean; toggle: () => void };
  /** Přepínač motivu a případné připnuté kresby Astry. */
  end?: ReactNode;
  /** Hlášky grafu (Go To, chyba načtení dat…); ukážou se na chvíli pod lištou. */
  status: string;
}

function StatusNote({ status }: { status: string }) {
  const first = useRef(status);
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (status === first.current) return;
    first.current = '';
    setShown(status);
    const timer = window.setTimeout(() => setShown(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [status]);
  return <div role="status" className="rf-status">{shown && <span key={shown}>{shown}</span>}</div>;
}

export function ReplayTopBar(props: ReplayTopBarProps) {
  const { indicators, history, layout, workspace, mentor } = props;
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const templates = useIndicatorTemplates();
  const favorites = templates.filter(item => item.meta.favorite);
  const orderFlow = useOrderFlowToggles();
  const layers = indicators ? [
    { label: 'FVG zóny', detail: 'Fair Value Gaps', on: indicators.custom.showFvg, toggle: indicators.custom.onToggleFvg },
    { label: 'AlphaTrade levely', detail: 'PDH, PDL, PWH, PWL, VWAP', on: indicators.custom.showLevels, toggle: indicators.custom.onToggleLevels },
    { label: 'Market Structure', detail: 'CHoCH / BOS', on: indicators.custom.showStructure, toggle: indicators.custom.onToggleStructure },
    ...(indicators.custom.orderFlow ? [
      { label: 'Bubliny', detail: 'Velké obchody z archivu', on: orderFlow.bubbles, toggle: () => toggleOrderFlowIndicator('bubbles') },
      { label: 'Volume profil', detail: 'Seance a den z archivu', on: orderFlow.volumeProfile, toggle: () => toggleOrderFlowIndicator('volumeProfile') },
    ] : []),
  ] : [];

  // Co se nevejde, schová se po stupních (styl podle data-fold). Oblíbené timeframy zůstávají vždy.
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = row.current;
    if (!bar) return;
    const fit = () => {
      for (let level = 0; level <= 7; level++) {
        bar.dataset.fold = String(level);
        if (bar.scrollWidth <= bar.clientWidth + 1) break;
      }
    };
    const watch = new ResizeObserver(fit);
    watch.observe(bar);
    bar.querySelectorAll('.tf-bar, .rf-left, .rf-right').forEach(el => watch.observe(el));
    fit();
    return () => watch.disconnect();
  }, [favorites.length, indicators?.count]);

  const divider = <span aria-hidden="true" className="rf-line" />;
  return (
    <div ref={row} className="rf-row" onClickCapture={blurAfterClick}>
      <StatusNote status={props.status} />
      <button type="button" className="rf-drop rf-round" onClick={props.onClose} aria-label="Zpět na sessions" title="Zpět na sessions (Esc)"><ChevronLeft /></button>
      <div className="rf-left">
        <GlassMenu modal={false}>
          <GlassMenuTrigger aria-label="Instrument aktivního grafu" className="rf-drop rf-symbol">{props.root}<ChevronDown className="rf-caret" /></GlassMenuTrigger>
          <GlassMenuContent align="start" data-chart-overlay-menu="" className={`${MENU} min-w-60`}>
            <GlassMenuGroup>
              <GlassMenuLabel>Instrument</GlassMenuLabel>
              <GlassMenuRadioGroup value={props.root} onValueChange={value => props.onRoot(String(value))}>
                {props.roots.map(root => <GlassMenuRadioItem key={root} value={root}>{root} · {root === 'MNQ' ? 'Micro Nasdaq 100' : root === 'NQ' ? 'E-mini Nasdaq 100' : 'Futures'}</GlassMenuRadioItem>)}
              </GlassMenuRadioGroup>
            </GlassMenuGroup>
          </GlassMenuContent>
        </GlassMenu>
        {divider}
        <ReplayTimeframeBar value={props.timeframe} onChange={props.onTimeframe} />
        {divider}
        {indicators && <>
          <button type="button" className="rf-drop" aria-label="Indikátory" aria-haspopup="dialog" aria-expanded={indicatorsOpen} onClick={() => setIndicatorsOpen(true)}>
            <span className="fold-ind">Indikátory</span>{indicators.count > 0 && <span className="rf-count">{indicators.count}</span>}<SquareFunction />
          </button>
          <TemplateMenu templates={templates} layers={layers} controls={indicators.templates} />
          {favorites.map(item => (
            <button key={item.record.id} type="button" className="rf-drop rf-fav" title={`Šablona indikátorů: ${item.record.name}`} aria-label={`Načíst šablonu indikátorů ${item.record.name}`}
              onClick={() => indicators.templates.applyState(structuredClone(item.state))}>{indicatorSetTemplateBadge(item.record.name, item.meta.icon)}</button>
          ))}
          <IndicatorDialog open={indicatorsOpen} onOpenChange={setIndicatorsOpen} controller={indicators.controller} layers={layers} templates={templates}
            onTemplate={item => indicators.templates.applyState(structuredClone(item.state))} />
        </>}
      </div>
      <div className="rf-right">
        <div role="group" aria-label="Zpět a dopředu" className="rf-group fold-undo">
          <button type="button" disabled={!history.canUndo} onClick={history.undo} aria-label="Vrátit poslední změnu" title={history.undoLabel ? `Zpět: ${history.undoLabel} (⌘Z)` : 'Zpět (⌘Z)'}><Undo2 /></button>
          <button type="button" disabled={!history.canRedo} onClick={history.redo} aria-label="Opakovat poslední změnu" title={history.redoLabel ? `Dopředu: ${history.redoLabel} (⇧⌘Z)` : 'Dopředu (⇧⌘Z)'}><Redo2 /></button>
        </div>
        <GlassMenu modal={false}>
          <GlassMenuTrigger aria-label="Layout grafů" title="Layout grafů" className="rf-drop"><ChartLayoutGlyph cells={getChartWorkspaceLayout(layout.id).cells} size={15} /><ChevronDown className="rf-caret" /></GlassMenuTrigger>
          <GlassMenuContent align="end" data-chart-overlay-menu="" className={`${MENU} min-w-72`}>
            <GlassMenuGroup>
              <GlassMenuLabel>Layout</GlassMenuLabel>
              {CHART_WORKSPACE_LAYOUT_ROWS.map((templatesRow, index) => (
                <div key={index} className="flex items-start gap-1 px-2 py-0.5">
                  <span className="w-4 pt-2 text-[11px] font-bold opacity-45">{index + 1}</span>
                  <div className="grid flex-1 grid-cols-6 gap-0.5">
                    {templatesRow.map(template => (
                      <GlassMenuItem key={template.id} aria-label={`Layout ${template.id}, počet grafů ${template.panelCount}`} data-on={template.id === layout.id || undefined}
                        className="rf-layout !h-8 !min-h-0 !justify-center !px-0" onSelect={() => layout.onLayout(template.id)}><ChartLayoutGlyph cells={template.cells} size={19} /></GlassMenuItem>
                    ))}
                  </div>
                </div>
              ))}
            </GlassMenuGroup>
            <GlassMenuSeparator />
            <GlassMenuGroup>
              <GlassMenuLabel>Synchronizovat mezi grafy</GlassMenuLabel>
              {SYNC.map(([key, text]) => <GlassMenuCheckboxItem key={key} value={key} closeOnSelect={false} checked={layout.sync[key]} onCheckedChange={on => layout.onSync(key, !!on)}>{text}</GlassMenuCheckboxItem>)}
            </GlassMenuGroup>
            {getChartWorkspaceLayout(layout.id).panelCount > 1 && <>
              <GlassMenuSeparator />
              <GlassMenuItem onSelect={layout.onMaximize}>{layout.maximized ? <Minimize2 /> : <Maximize2 />}{layout.maximized ? 'Zpět na všechny grafy' : 'Zvětšit aktivní graf'}<GlassMenuShortcut>⌥↩</GlassMenuShortcut></GlassMenuItem>
            </>}
          </GlassMenuContent>
        </GlassMenu>
        <GlassMenu modal={false}>
          <GlassMenuTrigger aria-label="Menu workspace" title="Workspace: uložit, načíst, export a import" className="rf-drop"><Save /><ChevronDown className="rf-caret" /></GlassMenuTrigger>
          <GlassMenuContent align="end" data-chart-overlay-menu="" className={`${MENU} min-w-64`}>
            <GlassMenuGroup>
              <GlassMenuLabel>Workspace</GlassMenuLabel>
              <GlassMenuItem onSelect={workspace.onSave}><Save />Uložit rozložení…</GlassMenuItem>
              <GlassMenuItem onSelect={workspace.onLoad}><FolderOpen />Načíst uložené…</GlassMenuItem>
              <GlassMenuItem onSelect={workspace.onExport}><Download />Exportovat</GlassMenuItem>
              <GlassMenuItem onSelect={workspace.onImport}><Upload />Importovat</GlassMenuItem>
            </GlassMenuGroup>
            <GlassMenuSeparator />
            <GlassMenuItem onSelect={workspace.onRecover}><History />Předchozí workspace</GlassMenuItem>
            {workspace.onAdoptStyle && <GlassMenuItem onSelect={workspace.onAdoptStyle}><Paintbrush />Převzít styl z hlavní appky</GlassMenuItem>}
            <GlassMenuItem onSelect={workspace.onReset}><RotateCcw />Obnovit výchozí</GlassMenuItem>
            <GlassMenuSeparator />
            {workspace.newMentor && <GlassMenuCheckboxItem value="new-mentor" checked={workspace.newMentor.on} onCheckedChange={on => workspace.newMentor!.onChange(!!on)}>Nový mentor</GlassMenuCheckboxItem>}
            <GlassMenuItem onSelect={workspace.onOldLook}><Minimize2 />Zpět na původní vzhled</GlassMenuItem>
          </GlassMenuContent>
        </GlassMenu>
        <div role="group" aria-label="Nástroje grafu" className="rf-group">
          <button type="button" className="fold-lens" aria-pressed={props.lens} onClick={props.onLens} aria-label="Lupa" title="Lupa"><Search /><span className="rf-reveal" aria-hidden="true">Lupa</span></button>
          <button type="button" className="fold-lens" onClick={props.onLatest} aria-label="Na poslední svíčku" title="Na poslední svíčku"><MoveRight /><span className="rf-reveal" aria-hidden="true">Na konec</span></button>
          <button type="button" onClick={props.onSnapshot} aria-label="Snímek grafu" title="Uložit snímek grafu jako obrázek"><Camera /><span className="rf-reveal" aria-hidden="true">Snímek</span></button>
          <button type="button" onClick={props.onSettings} aria-label="Nastavení grafu" title="Nastavení aktivního grafu"><Settings2 /><span className="rf-reveal" aria-hidden="true">Nastavení</span></button>
          {mentor && <>{divider}<button type="button" className="rf-word" aria-pressed={mentor.open} onClick={mentor.toggle} title={mentor.open ? 'Skrýt Astru' : 'Otevřít Astru'}>Astra</button></>}
        </div>
        <GlassMenu modal={false}>
          <GlassMenuTrigger aria-label="Klávesové zkratky" title="Klávesové zkratky" className="rf-drop fold-keys"><Keyboard /></GlassMenuTrigger>
          <GlassMenuContent align="end" data-chart-overlay-menu="" className={`${MENU} w-80`}>
            <GlassMenuGroup>
              <GlassMenuLabel>Zkratky</GlassMenuLabel>
              <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1.5 px-3.5 pb-2 text-[13px]">
                {SHORTCUTS.map(([keys, text]) => <div key={keys} className="contents"><dt><kbd className="rf-kbd">{keys}</kbd></dt><dd className="opacity-80">{text}</dd></div>)}
              </dl>
            </GlassMenuGroup>
          </GlassMenuContent>
        </GlassMenu>
        <div className="rf-end">{props.end}</div>
        <button type="button" className="rf-drop rf-leave" onClick={props.onClose} aria-label="Ukončit replay" title="Uložit session a zavřít replay"><span className="fold-end">Ukončit</span><Flag /></button>
      </div>
    </div>
  );
}
