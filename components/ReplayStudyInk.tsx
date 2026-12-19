import React, { useLayoutEffect, useRef, useState } from 'react';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import type { ISeriesApi, ISeriesPrimitive, Time } from 'lightweight-charts';
import { timeframeBucketStart, type MarketTimeframe } from '../services/marketDataCalculations';
import type { StudyInk } from '../services/replayStudy';

type XY = { x: number; y: number };
type Scene = {
  width: number;
  height: number;
  left: number;
  top: number;
  anchor: XY;
  lines: { a: XY; b: XY; area: boolean; label: string }[];
};
const clamp = (x: number, max: number) => Math.max(6, Math.min(x, max - 6));

// Keep Mentor markup on a separate, non-interactive surface. Chart screenshots,
// manual drawings, hit testing, history and autoscale stay entirely independent.
export function ReplayStudyInk({
  api,
  frame,
  ink,
  dark,
}: {
  api: ChartViewApi;
  frame: MarketTimeframe;
  ink: StudyInk;
  dark: boolean;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Scene>();
  const refresh = useRef<() => void>(() => {});
  const latest = useRef(ink);
  useLayoutEffect(() => {
    const chart = api.controller.getChart();
    const series = api.controller.getSeries() as ISeriesApi<'Candlestick'>;
    const scale = chart.timeScale();
    let task = 0,
      detached = false,
      previous: string | undefined;
    const project = (p: { time: number; price: number }) => {
      const time = timeframeBucketStart(p.time, frame);
      const x = scale.timeToCoordinate(time as Parameters<typeof scale.timeToCoordinate>[0]);
      const y = series.priceToCoordinate(p.price);
      return x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)
        ? undefined
        : { x: Math.round(x), y: Math.round(y) };
    };
    const draw = () => {
      task = 0;
      if (detached || !layer.current) return;
      try {
        const bounds = chart.chartElement().getBoundingClientRect();
        const host = layer.current.getBoundingClientRect();
        const width = scale.width();
        const height = chart.panes()[0]?.getHeight() ?? bounds.height - scale.height();
        const anchor = project(latest.current.anchor);
        const lines = latest.current.marks.flatMap((m) => {
          const a = project(m.from),
            b = project(m.to);
          if (!a || !b || (a.x === b.x && (m.key === 'trend' || m.key === 'formingTrend'))) return [];
          return [{ a, b, area: m.shape === 'area', label: m.label }];
        });
        const visible = anchor && anchor.x >= 0 && anchor.x <= width && anchor.y >= 0 && anchor.y <= height;
        const next =
          visible && width > 90 && height > 70
            ? {
                left: bounds.left - host.left,
                top: bounds.top - host.top,
                width,
                height,
                anchor,
                lines,
              }
            : undefined;
        const signature = JSON.stringify(next) ?? '';
        if (previous !== signature) {
          previous = signature;
          setScene(next);
        }
      } catch {
        if (!detached) setScene(undefined);
        previous = undefined;
      }
    };
    const schedule = () => {
      if (!detached && !task) task = window.requestAnimationFrame(draw);
    };
    const listener: ISeriesPrimitive<Time> = { updateAllViews: schedule };
    series.attachPrimitive(listener);
    const resize = new ResizeObserver(schedule);
    resize.observe(chart.chartElement());
    refresh.current = schedule;
    schedule();
    return () => {
      detached = true;
      resize.disconnect();
      cancelAnimationFrame(task);
      refresh.current = () => {};
      try {
        series.detachPrimitive(listener);
      } catch {
        /* pane removed */
      }
    };
  }, [api, frame]);
  useLayoutEffect(() => {
    latest.current = ink;
    refresh.current();
  }, [ink]);
  const color = dark ? '#bcb1ff' : '#6540ce';
  const accent = dark ? '#54e2db' : '#087975';
  const background = dark ? '#1d2138' : '#faf9ff';
  const strong = dark ? '#f0efff' : '#2c1e63';
  const draw = ({ anchor: p, width, height, lines }: Scene) => {
    const note = ink.confirmed
      ? ink.caption
      : (ink.observation ? 'Close' : ink.side === 'buy' ? 'Long' : 'Short') +
        ' · ' +
        ink.anchor.price.toFixed(2);
    const title = ink.confirmed ? 'Tvůj důvod' : ink.caption;
    const w = Math.min(width - 12, ink.confirmed ? 208 : 135);
    const left = clamp(p.x > w + 35 ? p.x - w - 24 : p.x + 24, width - w);
    const above = p.y > 142 && !lines.some((l) => l.b.y < p.y && l.b.y > p.y - 110);
    const top = clamp(above || p.y + 112 > height ? p.y - 84 : p.y + 38, height - 46);
    const toX = Math.max(left + 10, Math.min(left + w - 10, p.x));
    const toY = p.y < top ? top : top + 46;
    const labels: { x: number; y: number; len: number }[] = [];
    return (
      <>
        {lines.map(({ a, b, area, label }, i) => {
          const inkColor = i === 0 ? accent : color;
          const minX = Math.min(a.x, b.x),
            minY = Math.min(a.y, b.y);
          const len = Math.min(width - 14, label.length * 6.4 + 19);
          const x = clamp(minX - len - 10, width - len);
          const y = [minY - 25, minY + 8, minY - 51, minY + 34]
            .map((v) => clamp(v, height - 20))
            .find(
              (v) =>
                !(x + len > left - 4 && x < left + w + 4 && v + 24 > top && v < top + 50) &&
                !(x + len > p.x - 10 && x < p.x + 10 && v + 31 > p.y && v < p.y + 11) &&
                !labels.some((t) => t.x + t.len > x - 3 && t.x < x + len + 3 && Math.abs(t.y - v) < 24),
            );
          const showLabel = y !== undefined && a.y >= 0 && a.y <= height && a.x >= 0;
          if (showLabel) labels.push({ x, y, len });
          return (
            <g key={label} data-study-mark={label}>
              {area ? (
                <rect
                  x={minX - 4}
                  y={minY}
                  width={Math.abs(b.x - a.x) + 8}
                  height={Math.max(3, Math.abs(b.y - a.y))}
                  rx="3"
                  stroke={inkColor}
                  strokeWidth="1.5"
                  strokeDasharray="5 3"
                  fill={inkColor}
                  fillOpacity=".14"
                />
              ) : (
                <>
                  <path
                    d={'M ' + a.x + ' ' + a.y + ' L ' + b.x + ' ' + b.y}
                    stroke={inkColor}
                    strokeWidth="1.8"
                    strokeDasharray="5 3"
                  />
                  <circle cx={a.x} cy={a.y} r="4" fill={background} stroke={inkColor} strokeWidth="2" />
                </>
              )}
              {showLabel && (
                <g>
                  <path
                    d={'M ' + (x + len - 8) + ' ' + (y + 10) + ' L ' + a.x + ' ' + a.y}
                    stroke={inkColor}
                    fill="none"
                  />
                  <rect
                    x={x}
                    y={y}
                    rx="7"
                    width={len}
                    height="20"
                    fill={background}
                    stroke={inkColor}
                    strokeOpacity=".62"
                  />
                  <text x={x + len / 2} y={y + 14} textAnchor="middle" fill={inkColor}>
                    {label}
                  </text>
                </g>
              )}
            </g>
          );
        })}
        <path
          d={'M ' + p.x + ' ' + p.y + ' L ' + toX + ' ' + toY}
          stroke={color}
          fill="none"
          strokeWidth="1.5"
        />
        <circle cx={p.x} cy={p.y} r="12" fill={color} fillOpacity=".2" />
        <circle cx={p.x} cy={p.y} r="5" fill={color} stroke={background} strokeWidth="2" />
        <g>
          <rect
            x={left}
            y={top}
            width={w}
            height="46"
            rx="11"
            stroke={color}
            strokeOpacity=".7"
            fill={background}
            fillOpacity=".97"
          />
          <text x={left + 10} y={top + 17} fill={color} fontSize="10.5" fontWeight="650">
            ✦ {title}
          </text>
          <text x={left + 10} y={top + 34} fill={strong} fontSize="11.5">
            {note.length > Math.floor((w - 18) / 6.7)
              ? note.slice(0, Math.floor((w - 18) / 6.7) - 1) + '…'
              : note}
          </text>
        </g>
      </>
    );
  };
  return (
    <div ref={layer} data-snapshot-hide="" className="rm-study-ink">
      {scene && (
        <svg
          role="img"
          aria-label={'Mentor · ' + ink.caption}
          style={{ position: 'absolute', left: scene.left, top: scene.top }}
          width={scene.width}
          height={scene.height}
          overflow="hidden"
        >
          {draw(scene)}
        </svg>
      )}
    </div>
  );
}
