import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { Analytics, track, type BeforeSend } from '@vercel/analytics/react';
import { TrailMap } from './components/TrailMap';
import { ItineraryTable, PrintSheet } from './components/ItineraryTable';
import { useBottomSheet } from './components/BottomSheet';
import { usePlanner } from './store';
import {
  emblemUrl,
  isReversible,
  isTrekLoaded,
  loadTrekData,
  routeEnds,
  trekData,
  TREK_REGIONS,
  TREKS,
  type TrekConfig,
  type TrekId,
} from './lib/treks';
import { pathSegments } from './lib/network';
import { fmtKm } from './lib/trail';
import './App.css';

/** A trek's emblem on a tint of its accent color. */
function Emblem({ trek }: { trek: TrekConfig }) {
  return (
    <span className="trek-emblem" style={{ '--trek-accent': trek.accent } as CSSProperties}>
      <img src={emblemUrl(trek)} alt="" />
    </span>
  );
}

/**
 * The header's trek dropdown: treks grouped by region, each with its emblem and
 * tagline. Picking a trek with one route opens it; picking one with several
 * expands its routes, with distance and days, and the page switches only once a
 * route is picked.
 */
function TrekPicker() {
  const trek = usePlanner(s => s.trek);
  const route = usePlanner(s => s.route);
  const setTrek = usePlanner(s => s.setTrek);
  const setRoute = usePlanner(s => s.setRoute);
  const trekError = usePlanner(s => s.trekError);
  const pendingTrek = usePlanner(s => s.pendingTrek);
  const imperial = usePlanner(s => s.imperial);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<TrekId | null>(null); // the trek whose routes show
  const [picked, setPicked] = useState<{ trek: TrekId; route: string } | null>(null); // for "Try again"
  const [, setDataArrived] = useState(0); // re-render once an expanded trek's distances can be measured
  const ref = useRef<HTMLSpanElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  // a picked trek shows at once, with a spinner until its data arrives
  const shown = TREKS[pendingTrek ?? trek];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const focusFirst = (...selectors: string[]) => {
    for (const sel of selectors) {
      const el = ref.current?.querySelector<HTMLButtonElement>(sel);
      if (el) return el.focus();
    }
  };
  // on opening, focus the open route, else the open trek
  useEffect(() => {
    if (open) focusFirst('.route-opt[aria-current="true"]', '.trek-opt[aria-current="true"]', '.trek-opt');
  }, [open]);
  // on expanding a trek, focus its routes; collapsing leaves focus on the trek's row
  useEffect(() => {
    if (open && expanded) focusFirst('.route-opt[aria-current="true"]', '.route-opt');
  }, [open, expanded]);

  // show a trek's routes; its data downloads meanwhile so each route can show its distance
  const expand = (id: TrekId | null) => {
    setExpanded(id);
    if (id && !isTrekLoaded(id))
      loadTrekData(id).then(
        () => setDataArrived(n => n + 1),
        () => {}, // picking a route retries, and shows the error notice if it fails again
      );
  };

  const pickTrek = (t: TrekConfig) => {
    if (t.routes.length > 1) return expand(expanded === t.id ? null : t.id);
    void setTrek(t.id);
    setOpen(false);
  };

  const pickRoute = (t: TrekConfig, routeId: string) => {
    setOpen(false);
    if (t.id === trek) {
      track('Route picked', { trek: t.id, route: routeId });
      if (pendingTrek) void setTrek(trek); // re-picking the open trek cancels a trek still downloading
      return setRoute(routeId);
    }
    track('Route picked', { trek: t.id, route: routeId });
    setPicked({ trek: t.id, route: routeId });
    // switching treks opens its last-used route; then move to the picked one.
    // With the data already here both happen in this click, so the page switches once.
    void setTrek(t.id).then(() => {
      if (usePlanner.getState().trek === t.id) setRoute(routeId);
    });
    if (usePlanner.getState().trek === t.id) setRoute(routeId);
  };

  /** "69.4 mi · 5 days" for a route, as far as the trek's data allows. */
  const routeMeta = (t: TrekConfig, routeId: string) => {
    const days = routeEnds(t, routeId).defaultStops.length - 1;
    const parts = [];
    if (isTrekLoaded(t.id)) {
      const net = trekData(t.id).network;
      const km = pathSegments(net, routeId, []).reduce((sum, id) => sum + net.segments[id].at(-1)!.cumDistKm, 0);
      parts.push(fmtKm(km, imperial));
    }
    if (days > 0) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
    return parts.join(' · ');
  };

  // arrow keys move through the treks and routes in reading order
  const onMenuKeyDown = (e: ReactKeyboardEvent) => {
    const items = [...ref.current!.querySelectorAll<HTMLButtonElement>('.trek-opt, .route-opt')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      items[e.key === 'Home' ? 0 : items.length - 1]?.focus();
    }
  };

  return (
    <span className="trek-pick" ref={ref}>
      <button
        ref={btnRef}
        className="trek-btn"
        onClick={() => {
          // reopening shows the open trek's routes, if it has several
          if (!open) expand(TREKS[trek].routes.length > 1 ? trek : null);
          setOpen(o => !o);
        }}
        aria-expanded={open}
        aria-controls="trek-menu"
        aria-busy={!!pendingTrek}
      >
        <Emblem trek={shown} />
        <span className="trek-btn-name">{shown.name}</span>
        {pendingTrek ? (
          <span className="trek-spinner" aria-hidden="true" />
        ) : (
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        )}
      </button>
      {!open && trekError && (
        <span className="trek-error" role="alert">
          <span>Couldn't open the {TREKS[trekError].name}. Check your connection.</span>
          <button
            onClick={() =>
              picked?.trek === trekError ? pickRoute(TREKS[trekError], picked.route) : setTrek(trekError)
            }
          >
            Try again
          </button>
          {/* re-picking the open trek clears the error */}
          <button aria-label="Dismiss" onClick={() => setTrek(trek)}>
            ×
          </button>
        </span>
      )}
      {open && (
        <span className="trek-menu" id="trek-menu" aria-label="Treks" onKeyDown={onMenuKeyDown}>
          {TREK_REGIONS.map(({ region, treks }) => (
            <span key={region} className="trek-group" role="group" aria-label={region}>
              <span className="trek-group-head" aria-hidden="true">
                {region}
              </span>
              {treks.map(t => (
                <Fragment key={t.id}>
                  <button
                    className="trek-opt"
                    aria-current={t.id === trek}
                    aria-expanded={t.routes.length > 1 ? expanded === t.id : undefined}
                    style={{ '--trek-accent': t.accent } as CSSProperties}
                    onClick={() => pickTrek(t)}
                  >
                    <Emblem trek={t} />
                    <span className="trek-opt-text">
                      <span className="trek-opt-name">{t.name}</span>
                      <span className="trek-opt-sub">{t.tagline}</span>
                    </span>
                    {t.routes.length > 1 && (
                      <svg
                        className="trek-opt-chevron"
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    )}
                  </button>
                  {expanded === t.id && (
                    <span
                      className="route-opts"
                      role="group"
                      aria-label={`${t.name} routes`}
                      style={{ '--trek-accent': t.accent } as CSSProperties}
                    >
                      {t.routes.map(r => (
                        <button
                          key={r.id}
                          className="route-opt"
                          aria-current={t.id === trek && r.id === route}
                          title={`${routeEnds(t, r.id).from} to ${routeEnds(t, r.id).to}`}
                          onClick={() => pickRoute(t, r.id)}
                        >
                          <span className="route-opt-name">{r.name}</span>
                          <span className="route-opt-meta">{routeMeta(t, r.id)}</span>
                        </button>
                      ))}
                    </span>
                  )}
                </Fragment>
              ))}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

/** The boot logo, which takes a short step each time the trek changes. */
function BrandLogo() {
  const trek = usePlanner(s => s.trek);
  // step on every trek change, but not on page load
  const [prevTrek, setPrevTrek] = useState(trek);
  const [changed, setChanged] = useState(false);
  if (trek !== prevTrek) {
    setPrevTrek(trek);
    setChanged(true);
  }
  return (
    <img
      key={trek} // a new element replays the step animation
      className={`brand-logo${changed ? ' step' : ''}`}
      src="/brand/muddy-boot.png"
      alt=""
      width="62"
      height="45"
    />
  );
}

/** Analytics get the page address without the plan a share link carries (#i=…) or any query. */
const dropPlanFromUrl: BeforeSend = e => ({ ...e, url: e.url.replace(/[?#].*$/, '') });

export default function App() {
  const imperial = usePlanner(s => s.imperial);
  const setImperial = usePlanner(s => s.setImperial);
  const reset = usePlanner(s => s.reset);
  const reversed = usePlanner(s => s.reversed);
  const toggleDirection = usePlanner(s => s.toggleDirection);
  const trek = usePlanner(s => s.trek);
  const route = usePlanner(s => s.route);
  const meta = TREKS[trek];
  const ends = routeEnds(meta, route);
  const mainRef = useRef<HTMLElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const sheet = useBottomSheet(mainRef, asideRef);

  useEffect(() => {
    document.title = `${meta.name} — Inn-to-Inn Planner`;
  }, [meta.name]);

  // usage analytics carry only trek and route IDs (the <Analytics> below, a child,
  // sets up tracking before these effects run; without it, track() does nothing)
  useEffect(() => track('Trek opened', { trek }), [trek]);
  useEffect(() => {
    // the print button and the browser's own Print both fire this
    const onPrint = () => track('Itinerary printed', { trek, route });
    window.addEventListener('beforeprint', onPrint);
    return () => window.removeEventListener('beforeprint', onPrint);
  }, [trek, route]);

  return (
    <div className="app" style={{ '--trek-accent': meta.accent } as CSSProperties}>
      <header>
        <div className="brand">
          <BrandLogo />
          <div className="brand-text">
            <div className="brand-title">Choose a trek:</div>
            <div className="brand-sub">
              <TrekPicker />
              <span className="brand-sub-rest">
                Inn-to-inn planner · {reversed ? `${ends.to} to ${ends.from}` : `${ends.from} to ${ends.to}`}
              </span>
            </div>
          </div>
        </div>
        <div className="header-controls">
          {isReversible(meta) && (
          <button
            className="dir-btn"
            onClick={toggleDirection}
            aria-label="Reverse hiking direction"
            title="Reverse hiking direction"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m17 3 4 4-4 4" />
              <path d="M21 7H8" />
              <path d="m7 21-4-4 4-4" />
              <path d="M3 17h13" />
            </svg>
            <span>{reversed ? meta.direction.reverse : meta.direction.forward}</span>
          </button>
          )}
          <button className="print-btn" onClick={() => window.print()} aria-label="Print itinerary">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 9V3h12v6" />
              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
              <rect x="6" y="14" width="12" height="8" />
            </svg>
            <span>Print</span>
          </button>
          <div className="units" role="group" aria-label="Units">
            <button
              aria-pressed={imperial}
              className={imperial ? 'on' : ''}
              onClick={() => setImperial(true)}
            >
              <span className="u-long">mi · ft</span>
              <span className="u-short">mi</span>
            </button>
            <button
              aria-pressed={!imperial}
              className={imperial ? '' : 'on'}
              onClick={() => setImperial(false)}
            >
              <span className="u-long">km · m</span>
              <span className="u-short">km</span>
            </button>
          </div>
          <button className="reset-btn" onClick={reset} aria-label="Reset route">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </svg>
            <span>Reset route</span>
          </button>
        </div>
      </header>
      <main ref={mainRef} data-sheet={sheet.snap}>
        <TrailMap key={`${trek}:${route}`} />
        <aside aria-label="Itinerary" ref={asideRef}>
          {sheet.handle}
          <ItineraryTable />
          <PrintSheet />
        </aside>
      </main>
      {/* not in local dev */}
      {import.meta.env.PROD && <Analytics beforeSend={dropPlanFromUrl} />}
    </div>
  );
}
