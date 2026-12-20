/**
 * Read-only views of the state, shaped for display. Views call these instead
 * of applying core/ rules themselves.
 */
import {
  canAddStation,
  checkStationLayout,
  parseCoordinate,
  stationName,
  COORDINATE_LIMIT,
  MAX_STATIONS,
  MIN_NETWORK_STATIONS,
  MIN_STATION_SPACING,
  TRACK_ROOM,
  type CoordinateError,
  type Point,
} from '../core';
import type { AppState } from './state';

export interface StationRow {
  readonly id: number;
  readonly name: string;
  readonly xText: string;
  readonly zText: string;
  /** null when the entry is valid. */
  readonly xError: CoordinateError | null;
  readonly zError: CoordinateError | null;
}

export interface StationListView {
  readonly rows: readonly StationRow[];
  readonly canAdd: boolean;
  readonly count: number;
  readonly max: number;
  /** Largest allowed absolute coordinate, for error messages. */
  readonly coordinateLimit: number;
}

function errorOf(text: string): CoordinateError | null {
  const result = parseCoordinate(text);
  return result.ok ? null : result.error;
}

export function selectStationList(state: AppState): StationListView {
  return {
    rows: state.stations.map((s, index) => ({
      id: s.id,
      name: stationName(index),
      xText: s.xText,
      zText: s.zText,
      xError: errorOf(s.xText),
      zError: errorOf(s.zText),
    })),
    canAdd: canAddStation(state.stations.length),
    count: state.stations.length,
    max: MAX_STATIONS,
    coordinateLimit: COORDINATE_LIMIT,
  };
}

/** Why a network cannot be generated yet, with station names ready for display. */
export type GenerateProblem =
  | { readonly kind: 'too-few-stations'; readonly min: number }
  | { readonly kind: 'invalid-coordinates' }
  | { readonly kind: 'same-position'; readonly stations: readonly string[] }
  | { readonly kind: 'too-close'; readonly stations: readonly [string, string]; readonly min: number }
  | { readonly kind: 'boxed-in'; readonly station: string; readonly room: number };

export interface GenerateReadiness {
  readonly canGenerate: boolean;
  /** Empty when a network can be generated. */
  readonly problems: readonly GenerateProblem[];
}

/**
 * Whether the stations are ready for a network to be generated. Stations with
 * invalid coordinates are left out of the spacing checks.
 */
export function selectGenerateReadiness(state: AppState): GenerateReadiness {
  const problems: GenerateProblem[] = [];
  if (state.stations.length < MIN_NETWORK_STATIONS) problems.push({ kind: 'too-few-stations', min: MIN_NETWORK_STATIONS });

  const points: Point[] = [];
  const names: string[] = [];
  let invalid = false;
  state.stations.forEach((s, index) => {
    const x = parseCoordinate(s.xText);
    const z = parseCoordinate(s.zText);
    if (x.ok && z.ok) {
      points.push({ x: x.value, z: z.value });
      names.push(stationName(index));
    } else {
      invalid = true;
    }
  });
  if (invalid) problems.push({ kind: 'invalid-coordinates' });

  for (const p of checkStationLayout(points)) {
    switch (p.kind) {
      case 'too-few-stations':
        break; // Counted on the whole list above.
      case 'same-position':
        problems.push({ kind: 'same-position', stations: p.stations.map((i) => names[i]!) });
        break;
      case 'too-close':
        problems.push({ kind: 'too-close', stations: [names[p.stations[0]]!, names[p.stations[1]]!], min: MIN_STATION_SPACING });
        break;
      case 'boxed-in':
        problems.push({ kind: 'boxed-in', station: names[p.station]!, room: TRACK_ROOM });
        break;
    }
  }
  return { canGenerate: problems.length === 0, problems };
}
