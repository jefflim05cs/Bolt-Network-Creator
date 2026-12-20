import { useApp } from '../AppContext';

/** The generated network page. */
export function NetworkView() {
  const { commands } = useApp();

  return (
    <section>
      <h1>Network</h1>
      <button type="button" onClick={() => commands.showPage('stations')}>
        Back to stations
      </button>
    </section>
  );
}
