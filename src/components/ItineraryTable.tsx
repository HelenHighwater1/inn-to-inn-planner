import { useState, type CSSProperties } from 'react';
import { usePlanner } from '../store';
import { climbTier } from '../lib/colors';
import { deriveDays, type DayRow, type Segment } from '../lib/itinerary';
import { PrintMap } from './PrintMap';
import { ElevationProfile } from './ElevationProfile';
import {
  activeTrek,
  availableVariants,
  distilleriesNear,
  distilleryPois,
  fmtKm,
  fmtM,
  lunchPois,
  POIS,
  variantsBetween,
  type Poi,
} from '../lib/trail';
import { variantDeltaKm } from '../lib/network';
import { TREKS } from '../lib/treks';

/** The day highlights the cards and the print sheet show: the longest walk and the most climbing. */
function dayTags(days: DayRow[]): (seg: Segment) => string[] {
  const walks = days.flatMap(d => (d.type === 'walk' ? [d.seg] : []));
  const maxKm = Math.max(0, ...walks.map(s => s.distKm));
  const maxGain = Math.max(0, ...walks.map(s => s.gainM));
  return seg => {
    if (!walks.includes(seg)) return [];
    const tags: string[] = [];
    if (seg.distKm === maxKm) tags.push('Longest');
    if (seg.gainM === maxGain) tags.push('Most climbing');
    return tags;
  };
}

const ICONS = {
  route: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="6" cy="19" r="3" />
      <path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" />
      <circle cx="18" cy="5" r="3" />
    </svg>
  ),
  mountain: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
      <path d="m8 3 4 8 5-5 5 15H2L8 3z" />
    </svg>
  ),
  utensils: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2" />
      <path d="M7 2v20" />
      <path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7" />
    </svg>
  ),
  bed: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 4v16" />
      <path d="M2 8h18a2 2 0 0 1 2 2v10" />
      <path d="M2 17h20" />
      <path d="M6 8v9" />
    </svg>
  ),
  car: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2" />
      <circle cx="7" cy="17" r="2" />
      <path d="M9 17h6" />
      <circle cx="17" cy="17" r="2" />
    </svg>
  ),
  pin: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="10" r="3" />
      <path d="M12 21.7C17.3 17 20 13 20 10a8 8 0 1 0-16 0c0 3 2.7 6.9 8 11.7z" />
    </svg>
  ),
  close: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  ),
  chevron: (
    <svg className="elev-caret" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  ),
};

export function ItineraryTable() {
  const stops = usePlanner(s => s.stops);
  const restAt = usePlanner(s => s.restAt);
  const skipped = usePlanner(s => s.skipped);
  const extras = usePlanner(s => s.extras);
  const lunchPick = usePlanner(s => s.lunch);
  const reversed = usePlanner(s => s.reversed);
  const imperial = usePlanner(s => s.imperial);
  const selected = usePlanner(s => s.selected);
  const trek = usePlanner(s => s.trek);
  const chosenVariants = usePlanner(s => s.variants);
  const meta = TREKS[trek];
  const offered = availableVariants();
  const [adding, setAdding] = useState<string | null>(null);
  const [profileFor, setProfileFor] = useState<string | null>(null);
  // selecting a walking day opens its elevation chart; the user can still close it
  const [openedFor, setOpenedFor] = useState(selected);
  if (selected !== openedFor) {
    setOpenedFor(selected);
    if (selected && !selected.startsWith('rest:')) setProfileFor(selected);
  }
  const {
    selectDay,
    focusSegment,
    openStop,
    setRestDays,
    toggleSkip,
    removeStop,
    addExtra,
    removeExtra,
    setHoverPois,
    setLunch,
    toggleVariant,
  } = usePlanner.getState();

  const days = deriveDays(stops, restAt, skipped);
  const lastStopId = stops[stops.length - 1]?.id;

  const walkKm = days.reduce((s, d) => (d.type === 'walk' ? s + d.seg.distKm : s), 0);
  const gainM = days.reduce((s, d) => (d.type === 'walk' ? s + d.seg.gainM : s), 0);
  const lossM = days.reduce((s, d) => (d.type === 'walk' ? s + d.seg.lossM : s), 0);

  // each day ends with a night (walk/cab days at seg.to; a rest day adds another at the same stop)
  const nights = days.length;

  const tagsFor = dayTags(days);

  const distVal = (km: number) => (imperial ? (km * 0.621371).toFixed(1) : km.toFixed(1));
  const distUnit = imperial ? 'mi' : 'km';
  const gain = (m: number) =>
    `${(imperial ? Math.round(m * 3.28084) : Math.round(m)).toLocaleString('en-US')} ${imperial ? 'ft' : 'm'}`;

  // visits/notes pinned to a day — chips + suggestions + free-text input
  const extrasBlock = (key: string, sugg: Poi[], lunchPoi?: Poi | null) => {
    const ex = extras[key] ?? [];
    const fresh = sugg.filter(p => p.name && !ex.some(e => e.poiId === p.id)).slice(0, 5);
    const lunchName = lunchPoi?.name ?? lunchPoi?.subtype.replaceAll('_', ' ');
    return (
      <div className="day-extras">
        {lunchPoi && (
          <span className="extra-chip lunch-chip">
            {ICONS.utensils}
            {lunchPoi.website ? (
              <a href={lunchPoi.website} target="_blank" rel="noopener noreferrer">
                Lunch: {lunchName}
              </a>
            ) : (
              `Lunch: ${lunchName}`
            )}
            <button aria-label={`Remove lunch at ${lunchName}`} onClick={() => setLunch(key, null)}>
              {ICONS.close}
            </button>
          </span>
        )}
        {ex.map((e, ei) => {
          const poi = e.poiId ? POIS.find(p => p.id === e.poiId) : null;
          const label = poi?.name ?? e.text ?? '';
          return (
            <span key={ei} className="extra-chip">
              {poi?.website ? (
                <a href={poi.website} target="_blank" rel="noopener noreferrer">
                  {label}
                </a>
              ) : (
                label
              )}
              <button aria-label={`Remove ${label}`} onClick={() => removeExtra(key, ei)}>
                {ICONS.close}
              </button>
            </span>
          );
        })}
        {adding === key ? (
          <div className="extra-add">
            {fresh.map(p => (
              <button
                key={p.id}
                className="extra-sugg"
                onMouseDown={e => e.preventDefault()}
                onClick={() => addExtra(key, { poiId: p.id })}
              >
                + {p.name}
              </button>
            ))}
            <input
              autoFocus
              placeholder="Add a visit or note…"
              onKeyDown={e => {
                if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                  addExtra(key, { text: e.currentTarget.value.trim() });
                  e.currentTarget.value = '';
                }
                if (e.key === 'Escape') setAdding(null);
              }}
              onBlur={() => setAdding(null)}
            />
          </div>
        ) : (
          <button className="extra-add-btn" onClick={() => setAdding(key)}>
            + Add
          </button>
        )}
      </div>
    );
  };

  let dayNum = 0;
  return (
    <>
      <div className="side-head">
        <div className="eyebrow">Your itinerary</div>
        <h2 className="side-title">
          {days.length} day{days.length === 1 ? '' : 's'} · {reversed ? meta.direction.reverse : meta.direction.forward}
        </h2>
        <div className="stat-strip">
          <div className="stat">
            <div className="stat-label">Distance</div>
            <div className="stat-val">{fmtKm(walkKm, imperial)}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Climbing</div>
            <div className="stat-val">{fmtM(gainM, imperial)}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Descent</div>
            <div className="stat-val">{fmtM(lossM, imperial)}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Nights</div>
            <div className="stat-val">{nights}</div>
          </div>
        </div>
        <div className="side-summary-compact">
          <span>
            {fmtKm(walkKm, imperial)} · ↑{fmtM(gainM, imperial)} ↓{fmtM(lossM, imperial)}
          </span>
          <span className="nights-pill">
            {nights} night{nights === 1 ? '' : 's'}
          </span>
        </div>
        {offered.length > 0 && (
          <div className="variant-opts" role="group" aria-label="Route variants">
            <span className="variant-opts-label">Variants</span>
            {offered.map(v => {
              const on = chosenVariants.includes(v.id);
              const d = variantDeltaKm(activeTrek().network, v);
              return (
                <button
                  key={v.id}
                  className={`variant-opt${on ? ' on' : ''}`}
                  aria-pressed={on}
                  onClick={() => toggleVariant(v.id)}
                >
                  {v.name}
                  <span className="variant-delta">
                    {d >= 0 ? '+' : '−'}
                    {fmtKm(Math.abs(d), imperial)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="day-cards">
        {days.map(d => {
          dayNum++;
          const n = dayNum;

          if (d.type === 'rest') {
            const rk = `rest:${d.stop.id}:${d.num}`;
            const sel = selected === rk;
            const lodge = d.stop.lodgingId ? POIS.find(p => p.id === d.stop.lodgingId) : null;
            const dists = distilleriesNear(d.stop.trailIdx).filter(p => p.name && p.popular);
            return (
              <div key={rk} className={`day-card rest${sel ? ' selected' : ''}`}>
                <button
                  className="day-main"
                  aria-pressed={sel}
                  onClick={() => selectDay(rk)}
                >
                  <div className="day-badge">{n}</div>
                  <div className="day-body">
                    <div className="day-top">
                      <div className="day-title">
                        Rest day at {d.stop.name}
                        {d.of > 1 ? ` (${d.num} of ${d.of})` : ''}
                      </div>
                      <div className="day-dist">—</div>
                    </div>
                    <div className="day-meta">
                      <span className="meta">Put your feet up</span>
                    </div>
                  </div>
                </button>
                {extrasBlock(rk, dists)}
                <div className="day-actions">
                  <button
                    className={`lodge-pill${lodge ? ' set' : ''}`}
                    aria-label={`Choose lodging in ${d.stop.name}`}
                    onClick={() => openStop(d.stop.id)}
                  >
                    {ICONS.bed}
                    {lodge?.name ?? 'Choose lodging'}
                  </button>
                  <div className="day-icons">
                    <button
                      aria-label="Remove rest day"
                      onClick={() => setRestDays(d.stop.id, d.of - 1)}
                    >
                      {ICONS.close}
                    </button>
                  </div>
                </div>
              </div>
            );
          }

          const { seg } = d;
          const isCab = d.type === 'cab';
          const sel = selected === seg.key;
          const lunch = isCab ? [] : lunchPois(seg.from.trailIdx, seg.to.trailIdx);
          const dists = isCab
            ? []
            : distilleryPois(seg.from.trailIdx, seg.to.trailIdx).filter(p => p.name && p.popular);
          const interior = seg.to.id !== lastStopId;
          const lodge = seg.to.lodgingId ? POIS.find(p => p.id === seg.to.lodgingId) : null;
          const lunchPoi = isCab ? null : lunch.find(p => p.id === lunchPick[seg.key]);

          const tags = tagsFor(seg);

          return (
            <div key={seg.key} className={`day-card${sel ? ' selected' : ''}${isCab ? ' cab' : ''}`}>
              <button
                className="day-main"
                aria-pressed={sel}
                onClick={() => selectDay(seg.key)}
              >
                <div className="day-badge">{n}</div>
                <div className="day-body">
                  <div className="day-top">
                    <div className="day-title">
                      {seg.from.name} <span className="arrow">→</span> {seg.to.name}
                      {seg.to.warn && (
                        <span className="warn" title="No town/accommodation near this stop"> ⚠</span>
                      )}
                    </div>
                    <div className="day-dist">
                      {isCab ? `≈${distVal(seg.cabKm)}` : distVal(seg.distKm)}
                      <span className="day-unit">{distUnit}</span>
                    </div>
                  </div>
                </div>
              </button>
              <div className="day-meta">
                {isCab ? (
                  <span className="meta">{ICONS.mountain}—</span>
                ) : (
                  <button
                    type="button"
                    className={`meta elev${profileFor === seg.key ? ' open' : ''}`}
                    aria-expanded={profileFor === seg.key}
                    aria-label={`Elevation profile for day ${n}, ${climbTier(seg.gainM).name} climb: up ${gain(seg.gainM)}, down ${gain(seg.lossM)}`}
                    title={`Show elevation profile (${climbTier(seg.gainM).name} climb)`}
                    style={{ '--climb': climbTier(seg.gainM).color } as CSSProperties}
                    onClick={() => setProfileFor(profileFor === seg.key ? null : seg.key)}
                  >
                    {ICONS.mountain}↑{gain(seg.gainM)} ↓{gain(seg.lossM)}
                    {ICONS.chevron}
                  </button>
                )}
                {isCab ? (
                  <span className="meta lunch">{ICONS.utensils}By taxi</span>
                ) : lunch.length > 0 ? (
                  <span
                    className="meta lunch"
                    title={lunch.map(p => p.name ?? p.subtype.replaceAll('_', ' ')).join(', ')}
                    onMouseEnter={() => setHoverPois(lunch.map(p => p.id))}
                    onMouseLeave={() => setHoverPois(null)}
                  >
                    {ICONS.utensils}
                    {lunch.length} lunch stop{lunch.length > 1 ? 's' : ''}
                  </span>
                ) : (
                  <span className="meta lunch none">{ICONS.utensils}Pack a lunch</span>
                )}
                {lodge?.detour && (
                  <span className="meta" title="Walking distance from the trail to tonight's lodging">
                    {ICONS.bed}
                    {fmtKm(lodge.detour.distM / 1000, imperial)} each way off trail
                  </span>
                )}
                {variantsBetween(seg.from.trailIdx, seg.to.trailIdx).map(v => (
                  <span key={v.id} className="meta via">
                    {ICONS.route}
                    Via {v.name}
                  </span>
                ))}
                {tags.map(t => (
                  <span key={t} className="tag">
                    {t}
                  </span>
                ))}
              </div>
              {profileFor === seg.key && !isCab && (
                <ElevationProfile
                  key={chosenVariants.join()} // same indices can cover a different path after a variant switch
                  fromIdx={seg.from.trailIdx}
                  toIdx={seg.to.trailIdx}
                  gainM={seg.gainM}
                  imperial={imperial}
                />
              )}
              {extrasBlock(seg.key, dists, lunchPoi)}
              <div className="day-actions">
                <button
                  className={`lodge-pill${lodge ? ' set' : ''}`}
                  aria-label={`Choose lodging in ${seg.to.name}`}
                  onClick={() => openStop(seg.to.id)}
                >
                  {ICONS.bed}
                  {lodge?.name ?? 'Choose lodging'}
                </button>
                <div className="day-icons">
                  <button
                    aria-label={`Taxi and bag transfer for day ${n}`}
                    className={isCab ? 'on' : ''}
                    onClick={() => toggleSkip(seg.key)}
                  >
                    {ICONS.car}
                  </button>
                  <button
                    aria-label={`Show day ${n} on the map`}
                    onClick={() => focusSegment(seg.key)}
                  >
                    {ICONS.pin}
                  </button>
                  {interior && (
                    <button aria-label={`Remove day ${n}`} onClick={() => removeStop(seg.to.id)}>
                      {ICONS.close}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        <footer className="site-footer">
          <a href="/terms.html" target="_blank">
            Terms
          </a>
          <a href="/privacy.html" target="_blank">
            Privacy
          </a>
          {/* the registers' licences (CC BY-SA 4.0, CC BY 4.0) ask for credit where their data is shown */}
          {activeTrek().xuntaAlbergues && (
            <a href="https://abertos.xunta.gal/" target="_blank" rel="noopener">
              Albergues: Xunta de Galicia
            </a>
          )}
          {activeTrek().cylAlbergues && (
            <a href="https://datosabiertos.jcyl.es/" target="_blank" rel="noopener">
              Albergues: Junta de Castilla y León
            </a>
          )}
          {activeTrek().rnalHostels && (
            <a href="https://dadosabertos.turismodeportugal.pt/" target="_blank" rel="noopener">
              Hostels: Turismo de Portugal
            </a>
          )}
        </footer>
      </div>
    </>
  );
}

/** Print-only rendering of the full itinerary — revealed by @media print CSS. */
export function PrintSheet() {
  const stops = usePlanner(s => s.stops);
  const restAt = usePlanner(s => s.restAt);
  const skipped = usePlanner(s => s.skipped);
  const extras = usePlanner(s => s.extras);
  const lunchPick = usePlanner(s => s.lunch);
  const reversed = usePlanner(s => s.reversed);
  const imperial = usePlanner(s => s.imperial);
  const trek = usePlanner(s => s.trek);
  const meta = TREKS[trek];

  const days = deriveDays(stops, restAt, skipped);
  const walkKm = days.reduce((s, d) => (d.type === 'walk' ? s + d.seg.distKm : s), 0);
  const gainM = days.reduce((s, d) => (d.type === 'walk' ? s + d.seg.gainM : s), 0);
  const lossM = days.reduce((s, d) => (d.type === 'walk' ? s + d.seg.lossM : s), 0);
  const poi = (id?: string) => (id ? (POIS.find(p => p.id === id) ?? null) : null);
  const exLabels = (key: string) =>
    (extras[key] ?? []).map(e => poi(e.poiId)?.name ?? e.text).filter((x): x is string => !!x);
  const tagsFor = dayTags(days);
  // a picked place's name and how to reach it, else a line to write one in by hand
  const lodging = (p: Poi | null) => (
    <p className="ps-field">
      <span className="ps-label">Lodging</span>
      {p ? (
        <span>
          {p.name ?? p.subtype.replaceAll('_', ' ')}
          {p.detour ? ` · ${fmtKm(p.detour.distM / 1000, imperial)} walk each way off trail` : ''}
          {p.phone ? ` · ${p.phone}` : ''}
          {p.website ? ` · ${p.website}` : ''}
        </span>
      ) : (
        <span className="ps-blank" aria-label="Not chosen yet" />
      )}
    </p>
  );
  const notes = (key: string) => {
    const ex = exLabels(key);
    return (
      ex.length > 0 && (
        <p className="ps-field">
          <span className="ps-label">Also</span>
          <span>{ex.join(' · ')}</span>
        </p>
      )
    );
  };

  return (
    <div className="print-sheet">
      <h1>{meta.name} — inn-to-inn itinerary</h1>
      <p className="ps-sub">
        {reversed
          ? `${meta.to} → ${meta.from} (${meta.direction.reverse})`
          : `${meta.from} → ${meta.to} (${meta.direction.forward})`}{' '}
        ·{' '}
        {days.length} days · {fmtKm(walkKm, imperial)} walking · {fmtM(gainM, imperial)} climbing ·{' '}
        {fmtM(lossM, imperial)} descent
      </p>
      {days.map((d, i) => {
        if (d.type === 'rest') {
          const rk = `rest:${d.stop.id}:${d.num}`;
          return (
            <section key={rk}>
              <h2>
                Day {i + 1} — Rest day at {d.stop.name}
                {d.of > 1 ? ` (${d.num} of ${d.of})` : ''}
              </h2>
              {notes(rk)}
              {lodging(poi(d.stop.lodgingId))}
            </section>
          );
        }
        const { seg } = d;
        const isCab = d.type === 'cab';
        const lunch = isCab ? [] : lunchPois(seg.from.trailIdx, seg.to.trailIdx);
        const lunchPoi = lunch.find(p => p.id === lunchPick[seg.key]);
        return (
          <section key={seg.key}>
            <h2>
              Day {i + 1} — {seg.from.name} → {seg.to.name}
              {tagsFor(seg).map(t => (
                <span key={t} className="ps-tag">
                  {t}
                </span>
              ))}
            </h2>
            <p className="ps-stats">
              {isCab
                ? `By taxi ≈${fmtKm(seg.cabKm, imperial)}`
                : `${fmtKm(seg.distKm, imperial)} walking · ${fmtM(seg.gainM, imperial)} climbing · ${fmtM(seg.lossM, imperial)} descent`}
            </p>
            {!isCab && (
              <p className="ps-field">
                <span className="ps-label">Lunch</span>
                <span>
                  {lunchPoi
                    ? (lunchPoi.name ?? lunchPoi.subtype.replaceAll('_', ' '))
                    : lunch.length > 0
                      ? `${lunch.length} lunch stop${lunch.length > 1 ? 's' : ''}`
                      : 'Pack a lunch'}
                </span>
              </p>
            )}
            {notes(seg.key)}
            {lodging(poi(seg.to.lodgingId))}
          </section>
        );
      })}
      <PrintMap />
    </div>
  );
}
