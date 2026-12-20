/**
 * Checks on the station positions, before a network is planned. The station
 * page shows the same problems, and the planner refuses input that has any.
 */
import { JUNCTION_HALF, MIN_STATION_SPACING, SPUR_LENGTH, STATION_HALF, TRACK_HALF } from './components';
import {
  CLOCKWISE,
  boxGap,
  chebyshev,
  pointKey,
  samePoint,
  segmentBox,
  squareAround,
  step,
  type Direction,
  type Point,
} from './geometry';

/** Fewest stations a network can have. */
export const MIN_NETWORK_STATIONS = 2;

/**
 * Room a station needs on the side its track leaves from, measured from its
 * centre: half the station, the spur, and the far half of the junction at its end.
 */
export const TRACK_ROOM = STATION_HALF + SPUR_LENGTH + JUNCTION_HALF + 1;

export type StationLayoutProblem =
  /** Fewer than MIN_NETWORK_STATIONS stations. */
  | { readonly kind: 'too-few-stations' }
  /** Stations at exactly the same position (two or more, by index). */
  | { readonly kind: 'same-position'; readonly stations: readonly number[] }
  /** Two stations whose footprints overlap: closer than MIN_STATION_SPACING in both X and Z. */
  | { readonly kind: 'too-close'; readonly stations: readonly [number, number] }
  /** A station with no side where its spur and junction fit clear of every other station. */
  | { readonly kind: 'boxed-in'; readonly station: number };

/**
 * Whether station i's spur, leaving in direction d, and the junction at its
 * end stay clear of every other station. A station at the same position is
 * ignored: that is its own problem ('same-position').
 */
export function spurIsClear(stations: readonly Point[], i: number, d: Direction): boolean {
  const s = stations[i]!;
  const end = step(s, d, SPUR_LENGTH);
  const spurBox = segmentBox(step(s, d, STATION_HALF + 1), end, TRACK_HALF);
  const endBox = squareAround(end, JUNCTION_HALF);
  return stations.every((o, j) => {
    if (j === i || samePoint(o, s)) return true;
    const box = squareAround(o, STATION_HALF);
    return boxGap(spurBox, box) >= 1 && boxGap(endBox, box) >= 1;
  });
}

/** Every problem with the station positions. An empty list means a network can be planned from them. */
export function checkStationLayout(stations: readonly Point[]): StationLayoutProblem[] {
  const problems: StationLayoutProblem[] = [];
  if (stations.length < MIN_NETWORK_STATIONS) problems.push({ kind: 'too-few-stations' });

  const groups = new Map<string, number[]>();
  stations.forEach((s, i) => {
    const key = pointKey(s);
    const group = groups.get(key);
    if (group) group.push(i);
    else groups.set(key, [i]);
  });
  for (const group of groups.values()) if (group.length > 1) problems.push({ kind: 'same-position', stations: group });

  for (let i = 0; i < stations.length; i++) {
    for (let j = i + 1; j < stations.length; j++) {
      const d = chebyshev(stations[i]!, stations[j]!);
      if (d > 0 && d < MIN_STATION_SPACING) problems.push({ kind: 'too-close', stations: [i, j] });
    }
  }

  if (stations.length >= MIN_NETWORK_STATIONS) {
    stations.forEach((_, i) => {
      if (!CLOCKWISE.some((d) => spurIsClear(stations, i, d))) problems.push({ kind: 'boxed-in', station: i });
    });
  }
  return problems;
}
