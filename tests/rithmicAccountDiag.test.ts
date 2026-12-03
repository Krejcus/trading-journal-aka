import { beforeEach, describe, expect, it } from 'vitest';
import { logRithmicDiag, resetRithmicDiag, rithmicWireFields } from '../services/rithmic/rithmicAccountDiag';
import * as protobufNs from 'protobufjs/light';
import { decodeRithmicFrames, encodeRithmicFrame } from '../services/rithmic/rithmicCodec';

const protobuf = (protobufNs as unknown as { default?: typeof protobufNs }).default ?? protobufNs;

describe('diagnostika účtů z Rithmicu (jen log)', () => {
  beforeEach(() => resetRithmicDiag());

  it('rozebere všechna pole zprávy podle čísel polí, i bez schématu', () => {
    // 302 = RequestAccountList: pole user_type a user_msg jsou varint a text.
    const frame = encodeRithmicFrame(302, { user_msg: ['ahoj'], user_type: 3 });
    const fields = rithmicWireFields(frame.subarray(4));
    expect(fields.template_id).toBe(302);
    expect(fields.user_msg).toBe('ahoj');
    expect(fields.user_type).toBe(3);
  });

  it('zpráva 358 nese navíc všechna pole z drátu, i ta, která zúžené schéma nezná', () => {
    // Ruční protobuf: template_id 358, account_id, account_status (154003 = v RMS `status`) a neznámé pole 999 (varint).
    const writer = protobuf.Writer.create();
    writer.uint32((154467 << 3) | 0).int32(358);
    writer.uint32((154008 << 3) | 2).string('LFE025-TEST001');
    writer.uint32((154003 << 3) | 2).string('disabled');
    writer.uint32((999 << 3) | 0).int32(7);
    const body = writer.finish();
    const frame = new Uint8Array(4 + body.length);
    new DataView(frame.buffer).setInt32(0, body.length, false);
    frame.set(body, 4);
    const [message] = decodeRithmicFrames(frame);
    expect(message.templateId).toBe(358);
    expect(message.fields.account_id).toBe('LFE025-TEST001');
    expect(message.fields.account_status).toBeUndefined();
    expect(message.wire).toMatchObject({ account_id: 'LFE025-TEST001', status: 'disabled', f999: 7 });
    // Jiné šablony wire nenesou (diagnostika jen pro 358).
    expect(decodeRithmicFrames(encodeRithmicFrame(302, { user_msg: ['x'] }))[0].wire).toBeUndefined();
  });

  it('píše jen při změně mimo pole hýbající se s cenou a bez osobních údajů', () => {
    const lines: string[] = [];
    const log = (line: string) => lines.push(line);
    const base = { account_id: 'A1', closed_position_pnl: '-1184', rms_account_commission: '35.88', open_position_pnl: '12.5', account_balance: '48000', first_name: 'Jméno' };
    expect(logRithmicDiag('pnl', 'A1', base, log)).toBe(true);
    // Jen otevřený P&L a zůstatek (cena) — nic nového.
    expect(logRithmicDiag('pnl', 'A1', { ...base, open_position_pnl: '20', account_balance: '48010' }, log)).toBe(false);
    // Vyplnění změní uzavřený P&L a poplatky — zapíše.
    expect(logRithmicDiag('pnl', 'A1', { ...base, closed_position_pnl: '-1200', rms_account_commission: '36.66' }, log)).toBe(true);
    // Jiný účet má vlastní paměť.
    expect(logRithmicDiag('pnl', 'A2', base, log)).toBe(true);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('[rithmic-diag] pnl A1:');
    expect(lines[0]).toContain('rms_account_commission=35.88');
    expect(lines[0]).not.toContain('Jméno');
  });
});
