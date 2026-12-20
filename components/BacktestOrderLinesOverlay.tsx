import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { subscribeChartPaint } from '../lib/chartPaintSync';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import { orderLineLabelParts, type BacktestChartOrderLine, type BacktestChartOrderLineKind } from '../services/backtestOrderLines';
import type { ChartOrderLineLabels } from '../services/chartSettings';
import { liveManageConfirmStep, type LiveManageConfirm } from '../hooks/useLiveManageRunner';
import { LIVE_ACTION_CHANGE_SWALLOW_MS, liveRepeatClick, type LiveClickState } from '../lib/liveClickGate';
import { nextOrderLineDragSource, publishOrderLineDrag, subscribeOrderLineDrag } from '../lib/orderLineDragShare';

interface Props {
  api: ChartViewApi;
  lines: BacktestChartOrderLine[];
  showPriceLabels?: boolean;
  /** Štítky SL/TP: body od vstupu + P&L, nebo jen P&L. */
  labelMode?: ChartOrderLineLabels;
  /**
   * Krátké štítky (telefon LIVE, Filip 26. 11. 2026): cena vstupu jde do cenové osy, ze štítku mizí cena,
   * body i poznámky „návrh“ / „čeká na vyplnění“. Návrh odliší čárkovaný obrys a dutá cenovka. Jen zobrazení.
   */
  compact?: boolean;
  isDark?: boolean;
  /** `startLine` = čára v okamžiku chycení (živé příkazy posílají „co jsem viděl“ ze začátku tahu). */
  onChange: (line: BacktestChartOrderLine, kind: BacktestChartOrderLineKind, price: number, startLine?: BacktestChartOrderLine) => void;
  onCancel: (line: BacktestChartOrderLine) => void;
  /** Tlačítka `line.actions` (např. BE u živé pozice). */
  onAction?: (line: BacktestChartOrderLine, actionId: string) => void;
  /** Klik spolkla právě změněná nabídka čáry živé pozice (dvojklik zůstává tichý). */
  onClickSwallowed?: () => void;
  onAddBracket?: (
    line: BacktestChartOrderLine,
    kind: Exclude<BacktestChartOrderLineKind, 'entry'>,
    price?: number,
    startLine?: BacktestChartOrderLine,
  ) => void;
  /**
   * Telefon: čára se nejdřív klepnutím vybere (jemné zvýraznění), táhnout jde až
   * vybranou — tah prstem přes graf ji tak omylem neposune. Tažení navíc drží
   * v ploše grafu (cena za okrajem by s prstem „ujela“).
   */
  selectToDrag?: boolean;
  /**
   * Telefon, živé obchodování: štítek se táhne hned prvním dotykem (výběr se nastaví zároveň). Náhodný posun
   * prstem přes graf ho nespustí — tah začíná jen na štítku a až po mrtvé zóně (`dragDeadZonePx`).
   */
  dragOnFirstTouch?: boolean;
  /**
   * Živý graf: po puštění čára zůstane na nové ceně (tlumeně), dokud zdroj nepotvrdí změnu, čára nezmizí,
   * nebo neuplyne tato doba — jinak by mezi puštěním a potvrzením brokera probliknula původní poloha.
   * Jen zobrazení; 0 = vypnuto (Backtest mění cenu hned).
   */
  holdMoveMs?: number;
  /**
   * Živá cena trhu (jen zobrazení): čáry s `marketBase` se podle ní posouvají přímo, bez čekání na překreslení
   * obrazovky. Nic z toho nejde do příkazu — ten bere cenu z návrhu a ze služby.
   */
  marketPrice?: () => number | null;
  subscribeMarket?: (listener: () => void) => () => void;
}

const sameCoordinates = (left: Record<string, number>, right: Record<string, number>) => {
  const leftKeys = Object.keys(left);
  return leftKeys.length === Object.keys(right).length && leftKeys.every(key => left[key] === right[key]);
};

/** Poznámky, které krátký štítek neukazuje (stav říká obrys štítku a cenovka v ose). */
const COMPACT_HIDDEN_NOTES = new Set(['návrh', 'čeká na vyplnění']);
export const isDraftLabel = (label: string) => orderLineLabelParts(label).note === 'návrh';

/**
 * Tenký štítek Aurora: mléčné sklo s vlastní výplní (Chrome nemusí kreslit
 * backdrop blur), obrys a typ v barvě čáry, čísla neutrální, P&L barevně.
 */
const OrderLineBadge: React.FC<{
  label: string;
  kind: BacktestChartOrderLineKind;
  color: string;
  isDark: boolean;
  labelMode: ChartOrderLineLabels;
  selected?: boolean;
  compact?: boolean;
  children?: React.ReactNode;
}> = ({ label, kind, color, isDark, labelMode, selected = false, compact = false, children }) => {
  const parts = orderLineLabelParts(label);
  const draft = compact && isDraftLabel(label);
  const note = compact && parts.note && COMPACT_HIDDEN_NOTES.has(parts.note) ? undefined : parts.note;
  const muted = isDark ? '#8391a7' : '#64748b';
  const showPoints = !compact && (kind === 'entry' || labelMode === 'points-pnl');
  return (
    <div
      className="flex h-[19px] items-center gap-[7px] whitespace-nowrap rounded-[4px] border pl-[7px] pr-[2px] text-[10.5px] font-medium backdrop-blur-md backdrop-saturate-150"
      style={{
        borderColor: selected || draft ? color : `${color}61`,
        borderStyle: draft ? 'dashed' : undefined,
        backgroundColor: isDark ? 'rgba(13, 18, 26, 0.86)' : 'rgba(255, 255, 255, 0.9)',
        boxShadow: `${selected ? `0 0 0 2px ${color}40, ` : ''}0 4px 12px -8px ${color}bf, inset 0 1px 0 rgba(255, 255, 255, ${isDark ? 0.06 : 0.5})`,
        color: isDark ? '#e2e8f0' : '#0f172a',
      }}
      data-order-line-badge
    >
      <span className="font-semibold tracking-[0.02em]" style={{ color }}>{parts.key}</span>
      {!compact && parts.price && <span className="font-mono" style={{ color: muted }}>{parts.price}</span>}
      {showPoints && parts.points && <span className="font-mono" style={{ color: muted }}>{parts.points}</span>}
      {parts.pnl && <span className="font-mono font-semibold" style={{ color }}>{parts.pnl}</span>}
      {note && <span style={{ color: muted }}>{note}</span>}
      {children ?? <span className="w-[3px]" />}
    </div>
  );
};

/**
 * Klíč dvoukrokového ×: nese i akci (oponentura 2. 11.): čekající vstup se mezi klepnutími
 * může vyplnit a × pak znamená zavřít pozici — potvrzení zrušení vstupu nesmí potvrdit zavření.
 */
export const cancelConfirmKey = (line: BacktestChartOrderLine) => `${line.id}:cancel:${line.cancelAction ?? line.ownerType}:${line.price}`;

/**
 * Čára klíče × normalizovaně: čára holé pozice `live-position:entry:bare:<id>` (C8) je TATÁŽ čára
 * jako `live-position:entry` spravovaného obchodu (po doplnění SL/TP se id čáry změní, cíl zůstává).
 * Klíč bez `:cancel:` (BE a jiná tlačítka čáry) = null (ochrana „téže čáry“ je jen pro ×).
 */
const confirmLineOf = (key: string): string | null => {
  const at = key.indexOf(':cancel:');
  if (at < 0) return null;
  const line = key.slice(0, at);
  const bare = line.indexOf(':bare:');
  return bare >= 0 ? line.slice(0, bare) : line;
};
const sameCancelLine = (left: string, right: string): boolean => {
  const line = confirmLineOf(left);
  return line != null && line === confirmLineOf(right);
};
/**
 * × dvou různých čar téže živé pozice (`live-position:…`: vstup, přikoupení, holá pozice). Všechna ×
 * jsou v jednom sloupci vpravo, takže po vyplnění přikoupení může pod kurzor dojet × pozice
 * (oponentura 4. 11., P3a) — neaktivní značka jedné spolkne i jednoklikové × druhé.
 */
const sameLiveCancelOwner = (left: string, right: string): boolean => {
  const a = confirmLineOf(left);
  const b = confirmLineOf(right);
  return a != null && b != null && a.startsWith('live-position:') && b.startsWith('live-position:');
};

/**
 * Rozběhnuté „Opravdu?“ čáry. `stale` = neaktivní značka (oponentura UI C7/C8 kolo 2): klíč, na
 * který uživatel klikl, čáry už nenabízejí (čekající vstup se vyplnil, holá pozice dostala SL/TP,
 * nabídka se zablokovala, čára zmizela). „Opravdu?“ se už neukazuje, ale do `until` značka spolkne
 * klik na tutéž čáru — potvrzení jedné akce tak nikdy nespustí jinou (ani po návratu nabídky).
 */
export interface OrderLineConfirm extends LiveManageConfirm { stale?: true }

/**
 * Krok dvoukrokového × / BE na čáře (C8, 4. 11. 2026: sjednoceno s `liveManageConfirmStep`).
 * Klik na tutéž čáru, dokud běží okno rozběhnutého potvrzení, nic neodešle, když:
 * - potvrzení je neaktivní (`stale`, viz `orderLineConfirmSync`) — klik je jen 1. krok nového dvoukroku,
 * - nebo má × téže čáry jinou akci (vstup se mezitím vyplnil → × teď zavírá pozici, na PC jedním
 *   klikem; holá pozice dostala SL/TP → × je teď jednoklikové zavření spravovaného obchodu).
 * Jinak druhý klik se stejným klíčem 350 ms až 4 s od PŘEDCHOZÍHO kliku; rychlejší klik kotvu
 * posune (trojklik ani bušení nic nepotvrdí). Spolknutý klik rozběhne AKTIVNÍ 1. krok s novým
 * klíčem i u jednoklikové akce (×, které se mezitím změnilo, ukáže „Opravdu?“), takže ani dvojklik
 * po přechodu čáry nic nepošle — další klik musí přijít ≥ 350 ms od předchozího. Akce bez
 * potvrzení (`needsConfirm` false) bez rozběhnutého kroku projde hned a rozběhnutý stav nemění.
 */
export function orderLineConfirmStep(
  current: OrderLineConfirm | null,
  key: string,
  needsConfirm: boolean | undefined,
  now: number,
): { next: OrderLineConfirm | null; fire: boolean } {
  const live = current && current.until > now ? current : null;
  const swallow = live != null && (sameCancelLine(live.key, key)
    ? live.stale === true || live.key !== key
    : live.stale === true && (live.key === key || sameLiveCancelOwner(live.key, key)));
  if (swallow) return { next: liveManageConfirmStep(null, key, now).next, fire: false };
  if (!needsConfirm && !(live && !live.stale && live.key === key)) return { next: current, fire: true };
  // Neaktivní značka jiné čáry se do nového dvoukroku nepočítá.
  const step = liveManageConfirmStep(live?.stale ? null : live, key, now);
  return { next: step.next, fire: step.fire };
}

/**
 * Klíče potvrzení, které čáry právě nabízejí (× `cancellable`, aktivní tlačítka `actions`).
 */
export function orderLineConfirmKeys(lines: readonly BacktestChartOrderLine[]): Set<string> {
  const keys = new Set<string>();
  for (const line of lines) {
    if (line.cancellable) keys.add(cancelConfirmKey(line));
    for (const action of line.actions ?? []) if (!action.disabled) keys.add(`${line.id}:${action.id}`);
  }
  return keys;
}

/**
 * Změna čar mezi kliky (efekt overlaye, INV-UI-01, INV-FRESH-03; jako holý Market a C7): klíč
 * rozběhnutého potvrzení, který čáry už nenabízejí (čára zmizela, změnila id / cenu / akci,
 * nabídka × holé pozice nebo tlačítko se zablokovaly), z potvrzení udělá NEAKTIVNÍ značku
 * (`stale`) do `until` — nikdy jen `null`: další klik přijde až po efektu, a s `null` by
 * jednoklikové × vyplněné / spravované pozice odešlo (oponentura UI C7/C8 kolo 2, P2). Značka
 * zůstane i když se nabídka vrátí (blokace zahodí potvrzení; po návratu nic nepotvrdí) i když
 * čára na chvíli zmizí (vyplnění může projít stavem bez čáry). Po `until` ji smaže časovač.
 */
export function orderLineConfirmSync(current: OrderLineConfirm | null, lines: readonly BacktestChartOrderLine[]): OrderLineConfirm | null {
  if (!current || current.stale) return current;
  return orderLineConfirmKeys(lines).has(current.key) ? current : { ...current, stale: true };
}

const LIVE_LINE_PREFIX = 'live-position:';

/**
 * Jedno kliknutí na čáře živé pozice (Filip 5. 11. 2026, bez „Opravdu?“; backtest si dvoukrok nechává
 * přes `confirmCancel` / `confirm`). Co čáry živé pozice nabízejí: id, akce × a BE, BEZ ceny, zablokování
 * a ✎ (✎ jen otevře list a mizí s každým odesílaným posunem). Změna podpisu = čekající vstup se vyplnil, holá pozice dostala SL/TP, přikoupení
 * zmizelo a pod kurzor dojelo jiné × (i přes stav bez čáry).
 */
export const liveLineSignature = (lines: readonly BacktestChartOrderLine[]): string => lines
  .filter(line => line.id.startsWith(LIVE_LINE_PREFIX))
  .map(line => `${line.id}:${line.cancelAction ?? line.ownerType}:${(line.actions ?? []).filter(action => action.id === 'break-even').map(action => action.id).join(',')}`)
  .sort()
  .join('|');

export interface LiveLineClickState { signature: string | null; changedAt: number; last: LiveClickState | null }
export const LIVE_LINE_CLICK_INITIAL: LiveLineClickState = { signature: null, changedAt: Number.NEGATIVE_INFINITY, last: null };

export function liveLineClickSync(state: LiveLineClickState, lines: readonly BacktestChartOrderLine[], now: number): LiveLineClickState {
  const signature = liveLineSignature(lines);
  if (signature === state.signature) return state;
  return { ...state, signature, changedAt: state.signature == null ? state.changedAt : now };
}

/**
 * Smí klik na tlačítko čáry projít? Čára mimo živou pozici vždy. Živá: do 1 s po změně nabídky se
 * klik spolkne, ať neodejde jiná akce než viděná, a dvojklik téhož tlačítka taky. Jeden příkaz
 * naráz hlídá sdílený zámek za čárou.
 */
export function liveLineClick(state: LiveLineClickState, line: Pick<BacktestChartOrderLine, 'id'>, key: string, now: number): { fire: boolean; next: LiveLineClickState; changed?: true } {
  if (!line.id.startsWith(LIVE_LINE_PREFIX)) return { fire: true, next: state };
  if (now - state.changedAt < LIVE_ACTION_CHANGE_SWALLOW_MS) return { fire: false, next: state, changed: true };
  const step = liveRepeatClick(state.last, key, now);
  return { fire: step.send, next: { ...state, last: step.next } };
}

const BacktestOrderLinesOverlay: React.FC<Props> = ({ api, lines, showPriceLabels = true, labelMode = 'points-pnl', compact = false, isDark = false, onChange, onCancel, onAction, onClickSwallowed, onAddBracket, selectToDrag = false, dragOnFirstTouch = false, holdMoveMs = 0, marketPrice, subscribeMarket }) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Klepnutí mimo vybraný štítek výběr zruší (jen telefonní režim).
  useEffect(() => {
    if (!selectToDrag || !selectedId) return undefined;
    const clear = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest?.(`[data-order-line-wrap="${selectedId}"]`)) setSelectedId(null);
    };
    window.addEventListener('pointerdown', clear, true);
    return () => window.removeEventListener('pointerdown', clear, true);
  }, [selectToDrag, selectedId]);
  useEffect(() => {
    // Výběr zmizí jen se zmizelou čárou. Čára, která je jen na chvíli netáhnutelná (posun právě odešel a čeká na
    // potvrzení), výběr drží — další posun pak jde hned, bez nového klepnutí (Filip 18. 11. 2026).
    if (selectedId && !lines.some(line => line.id === selectedId)) setSelectedId(null);
  }, [lines, selectedId]);
  // Čáry živé pozice: první klik odesílá, jen dvojklik a právě změněná nabídka se spolknou.
  const liveClickRef = useRef(LIVE_LINE_CLICK_INITIAL);
  useLayoutEffect(() => { liveClickRef.current = liveLineClickSync(liveClickRef.current, lines, Date.now()); }, [lines]);
  // Dvoukrokové potvrzení čar s `confirmCancel` / `confirm` (backtest): první klik „Opravdu?“, druhý do 4 s.
  // window.confirm prohlížeč v appce potichu blokuje (29. 10.).
  const [confirming, setConfirming] = useState<OrderLineConfirm | null>(null);
  // Ref kvůli dvěma klikům v jednom snímku (stav by ještě nebyl překreslený).
  const confirmingRef = useRef<OrderLineConfirm | null>(null);
  useEffect(() => {
    if (!confirming) return undefined;
    const timer = window.setTimeout(() => { confirmingRef.current = null; setConfirming(null); }, Math.max(0, confirming.until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [confirming]);
  // Čára s rozběhnutým potvrzením zmizela / změnila klíč / zablokovala se = „Opravdu?“ pryč i bez
  // kliku, ale jako neaktivní značka do `until` (klik na tutéž čáru nic neodešle; `orderLineConfirmSync`).
  useEffect(() => {
    const current = confirmingRef.current;
    const next = orderLineConfirmSync(current, lines);
    if (next !== current) { confirmingRef.current = next; setConfirming(next); }
  }, [lines]);
  const confirmed = (line: BacktestChartOrderLine, key: string, needsConfirm: boolean | undefined) => {
    const live = liveLineClick(liveClickRef.current, line, key, Date.now());
    liveClickRef.current = live.next;
    if (!live.fire) {
      if (live.changed) onClickSwallowed?.();
      return false;
    }
    const step = orderLineConfirmStep(confirmingRef.current, key, needsConfirm, Date.now());
    if (step.next !== confirmingRef.current) {
      confirmingRef.current = step.next;
      setConfirming(step.next);
    }
    return step.fire;
  };
  const asking = (key: string) => confirming?.key === key && !confirming.stale;
  const rootRef = useRef<HTMLDivElement>(null);
  const linesRef = useRef(lines);
  const lineElementsRef = useRef(new Map<string, HTMLDivElement>());
  const dragRef = useRef<{
    id: string;
    bracketKind?: Exclude<BacktestChartOrderLineKind, 'entry'>;
    moved?: boolean;
    lastPrice?: number;
    startY?: number;
    startLine?: BacktestChartOrderLine;
  } | null>(null);
  const suppressBracketClickRef = useRef<Exclude<BacktestChartOrderLineKind, 'entry'> | null>(null);
  const refreshRef = useRef<(() => void) | null>(null);
  const [coordinates, setCoordinates] = useState<Record<string, number>>({});
  const [priceScaleWidth, setPriceScaleWidth] = useState(64);
  const [bracketDragPreview, setBracketDragPreview] = useState<{
    anchorLineId: string;
    kind: Exclude<BacktestChartOrderLineKind, 'entry'>;
    top: number;
    /** Cena taženého nového SL/TP (u tažení existující čáry ji nese dragOverride). */
    price?: number;
  } | null>(null);
  // Tažení čáry žije jen v overlays — commit do enginu (a render celého
  // workspace) proběhne jednou při puštění. Změna stavu enginu na každý pixel
  // znamenala překreslení všech panelů na každý pohyb myši.
  const [liveDrag, setDragOverride] = useState<{ lineId: string; top: number; price: number } | null>(null);
  linesRef.current = lines;
  // Tah téže čáry v jiném grafu stránky (`orderLineDragShare`): jen zobrazení, tento graf nic neodesílá.
  const [dragSource] = useState(nextOrderLineDragSource);
  const [remoteDrag, setRemoteDrag] = useState<{ lineId: string; price: number } | null>(null);
  const remoteDragRef = useRef<{ lineId: string; price: number } | null>(null);
  // Puštěná čára čeká na potvrzení: drží novou cenu, dokud se cena čáry nezmění, čára nezmizí, nebo nevyprší lhůta.
  // Po potvrzení (cena čáry = puštěná cena) drží ještě do chvíle, než se přepočítá poloha — jinak by na jeden
  // snímek probliknula stará souřadnice.
  const heldRef = useRef<{ lineId: string; price: number } | null>(null);
  // Čára návrhu Market jde s živou cenou: zobrazená cena = cena čáry + (trh teď − trh při výpočtu čáry).
  const marketPriceRef = useRef(marketPrice);
  marketPriceRef.current = marketPrice;
  const positionNowRef = useRef<(() => void) | null>(null);
  const livePrice = (line: BacktestChartOrderLine): number => {
    if (line.marketBase === undefined) return line.price;
    const market = marketPriceRef.current?.();
    if (market == null || !Number.isFinite(market)) return line.price;
    const delta = market - line.marketBase;
    // Skok o desítky bodů není pohyb trhu mezi dvěma překresleními, ale jiný zdroj ceny — čára zůstane, kde je.
    return Math.abs(delta) > 50 ? line.price : line.price + delta;
  };
  const livePriceRef = useRef(livePrice);
  livePriceRef.current = livePrice;
  useEffect(() => subscribeMarket?.(() => {
    if (linesRef.current.some(line => line.marketBase !== undefined)) positionNowRef.current?.();
  }), [subscribeMarket]);
  const [heldMove, setHeldMove] = useState<{ lineId: string; price: number; from: number; until: number } | null>(null);
  const heldLine = heldMove ? lines.find(item => item.id === heldMove.lineId) : undefined;
  const heldConfirmed = heldMove !== null && heldLine !== undefined && heldLine.price === heldMove.price;
  const heldActive = heldMove !== null && !liveDrag && heldLine !== undefined && (heldLine.price === heldMove.from || heldConfirmed);
  const heldTop = heldActive ? api.controller.getSeries().priceToCoordinate(heldMove!.price) : null;
  const heldSettled = heldConfirmed && heldTop !== null && Math.abs((coordinates[heldMove!.lineId] ?? NaN) - heldTop) < 1;
  useEffect(() => {
    if (!heldMove) return undefined;
    if ((!heldActive && !liveDrag) || heldSettled) { setHeldMove(null); return undefined; }
    const timer = window.setTimeout(() => setHeldMove(null), Math.max(0, heldMove.until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [heldMove, heldActive, heldSettled, liveDrag]);
  const heldPending = heldActive && !heldConfirmed;
  // Přímý zápis polohy při posunu grafu nesmí držené čáře vrátit starou cenu.
  heldRef.current = heldActive ? { lineId: heldMove!.lineId, price: heldMove!.price } : null;
  const remoteTop = !liveDrag && remoteDrag ? api.controller.getSeries().priceToCoordinate(remoteDrag.price) : null;
  const remoteOverride = remoteDrag && remoteTop !== null && Number.isFinite(remoteTop)
    ? { lineId: remoteDrag.lineId, top: Math.round(remoteTop * 2) / 2, price: remoteDrag.price }
    : null;
  const dragOverride = liveDrag ?? remoteOverride ?? (heldActive && heldTop !== null && Number.isFinite(heldTop) ? { lineId: heldMove!.lineId, top: Math.round(heldTop * 2) / 2, price: heldMove!.price } : null);
  /**
   * Animace čip ↔ čára (jen zobrazení, nic nerozhoduje ani neposílá). Tah: čip se roztáhne do štítku a
   * čáry. Po puštění ghost drží místo, dokud nepřijde skutečná noha. Zrušení: noha se složí zpět do čipu.
   */
  const chipOriginRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const [landing, setLanding] = useState<{ anchorLineId: string; ownerId: string; kind: Exclude<BacktestChartOrderLineKind, 'entry'>; price: number; label: string; color: string; until: number } | null>(null);
  const [flights, setFlights] = useState<Array<{ key: string; anchorLineId: string; kind: Exclude<BacktestChartOrderLineKind, 'entry'>; label: string; color: string; price: number }>>([]);
  const flightSeq = useRef(0);
  const previousLinesRef = useRef(lines);
  useLayoutEffect(() => {
    const previous = previousLinesRef.current;
    previousLinesRef.current = lines;
    setLanding(current => (current && lines.some(item => item.ownerId === current.ownerId && item.kind === current.kind) ? null : current));
    const added = previous.flatMap(old => {
      if (old.kind === 'entry' || lines.some(item => item.id === old.id)) return [];
      const kind = old.kind as Exclude<BacktestChartOrderLineKind, 'entry'>;
      const anchor = lines.find(item => item.ownerId === old.ownerId && item.kind === 'entry' && item.addableBrackets?.includes(kind));
      if (!anchor) return [];
      flightSeq.current += 1;
      return [{ key: `flight-${flightSeq.current}`, anchorLineId: anchor.id, kind, label: old.label, color: old.color, price: old.price }];
    });
    if (added.length > 0) setFlights(current => [...current, ...added]);
  }, [lines]);
  useEffect(() => {
    if (!landing) return undefined;
    const timer = window.setTimeout(() => {
      // Noha nepřišla (odmítnuto, brána): složí se zpátky do čipu.
      flightSeq.current += 1;
      const key = `flight-${flightSeq.current}`;
      setFlights(current => [...current, { key, anchorLineId: landing.anchorLineId, kind: landing.kind, label: landing.label, color: landing.color, price: landing.price }]);
      setLanding(null);
    }, Math.max(0, landing.until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [landing]);
  const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const chipElement = (anchorLineId: string, kind: string) => rootRef.current?.querySelector<HTMLElement>(`[data-order-line-wrap="${CSS.escape(anchorLineId)}"] [data-order-chip="${kind}"]`) ?? null;

  useEffect(() => {
    let frame = 0;
    const chart = api.controller.getChart();
    const chartElement = chart.chartElement();
    const series = api.controller.getSeries();
    const update = () => {
      frame = 0;
      // Při změně intervalu se starý graf odpojí dřív, než React odhlásí tento snímek.
      if (!chartElement.isConnected) return;
      const next: Record<string, number> = {};
      linesRef.current.forEach(line => {
        const coordinate = series.priceToCoordinate(livePriceRef.current(line));
        if (coordinate !== null) next[line.id] = Math.round(coordinate * 2) / 2;
      });
      // React může odloženou aktualizaci stavu zpracovat až po zániku grafu
      // při přepnutí intervalu. Šířku proto čteme ve stejném snímku jako ceny.
      const nextWidth = Math.max(54, chart.priceScale('right').width());
      setCoordinates(current => sameCoordinates(current, next) ? current : next);
      setPriceScaleWidth(nextWidth);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    // Posun/zoom grafu překresluje canvas synchronně; kdyby čáry čekaly na
    // React render, viditelně by za position boxem zaostávaly. Proto se top
    // nastaví přímo na DOM hned v handleru a React stav jen dorovná stejné
    // hodnoty.
    const positionNow = () => {
      if (!chartElement.isConnected) return;
      linesRef.current.forEach(line => {
        if (dragRef.current && !dragRef.current.bracketKind && dragRef.current.id === line.id) return;
        const element = lineElementsRef.current.get(line.id);
        if (!element) return;
        const remote = remoteDragRef.current?.lineId === line.id ? remoteDragRef.current : null;
        const coordinate = series.priceToCoordinate(remote ? remote.price : heldRef.current?.lineId === line.id ? heldRef.current.price : livePriceRef.current(line));
        if (coordinate !== null) element.style.top = `${Math.round(coordinate * 2) / 2}px`;
      });
    };
    refreshRef.current = schedule;
    positionNowRef.current = positionNow;
    const rangeHandler = () => {
      positionNow();
      schedule();
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(rangeHandler);
    // Svislý posun, tah cenové osy a automatické měřítko rozsah času nemění — čáry se polohují v kreslení grafu.
    const stopPaintSync = subscribeChartPaint(api, rangeHandler);
    const observer = new ResizeObserver(schedule);
    if (rootRef.current?.parentElement) observer.observe(rootRef.current.parentElement);
    window.addEventListener('pointermove', schedule, true);
    window.addEventListener('wheel', schedule, true);
    update();
    return () => {
      refreshRef.current = null;
      positionNowRef.current = null;
      if (frame) window.cancelAnimationFrame(frame);
      observer.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(rangeHandler);
      stopPaintSync();
      window.removeEventListener('pointermove', schedule, true);
      window.removeEventListener('wheel', schedule, true);
    };
  }, [api]);

  useEffect(() => { refreshRef.current?.(); }, [lines]);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const dragging = dragRef.current;
      const root = rootRef.current;
      if (!dragging || !root) return;
      event.preventDefault();
      const line = linesRef.current.find(item => item.id === dragging.id);
      if (!line) return;
      if (!dragging.moved && dragging.startY !== undefined && Math.abs(event.clientY - dragging.startY) < (line.dragDeadZonePx ?? 0)) return;
      const rect = root.getBoundingClientRect();
      const rawY = event.clientY - rect.top;
      // Telefon: cena jen z viditelné plochy grafu (nad osou času).
      const y = selectToDrag ? Math.max(6, Math.min(rect.height - api.controller.getChart().timeScale().height() - 6, rawY)) : rawY;
      const raw = api.controller.getSeries().coordinateToPrice(y);
      if (raw === null || !Number.isFinite(raw)) return;
      const snapped = Math.round(raw / 0.25) * 0.25;
      const top = api.controller.getSeries().priceToCoordinate(snapped);
      dragging.moved = true;
      if (dragging.lastPrice !== snapped) {
        publishOrderLineDrag({ type: 'drag', source: dragSource, lineId: line.id, price: snapped, bracketKind: dragging.bracketKind });
      }
      dragging.lastPrice = snapped;
      const previewKind = dragging.bracketKind ?? (line.kind === 'entry' ? undefined : line.kind);
      if (previewKind && top !== null) {
        const anchor = linesRef.current.find(item =>
          item.ownerId === line.ownerId && item.ownerType === line.ownerType && item.kind === 'entry');
        if (anchor) setBracketDragPreview({ anchorLineId: anchor.id, kind: previewKind, top, price: dragging.bracketKind ? snapped : undefined });
      }
      if (!dragging.bracketKind && top !== null) {
        setDragOverride({ lineId: line.id, top: Math.round(top * 2) / 2, price: snapped });
      }
    };
    const finish = (commit: boolean) => {
      const dragging = dragRef.current;
      dragRef.current = null;
      setBracketDragPreview(null);
      setDragOverride(null);
      if (!dragging || !commit || !dragging.moved || dragging.lastPrice === undefined) {
        if (dragging?.moved) publishOrderLineDrag({ type: 'end', source: dragSource, lineId: dragging.id });
        return;
      }
      const line = linesRef.current.find(item => item.id === dragging.id);
      if (!line) {
        publishOrderLineDrag({ type: 'end', source: dragSource, lineId: dragging.id });
        return;
      }
      if (dragging.bracketKind) {
        suppressBracketClickRef.current = dragging.bracketKind;
        // Ghost drží místo do příchodu skutečné nohy; odmítnutá se složí zpět do čipu.
        const landing = {
          kind: dragging.bracketKind, price: dragging.lastPrice,
          label: line.bracketLabelAt?.(dragging.bracketKind, dragging.lastPrice) ?? `${dragging.bracketKind === 'stopLoss' ? 'SL' : 'TP'}  ${dragging.lastPrice.toFixed(2)}`,
          color: dragging.bracketKind === 'stopLoss' ? '#ef4444' : '#0f9f8f', until: Date.now() + 1_500,
        };
        setLanding({ anchorLineId: line.id, ownerId: line.ownerId, ...landing });
        publishOrderLineDrag({ type: 'end', source: dragSource, lineId: line.id, landing });
        onAddBracket?.(line, dragging.bracketKind, dragging.lastPrice, dragging.startLine);
      } else {
        const held = holdMoveMs > 0 && dragging.lastPrice !== line.price
          ? { price: dragging.lastPrice, from: line.price, until: Date.now() + holdMoveMs }
          : undefined;
        if (held) setHeldMove({ lineId: line.id, ...held });
        // Ostatní grafy pustí náhled a drží novou cenu stejně jako tento (bez blikání zpět na starou).
        publishOrderLineDrag({ type: 'end', source: dragSource, lineId: line.id, held });
        onChange(line, line.kind, dragging.lastPrice, dragging.startLine);
      }
    };
    const stop = () => finish(true);
    const cancel = () => finish(false);
    window.addEventListener('pointermove', move, { capture: true, passive: false });
    window.addEventListener('pointerup', stop, true);
    window.addEventListener('pointercancel', cancel, true);
    return () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', stop, true);
      window.removeEventListener('pointercancel', cancel, true);
    };
  }, [api, onAddBracket, onChange, selectToDrag, holdMoveMs, dragSource]);

  // Graf zmizel uprostřed tahu: ostatním grafům náhled uvolní.
  useEffect(() => () => {
    const dragging = dragRef.current;
    if (dragging?.moved) publishOrderLineDrag({ type: 'end', source: dragSource, lineId: dragging.id });
  }, [dragSource]);

  // Tah z jiného grafu: čára (a zóna k vstupu / ghost nového SL/TP) jde s ním živě. Nic neodesílá.
  useEffect(() => subscribeOrderLineDrag(event => {
    if (event.source === dragSource) return;
    const series = api.controller.getSeries();
    if (event.type === 'end') {
      const hadRemote = remoteDragRef.current !== null;
      remoteDragRef.current = null;
      setRemoteDrag(null);
      if (!dragRef.current) setBracketDragPreview(null);
      if (hadRemote && event.held && linesRef.current.some(item => item.id === event.lineId)) {
        setHeldMove({ lineId: event.lineId, ...event.held });
      }
      const anchor = event.landing ? linesRef.current.find(item => item.id === event.lineId) : undefined;
      if (event.landing && anchor) setLanding({ anchorLineId: anchor.id, ownerId: anchor.ownerId, ...event.landing });
      return;
    }
    if (dragRef.current) return;
    const line = linesRef.current.find(item => item.id === event.lineId);
    if (!line) return;
    const top = series.priceToCoordinate(event.price);
    if (event.bracketKind) {
      if (top !== null) setBracketDragPreview({ anchorLineId: line.id, kind: event.bracketKind, top, price: event.price });
      return;
    }
    remoteDragRef.current = { lineId: line.id, price: event.price };
    setRemoteDrag({ lineId: line.id, price: event.price });
    if (line.kind !== 'entry' && top !== null) {
      const anchor = linesRef.current.find(item =>
        item.ownerId === line.ownerId && item.ownerType === line.ownerType && item.kind === 'entry');
      if (anchor) setBracketDragPreview({ anchorLineId: anchor.id, kind: line.kind, top });
    }
  }), [api, dragSource]);

  const draggedEntry = dragOverride ? lines.find(item => item.id === dragOverride.lineId && item.kind === 'entry') : undefined;
  const entryDragLegs = draggedEntry
    ? lines.filter(item => item.ownerId === draggedEntry.ownerId && item.ownerType === draggedEntry.ownerType && item.kind !== 'entry'
      && item.labelForEntry !== undefined && Number.isFinite(coordinates[item.id]))
    : [];
  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0 z-[115] overflow-hidden" data-backtest-order-lines>
      {/* Tažení VSTUPU, jehož SL/TP stojí: podbarvené zóny vstup–SL a vstup–TP, jen po dobu tažení. */}
      {entryDragLegs.map(leg => (
        <div
          key={`entry-drag-zone:${leg.id}`}
          className="pointer-events-none absolute left-0"
          data-order-entry-drag-zone={leg.kind}
          style={{
            right: priceScaleWidth,
            top: Math.min(coordinates[leg.id], dragOverride!.top),
            height: Math.abs(coordinates[leg.id] - dragOverride!.top),
            backgroundColor: leg.kind === 'takeProfit' ? 'rgba(16, 185, 129, 0.10)' : 'rgba(244, 63, 94, 0.10)',
          }}
        />
      ))}
      {bracketDragPreview && Number.isFinite(coordinates[bracketDragPreview.anchorLineId]) && (
        <div
          className="pointer-events-none absolute left-0"
          data-backtest-bracket-drag-preview
          style={{
            right: priceScaleWidth,
            top: Math.min(coordinates[bracketDragPreview.anchorLineId], bracketDragPreview.top),
            height: Math.abs(coordinates[bracketDragPreview.anchorLineId] - bracketDragPreview.top),
            backgroundColor: bracketDragPreview.kind === 'takeProfit'
              ? 'rgba(16, 185, 129, 0.10)'
              : 'rgba(244, 63, 94, 0.10)',
          }}
        />
      )}
      {bracketDragPreview?.price !== undefined && (() => {
        // Nový SL/TP tažený z tlačítka: čára i popisek s P&L jedou s myší.
        const anchor = lines.find(item => item.id === bracketDragPreview.anchorLineId);
        const color = bracketDragPreview.kind === 'stopLoss' ? '#ef4444' : '#0f9f8f';
        const label = anchor?.bracketLabelAt?.(bracketDragPreview.kind, bracketDragPreview.price)
          ?? `${bracketDragPreview.kind === 'stopLoss' ? 'SL' : 'TP'}  ${bracketDragPreview.price.toFixed(2)}`;
        return (
          <div className="pointer-events-none absolute left-0 h-0" style={{ right: priceScaleWidth, top: bracketDragPreview.top }} data-backtest-bracket-ghost>
            <div
              className="absolute inset-x-0 top-0 border-t border-dashed" style={{ borderColor: color }}
              ref={element => {
                const from = chipOriginRef.current;
                if (!element || !from || reduceMotion()) return;
                const box = element.getBoundingClientRect();
                element.animate([{ transformOrigin: `${from.left + from.width / 2 - box.left}px 0`, transform: 'scaleX(0)' }, { transformOrigin: `${from.left + from.width / 2 - box.left}px 0`, transform: 'scaleX(1)' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.25,1)' });
              }}
            />
            <div className="absolute right-1 top-0 -translate-y-1/2">
              <div ref={element => {
                const from = chipOriginRef.current;
                if (!element || !from) return;
                chipOriginRef.current = null;
                if (reduceMotion()) return;
                const box = element.getBoundingClientRect();
                element.animate([
                  { transformOrigin: 'left top', transform: `translate(${from.left - box.left}px, ${from.top - box.top}px) scale(${from.width / box.width}, ${from.height / box.height})`, opacity: 0.75 },
                  { transformOrigin: 'left top', transform: 'translate(0, 0) scale(1, 1)', opacity: 1 },
                ], { duration: 260, easing: 'cubic-bezier(.2,.9,.25,1.15)' });
              }}>
                <OrderLineBadge label={label} kind={bracketDragPreview.kind} color={color} isDark={isDark} labelMode={labelMode} compact={compact} />
              </div>
            </div>
            {showPriceLabels && (
              <div className="absolute top-0 flex h-[20px] -translate-y-1/2 items-center justify-center px-1 text-[9px] font-black text-white" style={{ left: '100%', width: priceScaleWidth, backgroundColor: color }}>
                {bracketDragPreview.price.toFixed(2)}
              </div>
            )}
          </div>
        );
      })()}
      {landing && !bracketDragPreview && (() => {
        const landingTop = api.controller.getSeries().priceToCoordinate(landing.price);
        if (landingTop === null) return null;
        return (
          <div className="pointer-events-none absolute left-0 h-0" style={{ right: priceScaleWidth, top: landingTop }} data-order-leg-landing>
            <div className="absolute inset-x-0 top-0 border-t border-dashed" style={{ borderColor: landing.color }} />
            <div className="absolute right-1 top-0 -translate-y-1/2">
              <OrderLineBadge label={landing.label} kind={landing.kind} color={landing.color} isDark={isDark} labelMode={labelMode} compact={compact} />
            </div>
          </div>
        );
      })()}
      {flights.map(flight => {
        const flightTop = api.controller.getSeries().priceToCoordinate(flight.price);
        const done = () => {
          setFlights(current => current.filter(item => item.key !== flight.key));
          window.requestAnimationFrame(() => chipElement(flight.anchorLineId, flight.kind)?.animate?.([{ transform: 'scale(.6)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 200, easing: 'ease-out' }));
        };
        return (
          <div key={flight.key} className="pointer-events-none absolute left-0 h-0" style={{ right: priceScaleWidth, top: flightTop ?? 0 }} data-order-leg-flight>
            <div
              className="absolute inset-x-0 top-0 border-t border-dashed" style={{ borderColor: flight.color }}
              ref={element => {
                if (!element || element.dataset.flown) return;
                element.dataset.flown = '1';
                const chip = chipElement(flight.anchorLineId, flight.kind)?.getBoundingClientRect();
                const box = element.getBoundingClientRect();
                const origin = `${(chip ? chip.left + chip.width / 2 : box.right) - box.left}px 0`;
                element.animate([{ transformOrigin: origin, transform: 'scaleX(1)', opacity: 1 }, { transformOrigin: origin, transform: 'scaleX(0)', opacity: 0.4 }], { duration: reduceMotion() ? 1 : 260, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
              }}
            />
            <div className="absolute right-1 top-0 -translate-y-1/2">
              <div ref={element => {
                if (!element || element.dataset.flown) return;
                element.dataset.flown = '1';
                const chip = chipElement(flight.anchorLineId, flight.kind)?.getBoundingClientRect();
                const box = element.getBoundingClientRect();
                const end = chip
                  ? `translate(${chip.left - box.left}px, ${chip.top - box.top}px) scale(${chip.width / box.width}, ${chip.height / box.height})`
                  : 'scale(.6)';
                const animation = element.animate([
                  { transformOrigin: 'left top', transform: 'translate(0, 0) scale(1, 1)', opacity: 1 },
                  { transformOrigin: 'left top', transform: end, opacity: 0.8 },
                ], { duration: reduceMotion() ? 1 : 260, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
                animation.onfinish = done;
                animation.oncancel = done;
                // Skrytá stránka animaci nedohraje: čip nesmí zůstat schovaný.
                window.setTimeout(done, 450);
              }}>
                <OrderLineBadge label={flight.label} kind={flight.kind} color={flight.color} isDark={isDark} labelMode={labelMode} compact={compact} />
              </div>
            </div>
          </div>
        );
      })}
      {lines.map(line => {
        const dragged = dragOverride?.lineId === line.id;
        // Čára návrhu Market: poloha přímo z živé ceny, jinak by ji každé překreslení vrátilo o krok zpět.
        const marketTop = !dragged && line.marketBase !== undefined ? api.controller.getSeries().priceToCoordinate(livePrice(line)) : null;
        const top = dragged ? dragOverride.top : marketTop !== null && Number.isFinite(marketTop) ? Math.round(marketTop * 2) / 2 : coordinates[line.id];
        const shownPrice = dragged ? dragOverride.price : line.price;
        if (!Number.isFinite(top)) return null;
        return (
          <div
            key={line.id}
            ref={element => {
              if (element) lineElementsRef.current.set(line.id, element);
              else lineElementsRef.current.delete(line.id);
            }}
            className="absolute left-0 h-0"
            style={{ right: priceScaleWidth, top, ...(dragged && heldPending ? { opacity: 0.6 } : {}) }}
            {...(dragged && heldPending ? { 'data-order-line-held': '' } : {})}
          >
            <div className="absolute inset-x-0 top-0 border-t border-dashed opacity-90" style={{ borderColor: line.color }} />
            <div
              role={line.draggable ? 'button' : undefined}
              aria-label={line.draggable ? `Posunout ${line.label} ${line.price.toFixed(2)}` : undefined}
              tabIndex={line.draggable ? 0 : undefined}
              className={`pointer-events-auto absolute right-1 top-0 flex h-[19px] -translate-y-1/2 items-center gap-[4px] ${line.draggable ? 'cursor-ns-resize' : 'cursor-default'}`}
              data-order-line-wrap={line.id}
              onPointerDown={event => {
                if (!line.draggable || (event.target as HTMLElement).closest('[data-order-line-control]')) return;
                event.preventDefault();
                event.stopPropagation();
                if (selectToDrag && selectedId !== line.id) { setSelectedId(line.id); if (!dragOnFirstTouch) return; }
                dragRef.current = { id: line.id, startY: event.clientY, startLine: line };
                if (line.kind !== 'entry') {
                  const anchor = linesRef.current.find(item =>
                    item.ownerId === line.ownerId && item.ownerType === line.ownerType && item.kind === 'entry');
                  if (anchor) setBracketDragPreview({ anchorLineId: anchor.id, kind: line.kind, top });
                }
              }}
            >
              {line.addableBrackets?.map(kind => (
                <button
                  key={kind}
                  type="button"
                  data-order-line-control
                  data-order-chip={kind}
                  className={`flex h-full cursor-ns-resize items-center justify-center whitespace-nowrap rounded-[4px] border border-dashed px-[6px] text-[9.5px] font-semibold ${isDark ? 'hover:bg-white/10' : 'hover:bg-slate-900/5'}`}
                  style={{
                    color: kind === 'stopLoss' ? '#ef4444' : '#0f9f8f',
                    borderColor: kind === 'stopLoss' ? '#ef4444' : '#0f9f8f',
                    backgroundColor: isDark ? 'rgba(13, 18, 26, 0.86)' : 'rgba(255, 255, 255, 0.9)',
                    // Čip se při tahu „stal“ čárou; při návratu se zase objeví až po doletu.
                    visibility: (bracketDragPreview?.price !== undefined && bracketDragPreview.kind === kind && bracketDragPreview.anchorLineId === line.id)
                      || (landing?.kind === kind && landing.anchorLineId === line.id)
                      || flights.some(flight => flight.kind === kind && flight.anchorLineId === line.id) ? 'hidden' : undefined,
                  }}
                  onPointerDown={event => {
                    event.preventDefault();
                    event.stopPropagation();
                    const chipBox = event.currentTarget.getBoundingClientRect();
                    chipOriginRef.current = { left: chipBox.left, top: chipBox.top, width: chipBox.width, height: chipBox.height };
                    suppressBracketClickRef.current = null;
                    dragRef.current = { id: line.id, bracketKind: kind, moved: false, startLine: line };
                    setBracketDragPreview({ anchorLineId: line.id, kind, top });
                  }}
                  onClick={event => {
                    event.stopPropagation();
                    if (suppressBracketClickRef.current === kind) {
                      suppressBracketClickRef.current = null;
                      return;
                    }
                    onAddBracket?.(line, kind);
                  }}
                  aria-label={kind === 'stopLoss' ? 'Nastavit nebo posunout stop loss' : 'Nastavit nebo posunout take profit'}
                  title={kind === 'stopLoss' ? 'Táhni pro nastavení SL' : 'Táhni pro nastavení TP'}
                >{kind === 'stopLoss' ? '+ SL' : '+ TP'}</button>
              ))}
              <OrderLineBadge
                label={dragged && line.labelAt ? line.labelAt(shownPrice)
                  : line.labelForEntry && entryDragLegs.includes(line) ? line.labelForEntry(dragOverride!.price) : line.label}
                kind={line.kind}
                color={line.color}
                isDark={isDark}
                labelMode={labelMode}
                compact={compact}
                selected={selectToDrag && selectedId === line.id}
              >
                {line.actions?.map(action => (
                  <button
                    key={action.id}
                    type="button"
                    data-order-line-control
                    disabled={action.disabled}
                    title={action.title}
                    className={`flex h-[15px] items-center justify-center rounded-[3px] border px-[5px] text-[9.5px] font-bold leading-none disabled:cursor-not-allowed disabled:opacity-40 ${isDark ? 'border-white/15 text-slate-200 hover:bg-white/10' : 'border-slate-300 text-slate-700 hover:bg-slate-900/[0.06]'}`}
                    onPointerDown={event => event.stopPropagation()}
                    onClick={event => {
                      event.stopPropagation();
                      event.currentTarget.blur();
                      if (action.disabled || !confirmed(line, `${line.id}:${action.id}`, action.confirm)) return;
                      onAction?.(line, action.id);
                    }}
                    aria-label={action.title ?? action.label}
                  >{asking(`${line.id}:${action.id}`) ? 'Opravdu?' : action.label}</button>
                ))}
                {line.cancellable && (
                  <button
                    type="button"
                    data-order-line-control
                    className={`flex h-[15px] min-w-[15px] items-center justify-center rounded-[3px] text-[11px] leading-none ${asking(cancelConfirmKey(line)) ? 'px-[5px] text-[9.5px] font-bold text-rose-400' : ''} ${isDark ? 'text-slate-400 hover:bg-white/10' : 'text-slate-500 hover:bg-slate-900/[0.06]'}`}
                    onPointerDown={event => event.stopPropagation()}
                    onClick={event => {
                      event.stopPropagation();
                      event.currentTarget.blur();
                      if (!confirmed(line, cancelConfirmKey(line), line.confirmCancel)) return;
                      onCancel(line);
                    }}
                    aria-label={line.cancelAction === 'close-position'
                      ? 'Zavřít pozici'
                      : line.cancelAction === 'remove-bracket'
                        ? `Odstranit ${line.kind === 'stopLoss' ? 'stop loss' : 'take profit'}`
                        : 'Zrušit čekající příkaz'}
                  >{asking(cancelConfirmKey(line))
                    ? (line.cancelAction === 'close-position' ? 'Zavřít?' : line.cancelAction === 'remove-bracket' ? 'Odstranit?' : 'Zrušit?')
                    : '×'}</button>
                )}
              </OrderLineBadge>
            </div>
            {showPriceLabels && (line.kind !== 'entry' || compact) && (
              <div
                className="absolute top-0 box-border flex h-[20px] -translate-y-1/2 items-center justify-center px-1 text-[9px] font-black text-white"
                style={compact && isDraftLabel(line.label)
                  ? { left: '100%', width: priceScaleWidth, border: `1px dashed ${line.color}`, color: line.color, backgroundColor: isDark ? 'rgb(13, 18, 26)' : '#ffffff' }
                  : { left: '100%', width: priceScaleWidth, backgroundColor: line.color }}
                data-backtest-order-price-label={compact && isDraftLabel(line.label) ? 'draft' : ''}
              >
                {shownPrice.toFixed(2)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default BacktestOrderLinesOverlay;
