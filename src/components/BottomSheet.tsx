import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { usePlanner } from '../store';

// On phones the itinerary is a bottom sheet over the map with three snap points.
// The map's share of the screen is set in App.css from main's data-sheet.
const SNAPS = [
  { map: 0.8, label: 'Mostly map' },
  { map: 0.5, label: 'Half map, half itinerary' },
  { map: 0.22, label: 'Mostly itinerary' },
];
const HALF = 1;
const FULL = 2;
const PHONE = '(max-width: 560px)';
const DRAG_SLOP = 6; // px moved before a press becomes a drag
const FLICK = 0.4; // px/ms; a faster release moves on to the next snap
const FLICK_MAX_PAUSE = 100; // ms; a finger that stops before lifting is not flicking

/**
 * The snap a drag released at `frac` (the map's share of the screen) settles on:
 * the nearest, or after a flick (`v` in px/ms, positive downwards) the next one that way.
 */
export function snapAfterDrag(frac: number, v: number): number {
  if (v > FLICK) {
    // pulled down: more map
    const i = SNAPS.findLastIndex(s => s.map > frac + 0.02);
    return i < 0 ? 0 : i;
  }
  if (v < -FLICK) {
    const i = SNAPS.findIndex(s => s.map < frac - 0.02);
    return i < 0 ? FULL : i;
  }
  return SNAPS.reduce((best, s, i) => (Math.abs(s.map - frac) < Math.abs(SNAPS[best].map - frac) ? i : best), 0);
}

const isPhone = () => window.matchMedia(PHONE).matches;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Drags the sheet by its handle and header, or by the list when it is scrolled
 * to the top and pulled down, and snaps on release. Returns the snap index
 * (0 = mostly map … 2 = mostly itinerary) and the handle element.
 */
export function useBottomSheet(mainRef: RefObject<HTMLElement | null>, asideRef: RefObject<HTMLElement | null>) {
  const [snap, setSnap] = useState(HALF);
  const snapRef = useRef(snap);
  useEffect(() => {
    snapRef.current = snap;
  }, [snap]);

  useEffect(() => {
    const main = mainRef.current;
    const aside = asideRef.current;
    if (!main || !aside) return;
    const mapWrap = () => main.querySelector<HTMLElement>('.map-wrap');
    let drag: { startY: number; startH: number; lastY: number; lastT: number; v: number; active: boolean } | null =
      null;
    let listPull: number | null = null; // touch start y of a pull down on the list at its top
    let mapH = 0; // the map height the drag asks for, applied once per frame
    let frame = 0;

    const begin = (y: number) => {
      const wrap = mapWrap();
      if (wrap) drag = { startY: y, startH: wrap.offsetHeight, lastY: y, lastT: performance.now(), v: 0, active: false };
    };
    const move = (y: number) => {
      if (!drag) return;
      const dy = y - drag.startY;
      if (!drag.active) {
        if (Math.abs(dy) < DRAG_SLOP) return;
        drag.active = true;
        main.classList.add('sheet-dragging');
      }
      const h = main.clientHeight;
      mapH = Math.min(Math.max(drag.startH + dy, 0.12 * h), 0.88 * h);
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        main.style.setProperty('--sheet-map', `${mapH}px`);
      });
      const t = performance.now();
      drag.v = 0.7 * ((y - drag.lastY) / Math.max(1, t - drag.lastT)) + 0.3 * drag.v;
      drag.lastY = y;
      drag.lastT = t;
    };
    // snap to the nearest point, or on to the next one in the direction of a flick
    const end = () => {
      const d = drag;
      drag = null;
      if (!d?.active) return false;
      cancelAnimationFrame(frame);
      frame = 0;
      const frac = mapH / main.clientHeight;
      const next = snapAfterDrag(frac, performance.now() - d.lastT > FLICK_MAX_PAUSE ? 0 : d.v);
      main.classList.remove('sheet-dragging');
      main.style.removeProperty('--sheet-map');
      setSnap(next);
      // a drag that ends on the handle must not also count as a tap on it
      const swallow = (e: Event) => e.stopPropagation();
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      return true;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!e.isPrimary || !isPhone()) return;
      if ((e.target as Element).closest('.sheet-handle, .side-head')) begin(e.clientY);
    };
    const onPointerMove = (e: PointerEvent) => move(e.clientY);
    const onPointerUp = () => end();

    const cards = () => aside.querySelector<HTMLElement>('.day-cards');
    const onTouchStart = (e: TouchEvent) => {
      const list = cards();
      listPull =
        isPhone() && list?.contains(e.target as Node) && list.scrollTop <= 0 && e.touches.length === 1
          ? e.touches[0].clientY
          : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (listPull === null) return;
      const y = e.touches[0].clientY;
      if (!drag?.active && (y < listPull || (cards()?.scrollTop ?? 0) > 0)) {
        drag = null; // scrolling the list up: leave it to the browser
        listPull = null;
        return;
      }
      if (!drag) begin(listPull);
      move(y);
      // the list is at its top and pulled down past the slop: move the sheet instead
      // (a smaller movement stays a tap)
      if (drag?.active) e.preventDefault();
    };
    const onTouchEnd = () => {
      if (listPull !== null) end();
      listPull = null;
    };

    aside.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    aside.addEventListener('touchstart', onTouchStart, { passive: true });
    aside.addEventListener('touchmove', onTouchMove, { passive: false });
    aside.addEventListener('touchend', onTouchEnd);
    aside.addEventListener('touchcancel', onTouchEnd);
    return () => {
      aside.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      aside.removeEventListener('touchstart', onTouchStart);
      aside.removeEventListener('touchmove', onTouchMove);
      aside.removeEventListener('touchend', onTouchEnd);
      aside.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [mainRef, asideRef]);

  // showing a stop on the map needs room for it: lower a sheet that covers most of the map,
  // and keep the stop in view rather than bringing the selected day back
  const showingStop = useRef(false);
  useEffect(
    () =>
      usePlanner.subscribe((s, prev) => {
        if (s.focusStop !== prev.focusStop && snapRef.current === FULL && isPhone()) {
          showingStop.current = true;
          setSnap(HALF);
        }
      }),
    [],
  );

  // once the map has its new size, bring the selected day back into view
  const first = useRef(true);
  useEffect(() => {
    if (first.current || showingStop.current) {
      first.current = false;
      showingStop.current = false;
      return;
    }
    const t = setTimeout(
      () => {
        const { selected, focusSegment } = usePlanner.getState();
        if (selected && isPhone()) focusSegment(selected);
      },
      reducedMotion() ? 0 : 300,
    );
    return () => clearTimeout(t);
  }, [snap]);

  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowUp: snap + 1, ArrowRight: snap + 1, ArrowDown: snap - 1, ArrowLeft: snap - 1, Home: 0, End: FULL }[
      e.key
    ];
    if (to !== undefined) {
      e.preventDefault();
      setSnap(Math.min(Math.max(to, 0), FULL));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSnap((snap + 1) % SNAPS.length);
    }
  };

  const handle = (
    <div
      className="sheet-handle"
      role="slider"
      tabIndex={0}
      aria-label="Itinerary size"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={FULL}
      aria-valuenow={snap}
      aria-valuetext={SNAPS[snap].label}
      title="Drag, or tap to resize the itinerary"
      onClick={() => setSnap((snap + 1) % SNAPS.length)}
      onKeyDown={onKeyDown}
    >
      <span className="sheet-grabber" />
    </div>
  );

  return { snap, handle };
}
