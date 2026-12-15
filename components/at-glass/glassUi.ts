// Prvky skleněného vzhledu pro zbytek appky. Samotný kód je v ./kit a stahuje se až se zapnutým
// sklem; tady jsou jen „živé“ exporty, které naplní installKit. Smí se kreslit výhradně tam, kde
// useGlassMode / useGlassActive vrací true: ty jsou true až po stažení balíku.
import type * as Kit from './kit';

export let GlassDock: typeof Kit.GlassDock;
export let GlassPalette: typeof Kit.GlassPalette;
export let GlassFilters: typeof Kit.GlassFilters;
export let DockSettings: typeof Kit.DockSettings;
export let GlassButton: typeof Kit.GlassButton;
export let GlassTabs: typeof Kit.GlassTabs;
export let GlassDialog: typeof Kit.GlassDialog;
export let GlassDialogClose: typeof Kit.GlassDialogClose;
export let GlassDialogContent: typeof Kit.GlassDialogContent;
export let GlassDialogDescription: typeof Kit.GlassDialogDescription;
export let GlassDialogFooter: typeof Kit.GlassDialogFooter;
export let GlassDialogTitle: typeof Kit.GlassDialogTitle;
export let GlassMenu: typeof Kit.GlassMenu;
export let GlassMenuContent: typeof Kit.GlassMenuContent;
export let GlassMenuGroup: typeof Kit.GlassMenuGroup;
export let GlassMenuItem: typeof Kit.GlassMenuItem;
export let GlassMenuLabel: typeof Kit.GlassMenuLabel;
export let GlassMenuRadioGroup: typeof Kit.GlassMenuRadioGroup;
export let GlassMenuRadioItem: typeof Kit.GlassMenuRadioItem;
export let GlassMenuSeparator: typeof Kit.GlassMenuSeparator;
export let GlassMenuTrigger: typeof Kit.GlassMenuTrigger;
export let GlassToaster: typeof Kit.GlassToaster;
export let toast: typeof Kit.toast;
export let Checkbox: typeof Kit.Checkbox;
export let RangeSlider: typeof Kit.RangeSlider;
export let Switch: typeof Kit.Switch;

export function installKit(kit: typeof Kit) {
  ({
    GlassDock,
    GlassPalette,
    GlassFilters,
    DockSettings,
    GlassButton,
    GlassTabs,
    GlassDialog,
    GlassDialogClose,
    GlassDialogContent,
    GlassDialogDescription,
    GlassDialogFooter,
    GlassDialogTitle,
    GlassMenu,
    GlassMenuContent,
    GlassMenuGroup,
    GlassMenuItem,
    GlassMenuLabel,
    GlassMenuRadioGroup,
    GlassMenuRadioItem,
    GlassMenuSeparator,
    GlassMenuTrigger,
    GlassToaster,
    toast,
    Checkbox,
    RangeSlider,
    Switch,
  } = kit);
}
