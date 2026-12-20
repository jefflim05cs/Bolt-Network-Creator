/**
 * Integer, top-down (X/Z) geometry used by the planner.
 * North is -Z and east is +X, as in Minecraft.
 */

export interface Point {
  readonly x: number;
  readonly z: number;
}

export type Direction = 'north' | 'east' | 'south' | 'west';

/** Directions in clockwise order, seen from above. */
export const CLOCKWISE: readonly Direction[] = ['north', 'east', 'south', 'west'];

/** Directions in counter-clockwise order, seen from above. */
export const COUNTER_CLOCKWISE: readonly Direction[] = ['north', 'west', 'south', 'east'];

export const DIRECTION_VECTORS: Readonly<Record<Direction, Point>> = {
  north: { x: 0, z: -1 },
  east: { x: 1, z: 0 },
  south: { x: 0, z: 1 },
  west: { x: -1, z: 0 },
};

export function opposite(d: Direction): Direction {
  const i = CLOCKWISE.indexOf(d);
  return CLOCKWISE[(i + 2) % 4]!;
}

/** Direction from `from` to `to`. They must differ and share an axis. */
export function directionOf(from: Point, to: Point): Direction {
  if (from.x === to.x && from.z !== to.z) return to.z < from.z ? 'north' : 'south';
  if (from.z === to.z && from.x !== to.x) return to.x > from.x ? 'east' : 'west';
  throw new Error(`No axis direction from (${from.x},${from.z}) to (${to.x},${to.z}).`);
}

export function step(p: Point, d: Direction, n: number): Point {
  const v = DIRECTION_VECTORS[d];
  return { x: p.x + v.x * n, z: p.z + v.z * n };
}

export function manhattan(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
}

export function chebyshev(a: Point, b: Point): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
}

export function samePoint(a: Point, b: Point): boolean {
  return a.x === b.x && a.z === b.z;
}

export function pointKey(p: Point): string {
  return `${p.x},${p.z}`;
}

/** Inclusive block range. */
export interface Box {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Square of half-size `h` centred on `p` (2h + 1 blocks wide). */
export function squareAround(p: Point, h: number): Box {
  return { minX: p.x - h, maxX: p.x + h, minZ: p.z - h, maxZ: p.z + h };
}

/** Bounding box of segment a–b, grown by `pad` on every side. */
export function segmentBox(a: Point, b: Point, pad = 0): Box {
  return {
    minX: Math.min(a.x, b.x) - pad,
    maxX: Math.max(a.x, b.x) + pad,
    minZ: Math.min(a.z, b.z) - pad,
    maxZ: Math.max(a.z, b.z) + pad,
  };
}

/**
 * Number of blocks between two boxes along the axis where they are furthest
 * apart. 0 means they overlap; 1 means they touch without overlapping.
 */
export function boxGap(a: Box, b: Box): number {
  const gx = Math.max(0, b.minX - a.maxX, a.minX - b.maxX);
  const gz = Math.max(0, b.minZ - a.maxZ, a.minZ - b.maxZ);
  return Math.max(gx, gz);
}

/** Whether point p lies on the axis-aligned segment a–b (endpoints included). */
export function onSegment(p: Point, a: Point, b: Point): boolean {
  if (a.x === b.x) return p.x === a.x && p.z >= Math.min(a.z, b.z) && p.z <= Math.max(a.z, b.z);
  return p.z === a.z && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x);
}

/** Whether p lies strictly between a and b on the axis-aligned segment a–b. */
export function insideSegment(p: Point, a: Point, b: Point): boolean {
  return onSegment(p, a, b) && !samePoint(p, a) && !samePoint(p, b);
}

export type SegmentContact =
  | { readonly kind: 'none' }
  | { readonly kind: 'point'; readonly at: Point }
  | { readonly kind: 'overlap'; readonly from: Point; readonly to: Point };

/** How two axis-aligned segments touch. */
export function segmentContact(a1: Point, a2: Point, b1: Point, b2: Point): SegmentContact {
  const aVertical = a1.x === a2.x;
  const bVertical = b1.x === b2.x;

  if (aVertical === bVertical) {
    // Parallel: only collinear segments can touch.
    if (aVertical ? a1.x !== b1.x : a1.z !== b1.z) return { kind: 'none' };
    const [aLo, aHi] = aVertical ? sorted(a1.z, a2.z) : sorted(a1.x, a2.x);
    const [bLo, bHi] = aVertical ? sorted(b1.z, b2.z) : sorted(b1.x, b2.x);
    const lo = Math.max(aLo, bLo);
    const hi = Math.min(aHi, bHi);
    if (lo > hi) return { kind: 'none' };
    const at = (t: number): Point => (aVertical ? { x: a1.x, z: t } : { x: t, z: a1.z });
    return lo === hi ? { kind: 'point', at: at(lo) } : { kind: 'overlap', from: at(lo), to: at(hi) };
  }

  // Perpendicular.
  const v = aVertical ? [a1, a2] : [b1, b2];
  const h = aVertical ? [b1, b2] : [a1, a2];
  const p = { x: v[0]!.x, z: h[0]!.z };
  return onSegment(p, v[0]!, v[1]!) && onSegment(p, h[0]!, h[1]!) ? { kind: 'point', at: p } : { kind: 'none' };
}

function sorted(a: number, b: number): [number, number] {
  return a <= b ? [a, b] : [b, a];
}
