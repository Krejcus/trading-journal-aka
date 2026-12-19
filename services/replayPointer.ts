import type { ChartViewApi } from '@getcandlekit/charts/react';
import type { Anchor } from './replayMentor';
import type { Sketch } from './replaySketches';

export function sketchAnchor(sketch: Sketch, cursor: number): Anchor | undefined {
  // Projections can extend to blank space on the right. Never seek into that space.
  const point = (sketch.after.length ? sketch.after : sketch.before).filter((p) => p.time <= cursor).at(-1);
  return point && { ...point, frame: sketch.frame, symbol: sketch.market };
}

/** Overlay only. Never touches drawings, order lines, prices, or the replay clock. */
export function flashReplayPoint(area: HTMLElement, api: ChartViewApi, bucket: number, price: number) {
  const dot = document.createElement('span');
  dot.className = 'rm-point';
  dot.setAttribute('aria-hidden', 'true');
  dot.setAttribute('data-snapshot-hide', '');
  dot.textContent = price.toFixed(2);
  area.appendChild(dot);
  let frame = 0;
  const stop = () => {
    window.cancelAnimationFrame(frame);
    dot.remove();
    window.clearTimeout(timer);
  };
  const timer = window.setTimeout(stop, 4000);
  const draw = () => {
    if (!area.isConnected) {
      stop();
      return;
    }
    try {
      const chart = api.controller.getChart();
      const bounds = chart.chartElement().getBoundingClientRect();
      const parent = area.getBoundingClientRect();
      const x = chart
        .timeScale()
        .timeToCoordinate(bucket as Parameters<ReturnType<typeof chart.timeScale>['timeToCoordinate']>[0]);
      const y = api.controller.getSeries().priceToCoordinate(price);
      const width = bounds.width - chart.priceScale('right').width();
      const height = bounds.height - chart.timeScale().height();
      if (x === null || y === null || x < 0 || x > width || y < 0 || y > height) dot.hidden = true;
      else {
        dot.hidden = false;
        dot.style.left = bounds.left - parent.left + x + 'px';
        dot.style.top = bounds.top - parent.top + y + 'px';
        dot.dataset.side = x > width - 105 ? 'left' : 'right';
      }
      frame = window.requestAnimationFrame(draw);
    } catch {
      stop();
    }
  };
  draw();
  return stop;
}
