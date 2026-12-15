/**
 * Spojení appky s místní službou Rithmicu (ws na 127.0.0.1) — bez Reactu, aby šlo zkoušet s falešným socketem.
 *
 * Pravidla, která drží:
 *  - příkaz bez odpovědi (výpadek spojení, vypršení lhůty) má výsledek „unknown" a NIKDY se neopakuje;
 *  - po výpadku se nic ze staré relace netváří jako živé (`onSessionReset`), zprávy starého socketu se zahazují;
 *  - spojení se obnovuje samo, příkazy ne;
 *  - mlčení služby delší než `beatTimeoutMs` se hlásí (`onSilent`) — cena je pak stará.
 */
import { PREVIEW_BLOCK_TEXT, PREVIEW_READ_ONLY, previewAllowsCommand } from './previewReadOnly';

export interface RithmicLinkReply { ok: boolean; sent?: boolean | 'unknown'; error?: string; result?: unknown; serverMs?: number }

export interface RithmicLinkSocket {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export interface RithmicLinkHandlers {
  beforeSend?(id: string, command: { op: string } & Record<string, unknown>): void;
  onCertain?(id: string): void;
  onLink(state: 'connecting' | 'open' | 'closed'): void;
  /** Zprávy služby kromě odpovědí na příkazy (hello, tick, beat, state). Jen z aktuálního socketu. */
  onMessage(message: Record<string, unknown>): void;
  /** Konec relace: výpadek i ukončení. Vše, co pochází ze staré relace, má příjemce zahodit. */
  onSessionReset(): void;
  onSilent(silent: boolean): void;
  /** Příkaz, jehož výsledek není znám (kromě `ack`). */
  onUncertain(item: { id: string; at: number; op: string; reason: string }): void;
  /** Služba zařízení odmítla (není spárované, bylo odvoláno). Spojení se pak samo NEobnovuje. */
  onAuthFailed?(reason: string): void;
}

export interface RithmicLinkOptions {
  url: string;
  /**
   * Spárované zařízení (telefon): klíč zařízení se pošle jako PRVNÍ zpráva po otevření spojení — ne v adrese.
   * Dokud služba neodpoví, že zařízení zná, spojení se nehlásí jako otevřené a nic se neposílá.
   */
  auth?: () => Promise<string | null> | string | null;
  handlers: RithmicLinkHandlers;
  socketFactory?: (url: string) => RithmicLinkSocket;
  now?: () => number;
  newId?: () => string;
  reconnectMs?: number;
  replyTimeoutMs?: number;
  beatTimeoutMs?: number;
  /**
   * Měření otevření appky se službě posílá jen z obchodního spojení. Pasivní čtenář (graf deníku) ho vypíná
   * (`false`), aby službě neposlal vůbec nic a nekazil výpis měření.
   */
  measure?: boolean;
}

const OPEN = 1;
// Longer than a command reply timeout. Resume from a full snapshot after a prolonged gap.
const RESYNC_GAP_MS = 30_000;
/**
 * Mrtvé spojení (přepnutí sítě na 5G: iOS socket nezavře, jen přestanou chodit data). Služba posílá tep každou
 * sekundu — 8 s ticha = spojení se opustí a staví se nové hned (dřív 30 s + čekání na `close()` mrtvého socketu).
 */
const DEAD_SOCKET_MS = 8_000;
/** Po návratu do appky: tak dlouho se čeká, jestli ze starého spojení něco přijde (živé spojení se neshazuje — brzda). */
const RESUME_PROBE_MS = 1_500;

/**
 * Zprávy službě, které NEJSOU obchodní příkaz: potvrzení incidentu, dohledání a upozornění na cenu (klíč a seznam).
 * Neukládají se do deníku příkazů a jejich selhání nikdy není „nejistý příkaz“ — k brokerovi z nich nic nejde.
 */
// `trading-halt` = nouzové zastavení služby (ne příkaz k brokerovi — critic 29. 11., P2-2).
// `refresh-accounts` = „Načíst účty“ (jen seznam účtů u Rithmicu, žádný obchod — §27 bod 10).
// `trade-journal` = čtení zavřených obchodů ze služby pro deník (7. 12. 2026) — žádný příkaz.
const UNTRACKED_OPS = new Set(['ack', 'lookup', 'alerts-key', 'alerts-set', 'trading-halt', 'refresh-accounts', 'trade-journal']);
const tracked = (op: string): boolean => !UNTRACKED_OPS.has(op);

export class RithmicLocalConnection {
  private socket: RithmicLinkSocket | null = null;
  private stopped = true;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;
  private lastHeartbeatAt = 0;
  /** Místní čas přijetí POSLEDNÍ zprávy aktuálního spojení (živost spojení; nezávisí na hodinách Macu — critic P3-7). */
  private lastSeenAt = 0;
  /** Poslední tik hlídače (po uspání JS se první tik přeskočí, ať fronta zpráv stihne dorazit — critic P3-6). */
  private lastTickAt = 0;
  /** Předchozí tik byl přeskočen jako „po uspání“ — další se už nepřeskakuje (Codex 30. 11., 2. kolo, P2). */
  private skippedTick = false;
  /** Nejmenší (příjem − čas zprávy) na tomto spojení = posun hodin Macu proti telefonu; zastaralé tepy podle něj. */
  private clockOffset: number | null = null;
  /** Do kdy běží zkušební lhůta po návratu do appky (hlídač během ní spojení neshazuje). */
  private probeUntil = 0;
  private silent = false;
  private authenticated = false;
  private counter = 0;
  /**
   * Měření jednoho otevření appky (start nebo návrat z pozadí) po krocích — jen čísla pro výpis služby, nic neřídí.
   * Časy jsou hodiny zařízení (ms). Odešle se dvakrát: s první živou cenou a s historií svíček.
   */
  private trace: {
    wakeAt: number; cold: boolean; awayMs: number | null; hadSocket: boolean; closedAt?: number; attempts: number;
    attemptAt?: number; openAt?: number; keyAt?: number; authAt?: number; helloAt?: number; liveAt?: number; hellos: number; done?: boolean;
  } | null = null;
  private resumeRetryUntil = 0;
  private hiddenAt: number | null = null;
  private readonly replies = new Map<string, { op: string; resolve: (reply: RithmicLinkReply) => void }>();
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly reconnectMs: number;
  private readonly replyTimeoutMs: number;
  private readonly beatTimeoutMs: number;

  constructor(private readonly options: RithmicLinkOptions) {
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? (() => `${Date.now().toString(36)}-${(this.counter += 1)}-${Math.random().toString(36).slice(2, 8)}`);
    this.reconnectMs = options.reconnectMs ?? 2_000;
    this.replyTimeoutMs = options.replyTimeoutMs ?? 15_000;
    this.beatTimeoutMs = options.beatTimeoutMs ?? 4_000;
  }

  /** Odmítnuté zařízení: konec bez dalších pokusů (opakování by jen bušilo na službu se špatným klíčem). */
  private refuse(socket: RithmicLinkSocket, reason: string): void {
    this.stopped = true;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    if (this.beat) { clearInterval(this.beat); this.beat = null; }
    try { this.options.handlers.onAuthFailed?.(reason); } finally { try { socket.close(); } catch { /* už zavřené */ } }
  }

  start(): void {
    if (!this.stopped) return;
    this.resumeRetryUntil = 0;
    this.stopped = false;
    this.trace = { wakeAt: this.now(), cold: true, awayMs: null, hadSocket: false, attempts: 0, hellos: 0 };
    this.connect();
    this.beat = setInterval(() => {
      const tickAt = this.now();
      // Po uspání JS přeskočit JEDEN tik (fronta zpráv musí stihnout dorazit); opakovaně zpožděné tiky ne.
      const slept = this.lastTickAt !== 0 && tickAt - this.lastTickAt > 2_500 && !this.skippedTick;
      this.skippedTick = slept;
      this.lastTickAt = tickAt;
      if (this.socket?.readyState !== OPEN || slept) return;
      // Zkušební lhůta po návratu do appky rozhoduje sama (hlídač ji nepředbíhá).
      if (tickAt - this.lastSeenAt > DEAD_SOCKET_MS && tickAt >= this.probeUntil) { this.abandon(this.socket); return; }
      const age = tickAt - this.lastHeartbeatAt;
      if (age <= this.beatTimeoutMs || this.silent) return;
      this.silent = true;
      this.options.handlers.onSilent(true);
    }, 1_000);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.beat !== null) clearInterval(this.beat);
    if (this.retry !== null) clearTimeout(this.retry);
    this.beat = null;
    this.retry = null;
    const closing = this.socket;
    this.socket = null;
    this.failPending();
    this.silent = false;
    this.options.handlers.onSessionReset();
    closing?.close();
  }

  /**
   * Appka se vrátila do popředí: nečekat na časovač dalšího pokusu a připojit se hned. Když spojení běží, nedělá nic.
   */
  /** Appka šla do pozadí / vrátila se: jen pro měření (viz `trace`). Návrat po méně než sekundě se neměří. */
  visibility(visible: boolean): void {
    const now = this.now();
    if (!visible) { this.resumeRetryUntil = 0; this.hiddenAt ??= now; return; }
    if (this.hiddenAt === null) return;
    const awayMs = now - this.hiddenAt;
    this.hiddenAt = null;
    if (this.stopped || awayMs < 1_000) return;
    // iOS can deliver close just after visibilitychange, when kick() still sees the old socket.
    this.resumeRetryUntil = this.socket ? now + 1_000 : 0;
    this.trace = { wakeAt: now, cold: false, awayMs, hadSocket: this.socket !== null, attempts: 0, hellos: 0 };
    // Návrat do appky se zastaralým spojením: počkat krátce, jestli ze starého spojení něco přijde (iOS ho mohl jen
    // pozastavit a zprávy čekají ve frontě — živé spojení se neshazuje, brzda by jinak na dobu obnovy zmizela;
    // critic 30. 11., P2-1). Nic nepřišlo = mrtvé (jiná síť) → opustit a připojit hned. Ne když čeká odpověď na příkaz.
    const stale = this.socket;
    if (stale && this.replies.size === 0 && now - this.lastSeenAt > this.beatTimeoutMs) {
      this.probeUntil = now + RESUME_PROBE_MS;
      setTimeout(() => { if (this.socket === stale && this.lastSeenAt < now && this.replies.size === 0) this.abandon(stale); }, RESUME_PROBE_MS);
    }
  }

  /** Odešle měření službě (ta ho jen vypíše). Selhání se ignoruje — měření nesmí nic rozbít. */
  private report(link: RithmicLinkSocket, stage: 'cena' | 'historie', extra: Record<string, number> = {}): void {
    const t = this.trace;
    if (!t || this.options.measure === false) return;
    const now = this.now();
    const since = (at: number | undefined, from: number | undefined): number | null => (at === undefined || from === undefined ? null : Math.round(at - from));
    const metric: Record<string, number | boolean | string | null> = {
      stage, cold: t.cold, awayMs: t.awayMs === null ? null : Math.round(t.awayMs), hadSocket: t.hadSocket,
      // Starý (mrtvý) socket po návratu: za jak dlouho se zavřel — do té doby se nové spojení nezačne stavět.
      staleMs: since(t.closedAt, t.wakeAt), attempts: t.attempts,
      startMs: since(t.attemptAt, t.wakeAt), // návrat → začátek úspěšného pokusu (včetně neúspěšných)
      socketMs: since(t.openAt, t.attemptAt), // síť: tunel + TLS + WebSocket
      keyMs: since(t.keyAt, t.openAt), // čtení klíče zařízení (Klíčenka)
      authMs: since(t.authAt, t.keyAt), // ověření zařízení službou
      helloMs: since(t.helloAt, t.authAt), // první zpráva se stavem a svíčkami
      liveMs: since(t.liveAt, t.authAt), // první živá cena
      totalMs: Math.round(now - t.wakeAt),
      pageMs: t.cold && typeof performance !== 'undefined' ? Math.round(performance.now()) : null, // start stránky → teď
      ...extra,
    };
    try { link.send(JSON.stringify({ metric })); } catch { /* jen měření — není to příkaz */ }
  }

  /**
   * Opustí spojení bez čekání na jeho zavření (mrtvý socket by `close()` dokončil až po dlouhé době): stejný úklid
   * jako při zavření a hned nový pokus. Pozdní `onclose` / zprávy starého socketu se ignorují (`this.socket !== mine`).
   */
  private abandon(mine: RithmicLinkSocket): void {
    if (this.socket !== mine) return;
    if (this.trace && this.trace.hadSocket && this.trace.closedAt === undefined) this.trace.closedAt = this.now();
    this.socket = null;
    this.authenticated = false;
    this.failPending();
    this.silent = false;
    this.options.handlers.onSessionReset();
    this.options.handlers.onLink('closed');
    this.resumeRetryUntil = 0;
    try { mine.close(); } catch { /* už zavřené */ }
    if (!this.stopped) { if (this.retry) clearTimeout(this.retry); this.retry = setTimeout(() => this.connect(), 0); }
  }

  kick(): void {
    if (this.stopped || this.socket) return;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    this.connect();
  }

  isOpen(): boolean { return this.socket?.readyState === OPEN && this.authenticated; }

  /**
   * Přihlášení nebo odhlášení odběru order flow (jen zobrazení). Není to příkaz: nic se nezapisuje do deníku
   * příkazů, nečeká se na odpověď a selhání nikdy není „nejistý příkaz“. Vrací, zda zpráva odešla.
   */
  sendOrderFlow(request: { subscribe: boolean; source?: string; days?: number }): boolean {
    // Jako měření níže: jiný název než `socket`, protože příkazy smí odcházet jen z jediného místa (`send`).
    const link = this.socket;
    if (!link || !this.isOpen()) return false;
    try { link.send(JSON.stringify({ orderFlow: request })); return true; } catch { return false; }
  }

  /**
   * Účet pohledu (§27 bod 8, jen zobrazení): služba pak posílá stav, P&L a limity tohoto účtu. Není to příkaz —
   * nejde do deníku a nečeká se na odpověď; příkazy dál nesou účet výslovně. Vrací, zda zpráva odešla.
   */
  sendView(account: string): boolean {
    const link = this.socket;
    if (!link || !this.isOpen()) return false;
    try { link.send(JSON.stringify({ view: account })); return true; } catch { return false; }
  }

  /**
   * Měření příkazu (Filip 1. 12. 2026: posun SL z telefonu „trvá hrozně dlouho“): čas do odpovědi služby a do stavu,
   * kde je změna vidět. Jen výpis ve službě — není to příkaz, nečeká se na odpověď, selhání se ignoruje.
   */
  sendCommandMetric(metric: { label: string; replyMs: number | null; serverMs: number | null; lineMs: number | null; ok: boolean }): boolean {
    const link = this.socket;
    if (!link || !this.isOpen() || this.options.measure === false) return false;
    try { link.send(JSON.stringify({ commandMetric: metric })); return true; } catch { return false; }
  }

  /** Odešle příkaz právě jednou. Bez spojení se neodešle; bez odpovědi je výsledek „unknown". */
  send(command: { op: string } & Record<string, unknown>): Promise<RithmicLinkReply> {
    return new Promise((resolve) => {
      // Náhled vzhledu jen pro čtení: žádný příkaz neodejde, ani brzdy (ty jsou na skutečné appce). Jen ubírá.
      if (PREVIEW_READ_ONLY && !previewAllowsCommand(command.op)) { resolve({ ok: false, sent: false, error: PREVIEW_BLOCK_TEXT }); return; }
      const socket = this.socket;
      if (!socket || socket.readyState !== OPEN || !this.authenticated) { resolve({ ok: false, sent: false, error: 'místní proces není připojený' }); return; }
      // Timers and React may still be suspended when a click arrives after sleep.
      // Brzda nečeká na čerstvý stav: zavřít a ZAPNOUT nouzové zastavení jde i při mlčící službě (INV-BRAKE-03).
      const brake = command.op === 'flatten' || command.op === 'lookup' || (command.op === 'trading-halt' && command.on === true);
      if (!brake && this.now() - this.lastHeartbeatAt > this.beatTimeoutMs) {
        resolve({ ok: false, sent: false, error: 'Místní služba neodpovídá — počkej na obnovení stavu účtu.' });
        return;
      }
      const id = this.newId();
      if (tracked(command.op)) {
        try { this.options.handlers.beforeSend?.(id, command); } catch (error) {
          if (command.op === 'entry' || command.op === 'replace-entry') {
            resolve({ ok: false, sent: false, error: error instanceof Error ? error.message : 'Nelze uložit ID příkazu pro obnovu po výpadku.' });
            return;
          }
        }
      }
      const timer = setTimeout(() => {
        if (!this.replies.delete(id)) return;
        if (tracked(command.op)) this.options.handlers.onUncertain({ id, at: this.now(), op: command.op, reason: 'místní proces neodpověděl' });
        resolve({ ok: false, sent: 'unknown', error: 'místní proces neodpověděl — ověř stav' });
      }, this.replyTimeoutMs);
      this.replies.set(id, { op: command.op, resolve: (reply) => { clearTimeout(timer); resolve(reply); } });
      try { socket.send(JSON.stringify({ id, command })); } catch {
        // Odeslání vyhodilo: jestli něco odešlo, se neví → stejné zacházení jako výpadek.
        const pending = this.replies.get(id);
        this.replies.delete(id);
        if (tracked(command.op)) this.options.handlers.onUncertain({ id, at: this.now(), op: command.op, reason: 'odeslání místnímu procesu selhalo' });
        pending?.resolve({ ok: false, sent: 'unknown', error: 'odeslání místnímu procesu selhalo — ověř stav' });
      }
    });
  }

  /** Příkazy bez odpovědi v okamžiku ztráty spojení: výsledek není znám, nic se neopakuje. */
  private failPending(): void {
    const pending = [...this.replies];
    this.replies.clear();
    for (const [id, item] of pending) {
      if (tracked(item.op)) this.options.handlers.onUncertain({ id, at: this.now(), op: item.op, reason: 'spojení s místním procesem spadlo' });
      item.resolve({ ok: false, sent: 'unknown', error: 'spojení s místním procesem spadlo — ověř stav' });
    }
  }

  private connect(): void {
    if (this.stopped) return;
    this.retry = null;
    if (this.trace && this.trace.authAt === undefined) {
      this.trace.attempts += 1;
      this.trace.attemptAt = this.now();
      this.trace.openAt = undefined;
      this.trace.keyAt = undefined;
    }
    this.options.handlers.onLink('connecting');
    const factory = this.options.socketFactory ?? ((url: string) => new WebSocket(url) as unknown as RithmicLinkSocket);
    let mine: RithmicLinkSocket;
    try { mine = factory(this.options.url); } catch {
      this.options.handlers.onLink('closed');
      this.retry = setTimeout(() => this.connect(), this.reconnectMs);
      return;
    }
    this.socket = mine;
    mine.onopen = () => {
      if (this.socket !== mine) return;
      this.lastHeartbeatAt = this.now();
      this.lastSeenAt = this.now();
      this.clockOffset = null;
      this.probeUntil = 0;
      if (this.trace && this.trace.authAt === undefined) this.trace.openAt = this.now();
      if (!this.options.auth) {
        if (this.trace && this.trace.authAt === undefined) { this.trace.keyAt = this.now(); this.trace.authAt = this.now(); }
        this.authenticated = true; this.options.handlers.onLink('open'); return;
      }
      this.authenticated = false;
      void Promise.resolve().then(() => this.options.auth!()).then((key) => {
        if (this.socket !== mine) return;
        if (!key) { this.refuse(mine, 'V tomto zařízení chybí klíč spárování.'); return; }
        if (this.trace && this.trace.authAt === undefined) this.trace.keyAt = this.now();
        try { mine.send(JSON.stringify({ auth: key })); } catch { mine.close(); }
        // Klíčenku nejde přečíst (zamčený telefon, chyba systému): přechodný stav — spojení zavřít a zkoušet dál,
        // NE nabízet nové spárování. Po odemčení se připojí samo.
      }, () => { if (this.socket === mine) mine.close(); });
    };
    mine.onclose = () => {
      if (this.socket !== mine) return;
      if (this.trace && this.trace.hadSocket && this.trace.closedAt === undefined) this.trace.closedAt = this.now();
      this.socket = null;
      this.authenticated = false;
      this.failPending();
      this.silent = false;
      // Po obnově je první stav výchozí, ne událost; starý stav se nesmí tvářit jako živý.
      this.options.handlers.onSessionReset();
      this.options.handlers.onLink('closed');
      const retryImmediately = this.now() < this.resumeRetryUntil;
      this.resumeRetryUntil = 0;
      if (!this.stopped) this.retry = setTimeout(() => this.connect(), retryImmediately ? 0 : this.reconnectMs);
    };
    mine.onmessage = (event) => {
      if (this.socket !== mine) return;
      let message: Record<string, unknown>;
      try { message = JSON.parse(String(event.data)) as Record<string, unknown>; } catch { return; }
      if (!message || typeof message !== 'object') return;
      if (!this.authenticated) {
        // Před ověřením zařízení se čeká jen na verdikt služby; cokoli jiného se zahodí.
        if (message.type !== 'auth') return;
        if (message.ok === true) {
          if (this.trace && this.trace.authAt === undefined) this.trace.authAt = this.now();
          this.authenticated = true; this.lastHeartbeatAt = this.now(); this.lastSeenAt = this.now(); this.options.handlers.onLink('open');
        }
        // `retry`: potíž je na straně služby (např. nečitelný seznam zařízení) — zkoušet dál, ne párovat znovu.
        else if (message.retry === true) mine.close();
        else this.refuse(mine, typeof message.error === 'string' ? message.error : 'Služba toto zařízení odmítla.');
        return;
      }
      const receivedAt = this.now();
      // Mezera podle místního času přijetí (ne hodin Macu — critic 30. 11., P3-B).
      if (this.lastSeenAt !== 0 && receivedAt - this.lastSeenAt > RESYNC_GAP_MS) { this.abandon(mine); return; }
      // Živost: každá zpráva, kromě tepu/ceny, která je ZASTARALÁ — zprávy z fronty mrtvého spojení po přepnutí sítě
      // nesmí spojení prodloužit (Codex 30. 11., 2. kolo, P2). Zastaralost se měří proti posunu hodin Macu (nejmenší
      // příjem − čas zprávy na tomto spojení), ne proti hodinám telefonu (critic P3-7).
      // Filtr zastaralých tepů jen ve zkušební lhůtě po návratu do appky (jinak drží spojení každá přijatá zpráva —
      // zpožděná, ale funkční linka se nezahazuje; Codex 30. 11., 3. kolo, P2). V lhůtě: tep bez známého posunu hodin
      // ani zastaralý tep život nedokládá.
      if ((message.type === 'beat' || message.type === 'tick') && typeof message.at === 'number') {
        const lag = receivedAt - message.at;
        const probing = receivedAt < this.probeUntil;
        const known = this.clockOffset;
        if (!probing && (known === null || lag < known)) this.clockOffset = lag;
        // V lhůtě: se známým posunem relativně, bez něj aspoň absolutně (čerstvý tep nesmí být přehlédnut — Codex 4. kolo, P2).
        const fresh = known !== null ? lag - known <= this.beatTimeoutMs : lag <= this.beatTimeoutMs;
        if (!probing || fresh) this.lastSeenAt = receivedAt;
      } else this.lastSeenAt = receivedAt;
      const trace = this.trace;
      if (trace && !trace.done) {
        if (message.type === 'hello') {
          trace.hellos += 1;
          if (trace.helloAt === undefined) trace.helloAt = receivedAt;
          // Druhá zpráva hello nese historii svíček: tím je graf úplný a měření končí.
          else if (trace.hellos === 2) { this.report(mine, 'historie', { bars: Array.isArray(message.bars) ? message.bars.length : 0 }); if (trace.liveAt !== undefined) trace.done = true; }
        } else if (trace.liveAt === undefined && (message.type === 'tick' || message.type === 'beat') && typeof message.at === 'number' && receivedAt - message.at <= this.beatTimeoutMs) {
          trace.liveAt = receivedAt;
          this.report(mine, 'cena', { feed: message.type === 'tick' ? 1 : 0 });
          // Spojení přežilo pozadí (žádné nové hello nepřijde): tím měření končí.
          if (trace.attempts === 0 || trace.hellos >= 2) trace.done = true;
        }
      }
      if (message.type === 'beat' || message.type === 'tick') {
        if (typeof message.at !== 'number' || receivedAt - message.at > this.beatTimeoutMs) return;
        this.lastHeartbeatAt = Math.max(this.lastHeartbeatAt, Math.min(receivedAt, message.at));
        if (this.silent) { this.silent = false; this.options.handlers.onSilent(false); }
      }
      if (message.type === 'reply') {
        const id = String(message.id);
        const pending = this.replies.get(id);
        if (!pending) return; // odpověď na příkaz, který už vypršel nebo patřil jiné relaci
        this.replies.delete(id);
        const reply = message as unknown as RithmicLinkReply;
        // Nejistou odpověď služby zapisuje jedno místo — stejně jako timeout a výpadek.
        if (tracked(pending.op) && !reply.ok && reply.sent !== false) this.options.handlers.onUncertain({ id, at: this.now(), op: pending.op, reason: reply.error ?? 'výsledek není znám' });
        if (tracked(pending.op) && (reply.ok || reply.sent === false)) {
          const status = (reply.result as { status?: string } | null)?.status;
          if (pending.op !== 'flatten' || !reply.ok || status === 'already-flat' || status === 'submitted' || status === 'rejected') {
            try { this.options.handlers.onCertain?.(id); } catch {
              this.options.handlers.onUncertain({ id, at: this.now(), op: pending.op, reason: 'Výsledek se nepodařilo uložit pro obnovu.' });
            }
          } else {
            this.options.handlers.onUncertain({ id, at: this.now(), op: pending.op, reason: 'Zavření nemá jednoznačné potvrzení' });
          }
        }
        pending.resolve(reply);
        return;
      }
      this.options.handlers.onMessage(message);
    };
  }
}
