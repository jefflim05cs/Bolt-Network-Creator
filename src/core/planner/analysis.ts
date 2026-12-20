/**
 * Reads the planar graph as bolt modules (components) joined by straight runs
 * of track, and checks the size rules between them.
 */
import { TRACK_HALF, halfSize, type ComponentKind } from './components';
import { boxGap, segmentBox, squareAround, type Box, type Point } from './geometry';
import type { PlanGraph } from './graph';

/** What module a node is, or null for plain track. */
export function componentKind(g: PlanGraph, id: number): ComponentKind | null {
  const n = g.node(id);
  if (n.station !== null) return 'station';
  if (n.transition) return 'transition';
  const d = g.degree(id);
  if (d >= 4) return 'junction4';
  if (d === 3) return 'junction3';
  if (d === 2) {
    const [a, b] = g.neighbors(id) as [number, number];
    return g.direction(id, a) === g.direction(b, id) ? null : 'corner';
  }
  // A dead end: no real module, but it must not be ignored. Treat as a corner-sized block.
  return 'corner';
}

/** A straight run of track between two components. */
export interface Run {
  readonly from: number;
  readonly to: number;
  /** Graph nodes along the run, both ends included. */
  readonly path: readonly number[];
}

export function extractRuns(g: PlanGraph): Run[] {
  const runs: Run[] = [];
  const seen = new Set<string>();
  for (const n of g.nodes()) {
    if (componentKind(g, n.id) === null) continue;
    for (const first of g.neighbors(n.id)) {
      const path = [n.id];
      let prev = n.id;
      let cur = first;
      while (componentKind(g, cur) === null) {
        path.push(cur);
        const next = g.neighbors(cur).find((x) => x !== prev);
        if (next === undefined) break;
        prev = cur;
        cur = next;
      }
      path.push(cur);
      const key = `${Math.min(path[0]!, path[path.length - 1]!)}:${Math.max(path[0]!, path[path.length - 1]!)}:${
        path.length > 1 ? Math.min(path[1]!, path[path.length - 2]!) : 0
      }`;
      if (seen.has(key)) continue;
      seen.add(key);
      runs.push({ from: n.id, to: cur, path });
    }
  }
  return runs;
}

export type IssueKind =
  /** Two modules' footprints overlap (for neighbours: the track between them is too short). */
  | 'overlap'
  /** Track runs through a module it is not connected to. */
  | 'track-clearance'
  /** Two unconnected runs of track are closer than one bolt width. */
  | 'track-spacing'
  /** A station is not at the end of exactly one track. */
  | 'station-degree'
  /** Track ends without reaching a station. */
  | 'dead-end'
  /** A Subnet Transition is not on a straight piece of track. */
  | 'transition-placement'
  /** Not every station is connected. */
  | 'disconnected';

export interface Issue {
  readonly kind: IssueKind;
  /** Graph node ids of the components involved. */
  readonly nodes: readonly number[];
  /** Runs involved, as [from, to] component node ids. */
  readonly runs: readonly (readonly [number, number])[];
}

interface Item {
  readonly box: Box;
  readonly comp?: number;
  readonly run?: Run;
}

/** Smallest grid cell; grows for very spread-out networks so the grid stays small. */
const MIN_CELL = 64;

/** Every rule violation in the graph. An empty list means the layout fits. */
export function validate(g: PlanGraph): Issue[] {
  const issues: Issue[] = [];

  if (g.components().length > 1) issues.push({ kind: 'disconnected', nodes: [], runs: [] });

  const comps: number[] = [];
  for (const n of g.nodes()) {
    const kind = componentKind(g, n.id);
    if (kind === null) continue;
    comps.push(n.id);
    const d = g.degree(n.id);
    if (kind === 'station' && d !== 1) issues.push({ kind: 'station-degree', nodes: [n.id], runs: [] });
    if (kind !== 'station' && !n.transition && d <= 1) issues.push({ kind: 'dead-end', nodes: [n.id], runs: [] });
    if (n.transition) {
      const ns = g.neighbors(n.id);
      const straight = ns.length === 2 && g.direction(n.id, ns[0]!) === g.direction(ns[1]!, n.id);
      if (!straight) issues.push({ kind: 'transition-placement', nodes: [n.id], runs: [] });
    }
  }

  const runs = extractRuns(g);
  const items: Item[] = [
    ...comps.map((id) => ({ comp: id, box: squareAround(g.node(id), halfSize(componentKind(g, id)!)) })),
    ...runs.map((run) => ({ run, box: segmentBox(g.node(run.from), g.node(run.to), TRACK_HALF) })),
  ];

  for (const [i, j] of overlappingPairs(items)) {
    const a = items[i]!;
    const b = items[j]!;
    if (boxGap(a.box, b.box) >= 1) continue;
    if (a.comp !== undefined && b.comp !== undefined) {
      issues.push({ kind: 'overlap', nodes: [a.comp, b.comp], runs: [] });
    } else if (a.run && b.run) {
      if (sharesEnd(a.run, b.run)) continue;
      issues.push({ kind: 'track-spacing', nodes: [], runs: [ends(a.run), ends(b.run)] });
    } else {
      const run = (a.run ?? b.run)!;
      const comp = (a.comp ?? b.comp)!;
      if (run.from === comp || run.to === comp) continue;
      issues.push({ kind: 'track-clearance', nodes: [comp], runs: [ends(run)] });
    }
  }
  return issues;
}

function ends(run: Run): readonly [number, number] {
  return [run.from, run.to];
}

function sharesEnd(a: Run, b: Run): boolean {
  return a.from === b.from || a.from === b.to || a.to === b.from || a.to === b.to;
}

/** Index pairs whose boxes share a grid cell (each pair once). */
function overlappingPairs(items: readonly Item[]): [number, number][] {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const { box } of items) {
    minX = Math.min(minX, box.minX);
    maxX = Math.max(maxX, box.maxX);
    minZ = Math.min(minZ, box.minZ);
    maxZ = Math.max(maxZ, box.maxZ);
  }
  const CELL = Math.max(MIN_CELL, Math.ceil(Math.max(maxX - minX, maxZ - minZ) / 2048));
  const cells = new Map<string, number[]>();
  items.forEach((item, idx) => {
    for (let cx = Math.floor(item.box.minX / CELL); cx <= Math.floor(item.box.maxX / CELL); cx++) {
      for (let cz = Math.floor(item.box.minZ / CELL); cz <= Math.floor(item.box.maxZ / CELL); cz++) {
        const key = `${cx},${cz}`;
        const list = cells.get(key);
        if (list) list.push(idx);
        else cells.set(key, [idx]);
      }
    }
  });
  const seen = new Set<number>();
  const out: [number, number][] = [];
  for (const list of cells.values()) {
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        const i = Math.min(list[a]!, list[b]!);
        const j = Math.max(list[a]!, list[b]!);
        const key = i * 1_000_003 + j;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push([i, j]);
      }
    }
  }
  return out;
}

/** Position of a node, as plain data. */
export function pointOf(g: PlanGraph, id: number): Point {
  const n = g.node(id);
  return { x: n.x, z: n.z };
}
