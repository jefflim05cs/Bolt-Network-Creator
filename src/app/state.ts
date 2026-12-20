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

/** The page the app is showing. */
export type Page = 'stations' | 'network';

export interface AppState {
  readonly page: Page;
  readonly stations: readonly StationEntry[];
  /** Next id to hand out. Ids are never reused within a session. */
  readonly nextStationId: number;
}

export const initialState: AppState = {
  page: 'stations',
  stations: [],
  nextStationId: 1,
};
