import React, { useLayoutEffect, useRef } from 'react';
import { useReplayFullLook } from '../services/replayFullLook';
import './replayPrism.css';

// The trigger may wrap its label. Bind to the actual glass surface,
// including when the favorites toolbar is rendered through a portal.
export function ReplayPrism() {
  // Nový vzhled má lišty z matného skla: lom ani odlesk nepotřebuje a nad jedoucím grafem jsou drahé.
  const matte = useReplayFullLook();
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const host = marker.current?.closest<HTMLElement>('[data-glass-host]');
    if (!host || matte && !host.closest('.rm-anchor')) return;
    return attachPrism(host);
  }, [matte]);
  return <span hidden ref={marker} aria-hidden="true" style={{ display: 'none' }} />;
}

let serial = 0;

function renderMap(el: HTMLElement, filter: SVGFilterElement, w: number, h: number) {
  const canvas = document.createElement('canvas');
  // Inward-facing normals on the rounded rectangle. The shoulder focuses
  // light just inside the rim and the flat part leaves the graph legible.

  const r = Math.min(w / 2, h / 2, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 16);
  const band = Math.min(11, r * 0.86);
  canvas.width = w * 2;
  canvas.height = h * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const pixels = ctx.createImageData(w * 2, h * 2);
  let i = 0;
  for (let y = 0.25; y < h; y += 0.5)
    for (let x = 0.25; x < w; x += 0.5) {
      const u = x - w / 2,
        v = y - h / 2;
      const a = Math.abs(u) - w / 2 + r,
        b = Math.abs(v) - h / 2 + r;
      const len = Math.hypot(Math.max(0, a), Math.max(0, b));
      const d = r - len - Math.min(0, Math.max(a, b));
      const nx = Math.sign(u) * (len ? Math.max(0, a) / len : +(a > b));
      const ny = Math.sign(v) * (len ? Math.max(0, b) / len : +(b >= a));
      const t = Math.max(0, Math.min(1, d / band));
      const bend = (1 - t) ** 2 * 8.6;
      const lensCurve = Math.sin(t * Math.PI) * 4.6;
      const tilt = w > h ? ny * 0.6 : 0;
      const focus = 0.13 * Math.min(1, 36 / Math.max(w, h));
      pixels.data[i++] =
        127.5 - 12.75 * (nx * bend + u * focus + lensCurve * ((1.6 * u) / w + tilt) * Math.abs(ny));
      pixels.data[i++] = 127.5 - 12.75 * (ny * bend + v * focus + lensCurve * ((1.6 * v) / h) * Math.abs(nx));
      pixels.data[i++] = 128;
      pixels.data[i++] = 255;
    }
  ctx.putImageData(pixels, 0, 0);

  filter.innerHTML = `<feImage href="${canvas.toDataURL()}" width="${w}" height="${h}" preserveAspectRatio="none" result="lens"/><feDisplacementMap in="SourceGraphic" in2="lens" scale="20" xChannelSelector="R" yChannelSelector="G"/>`;
  el.style.setProperty('--prism', `url("#${filter.id}")`);
  el.setAttribute('data-prism', '');
}

function attachPrism(host: HTMLElement) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'fixed';
  svg.setAttribute('aria-hidden', 'true');
  const filter = document.createElementNS('http://www.w3.org/2000/svg', 'filter');
  filter.id = 'replay-lens-' + ++serial;
  for (const [k, v] of Object.entries({
    x: '0%',
    y: '0%',
    width: '100%',
    height: '100%',
    'color-interpolation-filters': 'sRGB',
  }))
    filter.setAttribute(k, v);
  svg.append(filter);
  document.body.append(svg);
  const resize = new ResizeObserver(() => {
    const { offsetWidth: w, offsetHeight: h } = host;
    if (w && h) renderMap(host, filter, w, h);
  });
  resize.observe(host);
  const veil = document.createElement('span');
  veil.setAttribute('aria-hidden', 'true');
  veil.className = 'prism-veil';
  const beam = document.createElement('i');
  const lens = document.createElement('b');
  veil.append(beam, lens);
  host.append(veil);
  const rail = host.matches('.replay-drawing-lens,.replay-favorites');
  const vertical = host.matches('.replay-drawing-lens');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let press: { id: number; x: number; y: number; moved: boolean } | null = null;
  let previous: HTMLButtonElement | null = null;
  function clearLight() {
    host.removeAttribute('data-lit');
    host.removeAttribute('data-held');
    previous?.removeAttribute('data-focused-glass');
    previous = null;
  }
  function shine(e: PointerEvent) {
    if (e.pointerType === 'touch') return clearLight();
    const target =
      press || e.type === 'pointerup' ? document.elementFromPoint(e.clientX, e.clientY) : e.target;
    if (!(target instanceof Element) || !host.contains(target)) return clearLight();
    const box = host.getBoundingClientRect();
    const x = e.clientX - box.left,
      y = e.clientY - box.top;
    const entering = !host.hasAttribute('data-lit');
    if (entering) {
      host.setAttribute('data-lit', '');
      if (!reduced.matches)
        beam.animate(
          [
            { transform: vertical ? 'translateY(-105%)' : 'translateX(-105%)' },
            { transform: vertical ? 'translateY(105%)' : 'translateX(105%)' },
          ],
          { duration: vertical ? 850 : 680, easing: 'cubic-bezier(.22,.62,.35,1)' },
        );
    }
    host.style.setProperty('--beam-x', x + 'px');
    host.style.setProperty('--beam-y', y + 'px');
    if (!rail) return;

    const held = !!press;
    host.toggleAttribute('data-held', held);
    let button = target.closest('button');
    if (!button && previous && host.contains(previous)) button = previous;
    if (!button || button.disabled || button.matches('.alphatrade-chart-favorites-grip')) {
      previous?.removeAttribute('data-focused-glass');
      previous = null;
      lens.style.opacity = '0';
      return;
    }
    if (button !== previous) {
      previous?.removeAttribute('data-focused-glass');
      button.setAttribute('data-focused-glass', '');
      previous = button;
    }
    const rect = button.getBoundingClientRect();
    const w = vertical ? 36 : button.offsetWidth + 2,
      h = vertical ? 36 : 29;
    const cx = vertical ? box.width / 2 : rect.left - box.left + rect.width / 2;
    const cy = vertical ? rect.top - box.top + rect.height / 2 : box.height / 2;
    const follow = held ? 0.74 : 0.13;
    const left = Math.max(1, Math.min(box.width - w - 1, cx - w / 2 + (x - cx) * follow));
    const top = Math.max(1, Math.min(box.height - h - 1, cy - h / 2 + (y - cy) * follow));
    if (entering) lens.style.transition = 'none';
    lens.style.width = w + 'px';
    lens.style.height = h + 'px';
    lens.style.transform = 'translate3d(' + left + 'px,' + top + 'px,0)';
    lens.style.opacity = '1';
    if (entering) {
      void lens.offsetWidth;
      lens.style.removeProperty('transition');
    }
  }

  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  host.addEventListener('pointerover', shine, options);
  host.addEventListener('pointerleave', clearLight, { signal: events.signal });
  host.addEventListener(
    'pointermove',
    (e) => {
      if (
        press &&
        press.id === e.pointerId &&
        !press.moved &&
        Math.hypot(e.clientX - press.x, e.clientY - press.y) > 5
      ) {
        press.moved = true;
        if (!host.hasPointerCapture(e.pointerId) && e.buttons & 1) host.setPointerCapture(e.pointerId);
      }
      shine(e);
    },
    options,
  );
  function resetLight() {
    if (press && host.hasPointerCapture(press.id)) host.releasePointerCapture(press.id);
    press = null;
    clearLight();
  }
  if (rail) {
    host.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 || e.pointerType !== 'mouse' || !(e.target instanceof Element)) return;
        const button = e.target.closest('button:enabled:not(.alphatrade-chart-favorites-grip)');
        if (!button) return;
        // Let the menu's normal click handler open it only after release.
        if (button.matches('.replay-flyout-button')) e.stopPropagation();
        press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
        shine(e);
      },
      options,
    );
    window.addEventListener(
      'pointerup',
      (e) => {
        if (!press || press.id !== e.pointerId) return;
        host.removeAttribute('data-held');
        press = null;
        shine(e);
      },
      options,
    );
    window.addEventListener('pointercancel', resetLight, options);
  }
  window.addEventListener('blur', resetLight, options);
  return () => {
    events.abort();
    resetLight();
    resize.disconnect();
    veil.remove();
    svg.remove();
    host.removeAttribute('data-prism');
    for (const name of ['--prism', '--beam-x', '--beam-y']) host.style.removeProperty(name);
  };
}
