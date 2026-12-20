/**
 * Every action the UI can trigger. Each command takes the store, applies a
 * rule from core/ and writes the new state.
 */
import { canAddStation, type Axis } from '../core';
import { selectGenerateReadiness } from './selectors';
import type { AppState, Page } from './state';
import type { Store } from './store';

export interface Commands {
  /** Adds a station with blank coordinates. Does nothing at the station limit. */
  addStation(): void;
  /** Removes a station. The stations after it are renamed by core's naming rule. */
  removeStation(id: number): void;
  /** Stores what the user typed into a coordinate field, valid or not. */
  setStationCoordinate(id: number, axis: Axis, text: string): void;
  /**
   * Switches to another page. The stations are kept. The network page only
   * opens when the stations are ready (see selectGenerateReadiness).
   */
  showPage(page: Page): void;
}

export function createCommands(store: Store<AppState>): Commands {
  return {
    addStation() {
      store.setState((state) => {
        if (!canAddStation(state.stations.length)) return state;
        return {
          ...state,
          stations: [...state.stations, { id: state.nextStationId, xText: '', zText: '' }],
          nextStationId: state.nextStationId + 1,
        };
      });
    },

    removeStation(id) {
      store.setState((state) => {
        const stations = state.stations.filter((s) => s.id !== id);
        return stations.length === state.stations.length ? state : { ...state, stations };
      });
    },

    setStationCoordinate(id, axis, text) {
      const key = axis === 'x' ? 'xText' : 'zText';
      store.setState((state) => {
        const target = state.stations.find((s) => s.id === id);
        if (!target || target[key] === text) return state;
        return {
          ...state,
          stations: state.stations.map((s) => (s.id === id ? { ...s, [key]: text } : s)),
        };
      });
    },

    showPage(page) {
      store.setState((state) => {
        if (state.page === page) return state;
        if (page === 'network' && !selectGenerateReadiness(state).canGenerate) return state;
        return { ...state, page };
      });
    },
  };
}
