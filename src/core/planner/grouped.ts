/**
 * Second strategy for networks of more than 15 stations, balanced by
 * construction (needed near the 225-station limit, where every subnet must be
 * nearly full):
 *
 *   1. Split the stations recursively along the longer side of their bounding
 *      box into rectangular groups of at most 15. Groups do not overlap, so
 *      their trees rarely get in each other's way.
 *   2. Build each group's tree on its own with the single-tree builder, then
 *      copy it in. If it would touch another group's track, grow it in place
 *      instead, one shortest legal link at a time.
 *   3. Join the groups with mainnet track, nearest first, and put a Subnet
 *      Transition on each group's link.
 */
import { MAX_PER_GROUP, SPUR_LENGTH } from './components';
import { manhattan, segmentContact, step, type Point } from './geometry';
import { buildInitialTree } from './build';
import { PlanGraph } from './graph';
import { connectionPaths } from './reconnect';
import { routeAround } from './router';
import { improve } from './repair';
import { placeTransitions } from './subnets';

export function buildGroupedNetwork(stations: readonly Point[]): { graph: PlanGraph; transitions: number[] } | null {
  const groups = bisect(stations.map((_, i) => i), stations, Math.ceil(stations.length / MAX_PER_GROUP));
  const g = new PlanGraph();
  groups.forEach((group, gi) => addGroup(g, group, gi + 1, stations));
  if (!linkGroups(g, groups, stations)) return null;
  g.simplify();
  const transitions = placeTransitions(g);
  return transitions ? { graph: g, transitions } : null;
}

/** Splits `ids` into k groups of near-equal size (each ≤ 15) by repeated median cuts. */
function bisect(ids: readonly number[], stations: readonly Point[], k: number): number[][] {
  if (k <= 1) return [[...ids].sort((a, b) => a - b)];
  const xs = ids.map((i) => stations[i]!.x);
  const zs = ids.map((i) => stations[i]!.z);
  const alongX = Math.max(...xs) - Math.min(...xs) >= Math.max(...zs) - Math.min(...zs);
  const sorted = [...ids].sort((a, b) => {
    const pa = stations[a]!;
    const pb = stations[b]!;
    return alongX ? pa.x - pb.x || pa.z - pb.z : pa.z - pb.z || pa.x - pb.x;
  });
  const k1 = Math.floor(k / 2);
  const k2 = k - k1;
  let n1 = Math.round((ids.length * k1) / k);
  n1 = Math.max(ids.length - k2 * MAX_PER_GROUP, Math.min(k1 * MAX_PER_GROUP, n1));
  return [...bisect(sorted.slice(0, n1), stations, k1), ...bisect(sorted.slice(n1), stations, k2)];
}

/** Builds one group's tree and adds it to g as region `region`. */
function addGroup(g: PlanGraph, group: readonly number[], region: number, stations: readonly Point[]): void {
  const local = buildInitialTree(group.map((i) => stations[i]!));
  improve(local, { timeBudgetMs: 400, shorten: true });
  const localEdges = local.edges().map(([a, b]) => [local.node(a), local.node(b)] as const);
  const existing = g.edges().map(([a, b]) => [g.node(a), g.node(b)] as const);
  const clash = localEdges.some(([a, b]) => existing.some(([c, d]) => segmentContact(a, b, c, d).kind !== 'none'));

  if (!clash) {
    for (const [a, b] of localEdges) g.insertSegment(a, b, region);
    for (const n of local.nodes()) {
      if (n.station === null) continue;
      const node = g.nodeAt(n, region);
      node.station = group[n.station]!;
      node.spur = n.spur;
    }
    return;
  }

  // Grow in place: spurs first, then join the nearest station each time.
  const spurs = new Map<number, Point>();
  for (const n of local.nodes()) {
    if (n.station === null) continue;
    const i = group[n.station]!;
    const node = g.nodeAt(n, region);
    node.station = i;
    node.spur = n.spur;
    spurs.set(i, step(n, n.spur!, SPUR_LENGTH));
    g.insertSegment(n, spurs.get(i)!, region);
  }
  const joined = [group[0]!];
  const waiting = group.slice(1);
  while (waiting.length) {
    let pick = 0;
    let pickDist = Infinity;
    waiting.forEach((w, k) => {
      const d = Math.min(...joined.map((j) => manhattan(spurs.get(w)!, spurs.get(j)!)));
      if (d < pickDist) {
        pickDist = d;
        pick = k;
      }
    });
    const station = waiting.splice(pick, 1)[0]!;
    const own = componentOf(g, g.findAt(stations[station]!)!.id);
    const tree = componentOf(g, g.findAt(stations[joined[0]!]!)!.id);
    if (!tree.has(g.findAt(stations[station]!)!.id)) {
      const path =
        connectionPaths(g, own, tree, { region, focus: spurs.get(station)!, maxResults: 1, withZ: true })[0] ??
        routeAround(g, own, tree, { regionA: region, regionB: region });
      if (path) g.insertPolyline(path, region);
    }
    joined.push(station);
  }
}

function componentOf(g: PlanGraph, id: number): Set<number> {
  return new Set(g.components().find((c) => c.includes(id)) ?? [id]);
}

/** Joins every group to the mainnet (region 0), nearest first. */
function linkGroups(g: PlanGraph, groups: readonly number[][], stations: readonly Point[]): boolean {
  const centres = groups.map((group) => mean(group.map((i) => stations[i]!)));
  const centre = mean(centres);
  const seed = centres.reduce((best, c, i) => (manhattan(c, centre) < manhattan(centres[best]!, centre) ? i : best), 0);
  const nodeOf = (gi: number) => g.findAt(stations[groups[gi]![0]!]!)!.id;
  const connected = new Set([seed]);
  let hasMainnet = false;

  while (connected.size < groups.length) {
    // Nearest group first; one that cannot reach the mainnet yet waits for a later turn.
    const order = centres
      .map((c, i) => ({ i, d: Math.min(...[...connected].map((j) => manhattan(c, centres[j]!))) }))
      .filter(({ i }) => !connected.has(i))
      .sort((a, b) => a.d - b.d);
    let linked = false;
    for (const { i: pick } of order) {
      const own = componentOf(g, nodeOf(pick));
      const rest = componentOf(g, nodeOf(seed));
      const target = hasMainnet ? 0 : seed + 1;
      const path =
        connectionPaths(g, own, rest, { region: pick + 1, regionB: target, focus: centres[pick]!, nodesPerSide: 80, maxResults: 1, withZ: true })[0] ??
        routeAround(g, own, rest, { regionA: pick + 1, regionB: target });
      if (!path) continue;

      // Make sure the link has at least one mainnet node between the two ends.
      const points = path.length === 2 ? [path[0]!, midpoint(path[0]!, path[1]!), path[1]!] : path;
      g.insertPolyline(points, 0);
      g.findAt(points[0]!)!.region = pick + 1;
      if (!hasMainnet) g.findAt(points[points.length - 1]!)!.region = seed + 1;
      hasMainnet = true;
      connected.add(pick);
      linked = true;
      break;
    }
    if (!linked) return false;
  }
  return true;
}

function midpoint(a: Point, b: Point): Point {
  return { x: Math.round((a.x + b.x) / 2), z: Math.round((a.z + b.z) / 2) };
}

function mean(points: readonly Point[]): Point {
  return {
    x: Math.round(points.reduce((s, p) => s + p.x, 0) / points.length),
    z: Math.round(points.reduce((s, p) => s + p.z, 0) / points.length),
  };
}
