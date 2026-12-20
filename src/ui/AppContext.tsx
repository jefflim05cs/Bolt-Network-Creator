import { createContext, useContext, useSyncExternalStore } from 'react';
import type { App, AppState } from '../app';

const AppContext = createContext<App | null>(null);

export const AppProvider = AppContext.Provider;

/** The app instance provided by main.tsx. */
export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error('useApp must be used inside <AppProvider>.');
  return app;
}

/** Current app state; re-renders the component when it changes. */
export function useAppState(): AppState {
  const app = useApp();
  return useSyncExternalStore(app.subscribe, app.getState);
}
