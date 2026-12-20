/**
 * Builds the first version of the network: a short, planar tree of
 * axis-aligned track connecting every station through its spur.
 *
 * Method (a standard rectilinear Steiner tree heuristic):
 *   1. Give each station a straight spur, pointing towards its neighbours.
 *   2. Join the spur ends with a minimum spanning tree.
 *   3. Draw each tree edge as an L, choosing the bend that shares the most
 *      track with the others, then reconsider every choice once more.
 *   4. Merge everything into a planar graph and keep only the shortest
 *      spanning tree of it, minus dead ends.
 */
import { JUNCTION_HALF, SPUR_LENGTH, STATION_HALF, TRACK_HALF } from './components';
import {
  CLOCKWISE,
  DIRECTION_VECTORS,
  boxGap,
  manhattan,
  segmentBox,
  segmentContact,
  squareAround,
  step,
  type Direction,
  type Point,
} from './geometry';
import { PlanGraph } from './graph';
import { connectionPaths, pathLength } from './reconnect';
import { routeAround } from './router';

/** Penalty per station a route would pass through: effectively forbidden. */
const STATION_HIT = 1_000_000;

export function buildInitialTree(stations: readonly Point[]): PlanGraph {
  const g = new PlanGraph();
  if (stations.length === 0) return g;

  const spurs = chooseSpurs(stations);
  const anchors = stations.map((s, i) => step(s, spurs[i]!, SPUR_LENGTH));

  stations.forEach((s, i) => {
    const node = g.nodeAt(s);
    node.station = i;
    node.spur = spurs[i]!;
  });
  if (stations.length === 1) return g;

  stations.forEach((s, i) => g.insertSegment(s, anchors[i]!));

  for (const route of routeTree(anchors, stations)) g.insertPolyline(route);

  keepShortestTree(g);
  connectLeftovers(g);
  g.simplify();
  return g;
}

/**
 * Direction for each station's spur: towards its spanning-tree neighbours
 * (within its group, if groups are given), avoiding other stations.
 */
export function chooseSpurs(stations: readonly Point[], groups?: readonly (readonly number[])[]): Direction[] {
  const neighbours: number[][] = stations.map(() => []);
  for (const group of groups ?? [stations.map((_, i) => i)]) {
    const local = spanningTree(group.map((i) => stations[i]!));
    local.forEach((list, a) => neighbours[group[a]!]!.push(...list.map((b) => group[b]!)));
  }
  return stations.map((s, i) => {
    let vx = 0;
    let vz = 0;
    for (const j of neighbours[i]!) {
      const o = stations[j]!;
      const d = manhattan(s, o) || 1;
      vx += (o.x - s.x) / d;
      vz += (o.z - s.z) / d;
    }
    const ranked = [...CLOCKWISE].sort((a, b) => dot(b, vx, vz) - dot(a, vx, vz));
    const fits = (d: Direction) => {
      const end = step(s, d, SPUR_LENGTH);
      const spurBox = segmentBox(step(s, d, STATION_HALF + 1), end, TRACK_HALF);
      const endBox = squareAround(end, JUNCTION_HALF);
      return stations.every(
        (o, j) => j === i || (boxGap(spurBox, squareAround(o, STATION_HALF)) >= 1 && boxGap(endBox, squareAround(o, STATION_HALF)) >= 1),
      );
    };
    return ranked.find(fits) ?? ranked[0]!;
  });
}

function dot(d: Direction, vx: number, vz: number): number {
  const v = DIRECTION_VECTORS[d];
  return v.x * vx + v.z * vz;
}

/** Prim's minimum spanning tree (Manhattan distance); returns neighbour lists. */
function spanningTree(points: readonly Point[]): number[][] {
  return primEdges(points).reduce<number[][]>(
    (adj, [a, b]) => {
      adj[a]!.push(b);
      adj[b]!.push(a);
      return adj;
    },
    points.map(() => []),
  );
}

/** Prim's minimum spanning tree as edges [parent, child], in the order added. */
function primEdges(points: readonly Point[]): [number, number][] {
  const n = points.length;
  const inTree = new Array<boolean>(n).fill(false);
  const best = new Array<number>(n).fill(Infinity);
  const parent = new Array<number>(n).fill(-1);
  const edges: [number, number][] = [];
  best[0] = 0;
  for (let k = 0; k < n; k++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!inTree[i] && (u === -1 || best[i]! < best[u]!)) u = i;
    inTree[u] = true;
    if (parent[u]! >= 0) edges.push([parent[u]!, u]);
    for (let v = 0; v < n; v++) {
      if (inTree[v]) continue;
      const d = manhattan(points[u]!, points[v]!);
      if (d < best[v]!) {
        best[v] = d;
        parent[v] = u;
      }
    }
  }
  return edges;
}

type Segment = readonly [Point, Point];

/** L-shaped routes for the spanning tree over the spur ends, sharing track where possible. */
function routeTree(anchors: readonly Point[], stations: readonly Point[]): Point[][] {
  const edges = primEdges(anchors);
  const routes: Point[][] = edges.map(() => []);

  const options = (a: Point, b: Point): Point[][] =>
    a.x === b.x || a.z === b.z
      ? [[a, b]]
      : [
          [a, { x: b.x, z: a.z }, b],
          [a, { x: a.x, z: b.z }, b],
        ];

  const choose = (index: number) => {
    const [i, j] = edges[index]!;
    const others: Segment[] = routes.flatMap((r, k) => (k === index ? [] : segmentsOf(r)));
    let best: Point[] = [];
    let bestScore = Infinity;
    for (const path of options(anchors[i]!, anchors[j]!)) {
      const score = pathLength(path) - sharedLength(path, others) + STATION_HIT * stationHits(path, stations);
      if (score < bestScore) {
        bestScore = score;
        best = path;
      }
    }
    routes[index] = best;
  };

  for (let k = 0; k < edges.length; k++) choose(k);
  for (let pass = 0; pass < 2; pass++) for (let k = 0; k < edges.length; k++) choose(k);
  return routes;
}

function segmentsOf(path: readonly Point[]): Segment[] {
  const out: Segment[] = [];
  for (let i = 1; i < path.length; i++) out.push([path[i - 1]!, path[i]!]);
  return out;
}

/** Track length a path would share with existing segments. */
function sharedLength(path: readonly Point[], others: readonly Segment[]): number {
  let shared = 0;
  for (const [p, q] of segmentsOf(path)) {
    for (const [u, v] of others) {
      const c = segmentContact(p, q, u, v);
      if (c.kind === 'overlap') shared += manhattan(c.from, c.to);
    }
  }
  return shared;
}

function stationHits(path: readonly Point[], stations: readonly Point[]): number {
  let hits = 0;
  for (const [p, q] of segmentsOf(path)) {
    const box = segmentBox(p, q, TRACK_HALF);
    for (const s of stations) if (boxGap(box, squareAround(s, STATION_HALF)) < 1) hits++;
  }
  return hits;
}

/**
 * Reduces the merged routes to their shortest spanning tree: spurs are kept,
 * other track touching a station is dropped, then dead ends are pruned.
 */
function keepShortestTree(g: PlanGraph): void {
  const forced: [number, number][] = [];
  for (const n of [...g.nodes()]) {
    if (n.station === null) continue;
    for (const other of g.neighbors(n.id)) {
      if (g.direction(n.id, other) === n.spur) forced.push([n.id, other]);
      else g.removeEdge(n.id, other);
    }
  }

  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let r = x;
    while (parent.get(r) !== undefined && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  for (const n of g.nodes()) parent.set(n.id, n.id);

  const all = g.edges();
  const isForced = (a: number, b: number) => forced.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const ordered = [
    ...all.filter(([a, b]) => isForced(a, b)),
    ...all
      .filter(([a, b]) => !isForced(a, b))
      .sort((e, f) => g.edgeLength(e[0], e[1]) - g.edgeLength(f[0], f[1]) || e[0] - f[0] || e[1] - f[1]),
  ];
  const keep = new Set<string>();
  for (const [a, b] of ordered) {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) continue;
    parent.set(ra, rb);
    keep.add(`${a}:${b}`);
  }
  for (const [a, b] of all) if (!keep.has(`${a}:${b}`)) g.removeEdge(a, b);
  g.prune();
}

/** Joins any parts of the network left unconnected, shortest legal link first. */
function connectLeftovers(g: PlanGraph): void {
  for (let guard = 0; guard < g.nodeCount; guard++) {
    const groups = g.components().filter((c) => c.some((id) => g.node(id).station !== null));
    if (groups.length <= 1) return;
    groups.sort((a, b) => a.length - b.length);
    const small = new Set(groups[0]);
    const rest = new Set(groups.slice(1).flat());
    const path =
      connectionPaths(g, small, rest, { region: 0, nodesPerSide: Infinity, maxResults: 1, withZ: true })[0] ??
      routeAround(g, small, rest, { regionA: 0, regionB: 0 });
    if (path) {
      g.insertPolyline(path);
      continue;
    }
    // No legal link exists: join the closest nodes anyway; validation will report it.
    let best: [Point, Point] | null = null;
    for (const a of small) {
      for (const b of rest) {
        const pa = g.node(a);
        const pb = g.node(b);
        if (pa.station !== null || pb.station !== null) continue;
        if (!best || manhattan(pa, pb) < manhattan(best[0], best[1])) best = [pa, pb];
      }
    }
    if (!best) return;
    g.insertPolyline([best[0], { x: best[1].x, z: best[0].z }, best[1]]);
    keepShortestTree(g);
  }
}
