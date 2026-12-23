// Prvky skleněného vzhledu pro zbytek appky. Samotný kód je v ./kit a stahuje se až se zapnutým
// sklem; tady jsou jen „živé“ exporty, které naplní installKit. Smí se kreslit výhradně tam, kde
// useGlassMode / useGlassActive vrací true: ty jsou true až po stažení balíku.
import type * as Kit from './kit';

export let GlassLayer: typeof Kit.GlassLayer;
export let GlassCounter: typeof Kit.GlassCounter;
export let CURSOR: typeof Kit.CURSOR;
export let GlassDock: typeof Kit.GlassDock;
export let GlassPalette: typeof Kit.GlassPalette;
export let GlassFilters: typeof Kit.GlassFilters;
export let DockSettings: typeof Kit.DockSettings;
export let GlassPopoverRoot: typeof Kit.GlassPopoverRoot;
export let GlassPopoverContent: typeof Kit.GlassPopoverContent;
export let GlassPopoverTrigger: typeof Kit.GlassPopoverTrigger;
export let GlassPopupAnchor: typeof Kit.GlassPopupAnchor;
export let GlassPopupSurface: typeof Kit.GlassPopupSurface;
export let GlassPopupContext: typeof Kit.GlassPopupContext;
export let OVER_EDGE: typeof Kit.OVER_EDGE;
export let useGlassPopup: typeof Kit.useGlassPopup;
export let GlassButtonGroup: typeof Kit.GlassButtonGroup;
export let GlassButtonGroupItem: typeof Kit.GlassButtonGroupItem;
export let GlassButtonGroupSeparator: typeof Kit.GlassButtonGroupSeparator;
export let GlassDropdownMenu: typeof Kit.GlassDropdownMenu;
export let GlassDropdownMenuTrigger: typeof Kit.GlassDropdownMenuTrigger;
export let GlassDropdownMenuContent: typeof Kit.GlassDropdownMenuContent;
export let GlassDropdownMenuItem: typeof Kit.GlassDropdownMenuItem;
export let GlassButton: typeof Kit.GlassButton;
export let GlassTabs: typeof Kit.GlassTabs;
export let GlassDialog: typeof Kit.GlassDialog;
export let GlassDialogClose: typeof Kit.GlassDialogClose;
export let GlassDialogContent: typeof Kit.GlassDialogContent;
export let GlassDialogDescription: typeof Kit.GlassDialogDescription;
export let GlassDialogFooter: typeof Kit.GlassDialogFooter;
export let GlassDialogTitle: typeof Kit.GlassDialogTitle;
export let GlassMenu: typeof Kit.GlassMenu;
export let GlassMenuCheckboxItem: typeof Kit.GlassMenuCheckboxItem;
export let GlassMenuShortcut: typeof Kit.GlassMenuShortcut;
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
    GlassLayer,
    GlassCounter,
    CURSOR,
    GlassDock,
    GlassPalette,
    GlassFilters,
    DockSettings,
    GlassPopoverRoot,
    GlassPopoverContent,
    GlassPopoverTrigger,
    GlassPopupAnchor,
    GlassPopupSurface,
    GlassPopupContext,
    OVER_EDGE,
    useGlassPopup,
    GlassButtonGroup,
    GlassButtonGroupItem,
    GlassButtonGroupSeparator,
    GlassDropdownMenu,
    GlassDropdownMenuTrigger,
    GlassDropdownMenuContent,
    GlassDropdownMenuItem,
    GlassButton,
    GlassTabs,
    GlassDialog,
    GlassDialogClose,
    GlassDialogContent,
    GlassDialogDescription,
    GlassDialogFooter,
    GlassDialogTitle,
    GlassMenu,
    GlassMenuCheckboxItem,
    GlassMenuShortcut,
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
