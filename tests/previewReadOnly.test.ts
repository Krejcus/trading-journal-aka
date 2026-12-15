import { describe, expect, it, vi } from 'vitest';
import { installPreviewReadOnly, previewAllowsCommand, previewAllowsRequest, previewReadOnlyFrom } from '../lib/previewReadOnly';

describe('náhled jen pro čtení', () => {
  it('je zapnutý jen ve vývojovém běhu s výslovnou proměnnou', () => {
    const on = { DEV: true, VITE_PREVIEW_READONLY: '1' };
    expect(previewReadOnlyFrom(on, 'http://localhost:5273')).toBe(true);
    expect(previewReadOnlyFrom({ DEV: false, VITE_PREVIEW_READONLY: '1' }, 'http://localhost:5273')).toBe(false);
    expect(previewReadOnlyFrom({ DEV: true }, 'http://localhost:5273')).toBe(false);
    expect(previewReadOnlyFrom({ DEV: true, VITE_PREVIEW_READONLY: 'true' }, 'http://localhost:5273')).toBe(false);
    expect(previewReadOnlyFrom(undefined, 'http://localhost:5273')).toBe(false);
    expect(previewReadOnlyFrom(on, null)).toBe(false);
  });

  it('na adrese skutečné appky se nezapne ani s proměnnou (brzdy musí zůstat)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const origin of ['http://localhost:3000', 'http://127.0.0.1:3000', 'https://alphatrade-mentor-15.vercel.app']) {
      expect(previewReadOnlyFrom({ DEV: true, VITE_PREVIEW_READONLY: '1' }, origin)).toBe(false);
    }
    expect(error).toHaveBeenCalledTimes(3);
    error.mockRestore();
  });

  it('pustí jen čtecí dotazy na službu; obchodní příkazy, kopírku ani brzdy ne', () => {
    for (const op of ['copier-status', 'risk-status', 'lookup']) expect(previewAllowsCommand(op)).toBe(true);
    for (const op of ['entry', 'flatten', 'cancel', 'move', 'move-legs', 'protect', 'replace-entry', 'copier-arm', 'copier-disarm', 'copier-kill',
      'copier-lock-day', 'copier-groups', 'copier-flatten', 'trading-halt', 'risk-set', 'risk-lock-day', 'ack', 'refresh-accounts', 'alerts-set', 'neznámý', undefined, 7]) {
      expect(previewAllowsCommand(op)).toBe(false);
    }
  });

  it('pustí čtení a přihlášení, zápisy do databáze, RPC, úložiště i API ne', () => {
    expect(previewAllowsRequest('GET', 'https://x.supabase.co/rest/v1/trades?select=*')).toBe(true);
    expect(previewAllowsRequest(undefined, '/api/news')).toBe(true);
    expect(previewAllowsRequest('POST', 'https://x.supabase.co/auth/v1/token?grant_type=refresh_token')).toBe(true);
    for (const [method, url] of [['POST', 'https://x.supabase.co/rest/v1/trades'], ['PATCH', 'https://x.supabase.co/rest/v1/trades?id=eq.1'],
      ['DELETE', 'https://x.supabase.co/rest/v1/trades?id=eq.1'], ['POST', 'https://x.supabase.co/rest/v1/rpc/save_day'], ['PUT', 'https://x.supabase.co/storage/v1/object/a/b.png'],
      ['POST', '/api/push'], ['post', 'https://x.supabase.co/functions/v1/anything'], ['POST', 'https://x.supabase.co/rest/v1/auth/v1/x'],
      ['POST', 'https://x.supabase.co/auth/v1/logout?scope=global'], ['PUT', 'https://x.supabase.co/auth/v1/user']]) {
      expect(previewAllowsRequest(method, url)).toBe(false);
    }
  });

  it('obalený fetch zápis odmítne a čtení předá dál', async () => {
    const real = vi.fn(async () => new Response('ok'));
    const open = vi.fn();
    const target = { fetch: real, XMLHttpRequest: { prototype: { open } }, navigator: { sendBeacon: () => true } } as unknown as Window & typeof globalThis;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    installPreviewReadOnly(target);
    await expect(target.fetch('https://x.supabase.co/rest/v1/trades', { method: 'POST' })).rejects.toThrow('Náhled jen pro čtení');
    await expect(target.fetch(new Request('https://x.supabase.co/rest/v1/trades', { method: 'DELETE' }))).rejects.toThrow();
    expect(real).not.toHaveBeenCalled();
    await target.fetch('https://x.supabase.co/rest/v1/trades');
    expect(real).toHaveBeenCalledTimes(1);
    expect(() => target.XMLHttpRequest.prototype.open.call({}, 'POST', '/api/x')).toThrow();
    target.XMLHttpRequest.prototype.open.call({}, 'GET', '/api/x');
    expect(open).toHaveBeenCalledTimes(1);
    expect(target.navigator.sendBeacon('/x')).toBe(false);
    warn.mockRestore();
  });
});
