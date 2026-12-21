/**
 * Public API of the app layer: the only thing ui/ talks to.
 */
import { createCommands, type Commands } from './commands';
import { initialState, type AppState } from './state';
import { createStore } from './store';

export interface App {
  getState(): AppState;
  subscribe(listener: () => void): () => void;
  readonly commands: Commands;
}

export function createApp(initial: AppState = initialState): App {
  const store = createStore(initial);
  return {
    getState: store.getState,
    subscribe: store.subscribe,
    commands: createCommands(store),
  };
}

export { connectPageToUrl } from './pageUrl';
export type { PageUrlHost } from './pageUrl';
export { selectGenerateReadiness, selectStationList } from './selectors';
export type { GenerateProblem, GenerateReadiness, StationListView, StationRow } from './selectors';
export type { AppState, Page, StationEntry } from './state';
export type { Commands } from './commands';
export type { Axis, CoordinateError } from '../core';
