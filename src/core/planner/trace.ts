/**
 * Simulates a cart on a planned network, following the Wave Bolt rules:
 * at each junction it meets the other arms in counter-clockwise order, subtracting
 * each arm's lectern value and turning in once nothing is left; a Subnet
 * Transition drops the leading hexit.
 *
 * Used to check that a plan's routing values actually work.
 */
import { directionOf, type Direction } from './geometry';
import type { NetworkPlan } from './plan';
import { armsAfter, hexitsBetween } from './routing';

export interface TraceResult {
  /** Input index of the station the cart stopped at, or null if it got lost. */
  readonly arrivedAt: number | null;
  /** Node ids visited, in order. */
  readonly path: readonly number[];
}

export function traceRoute(plan: NetworkPlan, from: number, hexits: readonly number[]): TraceResult {
  const nodes = new Map(plan.nodes.map((n) => [n.id, n]));
  const adjacency = new Map<number, number[]>();
  for (const [a, b] of plan.edges) {
    adjacency.set(a, [...(adjacency.get(a) ?? []), b]);
    adjacency.set(b, [...(adjacency.get(b) ?? []), a]);
  }
  const lecterns = new Map(plan.junctions.map((j) => [j.node, j.lecterns]));
  const dir = (a: number, b: number): Direction => directionOf(nodes.get(a)!, nodes.get(b)!);

  const start = plan.stations[from]?.node;
  if (start === undefined || start < 0) return { arrivedAt: null, path: [] };
  const queue = [...hexits];
  const path = [start];
  let prev = start;
  let cur = adjacency.get(start)?.[0];
  if (cur === undefined || !queue[0]) return { arrivedAt: null, path };

  for (let guard = 0; guard < 4 * plan.nodes.length + 4; guard++) {
    path.push(cur);
    const node = nodes.get(cur)!;
    const ns = adjacency.get(cur) ?? [];
    let next: number;

    if (node.station !== null) {
      return { arrivedAt: node.station, path };
    } else if (node.kind === 'transition') {
      queue.shift();
      next = ns.find((n) => n !== prev)!;
    } else if (ns.length <= 2) {
      next = ns.find((n) => n !== prev)!;
    } else {
      const arms = ns.map((n) => dir(cur!, n));
      const order = armsAfter(arms, dir(cur, prev));
      const values = lecterns.get(cur) ?? {};
      let chosen = order[order.length - 1]!;
      for (const arm of order.slice(0, -1)) {
        const v = values[arm] ?? 0;
        if (queue[0]! <= v) {
          chosen = arm;
          break;
        }
        queue[0] = queue[0]! - v;
      }
      next = ns.find((n) => dir(cur!, n) === chosen)!;
    }
    if (next === undefined || queue.length === 0) return { arrivedAt: null, path };
    prev = cur;
    cur = next;
  }
  return { arrivedAt: null, path };
}

/** Sends a cart from one station to another using the stations' own hexits. */
export function traceBetween(plan: NetworkPlan, from: number, to: number): TraceResult {
  const a = plan.stations[from]?.address;
  const b = plan.stations[to]?.address;
  if (!a || !b) return { arrivedAt: null, path: [] };
  return traceRoute(plan, from, hexitsBetween(a, b, plan.hasMainnet));
}
