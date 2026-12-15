import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RithmicLinkSocket } from '../lib/rithmicLocalConnection';

class FakeSocket implements RithmicLinkSocket {
  readyState = 0;
  sent: Array<{ id?: string; command?: { op: string } }> = [];
  onopen: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  send(data: string): void { this.sent.push(JSON.parse(data)); }
  close(): void { this.readyState = 3; }
  open(): void { this.readyState = 1; this.onopen?.({}); }
}

async function connect(preview: boolean) {
  vi.resetModules();
  if (preview) { vi.stubEnv('VITE_PREVIEW_READONLY', '1'); vi.stubGlobal('window', { location: { origin: 'http://localhost:5273' } }); }
  const { RithmicLocalConnection } = await import('../lib/rithmicLocalConnection');
  const socket = new FakeSocket();
  const connection = new RithmicLocalConnection({
    url: 'ws://127.0.0.1:3311/?token=t', socketFactory: () => socket,
    handlers: { onLink: () => undefined, onMessage: () => undefined, onSessionReset: () => undefined, onSilent: () => undefined, onUncertain: () => undefined },
  });
  connection.start();
  socket.open();
  return { connection, socket };
}

describe('spojení se službou v náhledu jen pro čtení', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

  it('žádný příkaz (vstup, zavření, kopírka, brzdy) na socket neodejde', async () => {
    const { connection, socket } = await connect(true);
    for (const command of [{ op: 'entry' }, { op: 'flatten' }, { op: 'copier-arm' }, { op: 'copier-disarm' }, { op: 'copier-kill' }, { op: 'trading-halt', on: true }, { op: 'risk-set' }]) {
      const reply = await connection.send(command);
      expect(reply).toMatchObject({ ok: false, sent: false });
      expect(reply.error).toContain('Náhled jen pro čtení');
    }
    expect(socket.sent.filter((item) => item.command)).toEqual([]);
  });

  it('spárování zařízení z náhledu neotevře spojení', async () => {
    vi.resetModules(); vi.stubEnv('VITE_PREVIEW_READONLY', '1'); vi.stubGlobal('window', { location: { origin: 'http://localhost:5273' } });
    const link = await import('../lib/rithmicDeviceLink');
    let opened = 0;
    const reply = await link.pairRithmicDevice({ endpoint: 'wss://mac.example.ts.net', code: 'ABCD1234', name: 'x', socketFactory: () => { opened += 1; return {} as never; } });
    expect(reply).toEqual({ ok: false, error: 'Náhled jen pro čtení — nic se neodeslalo.' });
    expect(opened).toBe(0);
  });

  it('čtecí dotaz projde', async () => {
    const { connection, socket } = await connect(true);
    void connection.send({ op: 'copier-status' });
    expect(socket.sent.filter((item) => item.command).map((item) => item.command!.op)).toEqual(['copier-status']);
  });

  it('bez proměnné se nic nemění: příkaz odejde jako dřív', async () => {
    const { connection, socket } = await connect(false);
    void connection.send({ op: 'flatten' });
    expect(socket.sent.filter((item) => item.command).map((item) => item.command!.op)).toEqual(['flatten']);
  });
});
