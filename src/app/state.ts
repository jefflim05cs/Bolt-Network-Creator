/**
 * Shape of the application state.
 *
 * Coordinates are kept as the raw text the user typed, so an invalid entry
 * stays on screen with its error instead of being thrown away.
 */
export interface StationEntry {
  /** Stable identity for the row; never shown to the user. */
  readonly id: number;
  readonly xText: string;
  readonly zText: string;
}

export interface AppState {
  readonly stations: readonly StationEntry[];
  /** Next id to hand out. Ids are never reused within a session. */
  readonly nextStationId: number;
}

export const initialState: AppState = {
  stations: [],
  nextStationId: 1,
};
