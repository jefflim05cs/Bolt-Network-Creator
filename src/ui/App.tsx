import { useAppState } from './AppContext';
import { NetworkView } from './views/NetworkView';
import { StationListView } from './views/StationListView';

/** Root view: shows the current page. */
export function App() {
  const { page } = useAppState();
  return <main>{page === 'network' ? <NetworkView /> : <StationListView />}</main>;
}
