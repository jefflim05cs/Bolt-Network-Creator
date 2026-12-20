import { describe, expect, it } from 'vitest';
import { MIN_STATION_SPACING, TRACK_ROOM, checkStationLayout, planNetwork, type Point } from '../../src/core';

/** A k × k grid of stations, `gap` blocks apart. */
function grid(k: number, gap: number): Point[] {
  return Array.from({ length: k * k }, (_, i) => ({ x: (i % k) * gap, z: Math.floor(i / k) * gap }));
}

describe('checkStationLayout', () => {
  it('needs at least two stations', () => {
    expect(checkStationLayout([])).toEqual([{ kind: 'too-few-stations' }]);
    expect(checkStationLayout([{ x: 0, z: 0 }])).toEqual([{ kind: 'too-few-stations' }]);
    expect(checkStationLayout([{ x: 0, z: 0 }, { x: 500, z: 0 }])).toEqual([]);
  });

  it('groups stations at the same position', () => {
    const pts = [{ x: 0, z: 0 }, { x: 500, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 0 }];
    expect(checkStationLayout(pts)).toContainEqual({ kind: 'same-position', stations: [0, 2, 3] });
  });

  it(`flags stations closer than ${MIN_STATION_SPACING} blocks in both X and Z`, () => {
    expect(MIN_STATION_SPACING).toBe(35);
    expect(checkStationLayout([{ x: 0, z: 0 }, { x: 34, z: 34 }])).toContainEqual({ kind: 'too-close', stations: [0, 1] });
    // Far enough apart on either axis is enough.
    expect(checkStationLayout([{ x: 0, z: 0 }, { x: 35, z: 0 }])).toEqual([]);
    expect(checkStationLayout([{ x: 0, z: 0 }, { x: 10, z: -35 }])).toEqual([]);
  });

  it(`needs ${TRACK_ROOM} blocks clear on one side of each station`, () => {
    // Station half (17) + spur (49) + junction half (31) + 1.
    expect(TRACK_ROOM).toBe(98);
    // The middle of a 3 × 3 grid is blocked on every side unless the gap is TRACK_ROOM.
    expect(checkStationLayout(grid(3, TRACK_ROOM - 1))).toEqual([{ kind: 'boxed-in', station: 4 }]);
    expect(checkStationLayout(grid(3, TRACK_ROOM))).toEqual([]);
  });

  it('allows a row of stations packed side by side', () => {
    const row = [0, 1, 2, 3, 4].map((i) => ({ x: i * MIN_STATION_SPACING, z: 0 }));
    expect(checkStationLayout(row)).toEqual([]);
  });
});

describe('planNetwork preconditions', () => {
  it('refuses fewer than two stations', () => {
    const plan = planNetwork([{ x: 0, z: 0 }]);
    expect(plan.issues.map((i) => i.kind)).toEqual(['too-few-stations']);
    expect(plan.edges).toHaveLength(0);
  });

  it('refuses a boxed-in station', () => {
    const plan = planNetwork(grid(3, 80));
    expect(plan.issues).toEqual([{ kind: 'station-boxed-in', stations: [4], at: [{ x: 80, z: 80 }] }]);
    expect(plan.edges).toHaveLength(0);
  });
});
