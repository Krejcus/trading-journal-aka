// Vzhled obrazovky kopírky (15. 12. 2026): „classic“ = dosavadní, „glass“ = nová varianta podle pravidel skleněného
// vzhledu (data matná a hranatější, ovládání oblé). Čistě zobrazení: vzhled nemění data, akce ani jejich podmínky
// (INV-UI-01). Výchozí je classic; glass se zapne adresou `?copierLook=glass`, uloženou volbou, nebo ve vývojovém
// náhledu proměnnou VITE_COPIER_LOOK=glass.
export type CopierLook = 'classic' | 'glass';
export const COPIER_LOOK_KEY = 'at:copier:look';

const parse = (value: unknown): CopierLook | null => (value === 'glass' || value === 'classic' ? value : null);

export function copierLookFrom(input: { search?: string; stored?: string | null; env?: string }): CopierLook {
  const fromUrl = parse(new URLSearchParams(input.search ?? '').get('copierLook'));
  return fromUrl ?? parse(input.stored) ?? parse(input.env) ?? 'classic';
}

export function readCopierLook(): CopierLook {
  let stored: string | null = null;
  try { stored = window.localStorage.getItem(COPIER_LOOK_KEY); } catch { /* soukromé okno */ }
  try { return copierLookFrom({ search: window.location.search, stored, env: import.meta.env?.VITE_COPIER_LOOK }); } catch { return 'classic'; }
}
