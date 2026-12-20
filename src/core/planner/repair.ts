/**
 * Local search that makes the layout fit and then shortens it.
 *
 * Moves:
 * - Rip and reconnect: remove a run of track (never a station's own spur),
 *   which splits the tree in two, prune what became a dead end, and join the
 *   halves again with the shortest legal path inside the same region.
 * - Re-point a spur: send a station's spur out another side and reconnect it.
 *
 * A move is kept only if it leaves fewer rule violations, or the same number
 * with less track.
 */
import { extractRuns, validate, type Issue } from './analysis';
import { JUNCTION_HALF, SPUR_LENGTH, STATION_HALF, TRACK_HALF, TRANSITION_HALF } from './components';
import { CLOCKWISE, boxGap, segmentBox, segmentContact, squareAround, step, type Point } from './geometry';
import type { PlanGraph, Region } from './graph';
import { connectionPaths, pathLength } from './reconnect';
import { routeAround } from './router';
import { placeTransitionFor } from './subnets';

export interface ImproveOptions {
  /** Stop after this many milliseconds (checked between moves). */
  readonly timeBudgetMs: number;
  /** Also try to shorten the network once it fits. */
  readonly shorten: boolean;
}

/** How far from a repair the obstacle router may search. */
const ROUTE_RADIUS = 500;

interface Score {
  readonly issues: number;
  readonly length: number;
}

interface Result {
  readonly graph: PlanGraph;
  readonly score: Score;
}

/** A stretch of track that may be removed: graph node ids, ends included. */
type Stretch = readonly number[];

function scoreOf(g: PlanGraph): Score {
  return { issues: validate(g).length, length: g.totalLength() };
}

function better(a: Score, b: Score): boolean {
  return a.issues < b.issues || (a.issues === b.issues && a.length < b.length);
}

/** Improves g in place. */
export function improve(g: PlanGraph, options: ImproveOptions): void {
  const deadline = Date.now() + options.timeBudgetMs;
  let current = scoreOf(g);

  // 1. Fix rule violations.
  while (current.issues > 0 && Date.now() < deadline) {
    let moved = false;
    for (const issue of validate(g)) {
      const result = fixIssue(g, issue, current, deadline);
      if (result) {
        g.replaceWith(result.graph);
        current = result.score;
        moved = true;
        break;
      }
      if (Date.now() >= deadline) break;
    }
    if (!moved) break;
  }

  // 2. Shorten, without adding violations.
  if (!options.shorten) return;
  for (let pass = 0; pass < 2 && Date.now() < deadline; pass++) {
    let moved = false;
    for (const stretch of stretches(g)) {
      if (Date.now() >= deadline) return;
      if (!stillPresent(g, stretch)) continue;
      const result = tryRip(g, stretch, current, 3, true);
      if (result) {
        g.replaceWith(result.graph);
        current = result.score;
        moved = true;
      }
    }
    if (!moved) return;
  }
}

function fixIssue(g: PlanGraph, issue: Issue, current: Score, deadline: number): Result | null {
  const runs = extractRuns(g);
  const wanted = new Set(issue.runs.flatMap(([a, b]) => [`${a}:${b}`, `${b}:${a}`]));
  const touching = new Set(issue.nodes);
  const involved = runs.filter((r) => wanted.has(`${r.from}:${r.to}`) || touching.has(r.from) || touching.has(r.to));

  for (const run of involved) {
    const stretch = removable(g, run.path);
    if (!stretch) continue;
    const result = tryRip(g, stretch, current, 6);
    if (result) return result;
    if (Date.now() >= deadline) return null;
  }
  // Then whole chains through bends, so a cramped jog can be replaced in one go.
  for (const run of involved) {
    const stretch = removable(g, run.path);
    if (!stretch) continue;
    const chain = removable(g, extendThroughBends(g, stretch));
    if (!chain || chain.length === stretch.length) continue;
    const result = tryRip(g, chain, current, 6);
    if (result) return result;
    if (Date.now() >= deadline) return null;
  }

  // A crowded transition: lay its subnet's link to the mainnet again.
  for (const id of issue.nodes) {
    if (!g.node(id).transition) continue;
    const result = tryRelink(g, id, current);
    if (result) return result;
    if (Date.now() >= deadline) return null;
  }

  const stations = new Set<number>();
  for (const run of involved) for (const id of [run.from, run.to]) if (g.node(id).station !== null) stations.add(id);
  for (const id of issue.nodes) if (g.node(id).station !== null) stations.add(id);
  for (const station of stations) {
    const result = tryRespur(g, station, current);
    if (result) return result;
    if (Date.now() >= deadline) return null;
  }
  return null;
}

/** All removable stretches: every run, minus any station spur at its ends. */
function stretches(g: PlanGraph): Stretch[] {
  const out: Stretch[] = [];
  for (const run of extractRuns(g)) {
    const s = removable(g, run.path);
    if (s) out.push(s);
  }
  return out;
}

/** The part of a run that may be removed: a station and its spur edge are kept. */
function removable(g: PlanGraph, path: readonly number[]): Stretch | null {
  let s = path;
  if (g.node(s[0]!).station !== null) s = s.slice(1);
  if (s.length && g.node(s[s.length - 1]!).station !== null) s = s.slice(0, -1);
  return s.length >= 2 ? s : null;
}

/** Extends a stretch at both ends through plain bends (degree 2, no station or transition). */
function extendThroughBends(g: PlanGraph, stretch: Stretch): Stretch {
  const path = [...stretch];
  const grow = (atEnd: boolean) => {
    for (;;) {
      const end = atEnd ? path[path.length - 1]! : path[0]!;
      const before = atEnd ? path[path.length - 2]! : path[1]!;
      const n = g.node(end);
      if (g.degree(end) !== 2 || n.station !== null || n.transition) return;
      const next = g.neighbors(end).find((x) => x !== before)!;
      if (path.includes(next)) return;
      if (atEnd) path.push(next);
      else path.unshift(next);
    }
  };
  grow(true);
  grow(false);
  return path;
}

function stillPresent(g: PlanGraph, stretch: Stretch): boolean {
  for (let i = 1; i < stretch.length; i++) {
    const a = stretch[i - 1]!;
    const b = stretch[i]!;
    if (!g.hasNode(a) || !g.hasNode(b) || !g.hasEdge(a, b)) return false;
  }
  return true;
}

/** Region a stretch belongs to: that of its non-transition nodes. */
function regionOf(g: PlanGraph, stretch: Stretch): Region {
  for (const id of stretch) {
    const n = g.node(id);
    if (!n.transition) return n.region;
  }
  return g.node(stretch[0]!).region;
}

function midpoint(a: Point, b: Point): Point {
  return { x: Math.round((a.x + b.x) / 2), z: Math.round((a.z + b.z) / 2) };
}

/** Tries removing a stretch and reconnecting; returns the best improving result, if any. */
function tryRip(g: PlanGraph, stretch: Stretch, current: Score, attempts: number, mustShorten = false): Result | null {
  const region = regionOf(g, stretch);
  const focus = midpoint(g.node(stretch[0]!), g.node(stretch[stretch.length - 1]!));
  const base = g.clone();
  for (let i = 1; i < stretch.length; i++) base.removeEdge(stretch[i - 1]!, stretch[i]!);
  base.prune();
  return reconnect(base, region, focus, current, attempts, mustShorten);
}

/** Tries sending a station's spur out of each other side. */
function tryRespur(g: PlanGraph, station: number, current: Score): Result | null {
  const s = g.node(station);
  const region = s.region;
  let best: Result | null = null;
  for (const dir of CLOCKWISE) {
    if (dir === s.spur) continue;
    const base = g.clone();
    // Remove the station's whole run, then prune what hangs off it.
    const [first] = base.neighbors(station);
    if (first === undefined) continue;
    const run = extractRuns(base).find((r) => (r.from === station || r.to === station) && r.path.includes(first));
    if (!run) continue;
    for (let i = 1; i < run.path.length; i++) base.removeEdge(run.path[i - 1]!, run.path[i]!);
    base.prune();

    const end = step(s, dir, SPUR_LENGTH);
    if (!spurFits(base, s, end)) continue;
    base.node(station).spur = dir;
    base.insertSegment(s, end, region);
    const result = reconnect(base, region, end, best?.score ?? current, 4);
    if (result) best = result;
  }
  return best;
}

/** A link this long has room for a transition between the modules at its ends. */
const ROOMY_LINK = 2 * (JUNCTION_HALF + TRANSITION_HALF + 1);

/**
 * Removes a subnet's link to the mainnet (the track through its transition up
 * to the first junction or station on each side), joins the subnet to the
 * mainnet again elsewhere, and puts a new transition on the new link.
 */
function tryRelink(g: PlanGraph, transition: number, current: Score): Result | null {
  const sides = g.neighbors(transition);
  const partNeighbour = sides.find((m) => g.node(m).region !== 0);
  if (partNeighbour === undefined || sides.length !== 2) return null;
  const part = g.node(partNeighbour).region;

  const chain = extendThroughBends(g, [partNeighbour, transition, sides.find((m) => m !== partNeighbour)!]);
  const base = g.clone();
  base.node(transition).transition = false;
  for (let i = 1; i < chain.length; i++) base.removeEdge(chain[i - 1]!, chain[i]!);
  base.prune();

  const groups = base.components().filter((c) => c.some((id) => base.node(id).station !== null || base.node(id).transition));
  if (groups.length !== 2) return null;
  const own = groups.find((c) => c.some((id) => base.node(id).region === part));
  const rest = groups.find((c) => c !== own);
  if (!own || !rest) return null;
  // The mainnet side may be a single subnet when there is no mainnet track left.
  const restRegion = rest.some((id) => base.node(id).region === 0) ? 0 : base.node(rest[0]!).region;

  const focus = base.node(own[0]!);
  const paths = connectionPaths(base, new Set(own), new Set(rest), {
    region: part,
    regionB: restRegion,
    focus,
    maxResults: 6,
    withZ: true,
    nodesPerSide: 80,
  }).filter((p) => pathLength(p) >= ROOMY_LINK);
  if (!paths.length) {
    const path = routeAround(base, new Set(own), new Set(rest), { regionA: part, regionB: restRegion });
    if (path && pathLength(path) >= ROOMY_LINK) paths.push(path);
  }

  let best: Result | null = null;
  for (const path of paths) {
    const trial = base.clone();
    const points = path.length === 2 ? [path[0]!, midpoint(path[0]!, path[1]!), path[1]!] : path;
    trial.insertPolyline(points, 0);
    trial.findAt(points[0]!)!.region = part;
    if (restRegion !== 0) trial.findAt(points[points.length - 1]!)!.region = restRegion;
    trial.simplify();
    if (placeTransitionFor(trial, part) === null) continue;
    const score = scoreOf(trial);
    if (better(score, best?.score ?? current)) best = { graph: trial, score };
  }
  return best;
}

/** A new spur must not touch existing track or run through another station. */
function spurFits(g: PlanGraph, from: Point, to: Point): boolean {
  for (const [u, v] of g.edges()) {
    if (segmentContact(from, to, g.node(u), g.node(v)).kind !== 'none') return false;
  }
  const box = segmentBox(step(from, directionTo(from, to), STATION_HALF + 1), to, TRACK_HALF);
  for (const n of g.nodes()) {
    if (n.station === null || (n.x === from.x && n.z === from.z)) continue;
    if (boxGap(box, squareAround(n, STATION_HALF)) < 1) return false;
  }
  return true;
}

function directionTo(from: Point, to: Point) {
  if (from.x === to.x) return to.z < from.z ? ('north' as const) : ('south' as const);
  return to.x > from.x ? ('east' as const) : ('west' as const);
}

/** Joins the two parts of `base` (if split) and returns the best result that beats `target`. */
function reconnect(
  base: PlanGraph,
  region: Region,
  focus: Point,
  target: Score,
  attempts: number,
  mustShorten = false,
): Result | null {
  const groups = base.components().filter((c) => c.some((id) => base.node(id).station !== null || base.node(id).transition));
  if (groups.length === 1) {
    const score = scoreOf(base);
    return better(score, target) ? { graph: base, score } : null;
  }
  if (groups.length !== 2) return null;

  let best: Result | null = null;
  // When only a shorter network is wanted, the new link must be shorter than what was removed.
  const maxLength = mustShorten ? target.length - base.totalLength() - 1 : Infinity;
  if (maxLength < 1) return null;
  const paths = connectionPaths(base, new Set(groups[0]), new Set(groups[1]), {
    region,
    focus,
    maxResults: attempts,
    maxLength,
  });
  for (const path of paths) {
    const trial = base.clone();
    trial.insertPolyline(path, region);
    trial.simplify();
    const score = scoreOf(trial);
    if (better(score, best?.score ?? target)) best = { graph: trial, score };
  }
  // While fixing (not shortening), fall back to routing around obstacles.
  if (!best && !mustShorten) {
    const path = routeAround(base, new Set(groups[0]), new Set(groups[1]), {
      regionA: region,
      regionB: region,
      near: { point: focus, radius: ROUTE_RADIUS },
    });
    if (path) {
      const trial = base.clone();
      trial.insertPolyline(path, region);
      trial.simplify();
      const score = scoreOf(trial);
      if (better(score, target)) best = { graph: trial, score };
    }
  }
  return best;
}
