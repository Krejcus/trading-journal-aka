const EDGE = 70, FASTEST = 18;

const scrollerOf = (element: HTMLElement): HTMLElement => {
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1) return node;
  }
  return (document.scrollingElement ?? document.documentElement) as HTMLElement;
};

/** Rychlost posunu podle vzdálenosti od horního a dolního okraje; mimo pás u okraje 0. */
export const edgeSpeed = (y: number, top: number, bottom: number): number => {
  const above = top + EDGE - y, below = y - (bottom - EDGE), depth = Math.min(1, Math.max(above, below, 0) / EDGE);
  return above > below ? -FASTEST * depth * depth : FASTEST * depth * depth;
};

/** Během tažení widgetu posouvá stránku, když je kurzor u horního nebo dolního okraje. Vrací ukončení. */
export const followDragAtEdge = (element: HTMLElement | null): (() => void) => {
  if (!element) return () => {};
  const scroller = scrollerOf(element), page = scroller === document.scrollingElement;
  let at: { x: number; y: number } | null = null, frame = 0;
  const step = () => {
    frame = 0;
    if (!at) return;
    const box = page ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
    const speed = edgeSpeed(at.y, Math.max(0, box.top), Math.min(window.innerHeight, box.bottom)), before = scroller.scrollTop;
    if (Math.abs(speed) < 0.5) return;
    scroller.scrollTop = before + speed;
    if (scroller.scrollTop === before) return;
    // Mřížka počítá polohu jen při pohybu myši, proto jí po posunu stránky pohyb zopakujeme.
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: at.x, clientY: at.y, bubbles: true }));
    frame = requestAnimationFrame(step);
  };
  const move = (event: MouseEvent) => { if (!event.isTrusted) return; at = { x: event.clientX, y: event.clientY }; if (!frame) frame = requestAnimationFrame(step); };
  document.addEventListener('mousemove', move);
  return () => { document.removeEventListener('mousemove', move); cancelAnimationFrame(frame); at = null; };
};
