/**
 * Sizes of the bolt network's building blocks, taken from the Wave Bolt
 * schematics and rounded up to squares, because the planner does not decide
 * which way a module faces. A half-size h means a footprint of 2h + 1 blocks.
 */

/** Bolt Station: 35 × 27 blocks → 35 × 35. */
export const STATION_HALF = 17;
/** 3-way (37 × 63) and 4-way (63 × 63) intersections → 63 × 63. */
export const JUNCTION_HALF = 31;
/** Corner Bolt: 12 × 11 blocks → 13 × 13. */
export const CORNER_HALF = 6;
/** Subnet Transition: 8 × 11 blocks → 11 × 11. */
export const TRANSITION_HALF = 5;
/** A two-lane bolt is 9 blocks wide: 4 either side of its centre line. */
export const TRACK_HALF = 4;

/**
 * Length of the straight spur leaving each station, so that an intersection
 * placed at its end does not overlap the station.
 */
export const SPUR_LENGTH = STATION_HALF + JUNCTION_HALF + 1;

/** Stations closer than this (on either axis) overlap. */
export const MIN_STATION_SPACING = 2 * STATION_HALF + 1;

/** Largest number of stations in one subnet, and of subnets on the mainnet. */
export const MAX_PER_GROUP = 15;

export type ComponentKind = 'station' | 'junction3' | 'junction4' | 'corner' | 'transition';

export function halfSize(kind: ComponentKind): number {
  switch (kind) {
    case 'station':
      return STATION_HALF;
    case 'junction3':
    case 'junction4':
      return JUNCTION_HALF;
    case 'corner':
      return CORNER_HALF;
    case 'transition':
      return TRANSITION_HALF;
  }
}
