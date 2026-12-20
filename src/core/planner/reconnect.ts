/**
 * Finding the shortest legal piece of track that joins two parts of the
 * network: straight or L-shaped, attaching at a node with a free side or
 * part-way along an existing piece of track.
 */
import { componentKind } from './analysis';
import { CORNER_HALF, JUNCTION_HALF, STATION_HALF, TRACK_HALF, halfSize } from './components';
import {
  CLOCKWISE,
  boxGap,
  directionOf,
  manhattan,
  opposite,
  pointKey,
  samePoint,
  segmentBox,
  segmentContact,
  squareAround,
  type Direction,
  type Point,
} from './geometry';
import type { PlanGraph, Region } from './graph';

interface Attach {
  readonly point: Point;
  readonly free: readonly Direction[];
}

export interface ConnectOptions {
  /** Only attach to track in this region. */
  readonly region: Region;
  /** Region for side B, if different from side A's. */
  readonly regionB?: Region;
  /** Prefer attachment points near here (e.g. where track was removed). */
  readonly focus?: Point;
  /** How many attachable nodes per side to consider (nearest to focus first). */
  readonly nodesPerSide?: number;
  /** How many valid paths to return. */
  readonly maxResults?: number;
  /** Ignore paths longer than this. */
  readonly maxLength?: number;
  /** Also try three-legged (Z-shaped) paths and small detours. */
  readonly withZ?: boolean;
}

const NEAREST = 4;

/** Valid connecting paths between two disjoint node sets, shortest first. */
export function connectionPaths(
  g: PlanGraph,
  sideA: ReadonlySet<number>,
  sideB: ReadonlySet<number>,
  options: ConnectOptions,
): Point[][] {
  const perSide = options.nodesPerSide ?? 40;
  const maxResults = options.maxResults ?? 4;

  const nodesA = attachNodes(g, sideA, options.region, options.focus, perSide);
  const regionB = options.regionB ?? options.region;
  const nodesB = attachNodes(g, sideB, regionB, options.focus, perSide);
  const edgesA = sideEdges(g, sideA, options.region);
  const edgesB = sideEdges(g, sideB, regionB);

  const maxLength = options.maxLength ?? Infinity;
  const candidates: Point[][] = [];
  const addPair = (s: Attach, t: Attach) => {
    if (manhattan(s.point, t.point) > maxLength) return;
    for (const path of shapes(s, t, options.withZ ?? false)) if (pathLength(path) <= maxLength) candidates.push(path);
  };

  for (const b of nodesB) {
    for (const a of nearest(nodesA, b.point, NEAREST)) addPair(a, b);
    for (const a of nearest(projections(g, edgesA, b.point), b.point, NEAREST)) addPair(a, b);
  }
  for (const a of nodesA) {
    for (const b of nearest(projections(g, edgesB, a.point), a.point, NEAREST)) addPair(a, b);
  }

  // Paths that leave room for the modules at their bends come first, then shorter ones.
  candidates.sort(
    (p, q) =>
      Number(cramped(p)) - Number(cramped(q)) || pathLength(p) - pathLength(q) || pathKey(p).localeCompare(pathKey(q)),
  );

  const edges = g.edges().map(([u, v]) => [g.node(u), g.node(v)] as const);
  const stations = [...g.nodes()].filter((n) => n.station !== null);
  const reserved = spurEnds(g);
  const out: Point[][] = [];
  const seen = new Set<string>();
  for (const path of candidates) {
    const key = pathKey(path);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!isClear(path, edges, stations, reserved)) continue;
    if (!junctionClearOfStations(path[0]!, stations) || !junctionClearOfStations(path[path.length - 1]!, stations)) continue;
    out.push(path);
    if (out.length >= maxResults) break;
  }
  return out;
}

function attachNodes(
  g: PlanGraph,
  side: ReadonlySet<number>,
  region: Region,
  focus: Point | undefined,
  limit: number,
): Attach[] {
  const out: Attach[] = [];
  for (const id of side) {
    const n = g.node(id);
    if (n.station !== null) continue;
    const d = g.degree(id);
    if (n.transition ? d !== 1 : n.region !== region || d > 3) continue;
    const used = new Set(g.neighbors(id).map((x) => g.direction(id, x)));
    // A transition sits on straight track, so it may only be continued straight on.
    const free = n.transition ? [...used].map(opposite) : CLOCKWISE.filter((dir) => !used.has(dir));
    if (free.length) out.push({ point: { x: n.x, z: n.z }, free });
  }
  if (focus) out.sort((a, b) => manhattan(a.point, focus) - manhattan(b.point, focus));
  return out.slice(0, limit);
}

type GraphPoint = Point & { readonly id: number };

function sideEdges(g: PlanGraph, side: ReadonlySet<number>, region: Region): [GraphPoint, GraphPoint][] {
  const out: [GraphPoint, GraphPoint][] = [];
  for (const [u, v] of g.edges()) {
    if (!side.has(u) || !side.has(v)) continue;
    const nu = g.node(u);
    const nv = g.node(v);
    const edgeRegion = nu.transition ? nv.region : nu.region;
    if (edgeRegion !== region) continue;
    out.push([nu, nv]);
  }
  return out;
}

/**
 * Points part-way along edges where a perpendicular line from p meets them,
 * leaving room between the new junction and the modules at the edge's ends.
 */
function projections(g: PlanGraph, edges: readonly [GraphPoint, GraphPoint][], p: Point): Attach[] {
  const out: Attach[] = [];
  for (const [u, v] of edges) {
    const vertical = u.x === v.x;
    const at = vertical ? { x: u.x, z: p.z } : { x: p.x, z: u.z };
    const t = vertical ? p.z : p.x;
    const lo = vertical ? Math.min(u.z, v.z) : Math.min(u.x, v.x);
    const hi = vertical ? Math.max(u.z, v.z) : Math.max(u.x, v.x);
    const [low, high] = (vertical ? u.z < v.z : u.x < v.x) ? [u, v] : [v, u];
    if (t - lo < endRoom(g, low.id) || hi - t < endRoom(g, high.id)) continue;
    out.push({ point: at, free: vertical ? ['east', 'west'] : ['north', 'south'] });
  }
  return out;
}

/** Distance a new junction must keep from the given node, by the module there. */
function endRoom(g: PlanGraph, id: number): number {
  const kind = componentKind(g, id);
  return kind ? JUNCTION_HALF + halfSize(kind) + 1 : 1;
}

/** Whether a junction placed at p keeps clear of every station. */
export function junctionClearOfStations(p: Point, stations: readonly Point[]): boolean {
  const box = squareAround(p, JUNCTION_HALF);
  return stations.every((s) => boxGap(box, squareAround(s, STATION_HALF)) >= 1);
}

function nearest(list: readonly Attach[], p: Point, k: number): Attach[] {
  return [...list].sort((a, b) => manhattan(a.point, p) - manhattan(b.point, p)).slice(0, k);
}

/** Positions tried for the middle leg of a Z-shaped path, between the ends and a little beyond them. */
const Z_STEPS = 8;
const DETOUR = 48;

/** Straight, L- and Z-shaped paths from s to t that leave both ends through free sides. */
function shapes(s: Attach, t: Attach, withZ: boolean): Point[][] {
  if (samePoint(s.point, t.point)) return [];
  const out: Point[][] = [];
  const fits = (path: Point[]) => {
    for (let i = 1; i < path.length; i++) if (samePoint(path[i - 1]!, path[i]!)) return false;
    return (
      s.free.includes(directionOf(path[0]!, path[1]!)) &&
      t.free.includes(directionOf(path[path.length - 1]!, path[path.length - 2]!))
    );
  };
  const a = s.point;
  const b = t.point;
  if (a.x === b.x || a.z === b.z) {
    if (fits([a, b])) out.push([a, b]);
  } else {
    for (const corner of [
      { x: b.x, z: a.z },
      { x: a.x, z: b.z },
    ]) {
      const path = [a, corner, b];
      if (fits(path)) out.push(path);
    }
  }
  if (!withZ) return out;

  // Z shapes: horizontal–vertical–horizontal with the vertical leg at x = m, and the reverse.
  for (const m of legPositions(a.x, b.x)) {
    const path = [a, { x: m, z: a.z }, { x: m, z: b.z }, b];
    if (a.z !== b.z && m !== a.x && m !== b.x && fits(path)) out.push(path);
  }
  for (const m of legPositions(a.z, b.z)) {
    const path = [a, { x: a.x, z: m }, { x: b.x, z: m }, b];
    if (a.x !== b.x && m !== a.z && m !== b.z && fits(path)) out.push(path);
  }
  return out;
}

function legPositions(p: number, q: number): number[] {
  const lo = Math.min(p, q);
  const hi = Math.max(p, q);
  const out = [lo - DETOUR, hi + DETOUR, lo - 2 * DETOUR, hi + 2 * DETOUR];
  for (let i = 1; i < Z_STEPS; i++) out.push(Math.round(lo + ((hi - lo) * i) / Z_STEPS));
  return out;
}

/** Shortest leg from an attachment (a junction) to the first bend (a corner). */
export const MIN_END_LEG = JUNCTION_HALF + CORNER_HALF + 1;
/** Shortest leg between two bends. */
const MIN_MIDDLE_LEG = 2 * CORNER_HALF + 1;

/** Whether a path's legs are too short for the modules at its ends and bends. */
function cramped(path: readonly Point[]): boolean {
  const legs = path.length - 1;
  if (legs === 1) return false;
  for (let i = 1; i < path.length; i++) {
    const len = manhattan(path[i - 1]!, path[i]!);
    const min = i === 1 || i === legs ? MIN_END_LEG : MIN_MIDDLE_LEG;
    if (len < min) return true;
  }
  return false;
}

export function pathLength(path: readonly Point[]): number {
  let sum = 0;
  for (let i = 1; i < path.length; i++) sum += manhattan(path[i - 1]!, path[i]!);
  return sum;
}

function pathKey(path: readonly Point[]): string {
  return path.map(pointKey).join('|');
}

/** Whether a path only touches existing track at its ends and stays clear of stations. */
export function isPathClear(g: PlanGraph, path: readonly Point[]): boolean {
  const edges = g.edges().map(([u, v]) => [g.node(u), g.node(v)] as const);
  const stations = [...g.nodes()].filter((n) => n.station !== null);
  return isClear(path, edges, stations, spurEnds(g));
}

/**
 * Spur ends of stations not yet joined to anything. A junction will be needed
 * there, so a junction-sized square around each is kept free of other track
 * until the station is connected.
 */
export function spurEnds(g: PlanGraph): Point[] {
  const out: Point[] = [];
  for (const n of g.nodes()) {
    if (n.station === null) continue;
    for (const m of g.neighbors(n.id)) if (g.degree(m) === 1) out.push(g.node(m));
  }
  return out;
}

/**
 * A path is clear if it only touches existing track at its two ends, keeps a
 * track's width away from every station, and stays out of the squares
 * reserved around spur ends it does not attach to.
 */
function isClear(
  path: readonly Point[],
  edges: readonly (readonly [Point, Point])[],
  stations: readonly Point[],
  reserved: readonly Point[],
): boolean {
  const start = path[0]!;
  const end = path[path.length - 1]!;
  for (let i = 1; i < path.length; i++) {
    const p = path[i - 1]!;
    const q = path[i]!;
    for (const [u, v] of edges) {
      const c = segmentContact(p, q, u, v);
      if (c.kind === 'none') continue;
      if (c.kind === 'overlap') return false;
      const atStart = i === 1 && samePoint(c.at, start);
      const atEnd = i === path.length - 1 && samePoint(c.at, end);
      if (!atStart && !atEnd) return false;
    }
    const box = segmentBox(p, q, TRACK_HALF);
    for (const s of stations) if (boxGap(box, squareAround(s, STATION_HALF)) < 1) return false;
    for (const r of reserved) {
      if (samePoint(r, start) || samePoint(r, end)) continue;
      if (boxGap(box, squareAround(r, JUNCTION_HALF)) < 1) return false;
    }
  }
  return true;
}
