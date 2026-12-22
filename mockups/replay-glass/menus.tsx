/** Nabídky nad rozložením: layouty se synchronizací, workspace, pravé tlačítko v grafu a okna k nim. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Copy, Download, FolderOpen, History, Maximize2, Minimize2, Paintbrush, RotateCcw, Save, Trash2, Upload } from 'lucide-react';
import { GlassButton } from '../../components/liquid-glass/glass-button';
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle } from '../../components/liquid-glass/glass-dialog';
import { GlassMenu, GlassMenuCheckboxItem, GlassMenuContent, GlassMenuGroup, GlassMenuItem, GlassMenuLabel, GlassMenuSeparator, GlassMenuShortcut, GlassMenuTrigger } from '../../components/liquid-glass/glass-menu';
import { toast } from '../../components/liquid-glass/glass-toast';
import { ChartLayoutGlyph } from '../../components/ChartLayoutPicker';
import { CHART_WORKSPACE_LAYOUT_ROWS, getChartWorkspaceLayout, type ChartWorkspaceLayoutId } from '../../services/chartWorkspaceLayouts';
import type { ChartWorkspaceSyncSettings } from '../../services/chartWorkspaceSync';
import { keep, load, readWorkspace, type Workspace } from './workspace';

const SYNC: [keyof ChartWorkspaceSyncSettings, string][] = [['symbol', 'Symbol'], ['interval', 'Interval'], ['crosshair', 'Kurzor'], ['time', 'Čas po kliknutí'], ['dateRange', 'Posun a přiblížení'], ['drawings', 'Kresby']];

export function LayoutMenu({ id, sync, maximized, onLayout, onSync, onMaximize }: {
  id: ChartWorkspaceLayoutId; sync: ChartWorkspaceSyncSettings; maximized: boolean;
  onLayout: (id: ChartWorkspaceLayoutId) => void; onSync: (key: keyof ChartWorkspaceSyncSettings, on: boolean) => void; onMaximize: () => void;
}) {
  return (
    <GlassMenu>
      <GlassMenuTrigger aria-label="Layout grafů" title="Layout grafů" className="!h-8 !px-2.5"><ChartLayoutGlyph cells={getChartWorkspaceLayout(id).cells} size={16} /><ChevronDown className="size-3 opacity-60" /></GlassMenuTrigger>
      <GlassMenuContent align="end" className="min-w-72">
        <GlassMenuGroup>
          <GlassMenuLabel>Layout</GlassMenuLabel>
          {CHART_WORKSPACE_LAYOUT_ROWS.map((row, n) => (
            <div key={n} className="flex items-start gap-1 px-2 py-0.5">
              <span className="w-4 pt-2 text-[11px] font-bold opacity-45">{n + 1}</span>
              <div className="grid flex-1 grid-cols-6 gap-0.5">
                {row.map(t => (
                  <GlassMenuItem key={t.id} closeOnSelect={false} aria-label={`Layout ${t.id}, počet grafů ${t.panelCount}`} data-on={t.id === id || undefined} className="layout-pick !h-8 !min-h-0 !justify-center !px-0" onSelect={() => onLayout(t.id)}>
                    <ChartLayoutGlyph cells={t.cells} size={19} />
                  </GlassMenuItem>
                ))}
              </div>
            </div>
          ))}
        </GlassMenuGroup>
        <GlassMenuSeparator />
        <GlassMenuGroup>
          <GlassMenuLabel>Synchronizovat mezi grafy</GlassMenuLabel>
          {SYNC.map(([key, label]) => <GlassMenuCheckboxItem key={key} value={key} checked={sync[key]} onCheckedChange={v => onSync(key, !!v)}>{label}</GlassMenuCheckboxItem>)}
        </GlassMenuGroup>
        {getChartWorkspaceLayout(id).panelCount > 1 && (<>
          <GlassMenuSeparator />
          <GlassMenuItem onSelect={onMaximize}>{maximized ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}{maximized ? 'Zpět na všechny grafy' : 'Zvětšit aktivní graf'}<GlassMenuShortcut>⌥↩</GlassMenuShortcut></GlassMenuItem>
        </>)}
      </GlassMenuContent>
    </GlassMenu>
  );
}

export type WorkspaceAction = 'save' | 'load' | 'export' | 'import';
export function WorkspaceMenu({ onOpen, onReset, onRecover, onAppLook }: { onOpen: (a: WorkspaceAction) => void; onReset: () => void; onRecover?: () => void; onAppLook: () => void }) {
  return (
    <GlassMenu>
      <GlassMenuTrigger aria-label="Workspace" title="Workspace: uložit, načíst, export a import" className="!h-8 !px-2.5"><Save className="size-4" /><ChevronDown className="size-3 opacity-60" /></GlassMenuTrigger>
      <GlassMenuContent align="end" className="min-w-64">
        <GlassMenuGroup>
          <GlassMenuLabel>Workspace</GlassMenuLabel>
          <GlassMenuItem onSelect={() => onOpen('save')}><Save className="size-4" />Uložit jako…</GlassMenuItem>
          <GlassMenuItem onSelect={() => onOpen('load')}><FolderOpen className="size-4" />Načíst…</GlassMenuItem>
          <GlassMenuItem onSelect={() => onOpen('export')}><Download className="size-4" />Export</GlassMenuItem>
          <GlassMenuItem onSelect={() => onOpen('import')}><Upload className="size-4" />Import</GlassMenuItem>
        </GlassMenuGroup>
        <GlassMenuSeparator />
        <GlassMenuItem disabled={!onRecover} onSelect={() => onRecover?.()}><History className="size-4" />Vrátit stav před načtením</GlassMenuItem>
        <GlassMenuItem onSelect={onAppLook}><Paintbrush className="size-4" />Převzít barvy grafu z appky</GlassMenuItem>
        <GlassMenuItem onSelect={onReset}><RotateCcw className="size-4" />Výchozí rozložení</GlassMenuItem>
      </GlassMenuContent>
    </GlassMenu>
  );
}

type Saved = { name: string; at: number; json: string };
const KEY = 'replay-preview:workspaces';
const field = 'ws-field w-full rounded-xl px-3 py-2 text-[14px] outline-none';

export function WorkspaceDialog({ action, onClose, current, onLoad }: { action: WorkspaceAction | null; onClose: () => void; current: () => string; onLoad: (w: Workspace, name: string) => void }) {
  const [list, setList] = useState<Saved[]>(() => load(KEY, []));
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  useEffect(() => { setText(action === 'export' ? current() : ''); setName(''); }, [action]); // eslint-disable-line react-hooks/exhaustive-deps
  const store = (next: Saved[]) => { setList(next); keep(KEY, next); };
  const save = () => {
    const n = name.trim();
    if (!n) return;
    store([{ name: n, at: Date.now(), json: current() }, ...list.filter(x => x.name !== n)]);
    toast.success(`Workspace „${n}“ uložen`); onClose();
  };
  const use = (json: string, label: string) => {
    const w = readWorkspace(json);
    if (!w) { toast.error('Tohle není export workspace'); return; }
    onLoad(w, label); onClose();
  };
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = 'workspace.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const title = { save: 'Uložit workspace', load: 'Načíst workspace', export: 'Export workspace', import: 'Import workspace' };
  return (
    <GlassDialog open={!!action} onOpenChange={o => { if (!o) onClose(); }}>
      <GlassDialogContent className="w-[min(94vw,440px)]">
        <GlassDialogTitle>{action ? title[action] : ''}</GlassDialogTitle>
        <GlassDialogDescription>Layout, timeframy, indikátory, vzhled grafů a kresby.</GlassDialogDescription>
        <div className="grid gap-2 px-6 pt-3">
          {action === 'save' && <form onSubmit={e => { e.preventDefault(); save(); }}><input autoFocus aria-label="Název workspace" className={field} value={name} maxLength={60} placeholder="Název, třeba Londýn" onChange={e => setName(e.target.value)} /></form>}
          {action === 'load' && (list.length === 0 ? <p className="text-[13px] opacity-70">Zatím nemáš nic uložené.</p> : (
            <ul className="grid max-h-[46vh] gap-1 overflow-y-auto">
              {list.map(s => (
                <li key={s.name} className="ws-row flex items-center rounded-xl">
                  <button type="button" className="min-w-0 flex-1 px-3 py-2 text-left" onClick={() => use(s.json, s.name)}>
                    <span className="block truncate text-[14px] font-semibold">{s.name}</span>
                    <span className="block text-[11px] opacity-60">{new Date(s.at).toLocaleString('cs-CZ', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                  </button>
                  <button type="button" aria-label={`Smazat ${s.name}`} className="grid size-9 place-items-center opacity-60 hover:opacity-100" onClick={() => store(list.filter(x => x !== s))}><Trash2 size={15} /></button>
                </li>
              ))}
            </ul>
          ))}
          {(action === 'export' || action === 'import') && <textarea aria-label="Obsah workspace" readOnly={action === 'export'} value={text} placeholder="Vlož sem exportovaný text nebo vyber soubor" onChange={e => setText(e.target.value)} onFocus={e => { if (action === 'export') e.target.select(); }} className={`${field} h-36 resize-none font-mono !text-[11px]`} />}
          {action === 'import' && <input type="file" accept="application/json,.json" aria-label="Soubor workspace" className="text-[12px]" onChange={e => { void e.target.files?.[0]?.text().then(setText); }} />}
        </div>
        <GlassDialogFooter>
          <GlassDialogClose>Zavřít</GlassDialogClose>
          {action === 'save' && <GlassButton disabled={!name.trim()} onClick={save}>Uložit</GlassButton>}
          {action === 'export' && <GlassButton icon={<Copy />} onClick={() => { void navigator.clipboard?.writeText(text).then(() => toast.success('Zkopírováno'), () => toast.warning('Kopírování nešlo, označ text ručně')); }}>Kopírovat</GlassButton>}
          {action === 'export' && <GlassButton icon={<Download />} onClick={download}>Stáhnout</GlassButton>}
          {action === 'import' && <GlassButton disabled={!text.trim()} onClick={() => use(text, 'import')}>Načíst</GlassButton>}
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

export type ContextItem = { label: ReactNode; icon: ReactNode; hint?: string; disabled?: string | boolean; tone?: 'buy' | 'sell'; run: () => void } | null;
/** Nabídka pod pravým tlačítkem: matné sklo jako lišty, `null` je oddělovač. */
export function ContextMenu({ at, items, light, onClose }: { at: { x: number; y: number }; items: ContextItem[]; light: boolean; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => {
    const r = box.current!.getBoundingClientRect();
    setPos({ left: Math.max(6, Math.min(at.x, innerWidth - r.width - 6)), top: Math.max(6, Math.min(at.y, innerHeight - r.height - 6)) });
    box.current!.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    addEventListener('pointerdown', down, true); addEventListener('wheel', onClose, { passive: true }); addEventListener('blur', onClose);
    return () => { removeEventListener('pointerdown', down, true); removeEventListener('wheel', onClose); removeEventListener('blur', onClose); };
  }, [onClose]);
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); onClose(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
    all[(all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return createPortal(
    <div ref={box} role="menu" aria-label="Nabídka grafu" className={`ctx-menu ${light ? 'is-light' : ''}`} style={pos} onKeyDown={key} onContextMenu={e => e.preventDefault()}>
      {items.map((it, i) => (it ? (
        <button key={i} type="button" role="menuitem" disabled={!!it.disabled} title={typeof it.disabled === 'string' ? it.disabled : undefined} onClick={() => { onClose(); it.run(); }}>
          <span className={`ctx-icon ${it.tone ?? ''}`}>{it.icon}</span><span className="flex-1">{it.label}</span>{it.hint && <kbd>{it.hint}</kbd>}
        </button>
      ) : <hr key={i} />))}
    </div>, document.body);
}
