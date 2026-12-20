/**
 * Splitting a network of more than 15 stations into subnets, following the
 * Wave Bolt guide: each subnet is a branch of the tree that hangs off the
 * mainnet through a single Subnet Transition, and the mainnet has no stations.
 *
 *   1. Pick the root that cuts the tree into the fewest branches of at most
 *      15 stations (each branch is the largest one below the root that fits).
 *   2. While there are more than 15 subnets, re-attach the smallest one to a
 *      nearby subnet with room, using the shortest legal link.
 *   3. Put a transition on each subnet's link to the mainnet, with room on
 *      both sides where possible, and label every node with its region.
 */
import { componentKind } from './analysis';
import { MAX_PER_GROUP, TRANSITION_HALF, halfSize } from './components';
import { directionOf, manhattan, step, type Point } from './geometry';
import type { PlanGraph } from './graph';
import { connectionPaths } from './reconnect';

/**
 * Turns g (one tree) into subnets joined by a mainnet. Returns the transition
 * of each subnet part (part i + 1 = result[i]), or null if it cannot be done.
 */
export function splitIntoSubnets(g: PlanGraph, deadline = Infinity): number[] | null {
  const root = bestRoot(g);
  if (root === null) return null;
  labelParts(g, cutsFromRoot(g, root));

  while (partSizes(g).size > MAX_PER_GROUP) {
    if (Date.now() > deadline || !mergeSmallest(g)) return null;
  }
  renumberParts(g);
  return placeTransitions(g);
}

/** The root giving the fewest branches; ties go to bigger junctions, then lower ids. */
function bestRoot(g: PlanGraph): number | null {
  let best: { root: number; parts: number; degree: number } | null = null;
  for (const n of g.nodes()) {
    if (n.station !== null) continue;
    const parts = cutsFromRoot(g, n.id).length;
    const degree = g.degree(n.id);
    if (!best || parts < best.parts || (parts === best.parts && degree > best.degree)) {
      best = { root: n.id, parts, degree };
    }
  }
  return best?.root ?? null;
}

interface Cut {
  readonly top: number;
  readonly parent: number;
}

function cutsFromRoot(g: PlanGraph, root: number): Cut[] {
  const parent = new Map<number, number>([[root, root]]);
  const order: number[] = [root];
  for (let i = 0; i < order.length; i++) {
    for (const n of g.neighbors(order[i]!)) {
      if (parent.has(n)) continue;
      parent.set(n, order[i]!);
      order.push(n);
    }
  }
  const count = new Map<number, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]!;
    const total = (count.get(id) ?? 0) + (g.node(id).station !== null ? 1 : 0);
    count.set(id, total);
    if (id !== root) count.set(parent.get(id)!, (count.get(parent.get(id)!) ?? 0) + total);
  }
  const cuts: Cut[] = [];
  for (const id of order) {
    if (id === root) continue;
    const c = count.get(id)!;
    const p = parent.get(id)!;
    if (c > 0 && c <= MAX_PER_GROUP && (p === root || count.get(p)! > MAX_PER_GROUP)) cuts.push({ top: id, parent: p });
  }
  return cuts;
}

/** Region 0 for the mainnet, i + 1 for everything below cut i. */
function labelParts(g: PlanGraph, cuts: readonly Cut[]): void {
  for (const n of g.nodes()) n.region = 0;
  cuts.forEach((cut, i) => {
    const stack = [cut.top];
    const seen = new Set([cut.parent, cut.top]);
    while (stack.length) {
      const id = stack.pop()!;
      g.node(id).region = i + 1;
      for (const n of g.neighbors(id)) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
  });
}

/** Stations per part. */
function partSizes(g: PlanGraph): Map<number, number> {
  const sizes = new Map<number, number>();
  for (const n of g.nodes()) if (n.station !== null) sizes.set(n.region, (sizes.get(n.region) ?? 0) + 1);
  return sizes;
}

function partNodes(g: PlanGraph, part: number): Set<number> {
  const out = new Set<number>();
  for (const n of g.nodes()) if (n.region === part) out.add(n.id);
  return out;
}

/** The edge joining a part to the mainnet, as [mainnet node, part node]. */
function partLink(g: PlanGraph, part: number): [number, number] | null {
  for (const n of g.nodes()) {
    if (n.region !== part) continue;
    for (const m of g.neighbors(n.id)) if (g.node(m).region === 0) return [m, n.id];
  }
  return null;
}

/** Re-attaches the smallest part it can to the nearby part where that adds the least track. */
function mergeSmallest(g: PlanGraph): boolean {
  const sizes = partSizes(g);
  const parts = [...sizes.keys()].sort((a, b) => sizes.get(a)! - sizes.get(b)! || a - b);

  for (const part of parts) {
    const link = partLink(g, part);
    if (!link) continue;
    const top = g.node(link[1]);
    const targets = parts
      .filter((q) => q !== part && sizes.get(q)! + sizes.get(part)! <= MAX_PER_GROUP)
      .map((q) => ({ q, d: Math.min(...[...partNodes(g, q)].map((id) => manhattan(g.node(id), top))) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 4);

    let best: { graph: PlanGraph; cost: number } | null = null;
    for (const { q } of targets) {
      const trial = g.clone();
      trial.removeEdge(link[0], link[1]);
      trial.prune();
      const own = partNodes(trial, part);
      const other = partNodes(trial, q);
      const path = connectionPaths(trial, own, other, {
        region: part,
        regionB: q,
        maxResults: 1,
        withZ: true,
        nodesPerSide: 80,
      })[0];
      if (!path) continue;
      trial.insertPolyline(path, q);
      for (const id of own) trial.node(id).region = q;
      const cost = trial.totalLength();
      if (!best || cost < best.cost) best = { graph: trial, cost };
    }
    if (best) {
      g.replaceWith(best.graph);
      return true;
    }
  }
  return false;
}

/** Renumbers parts 1…k with no gaps. */
function renumberParts(g: PlanGraph): void {
  const old = [...partSizes(g).keys()].sort((a, b) => a - b);
  const map = new Map(old.map((r, i) => [r, i + 1]));
  for (const n of g.nodes()) if (n.region !== 0) n.region = map.get(n.region) ?? n.region;
}

/**
 * Puts a transition on each part's link to the mainnet and returns them in
 * part order. Parts must be numbered 1…k.
 */
export function placeTransitions(g: PlanGraph): number[] | null {
  const k = partSizes(g).size;
  const out: number[] = [];
  for (let part = 1; part <= k; part++) {
    const link = partLink(g, part);
    if (!link) return null;
    const t = placeTransition(g, link[0], link[1], part);
    if (t === null) return null;
    out.push(t);
  }
  return out;
}

/** The transition of each part 1…k, read from the graph (part i + 1 = result[i]); null if one is missing. */
export function currentTransitions(g: PlanGraph): number[] | null {
  const k = partSizes(g).size;
  const out: number[] = [];
  for (let part = 1; part <= k; part++) {
    const t = [...g.nodes()].find((n) => n.transition && g.neighbors(n.id).some((m) => g.node(m).region === part));
    if (!t) return null;
    out.push(t.id);
  }
  return out;
}

/** Places a transition on the link of one part that has none; returns it, or null. */
export function placeTransitionFor(g: PlanGraph, part: number): number | null {
  const link = partLink(g, part);
  return link ? placeTransition(g, link[0], link[1], part) : null;
}

/**
 * Places a part's transition on its link: anywhere along the branch from the
 * part to the first mainnet junction will do. The first straight piece (from
 * the part outwards) with room for the modules at both ends is used, close
 * to the part; failing that, the middle of the longest piece.
 */
function placeTransition(g: PlanGraph, mainSide: number, partSide: number, part: number): number | null {
  // The branch: from the part's node out along the link while the track only passes through.
  const branch = [partSide, mainSide];
  for (;;) {
    const cur = branch[branch.length - 1]!;
    const n = g.node(cur);
    if (g.degree(cur) !== 2 || n.transition || n.region !== 0) break;
    const next = g.neighbors(cur).find((x) => x !== branch[branch.length - 2])!;
    branch.push(next);
  }
  // It may also reach back into the part, through track that only passes through
  // (no station or junction), which gives room when the link itself is short.
  for (;;) {
    const cur = branch[0]!;
    const n = g.node(cur);
    if (g.degree(cur) !== 2 || n.station !== null || n.transition) break;
    const next = g.neighbors(cur).find((x) => x !== branch[1])!;
    if (g.node(next).station !== null) break;
    branch.unshift(next);
  }

  // Straight pieces of the branch, between bends: [index of start, index of end].
  const pieces: [number, number][] = [];
  let from = 0;
  for (let i = 1; i < branch.length; i++) {
    const last = i === branch.length - 1;
    const bend =
      !last && g.direction(branch[i - 1]!, branch[i]!) !== g.direction(branch[i]!, branch[i + 1]!);
    if (bend || last) {
      pieces.push([from, i]);
      from = i;
    }
  }

  const clearance = (id: number) => {
    const kind = componentKind(g, id);
    return (kind ? halfSize(kind) : 0) + TRANSITION_HALF + 1;
  };
  let choice: { a: number; b: number; dist: number } | null = null;
  let longest: { a: number; b: number; len: number } | null = null;
  for (const [i, j] of pieces) {
    const a = branch[i]!;
    const b = branch[j]!;
    const len = manhattan(g.node(a), g.node(b));
    if (!longest || len > longest.len) longest = { a, b, len };
    if (clearance(a) <= len - clearance(b)) {
      choice = { a, b, dist: clearance(a) };
      break;
    }
  }
  if (!choice) {
    if (!longest || longest.len < 2) return null;
    choice = { a: longest.a, b: longest.b, dist: Math.floor(longest.len / 2) };
  }

  const na = g.node(choice.a);
  const nb = g.node(choice.b);
  const at: Point = step(na, directionOf(na, nb), choice.dist);
  let id: number | null = g.findAt(at)?.id ?? null;
  if (id === null) {
    for (let i = 1; i < branch.length && id === null; i++) {
      const u = g.node(branch[i - 1]!);
      const v = g.node(branch[i]!);
      if (strictlyBetween(at, u, v)) id = g.splitEdge(u.id, v.id, at).id;
    }
  }
  if (id === null) return null;
  const t = g.node(id);
  t.transition = true;
  t.region = 0;

  // Along the branch, track on the part's side of the transition belongs to the
  // part and track on the other side to the mainnet. The far ends keep theirs.
  const order = branch.includes(id) ? branch : withNode(g, branch, id);
  const k = order.indexOf(id);
  for (let i = 1; i < order.length - 1; i++) {
    if (i === k) continue;
    g.node(order[i]!).region = i < k ? part : 0;
  }
  return id;
}

/** The branch with a node that was split into one of its edges inserted in place. */
function withNode(g: PlanGraph, branch: readonly number[], id: number): number[] {
  for (let i = 1; i < branch.length; i++) {
    const a = branch[i - 1]!;
    const b = branch[i]!;
    if (g.hasEdge(a, id) && g.hasEdge(id, b)) return [...branch.slice(0, i), id, ...branch.slice(i)];
  }
  return [...branch];
}

function strictlyBetween(p: Point, a: Point, b: Point): boolean {
  if (a.x === b.x) return p.x === a.x && p.z > Math.min(a.z, b.z) && p.z < Math.max(a.z, b.z);
  return p.z === a.z && p.x > Math.min(a.x, b.x) && p.x < Math.max(a.x, b.x);
}
