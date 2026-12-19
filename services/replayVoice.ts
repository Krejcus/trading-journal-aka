import { cloudError, exchangeOffer, MentorFailure } from './replayCloud';
import { voiceTurns, type VoiceCallbacks } from './replayVoiceTurns';

export type MentorCall = { hangUp: (reason?: string) => void; mute: (muted: boolean) => void };
type Handlers = VoiceCallbacks & {
  end: (reason?: string) => void;
  level: (amount: number) => void;
};
const micStopped = 'Mikrofon se odpojil. Zkontroluj vstupní zařízení.';
const disconnected = 'Hlasové spojení se přerušilo. Zkus zavolat znovu.';

// This function runs only on the explicit call button, after the configuration check.
// A synchronous handle makes hanging up possible even inside a pending permission prompt.
export function startMentorCall(owner: string | null, cb: Handlers): MentorCall {
  let pc: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let mic: MediaStream | undefined;
  let audio: HTMLAudioElement | undefined;
  let meter: ReturnType<typeof setInterval>;
  let connectionTimer: ReturnType<typeof setTimeout>;
  const abort = new AbortController();
  const stopped = () => abort.signal.aborted;
  let connected = false;
  let muted = false;
  function enableMic() {
    for (const track of mic?.getAudioTracks() ?? []) track.enabled = connected && !muted && !stopped();
  }
  function hangUp(reason?: string) {
    if (stopped()) return;
    abort.abort();
    clearInterval(meter);
    clearTimeout(connectionTimer);
    mic?.getTracks().forEach((t) => t.stop());
    if (audio) {
      audio.pause();
      audio.srcObject = null;
    }
    channel?.close();
    pc?.getReceivers().forEach((r) => r.track?.stop());
    pc?.close();
    protocol.dispose();
    cb.level(0);
    cb.end(reason);
  }
  const protocol = voiceTurns(cb, {
    send: (message) => {
      if (!channel || channel.readyState !== 'open') throw new MentorFailure(disconnected);
      channel.send(message);
    },
    maxSize: () => pc?.sctp?.maxMessageSize || 64000,
    fail: hangUp,
    connected: () => {
      connected = true;
      clearTimeout(connectionTimer);
      enableMic();
    },
  });
  async function connect() {
    if (
      !window.isSecureContext ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof RTCPeerConnection === 'undefined'
    ) {
      throw new MentorFailure(
        'Hlas potřebuje WebRTC a mikrofon. Otevři Replay v prohlížeči přes HTTPS nebo localhost.',
      );
    }
    cb.display({ phase: 'connecting' });
    try {
      mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } catch (reason) {
      throw new MentorFailure(
        (reason as Error)?.name === 'NotAllowedError'
          ? 'Mikrofon není povolený. Povol ho v nastavení této stránky.'
          : 'Mikrofon nejde zapnout. Zkontroluj zařízení.',
      );
    }
    if (stopped()) {
      mic.getTracks().forEach((t) => t.stop());
      return;
    }
    enableMic();
    const track = mic.getAudioTracks()[0];
    if (!track || track.readyState === 'ended') throw new MentorFailure(micStopped);
    track.onended = () => hangUp(micStopped);
    connectionTimer = setTimeout(() => hangUp('Připojení hlasu trvalo příliš dlouho.'), 30000);
    pc = new RTCPeerConnection();
    const peer = pc;
    peer.onconnectionstatechange = () => {
      if (['closed', 'failed', 'disconnected'].includes(peer.connectionState)) hangUp(disconnected);
    };
    peer.oniceconnectionstatechange = () => {
      if (['failed', 'closed'].includes(peer.iceConnectionState)) hangUp(disconnected);
    };
    audio = new Audio();
    audio.autoplay = true;
    peer.ontrack = (event) => {
      if (stopped() || !audio || event.track.kind !== 'audio') return;
      audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
      event.track.onended = () => hangUp(disconnected);
      void audio
        .play()
        .catch(() => hangUp('Prohlížeč nepovolil přehrávání zvuku. Povol zvuk a zavolej znovu.'));
    };
    peer.addTrack(track, mic);
    channel = peer.createDataChannel('oai-events', { ordered: true });
    channel.onclose = channel.onerror = () => hangUp(disconnected);
    channel.onmessage = (event) => {
      if (stopped()) return;
      try {
        protocol.receive(JSON.parse(event.data));
      } catch (reason) {
        hangUp(cloudError(reason));
      }
    };
    const offer = await peer.createOffer();
    if (stopped()) return;
    await peer.setLocalDescription(offer);
    if (!offer.sdp || stopped()) return hangUp(disconnected);
    const sdp = await exchangeOffer(owner, offer.sdp, abort.signal);
    if (stopped()) return;
    await peer.setRemoteDescription({ type: 'answer', sdp });
    if (stopped()) return;
    let sampling = false;
    meter = setInterval(async () => {
      if (sampling || stopped() || !connected) return;
      sampling = true;
      try {
        const stats = await peer.getStats();
        let value = 0;
        stats.forEach((r) => {
          if (r.kind === 'audio' && (r.type === 'inbound-rtp' || (!muted && r.type === 'media-source'))) {
            value = Math.max(value, Number(r.audioLevel) || 0);
          }
        });
        if (!stopped()) cb.level(Math.min(1, Math.sqrt(value) * 1.6));
      } catch {
        /* Audio level is cosmetic. */
      } finally {
        sampling = false;
      }
    }, 100);
  }
  const leave = () => hangUp('Hovor skončil při opuštění Replaye.');
  window.addEventListener('pagehide', leave, { signal: abort.signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) leave();
    },
    { signal: abort.signal },
  );
  void connect().catch((error) => hangUp(cloudError(error)));
  return {
    hangUp,
    mute: (value) => {
      muted = value;
      enableMic();
    },
  };
}
