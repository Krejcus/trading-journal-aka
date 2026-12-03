/**
 * Diagnostika účtů z Rithmicu (3. 12. 2026) — JEN LOG, nic z ní nerozhoduje.
 *
 * Proč: Lucid ukazuje P&L po poplatcích (−1220 proti −1184 z `closed_position_pnl`) a účet, který Lucid ukončil,
 * hlásí RMS dál jako „active“. Rithmic posílá víc polí, než služba čte (poplatky, hranice auto-likvidace, stav účtu
 * ve zprávě 358). Tady se jen zapíšou, jak přišla, aby šlo rozhodnout, z čeho brát skutečný P&L a jak poznat
 * ukončený účet. Bez dotazů navíc: jen to, co služba stejně dostává nebo čte.
 */
import * as protobufNs from 'protobufjs/light';
import { RITHMIC_PROTO_JSON } from './proto/rithmicProtoJson';

type ProtobufModule = typeof import('protobufjs/light');
const protobuf: ProtobufModule =
  (protobufNs as unknown as { default?: ProtobufModule }).default ?? (protobufNs as ProtobufModule);

/** Číslo pole → název. Čísla polí jsou v R | Protocol společná všem zprávám (např. 154008 = account_id). */
let fieldNames: Map<number, string> | null = null;
function fieldNameById(): Map<number, string> {
  if (fieldNames) return fieldNames;
  const out = new Map<number, string>();
  const nested = (RITHMIC_PROTO_JSON as { nested?: { rti?: { nested?: Record<string, { fields?: Record<string, { id: number }> }> } } }).nested?.rti?.nested ?? {};
  for (const message of Object.values(nested)) {
    for (const [name, field] of Object.entries(message.fields ?? {})) {
      if (typeof field?.id === 'number' && !out.has(field.id)) out.set(field.id, name);
    }
  }
  fieldNames = out;
  return out;
}

/**
 * Všechna pole zprávy přímo z protobufu, i ta, která naše schéma nezná (šablona 358 má zapsanou jen totožnost).
 * Varint = číslo, délkově vymezené = text (UTF-8), ostatní typy se přeskočí. Neznámé číslo pole = `f<číslo>`.
 */
export function rithmicWireFields(body: Uint8Array): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  try {
    const names = fieldNameById();
    const reader = protobuf.Reader.create(body);
    while (reader.pos < reader.len) {
      const tag = reader.uint32();
      const id = tag >>> 3;
      const wireType = tag & 7;
      const name = names.get(id) ?? `f${id}`;
      let value: unknown;
      if (wireType === 0) value = Number(reader.int64().toString());
      else if (wireType === 2) value = reader.string();
      else if (wireType === 1) value = reader.double();
      else if (wireType === 5) value = reader.float();
      else { reader.skipType(wireType); continue; }
      const previous = out[name];
      out[name] = previous === undefined ? value : Array.isArray(previous) ? [...previous, value] : [previous, value];
    }
  } catch {
    out.chyba = 'zprávu nejde rozebrat';
  }
  return out;
}

/** Pole, která se mění s cenou (otevřená pozice) — do klíče změny nepatří, jinak by log psal s každým tickem. */
const PRICE_DRIVEN = new Set([
  'open_position_pnl', 'day_open_pnl', 'day_pnl', 'account_balance', 'margin_balance', 'excess_buy_margin', 'excess_sell_margin',
  'available_buying_power', 'used_buying_power', 'reserved_buying_power', 'mtm_account', 'cash_on_hand', 'percent_maximum_allowable_loss',
  'option_open_pnl', 'open_long_options_value', 'open_short_options_value', 'day_open_pnl_offset', 'ssboe', 'usecs', 'is_snapshot', 'template_id',
]);
/** Osobní údaje (jméno, adresa, e-mail, telefon) se nezapisují ani do místního logu. */
const PERSONAL = new Set([
  'first_name', 'last_name', 'email_address', 'address_street_1', 'address_street_2', 'address_city', 'address_state',
  'address_country', 'address_zip', 'phone_residence', 'phone_work', 'phone_mobile', 'user', 'user_id', 'source_user_id',
]);

const seen = new Map<string, string>();

function format(fields: Record<string, unknown>): string {
  return Object.entries(fields)
    .filter(([name, value]) => !PERSONAL.has(name) && name !== 'template_id' && value !== undefined && value !== null && value !== '')
    .map(([name, value]) => `${name}=${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
    .join(' ');
}

/**
 * Zapíše řádek `[rithmic-diag] <druh> <účet>: pole…`, jen když se od posledního zápisu téhož druhu a účtu změnilo
 * něco mimo pole hýbající se s cenou. Vrací, jestli zapsal (pro testy).
 */
export function logRithmicDiag(kind: string, account: string, fields: Record<string, unknown>, log: (line: string) => void = console.log): boolean {
  // Volá se z cesty událostí klienta (příkazy, P&L) — diagnostika nesmí nikdy vyhodit výjimku.
  try {
    const stable = Object.fromEntries(Object.entries(fields).filter(([name]) => !PRICE_DRIVEN.has(name) && !PERSONAL.has(name)));
    const key = `${kind}:${account}`;
    const signature = JSON.stringify(stable);
    if (seen.get(key) === signature) return false;
    seen.set(key, signature);
    log(`[rithmic-diag] ${kind} ${account || '—'}: ${format(fields)}`);
    return true;
  } catch {
    return false;
  }
}

/** Jen pro testy. */
export function resetRithmicDiag(): void {
  seen.clear();
}
