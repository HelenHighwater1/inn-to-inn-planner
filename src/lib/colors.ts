// Design tokens — see design/design.md
export const PAPER = '#F5F1E8';
export const PANEL = '#FBF9F4';
export const INK = '#1F2A24';
export const FOREST = '#2E4B3C';
export const AMBER = '#C47F1E';
export const AMBER_TEXT = '#8F5A12';
export const HEATHER = '#6E4A7E';
export const HEATHER_TEXT = '#5A3B69';
export const SKIPPED = '#A39E8E';
export const PIN_FILL = '#FFFDF8';
export const COPPER = '#A05A2C';
export const COPPER_TEXT = '#7A4218';

/** `hex` mixed toward white by `amount` (0 keeps it, 1 is white), as #rrggbb. */
export const tint = (hex: string, amount: number) =>
  '#' +
  [1, 3, 5]
    .map(i => parseInt(hex.slice(i, i + 2), 16))
    .map(c => Math.round(c + (255 - c) * amount).toString(16).padStart(2, '0'))
    .join('');

/** Day segments alternate the trek's accent and a lighter tint of it; the selected day is amber. */
export const dayColor = (dayNum: number, accent: string) => (dayNum % 2 ? accent : tint(accent, 0.45));

/**
 * How hard a day's climbing is, by total ascent in metres. The thresholds spread
 * every trail's default days across the tiers: Speyside's 83–462 m days, the
 * Great Glen Way's 45–567 m, and the Camino Inglés's 148–755 m stages.
 */
const CLIMB_TIERS = [
  { maxM: 150, name: 'easy', color: '#A9C0A1' },
  { maxM: 350, name: 'moderate', color: '#7C9876' }, // MOSS
  { maxM: 550, name: 'challenging', color: '#4E6E57' },
  { maxM: Infinity, name: 'strenuous', color: FOREST },
];
export const climbTier = (gainM: number) => CLIMB_TIERS.find(t => gainM < t.maxM)!;
