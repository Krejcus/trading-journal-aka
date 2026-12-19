import { afterEach, describe, expect, it, vi } from 'vitest';
import { voiceTurns, type VoiceResult } from '../services/replayVoiceTurns';

const photo = 'data:image/jpeg;base64,/9j/2Q==';
function setup(configured = true) {
  const events: any[] = [];
  const results: VoiceResult[] = [];
  const display = vi.fn(),
    fail = vi.fn(),
    connected = vi.fn();
  const capture = vi.fn((_limit: number) => ({
    time: 542,
    context: '{"cursor":542}',
    drawings: 1,
    decisions: 1,
    image: photo,
    lastClose: 100,
  }));
  const controller = voiceTurns(
    { display, capture, save: (t) => results.push(t) },
    {
      send: (s) => events.push(JSON.parse(s)),
      maxSize: () => 64000,
      fail,
      connected,
    },
  );
  const accept = controller.receive;
  const connect = () =>
    accept({
      type: 'session.created',
      session: { audio: { input: { turn_detection: { create_response: false } } } },
    });
  if (configured) connect();
  const ask = (id = 'a') => accept({ type: 'input_audio_buffer.committed', item_id: id });
  const asr = (id = 'a', transcript = 'Co vidíš?') =>
    accept({ type: 'conversation.item.input_audio_transcription.completed', item_id: id, transcript });
  const ack = (id = 'item_chart_r1') => accept({ type: 'conversation.item.added', item: { id } });
  const start = (n = 1) => {
    const id = 'reply' + n;
    ack('item_chart_r' + n);
    accept({
      type: 'response.created',
      response: { id, metadata: { replay_turn: 'r' + n }, status: 'in_progress' },
    });
    accept({ type: 'output_audio_buffer.started', response_id: id });
    accept({ type: 'response.output_audio_transcript.delta', response_id: id, delta: 'První' });
    accept({ type: 'response.output_audio_transcript.done', response_id: id, transcript: 'Hotovo ' + n });
  };
  const finish = (n = 1, status = 'completed') =>
    accept({ type: 'response.done', response: { id: 'reply' + n, status } });
  const stop = (n = 1) => accept({ type: 'output_audio_buffer.stopped', response_id: 'reply' + n });
  return {
    events,
    results,
    display,
    capture,
    fail,
    connected,
    ask,
    asr,
    ack,
    accept,
    connect,
    start,
    finish,
    stop,
    dispose: controller.dispose,
  };
}
afterEach(() => vi.useRealTimers());

describe('Replay Mentor · obousměrný hlas', () => {
  it('does not open a microphone or send a response if automatic model replies are enabled', () => {
    const f = setup(false);
    f.accept({
      type: 'session.created',
      session: { audio: { input: { turn_detection: { create_response: true } } } },
    });
    f.ask();
    expect(f.connected).not.toHaveBeenCalled();
    expect(f.fail).toHaveBeenCalledOnce();
    expect(f.events).toEqual([]);
  });
  it('captures exactly once for each committed turn and waits for the image acknowledgement', () => {
    const f = setup();
    f.accept({ type: 'input_audio_buffer.speech_started' });
    f.accept({ type: 'input_audio_buffer.speech_stopped' });
    expect(f.capture).not.toHaveBeenCalled();
    f.ask();
    f.ask();
    f.ack('item_state_r1');
    expect(f.capture).toHaveBeenCalledExactlyOnceWith(62976);
    expect(f.events).toHaveLength(2);
    expect(f.events[0].item.content[0].text).toContain('542');
    expect(f.events[1].item.content).toEqual([{ type: 'input_image', image_url: photo }]);
    f.ack();
    f.ack();
    expect(f.events[2]).toEqual({ type: 'response.create', response: { metadata: { replay_turn: 'r1' } } });
    expect(f.events).toHaveLength(3);
    f.dispose();
  });
  it('waits for playback in addition to response.done before storing a voice pair', () => {
    const f = setup();
    f.ask();
    f.asr();
    f.start();
    f.finish();
    expect(f.results).toHaveLength(0);
    f.stop();
    f.stop();
    expect(f.results).toEqual([
      expect.objectContaining({ text: 'Co vidíš?', reply: 'Hotovo 1', time: 542, image: true }),
    ]);
    expect(f.display).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'listening' }));
    f.dispose();
  });
  it('accepts a transcript arriving before commit or after a later question without crossing them', () => {
    const f = setup();
    f.ask();
    f.start();
    f.stop();
    f.finish();
    f.asr('b', 'Další otázka');
    f.ask('b');
    expect(f.results).toHaveLength(0);
    f.asr('a', 'Pozdní přepis');
    f.start(2);
    f.finish(2);
    f.stop(2);
    expect(f.results.map((t) => [t.text, t.reply])).toEqual([
      ['Pozdní přepis', 'Hotovo 1'],
      ['Další otázka', 'Hotovo 2'],
    ]);
    f.dispose();
  });
  it('barge-in drops unplayed speech and removes a stale screenshot before providing new data', () => {
    const f = setup();
    f.ask();
    f.asr();
    f.start();
    f.finish();
    f.accept({ type: 'input_audio_buffer.speech_started' });
    f.capture.mockReturnValueOnce({
      time: 602,
      context: '{"cursor":602}',
      drawings: 2,
      decisions: 1,
      image: photo,
      lastClose: 103,
    });
    f.ask('b');
    f.stop(1);
    f.finish(1, 'cancelled');
    expect(f.events.slice(3, 5)).toEqual([
      { type: 'conversation.item.delete', item_id: 'item_state_r1' },
      { type: 'conversation.item.delete', item_id: 'item_chart_r1' },
    ]);
    expect(f.events[5].item.content[0].text).toContain('602');
    f.asr('b');
    f.start(2);
    f.finish(2);
    f.stop(2);
    expect(f.results.map((t) => [t.time, t.reply])).toEqual([[602, 'Hotovo 2']]);
    f.dispose();
  });
  it('does not record truncated or cancelled answers, including a late transcript', () => {
    const f = setup();
    f.ask();
    f.start();
    f.finish(1, 'cancelled');
    f.stop();
    f.asr();
    f.ask('b');
    f.start(2);
    f.accept({ type: 'output_audio_buffer.cleared', response_id: 'reply2' });
    f.finish(2);
    f.stop(2);
    f.dispose();
    expect(f.results).toHaveLength(0);
  });
  it('times out missing transcripts honestly and ignores all post-disconnect events', () => {
    vi.useFakeTimers();
    const f = setup();
    f.ask();
    f.start();
    f.finish();
    f.stop();
    vi.advanceTimersByTime(6001);
    expect(f.results[0].text).toContain('bez přepisu');
    f.dispose();
    f.ask('b');
    f.asr();
    expect(f.capture).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('shows missing transcription and saves the completed answer without inventing user words', () => {
    vi.useFakeTimers();
    const f = setup(false);
    f.accept({
      type: 'session.created',
      session: { audio: { input: { turn_detection: { create_response: false }, transcription: null } } },
    });
    expect(f.display).toHaveBeenLastCalledWith(expect.objectContaining({ noInputTranscript: true }));
    f.ask();
    f.start();
    f.finish();
    f.stop();
    expect(f.results).toEqual([
      expect.objectContaining({ text: 'Hlasová otázka bez přepisu', reply: 'Hotovo 1' }),
    ]);
    expect(vi.getTimerCount()).toBe(0);
    f.dispose();
  });
  it('rejects a payload that exceeds the data channel in UTF-8 bytes', () => {
    const f = setup();
    f.capture.mockReturnValueOnce({
      time: 1,
      context: 'ř'.repeat(33000),
      drawings: 0,
      decisions: 0,
      image: photo,
      lastClose: 2,
    });
    f.ask();
    expect(f.events).toEqual([]);
    expect(f.fail).toHaveBeenCalledOnce();
    f.dispose();
  });
  it('supports turns with time-filtered data only', () => {
    const f = setup();
    f.capture.mockReturnValueOnce({
      time: 1,
      context: '{}',
      drawings: 0,
      decisions: 0,
      image: undefined,
      lastClose: 2,
    });
    f.ask();
    expect(f.events).toHaveLength(1);
    f.ack('item_state_r1');
    expect(f.events.at(-1).type).toBe('response.create');
    f.dispose();
  });
});
