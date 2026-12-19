// Local preview only. The dedicated loopback server rejects remote or cross-origin requests.
export const supportsLocalModels = false;
export async function replayAccess(owner: string | null) {
  return owner === 'preview' && location.hostname === '127.0.0.1'
    ? { url: '/api/ai/replay-mentor', headers: {} }
    : null;
}
export function watchReplayOwner() { return () => {}; }
