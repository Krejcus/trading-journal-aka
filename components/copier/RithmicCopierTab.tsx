// Záložka LIVE „Kopírka“: obrazovka kopírky nad službou Rithmic na Macu.
// 29. 11. 2026: když služba běží s followery, záložka ukazuje SKUTEČNÝ stav kopírky a posílá jí příkazy (zapnout,
// vypnout, zastavit, skupiny, zavřít). Rozhoduje vždy služba (brány zapnutí, INV-ARM-01); obrazovka jen zobrazuje.
// Bez čerstvého stavu (15 s) se zapnutí ani změna skupin nepošlou, brzdy ano (INV-FRESH-03, INV-UI-02).
// Bez kopírky ve službě: jen tvůj účet jako leader (jako dřív).
import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { readLiveAccountAliases, subscribeLiveAccountAliases } from '../../lib/liveAccountAliases';
import { useRithmicLocalTrading } from '../../hooks/useRithmicLocalTrading';
import { rithmicLocalAuth, rithmicLocalUrl } from '../../lib/rithmicLocalLink';
import { rithmicCopierViewFromService, rithmicCopierViewFromStatus, type CopierGate } from '../../lib/rithmicCopierView';
import { RithmicCopierPhone, RithmicCopierScreen, type CopierActions, type CopierArmReply } from './RithmicCopierScreen';
import type { CopierDemoScenario } from './CopierDemo';
import type { CopierGroupConfig, CopierStatus } from '../../services/rithmic/copier/rithmicCopier';
import { isNativeBuild } from '../../utils/runtimeConfig';

// Ukázka se smyšlenými daty: vývojová appka (localhost) a appka v iPhonu (rozhodnutí Filipa 24. 11.: chce ji vidět
// v telefonu). Na produkčním webu ne. Ukázka nic neposílá: všechny akce mění jen stav v paměti (INV-UI-01).
const DEMO_ALLOWED = import.meta.env?.DEV === true || isNativeBuild;
const CopierDemo = DEMO_ALLOWED ? lazy(() => import('./CopierDemo')) : null;
const DEMO_KEY = 'at:dev:copier-demo';
const DEMO_CHOICES: Array<{ id: CopierDemoScenario | null; label: string }> = [
  { id: null, label: 'Skutečný účet' }, { id: 'before', label: 'Před obchodem' }, { id: 'trade', label: 'V obchodu' }, { id: 'after', label: 'Po obchodu' }, { id: 'problem', label: 'Problém' },
];
const readDemo = (): CopierDemoScenario | null => {
  if (!DEMO_ALLOWED) return null;
  try { const v = window.localStorage.getItem(DEMO_KEY); return v === 'before' || v === 'trade' || v === 'after' || v === 'problem' ? v : null; } catch { return null; }
};

const NOT_READY: CopierGate = { label: 'Kopírka ve službě Rithmic', detail: 'služba běží bez followerů — spusť ji se souhlasem pro všechny účty (nebo --followers na Rithmic Test)', ok: false };
const NO_SERVICE_ACTIONS: CopierActions = { onArm: () => ({ ok: false, gate: NOT_READY }), onDisarm: () => undefined };
/** Stav kopírky starší než tohle neautorizuje zapnutí ani změnu skupin (INV-FRESH-03). */
const FRESH_MS = 15_000;

const groupsOf = (status: CopierStatus): CopierGroupConfig[] => status.groups.map((group) => ({ ...group, followers: group.followers.map((follower) => ({ ...follower })) }));
const newGroupId = (): string => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const RithmicCopierTab: React.FC<{ open: boolean; narrow: boolean; isDark: boolean; /** Jen zkušební stránka: lokální simulace služby. */ simulationUrl?: string }> = ({ open, narrow, isDark, simulationUrl }) => {
  const url = useMemo(() => simulationUrl ?? rithmicLocalUrl(), [simulationUrl]);
  const auth = useMemo(() => (simulationUrl ? null : rithmicLocalAuth()), [simulationUrl]);
  const [demo, setDemoState] = useState<CopierDemoScenario | null>(readDemo);
  const [problem, setProblem] = useState<string | null>(null);
  const setDemo = (next: CopierDemoScenario | null) => { setDemoState(next); try { if (next) window.localStorage.setItem(DEMO_KEY, next); else window.localStorage.removeItem(DEMO_KEY); } catch { /* jen tato záložka */ } };
  const trading = useRithmicLocalTrading({ url, enabled: open && url != null && demo == null, auth });
  // Vlastní názvy účtů z lišty LIVE (jen zobrazení; příkazy nesou číslo účtu).
  const [aliases, setAliases] = useState<Record<string, string>>(() => readLiveAccountAliases());
  useEffect(() => subscribeLiveAccountAliases(setAliases), []);
  const summary = trading.position?.summary?.kind === 'position' ? trading.position.summary : null;
  const positionKnown = trading.link === 'open' && trading.helloFresh && trading.state != null && trading.position?.issueKind !== 'unknown';
  const status = trading.link === 'open' ? trading.copier?.status ?? null : null;
  const copierAt = trading.copier?.at ?? 0;
  const serviceView = useMemo(() => rithmicCopierViewFromService({
    accountName: trading.accountName, system: trading.system, closedPnl: trading.silent ? null : trading.accountClosedPnl, positionKnown,
    position: summary ? { side: summary.side, quantity: summary.quantity, entry: summary.entry, stop: summary.stop, target: summary.target } : null,
    price: trading.price, pointValue: trading.pointValue, maxContracts: trading.maxContracts,
    money: trading.silent ? null : trading.serviceAccounts.find((item) => item.name === trading.accountName) ?? null,
    ...(trading.accountClosedFees !== undefined ? { fees: trading.silent ? null : trading.accountClosedFees } : {}),
  }), [trading.accountName, trading.system, trading.accountClosedPnl, trading.accountClosedFees, trading.serviceAccounts, trading.silent, positionKnown, summary?.side, summary?.quantity, summary?.entry, summary?.stop, summary?.target, trading.price, trading.pointValue, trading.maxContracts]); // eslint-disable-line react-hooks/exhaustive-deps
  const statusView = useMemo(() => (status ? rithmicCopierViewFromStatus(status, {
    system: trading.system, symbol: trading.symbol || null, price: trading.price, pointValue: trading.pointValue, chartClosedPnl: trading.silent ? null : trading.accountClosedPnl, viewAccount: trading.accountName ?? null,
    ...(trading.accountClosedFees !== undefined ? { chartFees: trading.silent ? null : trading.accountClosedFees } : {}),
    // Peníze ostatních účtů ze seznamu služby (jen zobrazení); bez odezvy služby se neukazují.
    serviceAccounts: trading.silent ? [] : trading.serviceAccounts,
    aliases,
  }) : null), [status, trading.system, trading.symbol, trading.price, trading.pointValue, trading.silent, trading.accountName, trading.accountClosedPnl, trading.accountClosedFees, trading.serviceAccounts, aliases]);

  const actions = useMemo<CopierActions>(() => {
    if (!status) return NO_SERVICE_ACTIONS;
    const send = async (command: { op: string } & Record<string, unknown>): Promise<boolean> => {
      const reply = await trading.sendCopier(command);
      setProblem(reply.ok ? null : reply.error ?? 'služba příkaz odmítla');
      return reply.ok;
    };
    // Čerstvost se počítá v okamžiku kliknutí, ne při vykreslení.
    const stale = (): string | null => (Date.now() - copierAt < FRESH_MS ? null : 'stav kopírky ze služby není čerstvý — počkej na spojení');
    // Změna skupin nese revizi, ze které appka vycházela — zastaralá kopie se na službě odmítne (Codex).
    const saveGroups = (next: CopierGroupConfig[]) => { const why = stale(); if (why) { setProblem(why); return; } void send({ op: 'copier-groups', groups: next, expectRevision: status.configRevision }); };
    const groupOfAccount = (account: string) => status.groups.find((group) => group.followers.some((follower) => follower.account === account));
    const ask = (text: string) => { try { return window.confirm(text); } catch { return false; } };
    return {
      onArm: async (groupId): Promise<CopierArmReply> => {
        const why = stale();
        if (why) return { ok: false, gate: { label: 'Kopírka se nezapnula', detail: why, ok: false } };
        const reply = await trading.sendCopier({ op: 'copier-arm', groupId, expectRevision: status.configRevision });
        if (!reply.ok) return { ok: false, gate: { label: 'Kopírka se nezapnula', detail: reply.error ?? 'služba odmítla', ok: false } };
        const result = reply.result as { armed?: boolean; blockers?: string[] } | undefined;
        if (result?.armed) { setProblem(null); return { ok: true }; }
        const blockers = result?.blockers ?? ['neznámý důvod'];
        // Neověřitelný follower jde z obrazovky rovnou vypnout (oprava brány).
        const unverifiable = blockers.map((text) => /^(.+?): přihlášení účet nevidí/.exec(text)?.[1]).find((item): item is string => Boolean(item));
        return { ok: false, gate: { label: 'Kopírka se nezapnula', detail: blockers.join(' · '), ok: false, ...(unverifiable ? { fixAccountId: unverifiable } : {}) } };
      },
      // Brzdy jdou vždy, i bez čerstvého stavu (INV-UI-02).
      onDisarm: () => { void send({ op: 'copier-disarm' }); },
      onKill: () => { if (ask('Zastavit kopírku do restartu služby? Nové kopie se nepošlou; SL, TP a zavírání fungují dál.')) void send({ op: 'copier-kill' }); },
      // Zavření nese potvrzenou skupinu až do služby (ne „aktivní“ skupinu služby, Codex 1).
      onFlatten: (groupId) => {
        const name = status.groups.find((group) => group.id === groupId)?.name ?? groupId;
        const group = status.groups.find((item) => item.id === groupId);
        const members = group ? [group.leader, ...group.followers.map((follower) => follower.account)] : [];
        if (ask(`Zavřít pozice a zrušit příkazy na kontraktu u VŠECH účtů skupiny ${name} (${members.join(', ')})?`)) void send({ op: 'copier-flatten', groupId, members });
      },
      onClosePosition: (accountId) => {
        const group = status.groups.find((item) => item.leader === accountId || item.followers.some((follower) => follower.account === accountId));
        if (!group) { setProblem(`účet ${accountId} není v žádné skupině`); return; }
        if (ask(`Zavřít pozici a zrušit příkazy na kontraktu u účtu ${accountId}?`)) void send({ op: 'copier-flatten', groupId: group.id, account: accountId });
      },
      onToggleCopy: (accountId) => {
        const group = groupOfAccount(accountId);
        const follower = group?.followers.find((item) => item.account === accountId);
        if (!group || !follower) return;
        const why = stale(); if (why) { setProblem(why); return; }
        void send({ op: 'copier-follower', groupId: group.id, account: accountId, enabled: !follower.enabled });
      },
      onDisableAccount: (accountId) => {
        const group = groupOfAccount(accountId);
        if (group) void send({ op: 'copier-follower', groupId: group.id, account: accountId, enabled: false });
      },
      onBulk: (groupId, action, ids, value) => {
        saveGroups(groupsOf(status).map((group) => group.id !== groupId ? group : {
          ...group,
          followers: group.followers.map((follower) => !ids.includes(follower.account) ? follower
            : action === 'ratio' && typeof value === 'number' && value > 0 ? { ...follower, multiplier: value }
              : action === 'on' ? { ...follower, enabled: true } : action === 'off' ? { ...follower, enabled: false } : follower),
        }));
      },
      onTemplate: (groupId, ratio, max) => {
        saveGroups(groupsOf(status).map((group) => group.id !== groupId ? group : { ...group, followers: group.followers.map((follower) => ({ ...follower, multiplier: ratio, maxContracts: max > 0 ? max : null })) }));
      },
      onCreateGroup: (draft) => {
        saveGroups([...groupsOf(status), {
          id: newGroupId(), name: draft.name.trim().slice(0, 40) || 'Skupina', leader: draft.leaderId,
          followers: draft.followerIds.map((account) => ({ account, multiplier: draft.ratio, maxContracts: draft.maxContracts, enabled: true })),
        }]);
      },
      onRenameGroup: (groupId, name) => { saveGroups(groupsOf(status).map((group) => (group.id === groupId ? { ...group, name: name.trim().slice(0, 40) || group.name } : group))); },
      onDeleteGroup: (groupId) => { saveGroups(groupsOf(status).filter((group) => group.id !== groupId)); },
    };
  }, [status, copierAt, trading.sendCopier]); // eslint-disable-line react-hooks/exhaustive-deps

  const empty = url == null ? 'Kopírka běží přes službu Rithmic na Macu. Tohle zařízení s ní zatím není propojené (PC: odkaz s tokenem z Macu, telefon: spárování).'
    : trading.link !== 'open' ? 'Služba Rithmic na Macu není připojená. Jakmile poběží, ukáže se tu tvůj účet.'
      : 'Stav účtu u Rithmicu zatím není znám — čekám na první zprávu služby.';
  // Potvrzení incidentu: služba ho přijme jen z Macu (telefon dostane odmítnutí). Potvrzuje se KONKRÉTNÍ incident.
  const acknowledge = (incidentId: string) => { if (window.confirm('Zkontroloval(a) jsi účty skupiny u brokera (pozice a čekající příkazy)? Potvrzením incident zmizí.')) void trading.sendCopier({ op: 'copier-ack', incidentId }).then((reply) => setProblem(reply.ok ? null : reply.error ?? 'potvrzení odmítnuto')); };
  const acknowledgeAccount = (account: string, blocked: string) => { if (window.confirm(`Zkontroloval(a) jsi účet ${account} u brokera? Potvrzením se uvolní jeho incident.`)) void trading.sendCopier({ op: 'copier-ack-account', account, blocked }).then((reply) => setProblem(reply.ok ? null : reply.error ?? 'potvrzení odmítnuto')); };
  const note = status ? <CopierServiceNote status={status} fresh={Date.now() - copierAt < FRESH_MS} problem={problem} onDismiss={() => setProblem(null)} onAcknowledge={acknowledge} onAcknowledgeAccount={acknowledgeAccount} />
    : <>Služba Rithmic běží <b>bez followerů</b>. Kopírku zapneš, až ji spustíš se souhlasem pro všechny účty (skutečný systém) nebo s <code>--followers</code> (Rithmic Test).</>;
  const shown = statusView ?? serviceView ?? { accounts: {}, groups: [], pointValue: 2, price: null };
  const demoBar = DEMO_ALLOWED ? (
    <div data-copier-demo-bar style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: narrow ? 96 : 14, zIndex: 60, display: 'flex', gap: 4, alignItems: 'center', padding: 5, borderRadius: 11, background: 'rgba(15,18,35,.94)', border: '1px solid rgba(255,255,255,.14)', font: '600 11.5px system-ui', color: '#cbd5e1', maxWidth: 'calc(100vw - 24px)', overflowX: 'auto' }}>
      <span style={{ padding: '0 6px', opacity: 0.7, whiteSpace: 'nowrap' }}>Ukázka</span>
      {DEMO_CHOICES.map(c => <button key={c.id ?? 'real'} type="button" onClick={() => setDemo(c.id)} style={{ height: 26, padding: '0 9px', borderRadius: 7, whiteSpace: 'nowrap', border: 0, cursor: 'pointer', font: 'inherit', color: demo === c.id ? '#fff' : '#cbd5e1', background: demo === c.id ? 'rgba(99,102,241,.75)' : 'rgba(255,255,255,.07)' }}>{c.label}</button>)}
    </div>
  ) : null;
  if (demo && CopierDemo) return <>{demoBar}<Suspense fallback={null}><CopierDemo scenario={demo} narrow={narrow} isDark={isDark} /></Suspense></>;
  return <>{demoBar}{narrow
    ? <RithmicCopierPhone view={shown} actions={actions} isDark={isDark} note={note} emptyNote={empty} />
    : <RithmicCopierScreen view={shown} actions={actions} isDark={isDark} note={note} emptyNote={empty} />}</>;
};

/** Řádek nad kopírkou: režim, incident, kdo je mimo obchod, poslední rozeslání. Jen zobrazení (INV-UI-03). */
function CopierServiceNote({ status, fresh, problem, onDismiss, onAcknowledge, onAcknowledgeAccount }: { status: CopierStatus; fresh: boolean; problem: string | null; onDismiss: () => void; onAcknowledge: (id: string) => void; onAcknowledgeAccount: (account: string, blocked: string) => void }) {
  const mode = status.mode === 'armed' ? `Zapnuto${status.armedUntil ? ` do ${new Date(status.armedUntil).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}` : ''}`
    : status.mode === 'manage' ? 'Vypnuto — kopírka dál spravuje otevřenou kopii (posuny SL/TP, zavření), nové vstupy nekopíruje'
      : status.mode === 'kill' ? 'Zastaveno (kill) do restartu služby' : 'Vypnuto';
  const out = status.accounts.filter((item) => item.episode?.sidelined || item.episode?.foreign);
  const last = status.lastFanout;
  return (
    <div data-copier-service-note style={{ display: 'grid', gap: 4 }}>
      <span><b>Kopírka ve službě:</b> {mode}{!fresh ? ' · stav není čerstvý (zapnutí a změny počkají)' : ''}{status.dayLockUntil ? ' · den zamčený' : ''}</span>
      {status.incident && <span style={{ color: '#f87171' }}><b>Incident{status.incidentCount > 1 ? ` (1 z ${status.incidentCount})` : ''}:</b> {status.incident.message} <button type="button" className="cp-btn" style={{ height: 24, fontSize: 11, marginLeft: 6 }} disabled={status.mode === 'armed'} onClick={() => onAcknowledge(status.incident!.id)}>Potvrdit (jen na Macu)</button></span>}
      {status.accounts.filter((item) => item.blocked && item.role === 'follower').map((item) => <span key={`b-${item.account}`} style={{ color: '#f87171' }}>{item.account}: {item.blocked} <button type="button" className="cp-btn" style={{ height: 24, fontSize: 11, marginLeft: 6 }} onClick={() => onAcknowledgeAccount(item.account, item.blocked!)}>Potvrdit (jen na Macu)</button></span>)}
      {out.map((item) => <span key={item.account} style={{ color: '#fbbf24' }}>{item.account}: {item.episode?.foreign ? `cizí aktivita — kopírka ho sama nezavře (${item.episode.foreign})` : `mimo obchod (${item.episode?.sidelined})`}</span>)}
      {last && <span style={{ opacity: 0.75 }}>Poslední kopie: {last.op} · leader {last.leaderMs} ms · {last.results.map((item) => `${item.account} ${item.outcome === 'ok' ? `✓${item.ms !== undefined ? ` ${item.ms} ms` : ''}` : `${item.outcome}${item.detail ? ` (${item.detail})` : ''}`}`).join(' · ') || 'bez followerů'}</span>}
      {status.lastDisarm && status.mode !== 'armed' && <span style={{ opacity: 0.75 }}>Vypnuto: {status.lastDisarm.reason}</span>}
      {problem && <span role="button" style={{ color: '#f87171', cursor: 'pointer' }} onClick={onDismiss}>{problem} ×</span>}
    </div>
  );
}

export default RithmicCopierTab;
