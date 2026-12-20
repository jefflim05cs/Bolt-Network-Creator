/**
 * planNetwork: from station coordinates to a complete abstract Wave Bolt
 * network – where every module and piece of track goes, which subnet each
 * station is in, and every routing value.
 *
 * Steps:
 *   1. Check the input (count, duplicates, spacing).
 *   2. Build a short planar tree of track (build.ts), then repair size-rule
 *      violations and shorten it (repair.ts).
 *   3. Over 15 stations, two strategies are tried and the better kept:
 *      splitting that tree into subnets (subnets.ts), and building rectangular
 *      groups of stations separately then joining them (grouped.ts). Both end
 *      with subnets joined by a mainnet through Subnet Transitions, and are
 *      repaired again keeping every subnet and the mainnet separate.
 *   4. Compute addresses and lectern values (routing.ts).
 */
import { componentKind, validate, type IssueKind } from './analysis';
import { MAX_PER_GROUP, MIN_STATION_SPACING, type ComponentKind } from './components';
import { chebyshev, pointKey, type Direction, type Point } from './geometry';
import { buildInitialTree } from './build';
import { buildGroupedNetwork } from './grouped';
import { currentTransitions, splitIntoSubnets } from './subnets';
import { improve } from './repair';
import { computeRouting, type Address } from './routing';
import type { GraphNode, PlanGraph } from './graph';

export const MAX_NETWORK_STATIONS = MAX_PER_GROUP * MAX_PER_GROUP;

export interface PlanOptions {
  /** Upper bound on time spent improving the layout. Default 8000 ms. */
  readonly timeBudgetMs?: number;
}

export type NodeKind = ComponentKind | 'track';

export interface PlanNode {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  /** Module at this node; 'track' is a plain point on straight track. */
  readonly kind: NodeKind;
  /** Input index of the station here. */
  readonly station: number | null;
  /** Subnet part (1…) or 0 for the mainnet / whole network. Transitions are 0. */
  readonly region: number;
}

export interface PlannedStation {
  /** Index in the input list. */
  readonly index: number;
  readonly position: Point;
  /** Graph node of the station. */
  readonly node: number;
  /** Side the station's track leaves from. */
  readonly spur: Direction;
  /** Null when routing could not be computed (see issues). */
  readonly address: Address | null;
}

export interface PlannedSubnet {
  readonly number: number;
  /** Input indices, in station-number order. */
  readonly stations: readonly number[];
  /** Node of its Subnet Transition; null when the network has no mainnet. */
  readonly transition: number | null;
}

export interface PlannedJunction {
  readonly node: number;
  readonly kind: 'junction3' | 'junction4';
  /** Lectern value (1–15) for each arm. */
  readonly lecterns: Readonly<Partial<Record<Direction, number>>>;
}

export type PlanIssueKind =
  | IssueKind
  | 'too-many-stations'
  | 'duplicate-station'
  | 'stations-too-close'
  /** The network could not be split into 15 subnets or fewer. */
  | 'subnet-split-failed'
  /** Some routing values are missing or out of range (a bug; the plan must not be built). */
  | 'routing-failed';

export interface PlanIssue {
  readonly kind: PlanIssueKind;
  /** Stations involved (input indices), if any. */
  readonly stations: readonly number[];
  /** Places involved. */
  readonly at: readonly Point[];
}

export interface NetworkPlan {
  readonly stations: readonly PlannedStation[];
  readonly subnets: readonly PlannedSubnet[];
  readonly hasMainnet: boolean;
  readonly nodes: readonly PlanNode[];
  /** Straight track pieces between two node ids. */
  readonly edges: readonly (readonly [number, number])[];
  readonly junctions: readonly PlannedJunction[];
  readonly totalTrackLength: number;
  readonly counts: Readonly<Record<'junction3' | 'junction4' | 'corner' | 'transition', number>>;
  /** Empty when the plan is complete and every size rule is met. */
  readonly issues: readonly PlanIssue[];
}

export function planNetwork(stations: readonly Point[], options: PlanOptions = {}): NetworkPlan {
  const inputIssues = checkInput(stations);
  if (inputIssues.length) return emptyPlan(stations, inputIssues);

  const budget = options.timeBudgetMs ?? 8000;
  if (stations.length <= MAX_PER_GROUP) {
    const g = buildInitialTree(stations);
    improve(g, { timeBudgetMs: budget, shorten: true });
    return toPlan(stations, g, [], [], true);
  }

  // Two strategies; keep the better result. Each stops early once it cannot
  // improve further, and the second gets whatever time is left.
  const deadline = Date.now() + budget;
  const remaining = () => Math.max(0, deadline - Date.now());
  const candidates: NetworkPlan[] = [];
  const grouped = buildGroupedNetwork(stations);
  if (grouped) {
    improve(grouped.graph, { timeBudgetMs: budget / 2, shorten: true });
    candidates.push(toPlan(stations, grouped.graph, currentTransitions(grouped.graph) ?? [], [], true));
  }
  const split = buildInitialTree(stations);
  improve(split, { timeBudgetMs: remaining() / 2, shorten: true });
  const splitTransitions = splitIntoSubnets(split, Date.now() + remaining() / 3);
  if (splitTransitions) {
    improve(split, { timeBudgetMs: remaining(), shorten: true });
    candidates.push(toPlan(stations, split, currentTransitions(split) ?? [], [], true));
  }
  if (!candidates.length) return toPlan(stations, split, [], [{ kind: 'subnet-split-failed', stations: [], at: [] }], false);
  return candidates.reduce((best, p) => (betterPlan(p, best) ? p : best));
}

/** Issues that make a plan unusable, rather than only too tight to build as drawn. */
const FATAL: ReadonlySet<PlanIssueKind> = new Set(['routing-failed', 'disconnected', 'dead-end', 'station-degree']);

/** Fewer unusable parts first, then fewer issues, then less track. */
function betterPlan(a: NetworkPlan, b: NetworkPlan): boolean {
  const fatal = (p: NetworkPlan) => p.issues.filter((i) => FATAL.has(i.kind)).length;
  if (fatal(a) !== fatal(b)) return fatal(a) < fatal(b);
  if (a.issues.length !== b.issues.length) return a.issues.length < b.issues.length;
  return a.totalTrackLength < b.totalTrackLength;
}

function checkInput(stations: readonly Point[]): PlanIssue[] {
  const issues: PlanIssue[] = [];
  if (stations.length > MAX_NETWORK_STATIONS) issues.push({ kind: 'too-many-stations', stations: [], at: [] });
  const seen = new Map<string, number>();
  stations.forEach((s, i) => {
    const k = pointKey(s);
    const j = seen.get(k);
    if (j !== undefined) issues.push({ kind: 'duplicate-station', stations: [j, i], at: [s] });
    else seen.set(k, i);
  });
  for (let i = 0; i < stations.length; i++) {
    for (let j = i + 1; j < stations.length; j++) {
      const a = stations[i]!;
      const b = stations[j]!;
      const d = chebyshev(a, b);
      if (d > 0 && d < MIN_STATION_SPACING) issues.push({ kind: 'stations-too-close', stations: [i, j], at: [a, b] });
    }
  }
  return issues;
}

function emptyPlan(stations: readonly Point[], issues: PlanIssue[]): NetworkPlan {
  return {
    stations: stations.map((p, index) => ({ index, position: { x: p.x, z: p.z }, node: -1, spur: 'north', address: null })),
    subnets: [],
    hasMainnet: false,
    nodes: [],
    edges: [],
    junctions: [],
    totalTrackLength: 0,
    counts: { junction3: 0, junction4: 0, corner: 0, transition: 0 },
    issues,
  };
}

function toPlan(
  input: readonly Point[],
  g: PlanGraph,
  transitions: readonly number[],
  extra: readonly PlanIssue[],
  withRouting: boolean,
): NetworkPlan {
  const routing = withRouting ? computeRouting(g, transitions) : null;
  const nodes: PlanNode[] = [];
  const counts = { junction3: 0, junction4: 0, corner: 0, transition: 0 };
  const stationNode = new Map<number, GraphNode>();

  for (const n of [...g.nodes()].sort((a, b) => a.id - b.id)) {
    const kind = componentKind(g, n.id) ?? 'track';
    if (kind !== 'track' && kind !== 'station') counts[kind]++;
    if (n.station !== null) stationNode.set(n.station, n);
    nodes.push({ id: n.id, x: n.x, z: n.z, kind, station: n.station, region: n.transition ? 0 : n.region });
  }

  const stations: PlannedStation[] = input.map((p, index) => {
    const n = stationNode.get(index);
    return {
      index,
      position: { x: p.x, z: p.z },
      node: n?.id ?? -1,
      spur: n?.spur ?? 'north',
      address: routing?.addresses.get(index) ?? null,
    };
  });

  const subnets: PlannedSubnet[] = [];
  if (routing) {
    const groups = new Map<number, PlannedStation[]>();
    for (const s of stations) {
      if (!s.address) continue;
      const list = groups.get(s.address.subnet) ?? [];
      list.push(s);
      groups.set(s.address.subnet, list);
    }
    for (const [number, list] of [...groups].sort((a, b) => a[0] - b[0])) {
      const region = g.node(list[0]!.node).region;
      subnets.push({
        number,
        stations: list.sort((a, b) => a.address!.station - b.address!.station).map((s) => s.index),
        transition: transitions.length ? transitions[region - 1]! : null,
      });
    }
  }

  const junctions: PlannedJunction[] = [];
  for (const [node, arms] of routing?.lecterns ?? []) {
    junctions.push({
      node,
      kind: g.degree(node) >= 4 ? 'junction4' : 'junction3',
      lecterns: Object.fromEntries(arms),
    });
  }
  junctions.sort((a, b) => a.node - b.node);

  const layoutIssues: PlanIssue[] = validate(g).map((issue) => ({
    kind: issue.kind,
    stations: issue.nodes.map((id) => g.node(id).station).filter((s): s is number => s !== null),
    at: [...issue.nodes, ...issue.runs.flat()].map((id) => ({ x: g.node(id).x, z: g.node(id).z })),
  }));

  const routingIssues: PlanIssue[] = [];
  if (withRouting && !routingIsComplete(stations, subnets, junctions, transitions.length > 0)) {
    routingIssues.push({ kind: 'routing-failed', stations: [], at: [] });
  }

  return {
    stations,
    subnets,
    hasMainnet: transitions.length > 0,
    nodes,
    edges: g.edges(),
    junctions,
    totalTrackLength: g.totalLength(),
    counts,
    issues: [...extra, ...routingIssues, ...layoutIssues],
  };
}

/** Every station addressed uniquely, group sizes within limits, every lectern 1–15. */
function routingIsComplete(
  stations: readonly PlannedStation[],
  subnets: readonly PlannedSubnet[],
  junctions: readonly PlannedJunction[],
  hasMainnet: boolean,
): boolean {
  const seen = new Set<string>();
  for (const s of stations) {
    if (!s.address) return false;
    const key = `${s.address.subnet}:${s.address.station}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  if (subnets.length > MAX_PER_GROUP || subnets.some((s) => s.stations.length > MAX_PER_GROUP)) return false;
  if (hasMainnet && subnets.some((s) => s.transition === null)) return false;
  return junctions.every((j) => Object.values(j.lecterns).every((v) => v !== undefined && v >= 1 && v <= 15));
}
