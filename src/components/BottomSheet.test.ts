import { describe, expect, it } from 'vitest';
import { snapAfterDrag } from './BottomSheet';

// snaps: 0 = mostly map (map 80%), 1 = half (50%), 2 = mostly itinerary (map 22%)
describe('snapAfterDrag', () => {
  it('settles a slow release on the nearest snap', () => {
    expect(snapAfterDrag(0.6, 0)).toBe(1);
    expect(snapAfterDrag(0.7, 0)).toBe(0);
    expect(snapAfterDrag(0.3, 0.1)).toBe(2);
  });

  it('moves a flick on to the next snap in its direction, even from just past the last one', () => {
    // a short flick down from the half snap: more map
    expect(snapAfterDrag(0.55, 1)).toBe(0);
    // a short flick up from the half snap: more itinerary
    expect(snapAfterDrag(0.45, -1)).toBe(2);
    // a flick up from the map-heavy snap stops at half, not at the far end
    expect(snapAfterDrag(0.75, -1)).toBe(1);
  });

  it('keeps a flick past either end on that end', () => {
    expect(snapAfterDrag(0.85, 1)).toBe(0);
    expect(snapAfterDrag(0.15, -1)).toBe(2);
  });
});
