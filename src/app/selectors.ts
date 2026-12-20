/**
 * Read-only views of the state, shaped for display. Views call these instead
 * of applying core/ rules themselves.
 */
import {
  canAddStation,
  parseCoordinate,
  stationName,
  COORDINATE_LIMIT,
  MAX_STATIONS,
  type CoordinateError,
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
