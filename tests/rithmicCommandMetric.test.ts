import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RithmicLocalConnection, type RithmicLinkSocket } from '../lib/rithmicLocalConnection';

class FakeSocket implements RithmicLinkSocket {
  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  throwOnSend = false;
  onopen: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  send(data: string): void { if (this.throwOnSend) throw new Error('boom'); this.sent.push(JSON.parse(data)); }
  close(): void { this.readyState = 3; }
  open(): void { this.readyState = 1; this.onopen?.({}); }
}

const connect = (measure?: boolean) => {
  const sockets: FakeSocket[] = [];
  const connection = new RithmicLocalConnection({
    url: 'ws://127.0.0.1:3311/?token=t',
    socketFactory: () => { const socket = new FakeSocket(); sockets.push(socket); return socket; },
    ...(measure === undefined ? {} : { measure }),
    handlers: { onLink: () => {}, onMessage: () => {}, onSessionReset: () => {}, onSilent: () => {}, onUncertain: () => {} },
  });
  return { connection, sockets };
};
const metric = { label: 'Posun SL → čára', replyMs: 120, serverMs: 14, lineMs: 160, ok: true };

describe('měření příkazů (1. 12. 2026) — jen výpis, nikdy příkaz', () => {
  it('spojení: měření jde jako samostatná zpráva bez příkazu; bez spojení / vypnuté / chyba socketu = nic', () => {
    const t = connect();
    expect(t.connection.sendCommandMetric(metric)).toBe(false); // ještě nepřipojeno
    t.connection.start();
    t.sockets[0].open();
    expect(t.connection.sendCommandMetric(metric)).toBe(true);
    const last = t.sockets[0].sent.at(-1)!;
    expect(last).toEqual({ commandMetric: metric });
    expect(last).not.toHaveProperty('command');
    expect(last).not.toHaveProperty('id');
    t.sockets[0].throwOnSend = true;
    expect(t.connection.sendCommandMetric(metric)).toBe(false);
    t.connection.stop();
    const off = connect(false);
    off.connection.start();
    off.sockets[0].open();
    expect(off.connection.sendCommandMetric(metric)).toBe(false);
    off.connection.stop();
  });

  it('appka: měření začne před odesláním příkazu, čáru určí stav ze služby, chyby měření nic neruší', () => {
    const hook = readFileSync('hooks/useRithmicLocalTrading.ts', 'utf8');
    expect(hook).toContain('if (measureRef.current) { measureRef.current(label, done); return; }');
    expect(hook).toContain('const measured = [...pendingMeasuresRef.current].reverse().find((item) => item.claimed !== true && performance.now() - item.startedAt < 1_000); // nejnovější');
    expect(hook).toContain("for (const item of pendingMeasuresRef.current) if (item.lineMs === undefined && item.done(next)) item.lineMs = at - item.startedAt;");
    expect(hook).toContain('} catch { /* jen měření — nikdy nesmí rozbít příjem stavu */ }');
    expect(hook).toContain('if (expired && item.claimed !== true) continue;');
    // Odpověď příkazu se vrací beze změny (měření ji jen čte).
    expect(hook).toMatch(/try \{ settleMeasures\(performance\.now\(\)\); \} catch \{ \/\* jen měření \*\/ \}\n\s+\}\n\s+return reply;/);
  });

  it('služba: měření z appky jen vypíše (před kontrolou příkazu), výpis příkazu až po odpovědi a mimo ni', () => {
    const server = readFileSync('scripts/rithmic/devTradeServer.ts', 'utf8');
    const metricAt = server.indexOf('const commandMetric = (message as { commandMetric?: unknown }).commandMetric;');
    const commandAt = server.indexOf("if (!message.command || typeof message.command !== 'object') throw new Error('zpráva bez příkazu');");
    expect(metricAt).toBeGreaterThan(0);
    expect(metricAt).toBeLessThan(commandAt);
    expect(server).toContain("onOrderJournal: (entry) => { orderJournal.write('order', entry); try { noteNotifyLag(entry.update); } catch { /* jen měření */ } },");
    const replyAt = server.indexOf("send(socket, { type: 'reply', id, ...result!, serverMs });");
    const logAt = server.indexOf('console.log(`[příkaz] ${who} ${op}:');
    expect(replyAt).toBeGreaterThan(0);
    expect(logAt).toBeGreaterThan(replyAt);
    expect(server).toContain('}, 3_000).unref();');
    // Odvolané zařízení měření nepošle; strop 30 za minutu na spojení (service.log se nerotuje).
    const metricBlock = server.slice(metricAt, commandAt);
    expect(metricBlock).toContain('if (access.deviceId && !activeDevice(access.deviceId)) { socket.terminate(); return; }');
    expect(metricBlock).toContain('if (metricTimes.length >= 30) return;');
  });
});
