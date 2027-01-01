import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ItineraryTable, PrintSheet } from './ItineraryTable';
import { usePlanner } from '../store';
import { registerTrek, type Trek } from '../lib/treks';
import { lunchPois, POIS } from '../lib/trail';

// PrintMap instantiates real MapLibre (WebGL) — out of scope for jsdom tests
vi.mock('./PrintMap', () => ({ PrintMap: () => null }));

const S = () => usePlanner.getState();

beforeEach(() => {
  S().reset();
});

afterEach(cleanup);

const dayCards = (container: HTMLElement) => container.querySelectorAll('.day-card');

describe('ItineraryTable', () => {
  it('renders a day card per segment with the trip summary', () => {
    const { container } = render(<ItineraryTable />);
    expect(screen.getByText('Your itinerary')).toBeInTheDocument();
    expect(screen.getByText('6 days · Sea to hills')).toBeInTheDocument();
    expect(dayCards(container)).toHaveLength(6);
    expect(screen.getByText(/Buckie/)).toBeInTheDocument();
    expect(screen.getByText(/Newtonmore/)).toBeInTheDocument();
  });

  it('highlights the longest and steepest days', () => {
    render(<ItineraryTable />);
    expect(screen.getByText('Longest')).toBeInTheDocument();
    expect(screen.getByText('Most climbing')).toBeInTheDocument();
  });

  it('adds a rest-day card when rest nights are set', () => {
    render(<ItineraryTable />);
    const stop = S().stops[1];
    act(() => S().setRestDays(stop.id, 1));
    expect(screen.getByText(`Rest day at ${stop.name}`)).toBeInTheDocument();
    expect(screen.getByText('Put your feet up')).toBeInTheDocument();
  });

  it('shows a taxi day when a segment is skipped', () => {
    const { container } = render(<ItineraryTable />);
    const [a, b] = S().stops;
    act(() => S().toggleSkip(`${a.id}>${b.id}`));
    expect(screen.getByText('By taxi')).toBeInTheDocument();
    expect(container.querySelector('.day-card.cab')).not.toBeNull();
  });

  it('selects a day when its card is clicked', async () => {
    const user = userEvent.setup();
    render(<ItineraryTable />);
    const [a, b] = S().stops;
    await user.click(screen.getAllByRole('button', { name: /Buckie/ })[0]);
    expect(S().selected).toBe(`${a.id}>${b.id}`);
  });

  it('expands an elevation profile when the climbing meta is clicked', async () => {
    const user = userEvent.setup();
    const { container } = render(<ItineraryTable />);
    const btn = screen.getAllByRole('button', { name: /elevation profile/i })[0];
    expect(container.querySelector('.day-elev')).toBeNull();
    await user.click(btn);
    expect(container.querySelector('.day-elev svg')).not.toBeNull();
    expect(btn).toHaveAttribute('aria-expanded', 'true');
    expect(S().selected).toBeNull(); // toggling the chart doesn't select the day
    await user.click(btn);
    expect(container.querySelector('.day-elev')).toBeNull();
  });

  it('opens a day’s elevation profile when the day is selected, and lets the user close it', async () => {
    const user = userEvent.setup();
    const { container } = render(<ItineraryTable />);
    const btns = screen.getAllByRole('button', { name: /elevation profile/i });
    await user.click(container.querySelectorAll<HTMLElement>('.day-main')[1]); // day 2's card
    expect(btns[1]).toHaveAttribute('aria-expanded', 'true');
    expect(container.querySelectorAll('.day-elev')).toHaveLength(1);
    await user.click(btns[1]);
    expect(container.querySelector('.day-elev')).toBeNull();
    // selecting another day opens that day's chart
    act(() => S().selectDay(`${S().stops[2].id}>${S().stops[3].id}`));
    expect(btns[2]).toHaveAttribute('aria-expanded', 'true');
  });

  it('draws a gentle day on at least 150 m of height so it looks gentle', async () => {
    const user = userEvent.setup();
    const { container } = render(<ItineraryTable />);
    act(() => S().setImperial(false));
    // Buckie → Fochabers varies by ~36 m
    await user.click(screen.getAllByRole('button', { name: /elevation profile/i })[0]);
    const [top, bottom] = [...container.querySelectorAll('.day-elev .elev-lbl')].slice(0, 2).map(t => parseFloat(t.textContent!));
    expect(top - bottom).toBeGreaterThanOrEqual(149);
    expect(bottom).toBeGreaterThanOrEqual(0); // a sea-level start doesn't push the axis below 0
  });

  it('shows only one elevation profile at a time', async () => {
    const user = userEvent.setup();
    const { container } = render(<ItineraryTable />);
    const btns = screen.getAllByRole('button', { name: /elevation profile/i });
    await user.click(btns[0]);
    await user.click(btns[1]);
    expect(container.querySelectorAll('.day-elev')).toHaveLength(1);
    expect(btns[0]).toHaveAttribute('aria-expanded', 'false');
    expect(btns[1]).toHaveAttribute('aria-expanded', 'true');
  });

  it('reports the hovered trail position while tracing the chart', async () => {
    const user = userEvent.setup();
    const { container } = render(<ItineraryTable />);
    await user.click(screen.getAllByRole('button', { name: /elevation profile/i })[0]);
    const svg = container.querySelector<SVGSVGElement>('.day-elev svg')!;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 360,
      height: 92,
      right: 360,
      bottom: 92,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    const [a, b] = S().stops;
    fireEvent.mouseMove(svg, { clientX: 180 });
    const lo = Math.min(a.trailIdx, b.trailIdx);
    const hi = Math.max(a.trailIdx, b.trailIdx);
    expect(S().hoverTrail).toBeGreaterThan(lo);
    expect(S().hoverTrail).toBeLessThan(hi);
    expect(container.querySelector('.elev-dot')).not.toBeNull();
    fireEvent.mouseLeave(svg);
    expect(S().hoverTrail).toBeNull();
    expect(container.querySelector('.elev-dot')).toBeNull();
  });

  it('lets keyboard users trace the profile with arrow keys', async () => {
    const user = userEvent.setup();
    const { container } = render(<ItineraryTable />);
    await user.click(screen.getAllByRole('button', { name: /elevation profile/i })[0]);
    const svg = container.querySelector<SVGSVGElement>('.day-elev svg')!;
    const [a, b] = S().stops;
    fireEvent.keyDown(svg, { key: 'ArrowLeft' }); // already at the minimum — stays at the start
    expect(S().hoverTrail).toBe(a.trailIdx);
    fireEvent.keyDown(svg, { key: 'ArrowRight' });
    expect(S().hoverTrail).toBeGreaterThan(Math.min(a.trailIdx, b.trailIdx));
    expect(S().hoverTrail).toBeLessThan(Math.max(a.trailIdx, b.trailIdx));
    expect(container.querySelector('.elev-dot')).not.toBeNull();
    fireEvent.blur(svg);
    expect(S().hoverTrail).toBeNull();
    expect(container.querySelector('.elev-dot')).toBeNull();
  });

  it('clears the trail hover marker when the chart closes', async () => {
    const user = userEvent.setup();
    const { container } = render(<ItineraryTable />);
    const btn = screen.getAllByRole('button', { name: /elevation profile/i })[0];
    await user.click(btn);
    const svg = container.querySelector<SVGSVGElement>('.day-elev svg')!;
    fireEvent.mouseMove(svg, { clientX: 100 });
    expect(S().hoverTrail).not.toBeNull();
    await user.click(btn); // collapse while still "hovering" — unmount clears the marker
    expect(S().hoverTrail).toBeNull();
  });

  it('does not offer an elevation profile on taxi days', () => {
    const [a, b] = S().stops;
    act(() => S().toggleSkip(`${a.id}>${b.id}`));
    const { container } = render(<ItineraryTable />);
    const cab = container.querySelector('.day-card.cab')!;
    expect(cab.querySelector('button.elev')).toBeNull();
  });

  it('adds a free-text extra and removes it', async () => {
    const user = userEvent.setup();
    render(<ItineraryTable />);
    await user.click(screen.getAllByRole('button', { name: /\+ Add/ })[0]);
    await user.click(screen.getByPlaceholderText('Add a visit or note…'));
    await user.keyboard('distillery tour{Enter}');
    expect(screen.getByText('distillery tour')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove distillery tour' }));
    expect(screen.queryByText('distillery tour')).not.toBeInTheDocument();
  });
});

describe('elevation profile after a variant switch', () => {
  // main line a -> b -> c, all flat at 0 m; the "ridge" variant swaps b for a
  // 500 m high stretch with the same number of points, so no stop index changes
  const km = 0.009;
  const line = (lat0: number, ele: number, lon = 0) =>
    Array.from({ length: 11 }, (_, i) => ({ lat: lat0 + i * km, lon, ele, cumDistKm: i }));
  const town = (id: string, name: string, seg: string, segIdx: number, lat: number) => ({
    id,
    name,
    kind: 'town' as const,
    subtype: 'village',
    lat,
    lon: 0,
    seg,
    segIdx,
    distToTrailM: 0,
  });
  const trek: Trek = {
    id: 'ridge-fixture',
    name: 'Ridge Way',
    region: 'Fixtures',
    tagline: 'A test trail',
    emblem: 'thistle',
    accent: '#2E4B3C',
    country: ['GB'],
    language: 'en',
    units: 'metric',
    from: 'Start',
    to: 'End',
    direction: { forward: 'North', reverse: 'South' },
    defaultStops: ['Start', 'Junction', 'End'],
    routes: [{ id: 'main', name: 'Ridge Way', relation: 1, start: { lat: 0, lon: 0 } }],
    variants: [{ id: 'ridge', name: 'Ridge', relation: 2 }],
    lodging: ['hotel'],
    poiKinds: ['town'],
    network: {
      segments: { a: line(0, 0), b: line(10 * km, 0), c: line(20 * km, 0), ridge: line(10 * km, 500, 0.01) },
      routes: [{ id: 'main', name: 'Ridge Way', path: ['a', 'b', 'c'] }],
      variants: [{ id: 'ridge', name: 'Ridge', route: 'main', replaces: ['b'], path: ['ridge'] }],
    },
    pois: [town('start', 'Start', 'a', 0, 0), town('junction', 'Junction', 'a', 10, 10 * km), town('end', 'End', 'c', 10, 30 * km)],
  };

  afterAll(() => {
    S().setTrek('speyside');
  });

  it('redraws an open chart for the new path even when the day keeps its stops', async () => {
    registerTrek(trek);
    S().setTrek('ridge-fixture');
    S().reset();
    S().setImperial(false);
    const user = userEvent.setup();
    render(<ItineraryTable />);
    const day2 = S().stops.slice(1).map(s => s.id).join('>'); // Junction -> End, across b
    await user.click(screen.getAllByRole('button', { name: /elevation profile/i })[1]);
    expect(screen.getByRole('slider')).toHaveAttribute('aria-label', expect.stringContaining('high point 0 m'));
    act(() => S().toggleVariant('ridge'));
    expect(S().stops.slice(1).map(s => s.id).join('>')).toBe(day2);
    expect(screen.getByRole('slider')).toHaveAttribute('aria-label', expect.stringContaining('high point 500 m'));
  });
});

describe('PrintSheet', () => {
  it('renders a printable itinerary covering every day', () => {
    const { container } = render(<PrintSheet />);
    expect(screen.getByText('Speyside Way — inn-to-inn itinerary')).toBeInTheDocument();
    expect(container.querySelectorAll('section')).toHaveLength(6);
    expect(screen.getByText(/Buckie → Newtonmore \(Sea to hills\)/)).toBeInTheDocument();
  });

  it('prints a lunch count and a blank lodging line until the user picks, then their names', () => {
    const [a, b] = S().stops;
    const key = `${a.id}>${b.id}`;
    const lunch = lunchPois(a.trailIdx, b.trailIdx);
    expect(lunch.length).toBeGreaterThan(1);
    const { container, rerender } = render(<PrintSheet />);
    const day1 = () => container.querySelectorAll('section')[0];
    expect(day1()).toHaveTextContent(`${lunch.length} lunch stops`);
    for (const p of lunch) if (p.name) expect(day1()).not.toHaveTextContent(p.name);
    expect(day1().querySelector('.ps-blank')).not.toBeNull();
    expect(screen.getByText('Longest')).toBeInTheDocument();
    expect(screen.getByText('Most climbing')).toBeInTheDocument();

    const hotel = POIS.find(p => p.kind === 'accommodation' && p.name)!;
    act(() => {
      S().setLunch(key, lunch[1].id);
      S().setLodging(b.id, hotel.id);
    });
    rerender(<PrintSheet />);
    expect(day1()).toHaveTextContent(lunch[1].name!);
    expect(day1()).not.toHaveTextContent('lunch stops');
    expect(day1()).toHaveTextContent(hotel.name!);
    expect(day1().querySelector('.ps-blank')).toBeNull();
  });

  it('labels skipped segments as taxi days in print too', () => {
    const [a, b] = S().stops;
    act(() => S().toggleSkip(`${a.id}>${b.id}`));
    render(<PrintSheet />);
    expect(screen.getByText(/By taxi ≈/)).toBeInTheDocument();
  });
});
