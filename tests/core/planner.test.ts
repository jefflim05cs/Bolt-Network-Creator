import { describe, expect, it } from 'vitest';
import { MAX_NETWORK_STATIONS, planNetwork, traceBetween, type NetworkPlan, type Point } from '../../src/core';

/** Repeatable pseudo-random layout with every pair at least `gap` apart (Chebyshev). */
function layout(n: number, span: number, gap: number, seed: number): Point[] {
  let s = seed;
  const next = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const out: Point[] = [];
  while (out.length < n) {
    const p = { x: Math.round(next() * span), z: Math.round(next() * span) };
    if (out.every((q) => Math.max(Math.abs(q.x - p.x), Math.abs(q.z - p.z)) >= gap)) out.push(p);
  }
  return out;
}

/** Issues that make a plan unusable (as opposed to too tight to build as drawn). */
const FATAL = ['routing-failed', 'disconnected', 'dead-end', 'station-degree', 'subnet-split-failed'];

function expectRoutesWork(plan: NetworkPlan, count: number): void {
  for (let a = 0; a < count; a++) {
    for (let b = 0; b < count; b++) {
      if (a !== b) expect(traceBetween(plan, a, b).arrivedAt, `${a} -> ${b}`).toBe(b);
    }
  }
}

function expectWellFormed(plan: NetworkPlan, count: number): void {
  const nodes = new Map(plan.nodes.map((n) => [n.id, n]));
  const degree = new Map<number, number>();
  for (const [a, b] of plan.edges) {
    const na = nodes.get(a)!;
    const nb = nodes.get(b)!;
    // Straight north–south or east–west pieces only.
    expect(na.x === nb.x || na.z === nb.z).toBe(true);
    degree.set(a, (degree.get(a) ?? 0) + 1);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }
  // A tree: connected, one edge fewer than nodes.
  expect(plan.edges.length).toBe(plan.nodes.length - 1);
  const seen = new Set([plan.nodes[0]!.id]);
  const stack = [plan.nodes[0]!.id];
  while (stack.length) {
    const id = stack.pop()!;
    for (const [a, b] of plan.edges) {
      const other = a === id ? b : b === id ? a : null;
      if (other !== null && !seen.has(other)) {
        seen.add(other);
        stack.push(other);
      }
    }
  }
  expect(seen.size).toBe(plan.nodes.length);

  for (const n of plan.nodes) expect(degree.get(n.id) ?? 0).toBeLessThanOrEqual(4);
  for (const s of plan.stations) expect(degree.get(s.node)).toBe(1);
  expect(plan.stations).toHaveLength(count);

  // Every station has an address, and no two share one.
  const addresses = plan.stations.map((s) => s.address);
  expect(addresses.every((a) => a !== null)).toBe(true);
  expect(new Set(addresses.map((a) => `${a!.subnet}:${a!.station}`)).size).toBe(count);

  // Wave Bolt limits: 15 subnets of 15 stations, lectern pages 1–15.
  expect(plan.subnets.length).toBeLessThanOrEqual(15);
  for (const sub of plan.subnets) expect(sub.stations.length).toBeLessThanOrEqual(15);
  for (const j of plan.junctions) {
    for (const v of Object.values(j.lecterns)) {
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(15);
    }
  }
  for (const i of plan.issues) expect(FATAL).not.toContain(i.kind);
}

describe('planNetwork input checks', () => {
  it('reports duplicate stations', () => {
    const plan = planNetwork([{ x: 0, z: 0 }, { x: 500, z: 0 }, { x: 0, z: 0 }]);
    expect(plan.issues).toContainEqual({ kind: 'duplicate-station', stations: [0, 2], at: [{ x: 0, z: 0 }] });
    expect(plan.edges).toHaveLength(0);
  });

  it('reports stations closer than a station footprint', () => {
    const plan = planNetwork([{ x: 0, z: 0 }, { x: 20, z: 30 }]);
    expect(plan.issues.map((i) => i.kind)).toEqual(['stations-too-close']);
  });

  it('accepts stations exactly one footprint apart', () => {
    const plan = planNetwork([{ x: 0, z: 0 }, { x: 35, z: 300 }], { timeBudgetMs: 500 });
    expect(plan.issues.map((i) => i.kind)).not.toContain('stations-too-close');
  });

  it(`refuses more than ${MAX_NETWORK_STATIONS} stations`, () => {
    const pts = Array.from({ length: MAX_NETWORK_STATIONS + 1 }, (_, i) => ({ x: (i % 20) * 200, z: Math.floor(i / 20) * 200 }));
    expect(planNetwork(pts).issues.map((i) => i.kind)).toContain('too-many-stations');
  });
});

describe('planNetwork', () => {
  it('joins two stations directly, with no junctions', () => {
    const plan = planNetwork([{ x: 0, z: 0 }, { x: 400, z: 300 }], { timeBudgetMs: 500 });
    expectWellFormed(plan, 2);
    expect(plan.issues).toEqual([]);
    expect(plan.counts.junction3 + plan.counts.junction4).toBe(0);
    expect(plan.hasMainnet).toBe(false);
    expectRoutesWork(plan, 2);
  });

  it('builds a single subnet for up to 15 stations', () => {
    const pts = layout(15, 1500, 150, 2);
    const plan = planNetwork(pts, { timeBudgetMs: 2000 });
    expectWellFormed(plan, 15);
    expect(plan.issues).toEqual([]);
    expect(plan.hasMainnet).toBe(false);
    expect(plan.subnets).toHaveLength(1);
    expectRoutesWork(plan, 15);
  });

  it('adds a mainnet with Subnet Transitions above 15 stations', () => {
    const pts = layout(16, 1500, 150, 2);
    const plan = planNetwork(pts, { timeBudgetMs: 3000 });
    expectWellFormed(plan, 16);
    expect(plan.hasMainnet).toBe(true);
    expect(plan.subnets.length).toBeGreaterThanOrEqual(2);
    expect(plan.counts.transition).toBe(plan.subnets.length);
    for (const sub of plan.subnets) expect(sub.transition).not.toBeNull();
    expectRoutesWork(plan, 16);
  });

  it('plans 60 stations with working routes between every pair', () => {
    const pts = layout(60, 3000, 120, 3);
    const plan = planNetwork(pts, { timeBudgetMs: 4000 });
    expectWellFormed(plan, 60);
    expectRoutesWork(plan, 60);
  }, 30_000);

  it('plans the full 225 stations in 15 full subnets, within the time budget', () => {
    const pts = layout(225, 6000, 120, 4);
    const start = Date.now();
    const plan = planNetwork(pts, { timeBudgetMs: 8000 });
    // The budget is checked between steps, so allow some overrun.
    expect(Date.now() - start).toBeLessThan(15_000);
    expectWellFormed(plan, 225);
    expect(plan.subnets).toHaveLength(15);
    for (const sub of plan.subnets) expect(sub.stations).toHaveLength(15);
    // Size-rule issues are reported, not hidden; a good layout leaves few.
    expect(plan.issues.length).toBeLessThanOrEqual(20);
    expectRoutesWork(plan, 225);
  }, 120_000);
});
