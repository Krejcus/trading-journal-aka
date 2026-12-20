import { mentorInstructions } from './replayMentor';

const base = 'http://127.0.0.1:11434/api/';
const allowedModel = (name: string) => /^[\w./:-]+$/.test(name) && !/cloud/i.test(name);
async function request(path: string, signal: AbortSignal, body?: object) {
  const response = await fetch(base + path, {
    signal,
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    ...(body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  if (!response.ok) throw Error('Služba neodpověděla.');
  return response.json();
}
export async function installedModels(signal: AbortSignal): Promise<string[]> {
  const data = await request('tags', signal);
  return data.models
    .filter(
      (m: { name: string; remote_host?: string; remote_model?: string }) =>
        typeof m.name === 'string' && allowedModel(m.name) && !m.remote_host && !m.remote_model,
    )
    .map((m: { name: string }) => m.name);
}
export async function askLocal(model: string, prompt: string, signal: AbortSignal): Promise<string> {
  if (!allowedModel(model)) throw Error('Model není lokální.');
  const info = await request('show', signal, { model });
  if (!info.model_info || info.remote_host || info.remote_model) throw Error('Chybí místní model.');
  const data = await request('chat', signal, {
    model,
    stream: false,
    options: { temperature: 0.2 },
    messages: [
      { role: 'system', content: mentorInstructions },
      { role: 'user', content: prompt },
    ],
  });
  if (typeof data.message?.content !== 'string' || !data.message.content.trim()) throw Error('Prázdná odpověď.');
  return data.message.content.trim().slice(0, 6000);
}
