// Nastavení → Vzhled, jen se zapnutým skleněným vzhledem. Dva řádky stejné jako okolní: stránky
// v docku (seznam se otevře z tlačítka „Upravit“) a schovávání. Podle návodu Liquid Glass UI:
// krátký úkol, na který stránka počká = GlassDialog (na telefonu se vždy vejde celý), výběr položek
// = Checkbox, nastavení platné hned = Switch.
import { Reorder, useDragControls } from 'framer-motion';
import { GripVertical } from 'lucide-react';
import { GlassButton } from '../liquid-glass/glass-button';
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle, GlassDialogTrigger } from '../liquid-glass/glass-dialog';
import { Checkbox } from '../liquid-glass/controls/Checkbox';
import { Switch } from '../liquid-glass/controls/Switch';
import { DEFAULT_DOCK, DOCK_PAGES, PHONE_DOCK_LIMIT, moveInOrder, setDockPrefs, toggleDockPage, useDockPrefs } from './dockPrefs';

type Tone = 'dark' | 'light';
const nameOf = (id: string) => DOCK_PAGES.find(p => p.id === id)!.label;

/** Zaškrtávátko; klepnout jde do celé výšky řádku (44 px). */
function PageCheck({ id, tone, checked, locked = false }: { id: string; tone: Tone; checked: boolean; locked?: boolean }) {
  return (
    <div className="flex h-11 flex-1 cursor-pointer items-center" onClick={event => { if (event.target === event.currentTarget && !locked) toggleDockPage(id); }}>
      <Checkbox theme={tone} size="md" label={nameOf(id)} checked={checked} disabled={locked} onChange={() => toggleDockPage(id)} />
    </div>
  );
}

/** Stránka v docku: vpravo úchyt pro přetažení, klávesnicí šipky nahoru a dolů. */
function ShownRow({ id, tone, locked, onMove }: { id: string; tone: Tone; locked: boolean; onMove: (by: -1 | 1) => void }) {
  const controls = useDragControls();
  return (
    <Reorder.Item value={id} as="li" dragListener={false} dragControls={controls} className="flex items-center">
      <PageCheck id={id} tone={tone} checked locked={locked} />
      <button type="button" aria-label={`Přesunout ${nameOf(id)} (šipky nahoru a dolů)`} className="flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg opacity-50 hover:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
        onPointerDown={event => { event.preventDefault(); event.currentTarget.focus(); controls.start(event); }}
        onKeyDown={event => {
          const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
          if (by) { event.preventDefault(); onMove(by); }
        }}>
        <GripVertical size={18} />
      </button>
    </Reorder.Item>
  );
}

export default function DockSettings({ dark, row, label }: { dark: boolean; row: string; label: string }) {
  const prefs = useDockPrefs();
  const tone: Tone = dark ? 'dark' : 'light';
  const shown = prefs.order.filter(id => !prefs.hidden.includes(id));
  const hidden = prefs.order.filter(id => prefs.hidden.includes(id));
  const setShown = (next: string[]) => setDockPrefs({ order: [...next, ...hidden] });
  return (
    <>
      <div className={row}>
        <span className={label}>Stránky v docku</span>
        <span className="ml-auto flex items-center gap-3">
          <span className="text-xs font-semibold text-[var(--text-secondary)]">{shown.length} z {prefs.order.length}</span>
          <GlassDialog>
            <GlassDialogTrigger asChild><GlassButton size="sm">Upravit</GlassButton></GlassDialogTrigger>
            <GlassDialogContent>
              <GlassDialogTitle>Stránky v docku</GlassDialogTitle>
              <GlassDialogDescription>Na telefon se vejdou první {PHONE_DOCK_LIMIT}, ostatní jsou v menu „…“.</GlassDialogDescription>
              <div className="no-scrollbar -mx-2 min-h-0 overflow-x-hidden overflow-y-auto px-2">
                <Reorder.Group axis="y" as="ul" values={shown} onReorder={setShown}>
                  {shown.map(id => <ShownRow key={id} id={id} tone={tone} locked={shown.length === 1} onMove={by => setShown(moveInOrder(shown, id, by))} />)}
                </Reorder.Group>
                {hidden.length > 0 && (
                  <ul className="mt-1 border-t border-black/10 pt-1 dark:border-white/10">
                    {hidden.map(id => <li key={id} className="flex opacity-60"><PageCheck id={id} tone={tone} checked={false} /></li>)}
                  </ul>
                )}
              </div>
              <GlassDialogFooter>
                <GlassDialogClose onClick={() => setDockPrefs({ order: DEFAULT_DOCK.order, hidden: DEFAULT_DOCK.hidden })}>Výchozí</GlassDialogClose>
                <GlassDialogClose variant="solid">Hotovo</GlassDialogClose>
              </GlassDialogFooter>
            </GlassDialogContent>
          </GlassDialog>
        </span>
      </div>
      <div className={row}>
        <span className={label}>Schovávat dock</span>
        <span className="ml-auto"><Switch theme={tone} label={prefs.autoHide ? 'Zapnuto' : 'Vypnuto'} labelSide="left" checked={prefs.autoHide} onChange={autoHide => setDockPrefs({ autoHide })} /></span>
      </div>
    </>
  );
}
