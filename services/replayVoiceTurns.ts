import type { ReplaySight } from './replaySight';

export type VoicePhase = 'connecting' | 'listening' | 'user' | 'thinking' | 'speaking';
export type VoiceUI = {
  phase: VoicePhase;
  text?: string;
  reply?: string;
  image?: boolean;
  reason?: string;
  noInputTranscript?: boolean;
};
export type VoiceResult = {
  text: string;
  reply: string;
  time: number;
  created: number;
  image: boolean;
  close?: number;
};
export type VoiceCallbacks = {
  capture: (imageLimit: number) => ReplaySight;
  display: (value: VoiceUI) => void;
  save: (turn: VoiceResult) => void;
};
type Exchange = {
  input: string;
  token: string;
  response?: string;
  transcript?: string;
  reply: string;
  time: number;
  created: number;
  image: boolean;
  reason?: string;
  close?: number;
  started?: boolean;
  stopped?: boolean;
  done?: boolean;
};
type Channel = {
  send: (msg: string) => void;
  maxSize: () => number;
  fail: (reason: string) => void;
  connected: () => void;
};
type Event = {
  type: string;
  item_id?: string;
  item?: { id?: string };
  response_id?: string;
  response?: { id: string; status: string; metadata?: { replay_turn?: string } };
  transcript?: string;
  delta?: string;
  session?: {
    audio?: { input?: { turn_detection?: { create_response?: boolean }; transcription?: object | null } };
  };
  error?: { code?: string };
};
const encoder = new TextEncoder();
const bytes = (s: string) => encoder.encode(s).length;
const noTranscript = 'Hlasová otázka bez přepisu';

// One manually requested response per committed microphone turn. A server-side
// interruption cancels audio and truncates its unplayed tail on the WebRTC peer.
export function voiceTurns(cb: VoiceCallbacks, channel: Channel) {
  let active: Exchange | undefined;
  let previousItems: string[] = [];
  let waitingFor: string | undefined;
  let serial = 0;
  let listening = false;
  let speaking = false;
  let noInputTranscript = false;
  let closed = false;
  const seen = new Set<string>();
  const early = new Map<string, string>();
  const late = new Map<string, { turn: Exchange; timer: ReturnType<typeof setTimeout> }>();
  let timer: ReturnType<typeof setTimeout>;
  const send = (data: object) => channel.send(JSON.stringify(data));
  function display() {
    cb.display({
      phase: speaking
        ? 'user'
        : active
          ? active.started && !active.stopped
            ? 'speaking'
            : 'thinking'
          : 'listening',
      text: active?.transcript,
      reply: active?.reply,
      image: active?.image,
      reason: active?.reason,
      noInputTranscript,
    });
  }
  function commit(t: Exchange) {
    const pending = late.get(t.input);
    if (pending) {
      clearTimeout(pending.timer);
      late.delete(t.input);
    }
    cb.save({
      text: t.transcript || noTranscript,
      reply: t.reply.trim(),
      time: t.time,
      created: t.created,
      image: t.image,
      close: t.close,
    });
  }
  function reset() {
    clearTimeout(timer);
    active = undefined;
    waitingFor = undefined;
  }
  function finish() {
    const t = active;
    if (!t?.done || !t.started || !t.stopped) return;
    if (!t.reply.trim()) return channel.fail('Chybí přepis hlasové odpovědi.');
    reset();
    if (t.transcript || noInputTranscript) commit(t);
    else late.set(t.input, { turn: t, timer: setTimeout(() => commit(t), 6000) });
    display();
  }
  function ask(input: string) {
    if (!listening || seen.has(input)) return;
    seen.add(input);
    reset();
    speaking = false;
    const token = 'r' + ++serial;
    const max = Math.min(channel.maxSize() || 64000, 220000);
    const sight = cb.capture(Math.max(0, max - 1024));
    const message = (id: string, content: object[]) =>
      JSON.stringify({
        type: 'conversation.item.create',
        item: { type: 'message', id, role: 'user', content },
      });
    const text = message('item_state_' + token, [
      { type: 'input_text', text: 'Stav Replaye (data k otázce)\n' + sight.context },
    ]);
    const image =
      sight.image && message('item_chart_' + token, [{ type: 'input_image', image_url: sight.image }]);
    if (bytes(text) > max || (image && bytes(image) > max)) {
      channel.fail('Podklady se nevešly do hlasového spojení. Zkus textový chat.');
      return;
    }
    // Delete stale snapshots to keep later turns focused on the newest chart.
    for (const id of previousItems) send({ type: 'conversation.item.delete', item_id: id });
    previousItems = ['item_state_' + token];
    if (image) previousItems.push('item_chart_' + token);
    waitingFor = previousItems.at(-1);
    active = {
      token,
      input,
      time: sight.time,
      created: Date.now(),
      transcript: early.get(input),
      reply: '',
      image: !!image,
      reason: sight.reason,
      close: sight.lastClose,
    };
    early.delete(input);
    timer = setTimeout(() => channel.fail('Hlasová odpověď se přerušila.'), 90000);
    channel.send(text);
    if (image) channel.send(image);
    display();
  }
  function receive(event: Event) {
    if (closed) return;
    if (event.type === 'session.created') {
      if (event.session?.audio?.input?.turn_detection?.create_response !== false) {
        return channel.fail('Hovor nelze bezpečně spojit s grafem. Zkontroluj nastavení detekce řeči.');
      }
      listening = true;
      noInputTranscript = event.session.audio.input.transcription === null;
      channel.connected();
      display();
      return;
    }
    if (event.type === 'error') {
      return channel.fail(
        event.error?.code === 'rate_limit_exceeded'
          ? 'OpenAI dosáhlo limitu. Ověř kredit nebo zkus později.'
          : 'OpenAI přerušilo hlasový rozhovor. Zkus nový hovor.',
      );
    }
    if (!listening) return;
    const id = event.item_id;
    if (event.type === 'input_audio_buffer.speech_started') {
      reset();
      speaking = true;
      display();
    } else if (event.type === 'input_audio_buffer.speech_stopped') {
      speaking = false;
    } else if (event.type === 'input_audio_buffer.committed' && id) {
      ask(id);
    } else if (
      id &&
      [
        'conversation.item.input_audio_transcription.completed',
        'conversation.item.input_audio_transcription.failed',
      ].includes(event.type)
    ) {
      const t = late.get(id)?.turn ?? (active?.input === id ? active : undefined);
      const text = event.transcript?.trim().slice(0, 4000) || noTranscript;
      if (t) {
        t.transcript = text;
        if (late.has(id)) commit(t);
        else display();
      } else if (!seen.has(id) && early.size < 8) early.set(id, text);
    } else if (
      active &&
      waitingFor &&
      event.item?.id === waitingFor &&
      ['conversation.item.added', 'conversation.item.done'].includes(event.type)
    ) {
      waitingFor = undefined;
      send({ type: 'response.create', response: { metadata: { replay_turn: active.token } } });
    } else if (
      active &&
      event.type === 'response.created' &&
      event.response?.metadata?.replay_turn === active.token
    ) {
      active.response = event.response.id;
    } else if (active?.response && event.type === 'response.done' && event.response?.id === active.response) {
      if (event.response.status === 'completed') {
        active.done = true;
        finish();
      } else if (event.response.status === 'cancelled') {
        reset();
        display();
      } else channel.fail('Hlasová odpověď nedorazila celá. Zkus nový hovor.');
    } else if (active?.response && event.response_id === active.response) {
      if (event.type === 'response.output_audio_transcript.delta') {
        active.reply += event.delta ?? '';
      } else if (event.type === 'response.output_audio_transcript.done') {
        active.reply = event.transcript ?? active.reply;
      } else if (event.type === 'output_audio_buffer.started') active.started = true;
      else if (event.type === 'output_audio_buffer.cleared') reset();
      else if (event.type === 'output_audio_buffer.stopped') {
        active.stopped = true;
        finish();
      } else return;
      display();
    }
  }
  return {
    receive,
    dispose: () => {
      if (closed) return;
      closed = true;
      reset();
      for (const { turn } of late.values()) commit(turn);
      early.clear();
      seen.clear();
    },
  };
}
