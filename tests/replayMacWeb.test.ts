import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { admitWeb, createMacKeys } from '../server/replayMacWeb';
import { chartOrigin, personalOrigin, runHeader, webPath } from '../services/replayMac';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'astra-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.unstubAllGlobals(); vi.resetModules(); });

describe('Klíče trvalého připojení', () => {
  it('na disku je jen otisk, klíč přežije restart a po odpojení neplatí', () => {
    const file = join(dir, 'karty.json'), key = createMacKeys(file).create();
    expect(readFileSync(file, 'utf8')).not.toContain(key);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const again = createMacKeys(file);
    expect(again.has(key)).toBe(true);
    expect(again.has('0'.repeat(64))).toBe(false);
    expect(again.has(undefined)).toBe(false);
    again.forget(key);
    expect(createMacKeys(file).has(key)).toBe(false);
  });
});

describe('Přístup webu k Astře', () => {
  let server: Server, url = '', key = '';
  beforeEach(async () => {
    const keys = createMacKeys(join(dir, 'karty.json'));
    key = keys.create();
    server = createServer((req, res) => { if (admitWeb(req, res, keys, 'run1')) res.end('ok'); });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterEach(() => new Promise(done => server.close(done)));
  const call = (origin: string, bearer: string, method = 'POST') =>
    fetch(url, { method, headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + bearer }, ...(method === 'POST' ? { body: '{}' } : {}) });

  it('pustí jen produkční web s platným klíčem', async () => {
    const ok = await call(chartOrigin, key);
    expect([ok.status, ok.headers.get('access-control-allow-origin'), ok.headers.get(runHeader)]).toEqual([200, chartOrigin, 'run1']);
    const bad = await call(chartOrigin, '0'.repeat(64));
    expect([bad.status, await bad.json()]).toEqual([403, { error: 'bad_key' }]);
  });
  it('jiný web nedostane CORS ani s platným klíčem', async () => {
    for (const method of ['POST', 'OPTIONS']) {
      const response = await call('https://jiny.example', key, method);
      expect([response.status, response.headers.get('access-control-allow-origin')]).toEqual([403, null]);
    }
  });
  it('předběžný dotaz prohlížeče projde bez klíče', async () => {
    const response = await call(chartOrigin, '', 'OPTIONS');
    expect([response.status, response.headers.get('access-control-allow-headers')]).toEqual([204, 'Authorization, Content-Type']);
  });
});

describe('Obnovení spojení na webu', () => {
  const key = 'a'.repeat(64), name = 'alphatrade:astra-klic:filip';
  async function page(answer: (data: { mode: string }) => Response | Promise<Response>, saved: string | null = key) {
    const store = new Map(saved ? [[name, saved]] : []);
    const view = Object.assign(new EventTarget(), { location: { origin: chartOrigin } }) as EventTarget & { top?: unknown };
    view.top = view;
    vi.stubGlobal('window', view);
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    const request = vi.fn(async (_url: string, init: RequestInit) => answer(JSON.parse(String(init.body))));
    vi.stubGlobal('fetch', request);
    return { mac: await import('../services/replayMac'), request, store };
  }
  const reply = (run = 'run1', status = 200, body: object = { configured: true }) => Response.json(body, { status, headers: { [runHeader]: run } });
  const ask = { mode: 'aside', system: 's', message: 'm' }, calm = new AbortController().signal;

  it('připojí se samo s uloženým klíčem a pošle dotaz přímo', async () => {
    const { mac, request } = await page(() => reply());
    expect(await mac.resumeMac('filip')).toBe(true);
    expect((await mac.localModelRequest('filip', ask, calm)).status).toBe(200);
    expect(request.mock.calls[1][0]).toBe(personalOrigin + webPath);
    expect(request.mock.calls[1][1].headers).toMatchObject({ Authorization: 'Bearer ' + key });
  });
  it('bez klíče se na Mac vůbec nesahá', async () => {
    const { mac, request } = await page(() => reply(), null);
    expect(await mac.resumeMac('filip')).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
  it('vypnutá Astra klíč nesmaže, neplatný klíč ano', async () => {
    const off = await page(() => { throw TypeError('offline'); });
    expect(await off.mac.resumeMac('filip')).toBe(false);
    expect(off.store.get(name)).toBe(key);
    vi.resetModules();
    const bad = await page(() => reply('run1', 403, { error: 'bad_key' }));
    expect(await bad.mac.resumeMac('filip')).toBe(false);
    expect(bad.store.has(name)).toBe(false);
  });
  it('po restartu Astry starý rozhovor skončí a spojení jde navázat znovu', async () => {
    let run = 'run1';
    const { mac } = await page(() => reply(run));
    await mac.resumeMac('filip');
    run = 'run2';
    expect((await mac.localModelRequest('filip', ask, calm)).status).toBe(409);
    expect(mac.hasMac('filip')).toBe(false);
    expect(await mac.resumeMac('filip')).toBe(true);
  });
  it('zrušený dotaz spojení neukončí', async () => {
    const { mac } = await page(data => (data.mode === 'status' ? reply() : Promise.reject(Error('aborted'))));
    await mac.resumeMac('filip');
    await expect(mac.localModelRequest('filip', ask, AbortSignal.abort())).rejects.toThrow();
    expect(mac.hasMac('filip')).toBe(true);
  });
  it('odpojení zruší klíč na obou stranách a samo se neobnoví', async () => {
    const { mac, request, store } = await page(() => reply());
    await mac.resumeMac('filip');
    mac.forgetMac('filip');
    expect([mac.hasMac('filip'), store.has(name)]).toEqual([false, false]);
    expect(JSON.parse(String(request.mock.calls.at(-1)![1].body))).toEqual({ mode: 'forget' });
    expect(await mac.resumeMac('filip')).toBe(false);
  });
});
