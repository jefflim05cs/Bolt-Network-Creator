/**
 * Wave Bolt routing values for a planned tree (see the Wave Bolt user guide).
 *
 * Carts keep to the right, so a cart follows the track as one loop and at each
 * junction meets the other arms in counter-clockwise order: the right turn
 * first, then straight on, then the left turn. Every arm has a lectern
 * holding the "weight" of everything beyond it: the cart subtracts that value,
 * turning into the arm if nothing is left, otherwise carrying on with the rest.
 *
 * Each station (a leaf) weighs 1. The station's calculator works modulo 16, so
 * one full lap of a region must weigh exactly 16. The shortfall is padding,
 * carried by one leaf of each region:
 * - a subnet: its Subnet Transition (station 0) weighs 16 − stations;
 * - the mainnet: subnet 1's transition weighs 17 − subnets;
 * - a network with no mainnet: station 1 weighs 17 − stations.
 * Numbers are then each leaf's running total of weights along the loop.
 */
import { COUNTER_CLOCKWISE, type Direction } from './geometry';
import type { PlanGraph } from './graph';

export interface Address {
  /** Subnet number (1–15). 1 when the network has no mainnet. */
  readonly subnet: number;
  /** Station number within the subnet (1–15). */
  readonly station: number;
}

export interface RoutingValues {
  /** Address per station input index. */
  readonly addresses: ReadonlyMap<number, Address>;
  /** Lectern value per junction node id and arm direction. */
  readonly lecterns: ReadonlyMap<number, ReadonlyMap<Direction, number>>;
}

/**
 * Computes addresses and lectern values.
 * `transitions[i]` is the transition of subnet part i + 1 (empty when there is no mainnet).
 */
export function computeRouting(g: PlanGraph, transitions: readonly number[]): RoutingValues {
  const addresses = new Map<number, Address>();
  const weights = new Map<string, number>(); // `${region}:${leafId}` → weight
  const stationNodes = [...g.nodes()].filter((n) => n.station !== null);

  if (transitions.length === 0) {
    if (stationNodes.length >= 2) {
      const start = stationNodes.reduce((a, b) => (b.station! < a.station! ? b : a));
      const leaves = leafTour(g, start.id, 0);
      leaves.forEach((id, i) => {
        weights.set(`0:${id}`, i === 0 ? 17 - leaves.length : 1);
        addresses.set(g.node(id).station!, { subnet: 1, station: i + 1 });
      });
    } else if (stationNodes.length === 1) {
      addresses.set(stationNodes[0]!.station!, { subnet: 1, station: 1 });
    }
  } else {
    // Mainnet: subnet 1 is the part holding the lowest-numbered station.
    const partOfStation = new Map<number, number>();
    for (const n of stationNodes) partOfStation.set(n.station!, n.region);
    const firstPart = partOfStation.get(Math.min(...partOfStation.keys()))!;
    const mainLeaves = leafTour(g, transitions[firstPart - 1]!, 0);
    const subnetNumber = new Map<number, number>(); // part → subnet number
    mainLeaves.forEach((id, i) => {
      weights.set(`0:${id}`, i === 0 ? 17 - mainLeaves.length : 1);
      subnetNumber.set(transitions.indexOf(id) + 1, i + 1);
    });

    transitions.forEach((t, i) => {
      const part = i + 1;
      const leaves = leafTour(g, t, part);
      const stations = leaves.length - 1;
      weights.set(`${part}:${t}`, 16 - stations);
      leaves.slice(1).forEach((id, k) => {
        weights.set(`${part}:${id}`, 1);
        addresses.set(g.node(id).station!, { subnet: subnetNumber.get(part)!, station: k + 1 });
      });
    });
  }

  const lecterns = new Map<number, Map<Direction, number>>();
  for (const n of g.nodes()) {
    if (n.station !== null || n.transition || g.degree(n.id) < 3) continue;
    const arms = new Map<Direction, number>();
    for (const w of g.neighbors(n.id)) arms.set(g.direction(n.id, w), weightBeyond(g, n.id, w, n.region, weights));
    lecterns.set(n.id, arms);
  }
  return { addresses, lecterns };
}

function isLeaf(g: PlanGraph, id: number): boolean {
  const n = g.node(id);
  return n.station !== null || n.transition;
}

/** The neighbour after `from` going counter-clockwise round `at`: the arm a cart arriving from `from` meets first. */
export function nextInTurnOrder(g: PlanGraph, at: number, from: number): number {
  const order = [...g.neighbors(at)].sort(
    (a, b) => COUNTER_CLOCKWISE.indexOf(g.direction(at, a)) - COUNTER_CLOCKWISE.indexOf(g.direction(at, b)),
  );
  const i = order.indexOf(from);
  return order[(i + 1) % order.length]!;
}

/**
 * Leaves of a region in loop order, starting with `start` (a leaf of that region).
 * The cart walk turns back at every station and transition.
 */
export function leafTour(g: PlanGraph, start: number, region: number): number[] {
  const ns = g.neighbors(start);
  const first =
    ns.find((n) => !g.node(n).transition && g.node(n).region === region) ?? ns.find((n) => g.node(n).transition);
  if (first === undefined) return [start];
  const leaves = [start];
  let prev = start;
  let cur = first;
  for (let guard = 0; guard < 4 * g.nodeCount + 4; guard++) {
    if (cur === start) return leaves;
    if (isLeaf(g, cur)) {
      leaves.push(cur);
      [prev, cur] = [cur, prev];
      continue;
    }
    const next = nextInTurnOrder(g, cur, prev);
    prev = cur;
    cur = next;
  }
  throw new Error('Loop walk did not return to its start.');
}

/** Sum of leaf weights reachable from `w` without going back through `from`. */
function weightBeyond(g: PlanGraph, from: number, w: number, region: number, weights: ReadonlyMap<string, number>): number {
  let sum = 0;
  const stack = [w];
  const seen = new Set([from, w]);
  while (stack.length) {
    const id = stack.pop()!;
    if (isLeaf(g, id)) {
      sum += weights.get(`${region}:${id}`) ?? 0;
      continue;
    }
    for (const n of g.neighbors(id)) {
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(n);
    }
  }
  return sum;
}

/** Arms of a junction in the order a cart meets them, after the one it arrived from. */
export function armsAfter(arms: readonly Direction[], arrivedFrom: Direction): Direction[] {
  const present = COUNTER_CLOCKWISE.filter((d) => arms.includes(d));
  const i = present.indexOf(arrivedFrom);
  return [...present.slice(i + 1), ...present.slice(0, i)];
}

/**
 * The serial hexits a station sends for a destination (the 4th, data, hexit is
 * not included). Unused positions are 0.
 */
export function hexitsBetween(from: Address, to: Address, hasMainnet: boolean): [number, number, number] {
  const mod16 = (v: number) => ((v % 16) + 16) % 16;
  if (!hasMainnet || from.subnet === to.subnet) return [mod16(to.station - from.station), 0, 0];
  return [mod16(0 - from.station), mod16(to.subnet - from.subnet), to.station];
}
