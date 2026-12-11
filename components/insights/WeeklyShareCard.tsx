/**
 * PNG karta týdenního rekapu (inspirace: sdílecí karty TradeZella). Pevné plátno 1200×630,
 * vždy tmavý design. Vykresluje se mimo obrazovku a html-to-image z ní udělá obrázek,
 * který se jen stáhne lokálně. Inline styly, ať export nezávisí na motivu stránky.
 */
import React from 'react';
import type { WeeklyRecap } from '../../lib/weeklyRecap';
import { fmtRShare, stripMoney, totalR } from '../../lib/weeklyShareCard';
import { fmtMoney } from './EdgeWidgets';

export const WEEKLY_CARD_W = 1200;
export const WEEKLY_CARD_H = 630;

const C = {
  bg: '#020617', panel: 'rgba(255,255,255,0.035)', border: 'rgba(148,163,184,0.16)',
  text: '#f1f5f9', muted: '#94a3b8', pos: '#34d399', neg: '#fb7185', accent: '#818cf8',
};
const TIP_COLOR = { avoid: '#fbbf24', stop: '#fb7185', focus: '#34d399', keep: '#38bdf8' } as const;
const TIP_MARK = { avoid: '!', stop: '■', focus: '▲', keep: '✓' } as const;

const dayLabel = (day: string, withYear = false) => {
  const [y, m, d] = day.split('-').map(Number);
  return withYear ? `${d}. ${m}. ${y}` : `${d}. ${m}.`;
};
const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v)} %`);
const pf = (v: number | null) => (v === null ? '–' : v === Infinity ? '∞' : v.toFixed(2).replace('.', ','));

const label: React.CSSProperties = { fontSize: 13, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: C.muted };
const panel: React.CSSProperties = { background: C.panel, border: `1px solid ${C.border}`, borderRadius: 20 };

export const WeeklyShareCard: React.FC<{ recap: WeeklyRecap; hideMoney: boolean }> = ({ recap: r, hideMoney }) => {
  const m = r.metrics;
  const sumR = totalR(m.avgR, m.rCoverage);
  const headline = hideMoney ? sumR : m.net;
  const headColor = headline === null ? C.text : headline >= 0 ? C.pos : C.neg;
  const maxAbs = Math.max(1, ...r.days.map(d => Math.abs(d.net)));
  const tips = r.tips.map(t => ({ ...t, text: hideMoney ? stripMoney(t.text) : t.text }));

  const stat = (name: string, value: string, color = C.text) => (
    <div style={{ ...panel, padding: '14px 18px', flex: 1, minWidth: 0 }}>
      <div style={label}>{name}</div>
      <div style={{ fontSize: 30, fontWeight: 900, color, marginTop: 4, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{value}</div>
    </div>
  );

  return (
    <div style={{
      width: WEEKLY_CARD_W, height: WEEKLY_CARD_H, boxSizing: 'border-box', padding: '40px 48px', color: C.text,
      fontFamily: 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif', display: 'flex', flexDirection: 'column', gap: 22,
      background: 'radial-gradient(circle at 12% 0%, #1e1b4b 0, transparent 40%), radial-gradient(circle at 95% 100%, #052e2b 0, transparent 38%), #020617',
    }}>
      {/* Hlavička: týden + hlavní číslo */}
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 24 }}>
        <div>
          <div style={{ ...label, color: C.accent }}>Týdenní review</div>
          <div style={{ fontSize: 40, fontWeight: 900, marginTop: 6, letterSpacing: '-0.01em' }}>{dayLabel(r.monday)} – {dayLabel(r.sunday, true)}</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={label}>{hideMoney ? 'Výsledek v R' : 'Čistý P&L'}</div>
          <div style={{ fontSize: 56, fontWeight: 900, lineHeight: 1.05, color: headColor, fontVariantNumeric: 'tabular-nums' }}>
            {hideMoney ? fmtRShare(sumR, 1) : fmtMoney(m.net)}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 14 }}>
        {stat('Win rate', pct(m.winRate))}
        {stat('Ø R', fmtRShare(m.avgR), m.avgR === null ? C.text : m.avgR >= 0 ? C.pos : C.neg)}
        {stat('Obchody / dny', `${m.trades} / ${r.tradingDays}`)}
        {hideMoney ? stat('Profit factor', pf(m.profitFactor)) : stat('Ø na obchod', fmtMoney(m.avg), m.avg >= 0 ? C.pos : C.neg)}
      </div>

      <div style={{ display: 'flex', gap: 18, flex: 1, minHeight: 0 }}>
        {/* Levý sloupec: P&L po dnech + nejlepší setup */}
        <div style={{ width: 430, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ ...panel, padding: '14px 16px 10px', flex: 1, display: 'flex', flexDirection: 'column' }}>
            <div style={label}>P&L po dnech</div>
            <div style={{ flex: 1, display: 'flex', gap: 10, marginTop: 8 }}>
              {r.days.map(d => {
                const h = d.trades ? Math.max(4, (Math.abs(d.net) / maxAbs) * 46) : 0;
                return (
                  <div key={d.day} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div style={{ position: 'relative', width: '100%', flex: 1 }}>
                      <div style={{ position: 'absolute', left: 0, right: 0, top: '50%', height: 1, background: 'rgba(255,255,255,0.12)' }} />
                      {d.trades > 0 && (
                        <div style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', width: 26, borderRadius: 6, height: `${h}%`, top: d.net >= 0 ? `${50 - h}%` : '50%', background: d.net >= 0 ? '#10b981' : '#f43f5e' }} />
                      )}
                    </div>
                    <div style={{ fontSize: 13, fontWeight: d.trades ? 800 : 500, color: d.trades ? C.text : C.muted }}>{d.label}</div>
                    {!hideMoney && <div style={{ fontSize: 11, fontWeight: 700, color: !d.trades ? 'transparent' : d.net >= 0 ? C.pos : C.neg, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{d.trades ? fmtMoney(d.net) : '·'}</div>}
                  </div>
                );
              })}
            </div>
          </div>
          <div style={{ ...panel, padding: '12px 16px', display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <div style={label}>Nejlepší setup</div>
              <div style={{ fontSize: 20, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.bestSetup?.key ?? '–'}</div>
            </div>
            {r.bestSetup && (
              <div style={{ fontSize: 16, fontWeight: 800, color: C.pos, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                {hideMoney ? `${r.bestSetup.trades} obch.` : `${fmtMoney(r.bestSetup.net)} · ${r.bestSetup.trades} obch.`}
              </div>
            )}
          </div>
        </div>

        {/* Pravý sloupec: rizikové vzorce + Na příští týden */}
        <div style={{ ...panel, flex: 1, minWidth: 0, padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div style={label}>Rizikové vzorce týdne</div>
            {r.patterns.length ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                {r.patterns.slice(0, 4).map(p => (
                  <span key={p.kind} style={{ fontSize: 15, fontWeight: 700, color: '#fda4af', background: 'rgba(244,63,94,0.12)', border: '1px solid rgba(244,63,94,0.3)', borderRadius: 10, padding: '4px 10px' }}>
                    {p.title} {p.count}×{!hideMoney && <span style={{ opacity: 0.8 }}> {fmtMoney(p.impact)}</span>}
                  </span>
                ))}
              </div>
            ) : <div style={{ fontSize: 16, fontWeight: 700, color: C.pos, marginTop: 6 }}>Žádný revenge, tilt ani overtrading.</div>}
          </div>
          <div>
            <div style={label}>Na příští týden</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 8 }}>
              {tips.map(tip => (
                <div key={tip.text} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 16, lineHeight: 1.35 }}>
                  <span style={{ flexShrink: 0, width: 22, height: 22, borderRadius: 6, marginTop: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 900, color: TIP_COLOR[tip.tone], border: `1px solid ${TIP_COLOR[tip.tone]}55`, background: `${TIP_COLOR[tip.tone]}1a` }}>{TIP_MARK[tip.tone]}</span>
                  <span>{tip.text}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: C.muted }}>
        <span>Kopie obchodu na více účtech = jedno rozhodnutí{hideMoney ? ' · bez částek v $' : ''}</span>
        <span style={{ fontWeight: 900, letterSpacing: '0.04em', color: C.text }}>Alpha<span style={{ color: C.accent }}>Trade</span></span>
      </div>
    </div>
  );
};
