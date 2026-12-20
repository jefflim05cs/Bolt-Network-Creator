/**
 * Obstacle-avoiding router for when no simple (straight, L or Z) path exists.
 *
 * Searches a coarse grid for the cheapest rectilinear path between two parts
 * of the network, keeping a track's width away from all other track and
 * stations, with a penalty per bend. Paths start and end with a short
 * perpendicular leg from an existing piece of track (or a node with a free
 * side) onto the grid.
 */
import { JUNCTION_HALF, STATION_HALF, TRACK_HALF } from './components';
import { CLOCKWISE, DIRECTION_VECTORS, opposite, samePoint, segmentContact, type Direction, type Point } from './geometry';
import type { PlanGraph, Region } from './graph';
import { MIN_END_LEG, isPathClear, junctionClearOfStations, pathLength, spurEnds } from './reconnect';

/** Track centre lines must be at least this far apart (one bolt width). */
const TRACK_CLEARANCE = 2 * TRACK_HALF + 1;
/** Track centre line to station centre. */
const STATION_CLEARANCE = STATION_HALF + TRACK_HALF + 1;
const MARGIN = 256;
const MAX_CELLS = 600_000;
/** How far (in grid steps) beyond its minimum length an entry leg may travel to reach a free grid point. */
const ENTRY_STEPS = 8;

interface Entry {
  readonly cell: number;
  /** Points from the attachment point up to (not including) the grid point. */
  readonly leg: readonly Point[];
  /** Direction of travel when the leg reaches the grid (from the attachment). */
  readonly dir: Direction;
  readonly cost: number;
}

interface Grid {
  readonly ox: number;
  readonly oz: number;
  readonly pitch: number;
  readonly w: number;
  readonly h: number;
  /** 0 free, BLOCKED near track or a reserved spur end, STATION near a station. */
  readonly blocked: Uint8Array;
}

const BLOCKED = 1;
const STATION = 2;

export interface RouteOptions {
  readonly regionA: Region;
  readonly regionB: Region;
  /** Only search within this distance of this point (faster for local repairs). */
  readonly near?: { readonly point: Point; readonly radius: number };
}

/** Cheapest obstacle-avoiding path from side A to side B, or null. */
export function routeAround(
  g: PlanGraph,
  sideA: ReadonlySet<number>,
  sideB: ReadonlySet<number>,
  options: RouteOptions,
): Point[] | null {
  // Spur ends of the two sides may be used; all others are kept clear.
  const ownEnds = new Set([...sideA, ...sideB]);
  const grid = buildGrid(g, spurEnds(g).filter((p) => !ownEnds.has(g.findAt(p)!.id)), options.near);
  if (!grid) return null;

  const index = new EdgeIndex(g);
  const stations = [...g.nodes()].filter((n) => n.station !== null);
  const usable = (e: Entry) => legIsClear(grid, index, e) && junctionClearOfStations(e.leg[0]!, stations);
  const sources = entries(g, grid, sideA, options.regionA).filter(usable);
  const targets = new Map<number, Entry[]>();
  for (const e of entries(g, grid, sideB, options.regionB)) {
    if (!usable(e)) continue;
    const list = targets.get(e.cell);
    if (list) list.push(e);
    else targets.set(e.cell, [e]);
  }
  if (!sources.length || !targets.size) return null;

  const found = search(grid, sources, targets);
  if (!found) return null;
  const path = simplify(found);
  return pathLength(path) > 0 && isPathClear(g, path) ? path : null;
}

function buildGrid(g: PlanGraph, reserved: readonly Point[], near?: RouteOptions['near']): Grid | null {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const n of g.nodes()) {
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x);
    minZ = Math.min(minZ, n.z);
    maxZ = Math.max(maxZ, n.z);
  }
  if (!Number.isFinite(minX)) return null;
  if (near) {
    minX = Math.max(minX, near.point.x - near.radius);
    maxX = Math.min(maxX, near.point.x + near.radius);
    minZ = Math.max(minZ, near.point.z - near.radius);
    maxZ = Math.min(maxZ, near.point.z + near.radius);
    if (minX > maxX || minZ > maxZ) return null;
  }
  const spanX = maxX - minX + 2 * MARGIN;
  const spanZ = maxZ - minZ + 2 * MARGIN;
  const pitch = Math.max(8, Math.ceil(Math.sqrt((spanX * spanZ) / MAX_CELLS)));
  const ox = Math.floor((minX - MARGIN) / pitch) * pitch;
  const oz = Math.floor((minZ - MARGIN) / pitch) * pitch;
  const w = Math.ceil(spanX / pitch) + 2;
  const h = Math.ceil(spanZ / pitch) + 2;
  const blocked = new Uint8Array(w * h);

  const mark = (x1: number, x2: number, z1: number, z2: number, value = BLOCKED) => {
    // Block grid points strictly within the box.
    const i1 = Math.max(0, Math.ceil((x1 - ox) / pitch));
    const i2 = Math.min(w - 1, Math.floor((x2 - ox) / pitch));
    const j1 = Math.max(0, Math.ceil((z1 - oz) / pitch));
    const j2 = Math.min(h - 1, Math.floor((z2 - oz) / pitch));
    for (let j = j1; j <= j2; j++) for (let i = i1; i <= i2; i++) blocked[j * w + i] = Math.max(blocked[j * w + i]!, value);
  };
  const c = TRACK_CLEARANCE - 1;
  for (const [a, b] of g.edges()) {
    const na = g.node(a);
    const nb = g.node(b);
    mark(Math.min(na.x, nb.x) - c, Math.max(na.x, nb.x) + c, Math.min(na.z, nb.z) - c, Math.max(na.z, nb.z) + c);
  }
  const s = STATION_CLEARANCE - 1;
  for (const n of g.nodes()) if (n.station !== null) mark(n.x - s, n.x + s, n.z - s, n.z + s, STATION);
  const r = JUNCTION_HALF + TRACK_HALF;
  for (const p of reserved) mark(p.x - r, p.x + r, p.z - r, p.z + r);
  return { ox, oz, pitch, w, h, blocked };
}

function cellAt(grid: Grid, p: Point): number | null {
  const i = (p.x - grid.ox) / grid.pitch;
  const j = (p.z - grid.oz) / grid.pitch;
  if (!Number.isInteger(i) || !Number.isInteger(j) || i < 0 || j < 0 || i >= grid.w || j >= grid.h) return null;
  return j * grid.w + i;
}

function pointOf(grid: Grid, cell: number): Point {
  return { x: grid.ox + (cell % grid.w) * grid.pitch, z: grid.oz + Math.floor(cell / grid.w) * grid.pitch };
}

/** Next grid line strictly beyond v in the direction of sign s. */
function nextLine(v: number, origin: number, pitch: number, s: number): number {
  const k = (v - origin) / pitch;
  return origin + (s > 0 ? Math.floor(k) + 1 : Math.ceil(k) - 1) * pitch;
}

/** Ways to step from side track onto a free grid point. */
function entries(g: PlanGraph, grid: Grid, side: ReadonlySet<number>, region: Region): Entry[] {
  const out: Entry[] = [];

  // From the middle of edges, perpendicular, at grid-aligned positions.
  for (const [u, v] of g.edges()) {
    if (!side.has(u) || !side.has(v)) continue;
    const nu = g.node(u);
    const nv = g.node(v);
    const edgeRegion = nu.transition ? nv.region : nu.region;
    if (edgeRegion !== region || nu.station !== null || nv.station !== null) continue;
    const horizontal = nu.z === nv.z;
    const lo = horizontal ? Math.min(nu.x, nv.x) : Math.min(nu.z, nv.z);
    const hi = horizontal ? Math.max(nu.x, nv.x) : Math.max(nu.z, nv.z);
    const origin = horizontal ? grid.ox : grid.oz;
    // Keep the new junction clear of the modules at the edge's ends.
    for (let t = nextLine(lo + MIN_END_LEG - 1, origin, grid.pitch, 1); t <= hi - MIN_END_LEG; t += grid.pitch) {
      const attach = horizontal ? { x: t, z: nu.z } : { x: nu.x, z: t };
      for (const dir of (horizontal ? ['north', 'south'] : ['east', 'west']) as Direction[]) {
        const e = straightEntry(grid, attach, dir);
        if (e) out.push(e);
      }
    }
  }

  // From nodes with a free side: step out, then turn onto the grid if needed.
  for (const id of side) {
    const n = g.node(id);
    if (n.station !== null) continue;
    const d = g.degree(id);
    if (n.transition ? d !== 1 : n.region !== region || d > 3) continue;
    const used = new Set(g.neighbors(id).map((x) => g.direction(id, x)));
    for (const dir of CLOCKWISE) {
      if (used.has(dir)) continue;
      // A transition sits on straight track: continue straight on, without a bend.
      if (n.transition && !used.has(opposite(dir))) continue;
      const v = DIRECTION_VECTORS[dir];
      const horizontal = v.z === 0;
      // A bend right after the node would crowd its module: go at least MIN_END_LEG first.
      const along = horizontal
        ? nextLine(n.x + v.x * (MIN_END_LEG - 1), grid.ox, grid.pitch, v.x)
        : nextLine(n.z + v.z * (MIN_END_LEG - 1), grid.oz, grid.pitch, v.z);
      const corner = horizontal ? { x: along, z: n.z } : { x: n.x, z: along };
      const direct = straightEntry(grid, n, dir);
      if (direct) out.push(direct);
      if (n.transition) continue;
      for (const turn of (horizontal ? ['north', 'south'] : ['east', 'west']) as Direction[]) {
        const e = straightEntry(grid, corner, turn);
        if (e) out.push({ ...e, leg: [n, ...e.leg], cost: e.cost + Math.abs(along - (horizontal ? n.x : n.z)) });
      }
    }
  }
  return out;
}

/** From p, travel in dir until the first free grid point (within a few steps). */
function straightEntry(grid: Grid, p: Point, dir: Direction): Entry | null {
  const v = DIRECTION_VECTORS[dir];
  const horizontal = v.z === 0;
  const fixed = horizontal ? p.z : p.x;
  const fixedOrigin = horizontal ? grid.oz : grid.ox;
  if (!Number.isInteger((fixed - fixedOrigin) / grid.pitch)) return null;
  // Leave room for the module at the attachment before the first possible bend.
  // Points before that may be near the attachment's own track, but never near a station.
  const s = horizontal ? v.x : v.z;
  const start = horizontal ? p.x : p.z;
  const origin = horizontal ? grid.ox : grid.oz;
  const from = start + s * (MIN_END_LEG - 1);
  const pointAt = (t: number): Point => (horizontal ? { x: t, z: p.z } : { x: p.x, z: t });
  for (let t = nextLine(start, origin, grid.pitch, s); s * (from - t) >= 0; t += s * grid.pitch) {
    const cell = cellAt(grid, pointAt(t));
    if (cell === null || grid.blocked[cell] === STATION) return null;
  }
  let t = nextLine(from, origin, grid.pitch, s);
  for (let k = 0; k < ENTRY_STEPS; k++, t += s * grid.pitch) {
    const cell = cellAt(grid, pointAt(t));
    if (cell === null || grid.blocked[cell] === STATION) return null;
    if (!grid.blocked[cell]) return { cell, leg: [p], dir, cost: Math.abs(t - start) };
  }
  return null;
}

/** Existing track by coarse cell, for quick contact checks of entry legs. */
class EdgeIndex {
  private readonly cells = new Map<string, (readonly [Point, Point])[]>();
  private static readonly SIZE = 64;

  constructor(g: PlanGraph) {
    for (const [u, v] of g.edges()) {
      const a = g.node(u);
      const b = g.node(v);
      for (const key of EdgeIndex.keys(a, b)) {
        const list = this.cells.get(key);
        if (list) list.push([a, b]);
        else this.cells.set(key, [[a, b]]);
      }
    }
  }

  private static keys(a: Point, b: Point): string[] {
    const s = EdgeIndex.SIZE;
    const out: string[] = [];
    for (let i = Math.floor(Math.min(a.x, b.x) / s); i <= Math.floor(Math.max(a.x, b.x) / s); i++) {
      for (let j = Math.floor(Math.min(a.z, b.z) / s); j <= Math.floor(Math.max(a.z, b.z) / s); j++) out.push(`${i},${j}`);
    }
    return out;
  }

  near(a: Point, b: Point): Set<readonly [Point, Point]> {
    const out = new Set<readonly [Point, Point]>();
    for (const key of EdgeIndex.keys(a, b)) for (const e of this.cells.get(key) ?? []) out.add(e);
    return out;
  }
}

/** An entry leg may touch existing track only at its attachment point. */
function legIsClear(grid: Grid, index: EdgeIndex, e: Entry): boolean {
  const points = [...e.leg, pointOf(grid, e.cell)];
  const attach = points[0]!;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!;
    const q = points[i]!;
    for (const [u, v] of index.near(p, q)) {
      const c = segmentContact(p, q, u, v);
      if (c.kind === 'none') continue;
      if (c.kind === 'overlap' || i !== 1 || !samePoint(c.at, attach)) return false;
    }
  }
  return true;
}

/** Dijkstra over (grid point, heading) with a bend penalty. */
function search(grid: Grid, sources: readonly Entry[], targets: ReadonlyMap<number, Entry[]>): Point[] | null {
  const turnCost = 2 * grid.pitch;
  const states = grid.w * grid.h * 4;
  const dist = new Float64Array(states).fill(Infinity);
  const prev = new Int32Array(states).fill(-1);
  const startEntry = new Map<number, Entry>();
  const heap = new MinHeap();

  for (const e of sources) {
    const s = e.cell * 4 + CLOCKWISE.indexOf(e.dir);
    if (e.cost < dist[s]!) {
      dist[s] = e.cost;
      startEntry.set(s, e);
      heap.push(s, e.cost);
    }
  }

  let best: { state: number; cost: number; target: Entry } | null = null;
  while (heap.size) {
    const [s, d] = heap.pop();
    if (d > dist[s]! || (best && d >= best.cost)) continue;
    const cell = Math.floor(s / 4);
    const heading = CLOCKWISE[s % 4]!;

    const ends = targets.get(cell);
    if (ends) {
      for (const t of ends) {
        // The target leg runs from the attachment point towards this cell; we leave along its reverse.
        const out = opposite(t.dir);
        if (out === opposite(heading)) continue;
        const cost = d + t.cost + (out === heading ? 0 : turnCost);
        if (!best || cost < best.cost) best = { state: s, cost, target: t };
      }
    }

    const i = cell % grid.w;
    const j = Math.floor(cell / grid.w);
    for (let k = 0; k < 4; k++) {
      const dir = CLOCKWISE[k]!;
      if (dir === opposite(heading)) continue;
      const v = DIRECTION_VECTORS[dir];
      const ni = i + v.x;
      const nj = j + v.z;
      if (ni < 0 || nj < 0 || ni >= grid.w || nj >= grid.h) continue;
      const nc = nj * grid.w + ni;
      if (grid.blocked[nc]) continue;
      const ns = nc * 4 + k;
      const nd = d + grid.pitch + (dir === heading ? 0 : turnCost);
      if (nd < dist[ns]!) {
        dist[ns] = nd;
        prev[ns] = s;
        heap.push(ns, nd);
      }
    }
  }
  if (!best) return null;

  const cells: number[] = [];
  let s = best.state;
  while (s >= 0) {
    cells.push(Math.floor(s / 4));
    if (prev[s]! < 0) break;
    s = prev[s]!;
  }
  cells.reverse();
  const start = startEntry.get(s)!;
  return [...start.leg, ...cells.map((c) => pointOf(grid, c)), ...[...best.target.leg].reverse()];
}

/** Drops repeated and collinear points. */
function simplify(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    if (out.length && samePoint(out[out.length - 1]!, p)) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2]!;
      const b = out[out.length - 1]!;
      if ((a.x === b.x && b.x === p.x) || (a.z === b.z && b.z === p.z)) out.pop();
    }
    out.push(p);
  }
  return out;
}

class MinHeap {
  private readonly keys: number[] = [];
  private readonly values: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(key: number, value: number): void {
    this.keys.push(key);
    this.values.push(value);
    let i = this.keys.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.values[p]! <= this.values[i]!) break;
      this.swap(i, p);
      i = p;
    }
  }

  pop(): [number, number] {
    const top: [number, number] = [this.keys[0]!, this.values[0]!];
    const lastKey = this.keys.pop()!;
    const lastValue = this.values.pop()!;
    if (this.keys.length) {
      this.keys[0] = lastKey;
      this.values[0] = lastValue;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.keys.length && this.values[l]! < this.values[m]!) m = l;
        if (r < this.keys.length && this.values[r]! < this.values[m]!) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    [this.keys[a], this.keys[b]] = [this.keys[b]!, this.keys[a]!];
    [this.values[a], this.values[b]] = [this.values[b]!, this.values[a]!];
  }
}
