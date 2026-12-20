import React, { useEffect, useRef, useState } from 'react';
import {
  inkTime,
  numberPrice,
  inkTape,
  type InkChoice,
  type InkDecision,
  type InkPoint,
  type InkKind,
} from '../services/replayAstraInk';
import { aggregateCandles, timeframeBucketStart } from '../services/marketDataCalculations';
import { Eye, EyeOff, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';

export type PaintedMark = {
  choice: InkChoice;
  index: number;
  meaning: string;
  confirmed: boolean;
  alternative?: string;
};
type XY = { x: number; y: number };
export type InkGeometry = {
  width: number;
  height: number;
  pos: (p: InkPoint) => XY | undefined;
  unit: number;
};
export type DrawingController = {
  marks: PaintedMark[];
  active?: InkKind;
  hover?: (kind?: InkKind) => void;
  pick: (choice: InkChoice) => void;
  visible: boolean;
  onVisible: () => void;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const caption: Record<InkKind, string> = {
  band: 'VWAP',
  structure: 'Struktura',
  gap: 'FVG',
  stop: 'SL',
  target: 'TP',
  variant: 'Varianta pro test',
  missing: 'Chybějící close',
  missedGap: 'FVG bez návratu',
};
export function AstraInkLayer({ geo, tools }: { geo: InkGeometry; tools: DrawingController }) {
  const { width: w, height: h, pos, unit } = geo;
  const [drag, setDrag] = useState<{ item: PaintedMark; point: XY }>();
  if (!tools.visible || w < 90 || h < 80) return null;
  const marks = tools.marks;
  const boxes: { x: number; y: number; b: number }[] = [];
  const dots = marks.map(({ choice: c }) => pos(c.focus));
  const nearest = (p: XY, m: PaintedMark) => {
    let best = m,
      dist = 48;
    marks.forEach((v, i) => {
      const d = dots[i];
      if (!d || m.choice.kind !== v.choice.kind) return;
      const n = Math.hypot(p.x - d.x, p.y - d.y);
      if (n < dist) {
        best = v;
        dist = n;
      }
    });
    return best;
  };
  return (
    <g className="ai28-ink" style={{ pointerEvents: 'none' }}>
      {marks.map((m, i) => {
        const c = m.choice,
          active = c.kind === tools.active,
          focus = dots[i],
          a = pos(c.from),
          b = pos(c.to);
        if (
          !focus ||
          !a ||
          !b ||
          Math.max(a.x, b.x) < 0 ||
          Math.min(a.x, b.x) > w ||
          focus.y < 0 ||
          focus.y > h
        )
          return null;
        const tag = (m.alternative ? m.alternative + ' · ' : '') + (c.relation ?? caption[c.kind]);
        const width = Math.min(w - 8, 42 + tag.length * 6.4),
          right = focus.x + width + 28 < w;
        const offsets: Record<InkKind, [number, number]> = {
          band: [-width - 32, -65],
          structure: [-width - 36, 34],
          gap: [27, 67],
          stop: [24, -38],
          target: [27, 21],
          variant: [-width - 32, 32],
          missing: [-width - 28, -48],
          missedGap: [-width - 28, -48],
        };
        let [dx, dy] = offsets[c.kind];
        if (m.alternative === 'B') {
          dx = -width - 34;
          dy = -45;
        }
        if (!right && dx > 0) dx = -width - 30;
        if (focus.x + dx < 16 && right) dx = 28;
        let tx = clamp(focus.x + dx, 4, w - width - 4),
          ty = clamp(focus.y + dy, 4, h - 30);
        for (
          let j = 0;
          j < 7 && boxes.some((q) => q.x + q.b + 4 > tx && q.x < tx + width + 4 && Math.abs(q.y - ty) < 30);
          j++
        )
          ty = ty + 34 < h - 30 ? ty + 34 : Math.max(3, ty - 68);
        boxes.push({ x: tx, y: ty, b: width });
        const color =
          c.kind === 'variant'
            ? 'var(--ink-alt)'
            : m.confirmed
              ? 'var(--ink-done)'
              : m.alternative === 'B'
                ? 'var(--ink-alt)'
                : 'var(--ink-violet)';
        const lead = c.area ? pos({ time: c.sources[0], price: c.focus.price }) : undefined;
        const left = Math.min(lead?.x ?? a.x, b.x) - unit * 0.42,
          rightX = Math.max(a.x, b.x) + unit * 0.42;
        const top = c.area && pos({ ...c.from, price: c.area.top }),
          bottom = c.area && pos({ ...c.from, price: c.area.bottom });
        const rem = c.area?.remaining;
        const r1 = rem && pos({ ...c.from, price: rem[1] }),
          r2 = rem && pos({ ...c.from, price: rem[0] });
        const marker = c.touch && pos(c.touch),
          reference = c.reference && pos(c.reference);
        const refVisible = reference && reference.y > 8 && reference.y < h - 12;
        const eventPoint = (ev: React.PointerEvent<SVGGElement>) => {
          const box = ev.currentTarget.ownerSVGElement!.getBoundingClientRect();
          return { x: ev.clientX - box.left, y: ev.clientY - box.top };
        };
        const beActive = () => tools.hover?.(c.kind);
        const dragTarget = drag && nearest(drag.point, drag.item).choice.id === c.id;
        const events = {
          onPointerEnter: beActive,
          onPointerLeave: () => !drag && tools.hover?.(undefined),
          onPointerDown: (ev: React.PointerEvent<SVGGElement>) => {
            if (ev.button !== 0) return;
            ev.stopPropagation();
            ev.preventDefault();
            if (!m.alternative) return;
            ev.currentTarget.setPointerCapture(ev.pointerId);
            setDrag({ item: m, point: eventPoint(ev) });
          },
          onPointerMove: (ev: React.PointerEvent<SVGGElement>) => {
            if (drag) setDrag({ ...drag, point: eventPoint(ev) });
          },
          onPointerUp: (ev: React.PointerEvent<SVGGElement>) => {
            ev.stopPropagation();
            if (drag) {
              tools.pick(nearest(eventPoint(ev), m).choice);
              setDrag(undefined);
            }
          },
          onPointerCancel: () => setDrag(undefined),
          onClick: (ev: React.MouseEvent) => {
            ev.stopPropagation();
            if (!m.alternative) tools.pick(c);
          },
          style: {
            pointerEvents: 'all',
            cursor: m.alternative ? 'grab' : 'pointer',
            touchAction: 'none',
          } as React.CSSProperties,
        };
        return (
          <g
            key={c.id}
            style={{ color }}
            opacity={!active && tools.active?.length && !m.confirmed ? 0.88 : 1}
          >
            {active &&
              [...new Set(c.sources.map((time) => pos({ time, price: c.focus.price })?.x))].map(
                (x) =>
                  x != null && (
                    <rect
                      key={x}
                      x={x - unit * 0.48}
                      y={0}
                      width={unit * 0.96}
                      height={h}
                      fill={color}
                      opacity={m.alternative === 'B' ? 0.035 : 0.055}
                    />
                  ),
              )}
            {top && bottom ? (
              <g>
                <rect
                  x={left}
                  y={top.y}
                  width={rightX - left}
                  height={Math.max(1, bottom.y - top.y)}
                  fill="none"
                  stroke={color}
                  strokeWidth={1.3}
                  strokeDasharray={rem && !c.dashed ? '' : '4 3'}
                />
                {r1 && r2 && (
                  <rect
                    x={left}
                    y={r1.y}
                    width={rightX - left}
                    height={Math.max(1, r2.y - r1.y)}
                    fill={color}
                    opacity=".35"
                  />
                )}
                {m.meaning === 'half' && (
                  <path
                    d={'M ' + left + ' ' + (top.y + bottom.y) / 2 + ' H ' + rightX}
                    stroke={color}
                    strokeDasharray="3 2"
                  />
                )}
              </g>
            ) : (
              c.kind !== 'band' && (
                <g>
                  <path
                    d={'M ' + a.x + ' ' + a.y + ' L ' + b.x + ' ' + b.y}
                    stroke={color}
                    strokeWidth={2}
                    strokeDasharray={c.dashed ? '5 4' : undefined}
                  />
                  <circle cx={a.x} cy={a.y} r="3" fill={color} />
                  {refVisible && reference && (
                    <g>
                      <path
                        d={'M' + reference.x + ' ' + reference.y + ' V' + a.y}
                        stroke={color}
                        strokeDasharray="2 3"
                      />
                      <circle
                        cx={reference.x}
                        cy={reference.y}
                        r="5"
                        stroke={color}
                        strokeWidth="1.5"
                        fill="none"
                      />
                      {c.kind === 'target' && (
                        <text
                          x={reference.x - 10}
                          y={reference.y < focus.y ? reference.y-10 : reference.y+16}
                          fill="var(--ink-amber)"
                          fontSize="10"
                          textAnchor="end"
                        >
                          VWAP při zadání
                        </text>
                      )}
                    </g>
                  )}
                </g>
              )
            )}
            {marker && (c.kind === 'gap' || m.meaning === 'wick') && (
              <path
                d={'M ' + marker.x + ' ' + (marker.y - 5) + ' l5 5 -5 5 -5 -5Z'}
                stroke={color}
                fill="var(--ink-bg)"
              />
            )}
            <path
              d={
                'M' +
                focus.x +
                ' ' +
                focus.y +
                ' L' +
                (tx < focus.x ? tx + width - 12 : tx + 12) +
                ' ' +
                (ty + 13)
              }
              stroke={color}
              strokeWidth={1.2}
            />
            <g {...events}>
              <circle
                cx={focus.x}
                cy={focus.y}
                r={active || dragTarget ? 13 : 10}
                fill={color}
                fillOpacity=".15"
              />
              <circle
                cx={focus.x}
                cy={focus.y}
                r={c.kind === 'band' ? 8 : 4.7}
                strokeWidth="2"
                fill={c.kind === 'band' ? 'none' : 'var(--ink-bg)'}
                stroke={color}
              />
              <circle cx={focus.x} cy={focus.y} r={11} fill="transparent" />
              <g
                transform={'translate(' + tx + ' ' + ty + ')'}
                role="button"
                aria-label={'Astra · ' + tag + ' · ' + inkTime(c.focus.time)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    tools.pick(c);
                  }
                }}
              >
                <rect
                  width={width}
                  height={26}
                  rx="8"
                  fill="var(--ink-label)"
                  stroke={color}
                  strokeOpacity={active ? 1 : 0.6}
                />
                <rect width={width} height={26} rx="8" fill={color} fillOpacity={active ? 0.16 : 0.06} />
                <circle cx="14" cy="13" r="8" fill={color} />
                <text x="14" y="16.5" textAnchor="middle" fill="var(--ink-bg)" fontSize="10" fontWeight="800">
                  {m.confirmed ? '✓' : m.index}
                </text>
                <text x="27" y="17" fontSize="11" fontWeight="650" fill="var(--ink-fg)">
                  {tag}
                </text>
              </g>
            </g>
          </g>
        );
      })}
      {drag && (
        <circle cx={drag.point.x} cy={drag.point.y} r="8" fill="var(--ink-violet)" stroke="var(--ink-fg)" />
      )}
    </g>
  );
}

export function ReplayAstraChart({
  slice,
  decision,
  tools,
  mode,
  frame,
}: {
  slice: ReturnType<typeof inkTape>;
  decision?: InkDecision;
  tools: DrawingController;
  mode: string;
  frame: '1m' | '5m';
}) {
  const host = useRef<HTMLDivElement>(null);
  const [[W, H], resize] = useState([800, 530]);
  const [depth, setDepth] = useState(51);
  const [cross, setCross] = useState<XY>();
  useEffect(() => {
    const update = () => {
      if (host.current) resize([host.current.clientWidth, host.current.clientHeight]);
    };
    const observer = new ResizeObserver(update);
    observer.observe(host.current!);
    update();
    return () => observer.disconnect();
  }, []);
  const w = Math.max(140, W - 78),
    h = Math.max(105, H - 31);
  const earliest = Math.min(...tools.marks.flatMap((m) => [m.choice.from.time, ...m.choice.sources]));
  const until = slice.bars.at(-1)?.time ?? 0;
  const minDepth = frame === '1m' && Number.isFinite(earliest) ? Math.ceil((until - earliest) / 60) + 4 : 0;
  const visibleDepth = Math.max(depth, minDepth);
  const bars = (frame === '5m' ? aggregateCandles(slice.bars, frame) : slice.bars).slice(-visibleDepth);
  const last = bars.at(-1),
    bands = slice.bands;
  if (!last)
    return (
      <div ref={host} className="ai28-chart">
        Pro tento čas chybí minutová data.
      </div>
    );
  const unit = Math.max(1, ((w - 15) * 0.79) / bars.length),
    x = (i: number) => 12 + (i + 0.5) * unit;
  const xx = (time: number) => {
    const i = bars.findIndex((b) => b.time === timeframeBucketStart(time, frame));
    return i === -1 ? undefined : x(i);
  };
  const ext =
    mode !== 'setup'
      ? [
          decision?.target,
          decision?.stop,
          decision?.price,
          ...tools.marks.map((m) => m.choice.reference?.price),
        ].filter((v): v is number => Number.isFinite(v))
      : [];
  let min = Math.min(...bars.map((b) => b.low), ...ext),
    max = Math.max(...bars.map((b) => b.high), ...ext);
  const range = Math.max(3, max - min);
  max += range * 0.16;
  min -= range * 0.2;
  const y = (price: number) => (h * (max - price)) / (max - min);
  const spacing =
    [0.25, 0.5, 1, 2, 5, 10, 20, 25, 40, 50, 100, 200, 250, 500, 1000, 2000, 5000].find(
      (n) => (h * n) / (max - min) > 45,
    ) ?? Math.max(1, (max - min) / 10);
  const prices = Array.from(
    { length: Math.ceil((max - min) / spacing) },
    (_, i) => Math.ceil(min / spacing) * spacing + i * spacing,
  ).filter((p) => y(p) > 12 && y(p) < h - 10);
  const bodyW = clamp(unit * 0.68, 1, 15);
  const peak = Math.max(1, ...bars.map((b) => b.volume || 0));
  const geo: InkGeometry = {
    width: w,
    height: h,
    unit,
    pos: (p) => {
      const t = xx(p.time);
      return t === undefined ? undefined : { x: t, y: y(p.price) };
    },
  };
  const curves = bands
    ? (['vwap', 'upper1', 'lower1'] as const).map((k) => {
        const points = new Map<number, number>();
        for (const p of bands[k].slice(-(visibleDepth + 1) * (frame === '1m' ? 1 : 5)))
          points.set(timeframeBucketStart(p.time, frame), p.value);
        return {
          k,
          points: bars.flatMap((b, i) =>
            points.has(b.time) ? [{ x: x(i), y: y(points.get(b.time)!) }] : [],
          ),
        };
      })
    : [];
  const idx = cross ? Math.round((cross.x - 12) / unit - 0.5) : -1;
  const sel = bars[idx];
  const stamp = frame === '1m' ? (depth > 60 || W < 660 ? 10 : 5) : depth > 60 || W < 660 ? 60 : 30;
  const now = y(last.close);
  return (
    <div ref={host} className="ai28-chart">
      <svg
        width={W}
        height={H}
        aria-label="Graf replaye s kresbami Astry"
        style={{ overflow: 'hidden' }}
        onPointerLeave={() => setCross(undefined)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setCross({ x: e.clientX - box.left, y: e.clientY - box.top });
        }}
      >
        {prices.map((p) => (
          <g key={p}>
            <path stroke="var(--ink-grid)" d={'M0 ' + y(p) + ' H' + w} />
            {Math.abs(y(p) - now) > 20 && (
              <text x={w + 9} y={y(p) + 4} fontSize={11} fill="var(--ink-muted)">
                {numberPrice(p)}
              </text>
            )}
          </g>
        ))}
        {bars.map(
          (b, i) =>
            b.time % (stamp * 60) === 0 &&
            x(i) > 18 && (
              <g key={b.time}>
                <path stroke="var(--ink-grid)" d={'M' + x(i) + ' 0 V' + h} />
                <text x={x(i)} y={h + 19} textAnchor="middle" fill="var(--ink-muted)" fontSize={11}>
                  {inkTime(b.time)}
                </text>
              </g>
            ),
        )}
        <path d={'M0 ' + h + ' H' + w + ' V0'} stroke="var(--ink-edge)" fill="none" />
        <svg width={w} height={h} overflow="hidden">
          {curves.map(({ k, points }) => (
            <g key={k}>
              <polyline
                fill="none"
                stroke="var(--ink-amber)"
                opacity={k === 'vwap' ? 0.97 : 0.78}
                strokeWidth={k === 'vwap' ? 1.7 : 1.15}
                points={points.map((p) => p.x + ',' + p.y).join(' ')}
              />
              {points.length > 0 && points[0].y > 12 && points[0].y < h - 25 && (
                <text x={9} y={points[0].y - 6} fontSize="10" fontWeight="600" fill="var(--ink-amber)">
                  {k === 'vwap' ? 'VWAP' : k === 'upper1' ? '+1σ' : '−1σ'}
                </text>
              )}
            </g>
          ))}
        </svg>
        {bars.map((b, i) => {
          const col = b.close >= b.open ? 'var(--ink-up)' : 'var(--ink-down)',
            v = ((b.volume || 0) / peak) * h * 0.083;
          return (
            <g key={b.time}>
              <path d={'M' + x(i) + ' ' + y(b.high) + ' V' + y(b.low)} stroke={col} strokeWidth={1.15} />
              <rect
                x={x(i) - bodyW / 2}
                y={Math.min(y(b.open), y(b.close))}
                height={Math.max(1.2, Math.abs(y(b.open) - y(b.close)))}
                width={bodyW}
                fill={col}
                rx=".7"
              />
              <rect x={x(i) - bodyW / 2} y={h - v} height={v} width={bodyW} fill={col} opacity=".32" />
            </g>
          );
        })}
        {decision &&
          mode !== 'setup' &&
          decision.price != null &&
          [decision.stop, decision.target].map(
            (p, i) =>
              p != null && (
                <rect
                  key={i}
                  x={x(bars.length - 1)}
                  y={y(Math.max(decision.price!, p))}
                  width={w - x(bars.length - 1)}
                  height={Math.abs(y(p) - y(decision.price!))}
                  fill={i ? '#12b89c' : '#ee596c'}
                  opacity=".22"
                />
              ),
          )}
        {decision?.price != null && (
          <path
            d={'M' + x(bars.length - 1) + ' ' + y(decision.price) + ' H' + w}
            stroke="var(--ink-muted)"
            strokeDasharray="5 4"
          />
        )}
        <path stroke="var(--ink-down)" opacity=".6" strokeDasharray="2 4" d={'M0 ' + now + ' H' + w} />
        <rect x={w + 1} y={now - 11} width={75} height={22} rx="4" fill="var(--ink-down)" />
        <text x={w + 38} y={now + 4} fontSize="11" fontWeight="600" textAnchor="middle" fill="white">
          {numberPrice(last.close)}
        </text>
        {sel && cross && cross.y <= h && (
          <g pointerEvents="none">
            <path
              fill="none"
              stroke="var(--ink-muted)"
              opacity={0.6}
              strokeDasharray="3 4"
              d={'M0 ' + cross.y + ' H' + w + ' M' + x(idx) + ' 0 V' + h}
            />
            <rect x={x(idx) - 22} y={h + 2} width="44" height="22" rx="4" fill="var(--ink-label)" />
            <text x={x(idx)} y={h + 17} fill="var(--ink-fg)" fontSize={11} textAnchor="middle">
              {inkTime(sel.time)}
            </text>
            <rect x={w + 1} y={cross.y - 11} width={75} height={22} rx="4" fill="var(--ink-label)" />
            <text x={w + 38} y={cross.y + 4} fontSize={11} fill="var(--ink-fg)" textAnchor="middle">
              {numberPrice(max - (cross.y * (max - min)) / h)}
            </text>
          </g>
        )}
        <AstraInkLayer geo={geo} tools={tools} />
      </svg>
      <div className="ai28-ohlc">
        {['O', 'H', 'L', 'C'].map((l, i) => (
          <span key={l}>
            {l} <b>{numberPrice((sel ?? last)[(['open', 'high', 'low', 'close'] as const)[i]])}</b>
          </span>
        ))}
      </div>
      <div className="ai28-zoom">
        <button
          title="Oddálit"
          aria-label="Oddálit"
          disabled={depth >= 91}
          onClick={() => setDepth((d) => d + 10)}
        >
          <ZoomOut size={15} />
        </button>
        <button
          title="Přiblížit"
          aria-label="Přiblížit"
          disabled={depth <= Math.max(31, minDepth)}
          onClick={() => setDepth((d) => d - 10)}
        >
          <ZoomIn size={15} />
        </button>
        <button title="Výchozí přiblížení" aria-label="Výchozí přiblížení" onClick={() => setDepth(51)}>
          <RotateCcw size={14} />
        </button>
      </div>
      <button
        className="ai28-eye"
        onClick={tools.onVisible}
        aria-pressed={tools.visible}
        aria-label={tools.visible ? 'Skrýt kresby Astry' : 'Ukázat kresby Astry'}
      >
        {tools.visible ? <Eye size={14} /> : <EyeOff size={14} />} Astra
      </button>
    </div>
  );
}
