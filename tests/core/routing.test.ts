import { describe, expect, it } from 'vitest';
import { traceRoute, type NetworkPlan } from '../../src/core';

/**
 * A 4-way junction at (0, 0) with a station at the end of each arm, every
 * lectern set to 1. Station inputs: 0 north, 1 east, 2 south, 3 west.
 */
function crossroads(): NetworkPlan {
  const ends = [
    { x: 0, z: -100 },
    { x: 100, z: 0 },
    { x: 0, z: 100 },
    { x: -100, z: 0 },
  ];
  return {
    stations: ends.map((p, index) => ({
      index,
      position: p,
      node: index + 1,
      spur: (['south', 'west', 'north', 'east'] as const)[index]!,
      address: { subnet: 1, station: index + 1 },
    })),
    subnets: [],
    hasMainnet: false,
    nodes: [
      { id: 0, x: 0, z: 0, kind: 'junction4', station: null, region: 0 },
      ...ends.map((p, i) => ({ id: i + 1, ...p, kind: 'station' as const, station: i, region: 0 })),
    ],
    edges: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
    ],
    junctions: [{ node: 0, kind: 'junction4', lecterns: { north: 1, east: 1, south: 1, west: 1 } }],
    totalTrackLength: 400,
    counts: { junction3: 0, junction4: 1, corner: 0, transition: 0 },
    issues: [],
  };
}

describe('junction turn order', () => {
  // Carts keep to the right, so the right turn comes first, then straight on, then left.
  it('meets the arms counter-clockwise, starting with the right turn', () => {
    const plan = crossroads();
    // Leaving the south station, the cart arrives at the junction heading north.
    expect(traceRoute(plan, 2, [1]).arrivedAt).toBe(1); // right: east
    expect(traceRoute(plan, 2, [2]).arrivedAt).toBe(0); // straight on: north
    expect(traceRoute(plan, 2, [3]).arrivedAt).toBe(3); // left: west
  });

  it('follows the same order whichever arm the cart arrives from', () => {
    const plan = crossroads();
    // Arriving from the west, heading east: right is south.
    expect(traceRoute(plan, 3, [1]).arrivedAt).toBe(2);
    expect(traceRoute(plan, 3, [2]).arrivedAt).toBe(1);
    expect(traceRoute(plan, 3, [3]).arrivedAt).toBe(0);
  });
});
