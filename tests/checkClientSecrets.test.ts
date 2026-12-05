import { describe, expect, it } from 'vitest';
import { findSecrets } from '../scripts/check-client-secrets.mjs';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (role: string) => `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${b64({ iss: 'supabase', role })}.${'x'.repeat(43)}`;

describe('check-client-secrets', () => {
  it('chytí serverové klíče vložené do bundle', () => {
    expect(findSecrets(`const k="gsk_${'A'.repeat(40)}"`)).toContain('Groq API klíč');
    expect(findSecrets(`x="AIza${'b'.repeat(35)}"`)).toContain('Google / Gemini API klíč');
    expect(findSecrets(`"sk-ant-api03-${'c'.repeat(40)}"`)).toContain('Anthropic API klíč');
    expect(findSecrets(`k="sb_secret_${'d'.repeat(20)}"`)).toContain('Supabase secret klíč');
    expect(findSecrets(`k="${jwt('service_role')}"`)).toContain('JWT s rolí service_role');
  });

  it('nechá projít veřejný Supabase anon klíč a běžný minifikovaný kód', () => {
    expect(findSecrets(`createClient(u,"${jwt('anon')}")`)).toEqual([]);
    expect(findSecrets('.mask-image-linear-gradient-to-bottom-from-transparent-via-black-to-black{}')).toEqual([]);
    expect(findSecrets('function task_live_update_handler(){return "risk-management-settings-panel-collapsed-state-v2"}')).toEqual([]);
  });
});
