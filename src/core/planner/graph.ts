/**
 * The planner's working model: a planar graph of straight, axis-aligned track
 * pieces. Every point where track bends, branches or meets a station is a node,
 * and no node lies strictly inside an edge.
 *
 * This is internal and mutable for speed; the planner hands out plain data.
 */
import {
  CLOCKWISE,
  directionOf,
  insideSegment,
  manhattan,
  pointKey,
  samePoint,
  segmentContact,
  type Direction,
  type Point,
} from './geometry';

/** Region of a node: 0 = the mainnet (or the whole network), n > 0 = subnet part n. */
export type Region = number;

export interface GraphNode extends Point {
  readonly id: number;
  /** Input index of the station at this node, if any. */
  station: number | null;
  /** Whether a Subnet Transition sits here. */
  transition: boolean;
  /** For a station: the direction its track leaves in. */
  spur: Direction | null;
  region: Region;
}

export class PlanGraph {
  private readonly nodeMap = new Map<number, GraphNode>();
  private readonly adjacency = new Map<number, Set<number>>();
  private readonly byKey = new Map<string, number>();
  private nextId = 1;

  get nodeCount(): number {
    return this.nodeMap.size;
  }

  nodes(): IterableIterator<GraphNode> {
    return this.nodeMap.values();
  }

  node(id: number): GraphNode {
    const n = this.nodeMap.get(id);
    if (!n) throw new Error(`Unknown node ${id}.`);
    return n;
  }

  hasNode(id: number): boolean {
    return this.nodeMap.has(id);
  }

  findAt(p: Point): GraphNode | undefined {
    const id = this.byKey.get(pointKey(p));
    return id === undefined ? undefined : this.nodeMap.get(id);
  }

  /** The node at p, created if missing. New nodes take `region`. */
  nodeAt(p: Point, region: Region = 0): GraphNode {
    const existing = this.findAt(p);
    if (existing) return existing;
    const node: GraphNode = { id: this.nextId++, x: p.x, z: p.z, station: null, transition: false, spur: null, region };
    this.nodeMap.set(node.id, node);
    this.adjacency.set(node.id, new Set());
    this.byKey.set(pointKey(p), node.id);
    return node;
  }

  removeNode(id: number): void {
    for (const other of this.neighbors(id)) this.adjacency.get(other)?.delete(id);
    const n = this.node(id);
    this.byKey.delete(pointKey(n));
    this.adjacency.delete(id);
    this.nodeMap.delete(id);
  }

  neighbors(id: number): readonly number[] {
    return [...(this.adjacency.get(id) ?? [])];
  }

  degree(id: number): number {
    return this.adjacency.get(id)?.size ?? 0;
  }

  hasEdge(a: number, b: number): boolean {
    return this.adjacency.get(a)?.has(b) ?? false;
  }

  addEdge(a: number, b: number): void {
    if (a === b) return;
    this.adjacency.get(a)!.add(b);
    this.adjacency.get(b)!.add(a);
  }

  removeEdge(a: number, b: number): void {
    this.adjacency.get(a)?.delete(b);
    this.adjacency.get(b)?.delete(a);
  }

  /** Every edge once, as [lower id, higher id]. */
  edges(): [number, number][] {
    const out: [number, number][] = [];
    for (const [a, set] of this.adjacency) for (const b of set) if (a < b) out.push([a, b]);
    return out;
  }

  edgeLength(a: number, b: number): number {
    return manhattan(this.node(a), this.node(b));
  }

  totalLength(): number {
    let sum = 0;
    for (const [a, b] of this.edges()) sum += this.edgeLength(a, b);
    return sum;
  }

  /** Direction of the edge leaving `from` towards neighbour `to`. */
  direction(from: number, to: number): Direction {
    return directionOf(this.node(from), this.node(to));
  }

  /** Neighbour of `id` in direction d, if there is an edge that way. */
  neighborToward(id: number, d: Direction): number | undefined {
    return this.neighbors(id).find((n) => this.direction(id, n) === d);
  }

  /** Neighbours ordered clockwise starting from north. */
  clockwiseNeighbors(id: number): number[] {
    return [...this.neighbors(id)].sort(
      (a, b) => CLOCKWISE.indexOf(this.direction(id, a)) - CLOCKWISE.indexOf(this.direction(id, b)),
    );
  }

  /** Splits edge a–b at p (strictly inside it) and returns the new node. */
  splitEdge(a: number, b: number, p: Point): GraphNode {
    // A transition sits on a region boundary; the new node takes the other end's region.
    const na = this.node(a);
    const region = na.transition ? this.node(b).region : na.region;
    const mid = this.nodeAt(p, region);
    this.removeEdge(a, b);
    this.addEdge(a, mid.id);
    this.addEdge(mid.id, b);
    return mid;
  }

  /**
   * Adds straight segment p–q, splitting existing edges where they meet it so
   * the graph stays planar. Overlapping track is merged, not duplicated.
   */
  insertSegment(p: Point, q: Point, region: Region = 0): void {
    if (samePoint(p, q)) {
      this.nodeAt(p, region);
      return;
    }
    const cuts: Point[] = [p, q];
    const splits: { a: number; b: number; at: Point }[] = [];

    for (const [a, b] of this.edges()) {
      const na = this.node(a);
      const nb = this.node(b);
      const contact = segmentContact(p, q, na, nb);
      if (contact.kind === 'none') continue;
      const points = contact.kind === 'point' ? [contact.at] : [contact.from, contact.to];
      for (const at of points) {
        cuts.push(at);
        if (insideSegment(at, na, nb)) splits.push({ a, b, at });
      }
    }

    // Apply splits, re-finding the edge piece that now holds each point.
    for (const s of splits) this.splitAt(s.a, s.b, s.at);

    const vertical = p.x === q.x;
    const along = (t: Point) => (vertical ? t.z : t.x);
    const ordered = dedupe(cuts).sort((u, v) => along(u) - along(v));
    for (let i = 1; i < ordered.length; i++) {
      const u = this.nodeAt(ordered[i - 1]!, region);
      const v = this.nodeAt(ordered[i]!, region);
      this.addEdge(u.id, v.id);
    }
  }

  insertPolyline(points: readonly Point[], region: Region = 0): void {
    for (let i = 1; i < points.length; i++) this.insertSegment(points[i - 1]!, points[i]!, region);
  }

  /** Splits whichever edge now has `at` strictly inside it (earlier splits may have cut a–b). */
  private splitAt(a: number, b: number, at: Point): void {
    if (this.hasEdge(a, b) && insideSegment(at, this.node(a), this.node(b))) {
      this.splitEdge(a, b, at);
      return;
    }
    for (const [u, v] of this.edges()) {
      if (insideSegment(at, this.node(u), this.node(v))) {
        this.splitEdge(u, v, at);
        return;
      }
    }
  }

  /**
   * Removes dead ends repeatedly. Stations and transitions stay, and so does
   * the node at the end of a station's spur, so a station never loses its track.
   */
  prune(): void {
    const queue = [...this.nodeMap.values()].filter((n) => this.isPrunable(n.id)).map((n) => n.id);
    while (queue.length) {
      const id = queue.pop()!;
      if (!this.hasNode(id) || !this.isPrunable(id)) continue;
      const ns = this.neighbors(id);
      this.removeNode(id);
      for (const n of ns) if (this.isPrunable(n)) queue.push(n);
    }
  }

  private isPrunable(id: number): boolean {
    const n = this.node(id);
    if (n.station !== null || n.transition) return false;
    const ns = this.neighbors(id);
    if (ns.length === 0) return true;
    return ns.length === 1 && this.node(ns[0]!).station === null;
  }

  /** Merges straight-through nodes that carry no meaning, keeping the shape. */
  simplify(): void {
    for (const n of [...this.nodeMap.values()]) {
      if (n.station !== null || n.transition || this.degree(n.id) !== 2) continue;
      // Keep the node at the end of a station's spur: repairs start from there.
      if (this.neighbors(n.id).some((x) => this.node(x).station !== null)) continue;
      const [a, b] = this.neighbors(n.id) as [number, number];
      if (this.direction(n.id, a) !== this.direction(b, n.id)) continue; // a bend
      this.removeNode(n.id);
      this.addEdge(a, b);
    }
  }

  /** Connected groups of node ids. */
  components(): number[][] {
    const seen = new Set<number>();
    const out: number[][] = [];
    for (const start of this.nodeMap.keys()) {
      if (seen.has(start)) continue;
      const group: number[] = [];
      const stack = [start];
      seen.add(start);
      while (stack.length) {
        const id = stack.pop()!;
        group.push(id);
        for (const n of this.neighbors(id)) {
          if (seen.has(n)) continue;
          seen.add(n);
          stack.push(n);
        }
      }
      out.push(group);
    }
    return out;
  }

  /** Makes this graph an exact copy of `other`. */
  replaceWith(other: PlanGraph): void {
    const copy = other.clone();
    this.nodeMap.clear();
    this.adjacency.clear();
    this.byKey.clear();
    for (const [k, v] of copy.nodeMap) this.nodeMap.set(k, v);
    for (const [k, v] of copy.adjacency) this.adjacency.set(k, v);
    for (const [k, v] of copy.byKey) this.byKey.set(k, v);
    this.nextId = copy.nextId;
  }

  clone(): PlanGraph {
    const g = new PlanGraph();
    g.nextId = this.nextId;
    for (const n of this.nodeMap.values()) {
      g.nodeMap.set(n.id, { ...n });
      g.byKey.set(pointKey(n), n.id);
    }
    for (const [id, set] of this.adjacency) g.adjacency.set(id, new Set(set));
    return g;
  }
}

function dedupe(points: Point[]): Point[] {
  const seen = new Set<string>();
  return points.filter((p) => {
    const k = pointKey(p);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
