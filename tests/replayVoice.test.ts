import { afterEach, describe, expect, it, vi } from 'vitest';
import { startMentorCall } from '../services/replayVoice';
import { exchangeOffer } from '../services/replayCloud';

vi.mock('../services/replayAccess', () => ({ replayAccess: vi.fn() }));
vi.mock('../services/replayCloud', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/replayCloud')>()),
  exchangeOffer: vi.fn(),
}));

const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
};
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function fixture() {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const window = Object.assign(new EventTarget(), { isSecureContext: true });
  const input = {
    enabled: true,
    readyState: 'live',
    onended: undefined as (() => void) | undefined,
    stop: vi.fn(),
  };
  const output = { kind: 'audio', stop: vi.fn() };
  const mic = { getTracks: () => [input], getAudioTracks: () => [input] };
  const getUserMedia = vi.fn(async () => mic);
  const channel = {
    readyState: 'open',
    send: vi.fn(),
    close: vi.fn(),
    onmessage: undefined as ((e: { data: string }) => void) | undefined,
    onerror: undefined as (() => void) | undefined,
  };
  const peer = {
    connectionState: 'connecting',
    addTrack: vi.fn(),
    close: vi.fn(),
    createOffer: vi.fn(async () => ({ type: 'offer', sdp: 'demo' })),
    setLocalDescription: vi.fn(),
    setRemoteDescription: vi.fn(),
    getReceivers: () => [{ track: output }],
    createDataChannel: vi.fn(() => channel),
    onconnectionstatechange: undefined as (() => void) | undefined,
    ontrack: undefined as ((e: object) => void) | undefined,
    getStats: vi.fn(async () => [{ kind: 'audio', type: 'media-source', audioLevel: 0.25 }]),
  };
  const audio = { pause: vi.fn(), play: vi.fn(async () => {}), srcObject: null };
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal(
    'Audio',
    class {
      constructor() {
        return audio;
      }
    },
  );
  vi.stubGlobal(
    'RTCPeerConnection',
    class {
      constructor() {
        return peer;
      }
    },
  );
  vi.mocked(exchangeOffer).mockResolvedValue('answer');
  const hooks = { display: vi.fn(), save: vi.fn(), capture: vi.fn(), level: vi.fn(), end: vi.fn() };
  const start = () => startMentorCall('owner', hooks);
  const accept = () =>
    channel.onmessage?.({
      data: JSON.stringify({
        type: 'session.created',
        session: { audio: { input: { turn_detection: { create_response: false } } } },
      }),
    });
  const drop = () => {
    peer.connectionState = 'disconnected';
    peer.onconnectionstatechange?.();
  };
  const hide = () => {
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  return { start, hooks, getUserMedia, input, output, channel, peer, audio, window, mic, accept, hide, drop };
}

describe('Replay Mentor · WebRTC a životnost mikrofonu', () => {
  it('does not request access in an insecure environment', async () => {
    const f = fixture();
    f.window.isSecureContext = false;
    f.start();
    await settle();
    expect(f.getUserMedia).not.toHaveBeenCalled();
    expect(f.hooks.end).toHaveBeenCalledWith(expect.stringContaining('HTTPS'));
    expect(exchangeOffer).not.toHaveBeenCalled();
  });
  it('reports a denied microphone without sending a WebRTC offer', async () => {
    const f = fixture();
    f.getUserMedia.mockRejectedValueOnce({ name: 'NotAllowedError' });
    f.start();
    await settle();
    expect(f.hooks.end).toHaveBeenCalledWith(expect.stringContaining('není povolený'));
    expect(exchangeOffer).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('releases tracks returned after cancelling the permission prompt', async () => {
    const f = fixture();
    const call = f.start();
    call.hangUp();
    await settle();
    expect(f.input.stop).toHaveBeenCalledOnce();
    expect(f.peer.addTrack).not.toHaveBeenCalled();
    expect(f.hooks.end).toHaveBeenCalledOnce();
  });
  it('gates audio until session verification and honors mute before and after the handshake', async () => {
    const f = fixture();
    const call = f.start();
    await settle();
    expect(f.getUserMedia).toHaveBeenCalledWith({ audio: expect.any(Object), video: false });
    expect(f.input.enabled).toBe(false);
    expect(f.peer.setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: 'answer' });
    call.mute(true);
    f.accept();
    expect(f.input.enabled).toBe(false);
    call.mute(false);
    expect(f.input.enabled).toBe(true);
    await vi.advanceTimersByTimeAsync(110);
    expect(f.hooks.level).toHaveBeenCalledWith(0.8);
    call.mute(true);
    expect(f.input.enabled).toBe(false);
    f.peer.ontrack?.({ track: f.output, streams: [{}] });
    expect(f.audio.play).toHaveBeenCalledOnce();
    call.hangUp();
    call.hangUp();
    expect(f.audio.pause).toHaveBeenCalledOnce();
    expect(f.audio.srcObject).toBeNull();
    expect(f.output.stop).toHaveBeenCalledOnce();
    expect(f.input.stop).toHaveBeenCalledOnce();
    expect(f.channel.close).toHaveBeenCalledOnce();
    expect(f.peer.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['hidden', 'pagehide', 'mic', 'channel', 'network', 'timeout'])(
    'tears down a call when %s',
    async (event) => {
      const f = fixture();
      f.start();
      await settle();
      if (event !== 'timeout') f.accept();
      if (event === 'hidden') f.hide();
      if (event === 'pagehide') f.window.dispatchEvent(new Event('pagehide'));
      if (event === 'mic') f.input.onended?.();
      if (event === 'channel') f.channel.onerror?.();
      if (event === 'network') f.drop();
      if (event === 'timeout') await vi.advanceTimersByTimeAsync(30001);
      expect(f.input.stop).toHaveBeenCalledOnce();
      expect(f.peer.close).toHaveBeenCalledOnce();
      expect(f.hooks.end).toHaveBeenCalledOnce();
      expect(f.hooks.save).not.toHaveBeenCalled();
      expect(vi.mocked(exchangeOffer).mock.calls[0][2].aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it('does not accept an answer arriving after hang-up', async () => {
    const f = fixture();
    let answer: (s: string) => void;
    vi.mocked(exchangeOffer).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const call = f.start();
    await settle();
    call.hangUp();
    answer!('late');
    await settle();
    expect(f.peer.setRemoteDescription).not.toHaveBeenCalled();
    expect(f.hooks.end).toHaveBeenCalledOnce();
    expect(f.input.stop).toHaveBeenCalledOnce();
  });
});
