import { describe, expect, it, vi } from 'vitest';
import { createApp, selectGenerateReadiness } from '../../src/app';

/** An app with stations at the given positions. */
function withStations(...points: [string, string][]) {
  const app = createApp();
  for (const [x, z] of points) {
    app.commands.addStation();
    const id = app.getState().stations.at(-1)!.id;
    app.commands.setStationCoordinate(id, 'x', x);
    app.commands.setStationCoordinate(id, 'z', z);
  }
  return app;
}

describe('page commands', () => {
  it('starts on the station list', () => {
    expect(createApp().getState().page).toBe('stations');
  });

  it('switches pages and keeps the stations', () => {
    const app = withStations(['0', '0'], ['500', '0']);
    app.commands.showPage('network');
    expect(app.getState().page).toBe('network');
    app.commands.showPage('stations');
    expect(app.getState().page).toBe('stations');
    expect(app.getState().stations).toHaveLength(2);
  });

  it('only opens the network page when the stations are ready', () => {
    const app = withStations(['0', '0']);
    app.commands.showPage('network');
    expect(app.getState().page).toBe('stations');
  });

  it('does not notify subscribers when the page is already showing', () => {
    const app = createApp();
    const listener = vi.fn();
    app.subscribe(listener);
    app.commands.showPage('stations');
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('selectGenerateReadiness', () => {
  const problems = (app: ReturnType<typeof createApp>) => selectGenerateReadiness(app.getState()).problems;

  it('is ready for two well-spaced stations', () => {
    expect(selectGenerateReadiness(withStations(['0', '0'], ['500', '0']).getState())).toEqual({ canGenerate: true, problems: [] });
  });

  it('needs at least two stations', () => {
    expect(problems(createApp())).toEqual([{ kind: 'too-few-stations', min: 2 }]);
    expect(problems(withStations(['0', '0']))).toEqual([{ kind: 'too-few-stations', min: 2 }]);
  });

  it('reports invalid coordinates once, and checks the valid stations', () => {
    const app = withStations(['0', '0'], ['abc', '0'], ['0', '0']);
    expect(problems(app)).toEqual([
      { kind: 'invalid-coordinates' },
      { kind: 'same-position', stations: ['Station 1', 'Station 3'] },
    ]);
  });

  it('names stations that are too close or boxed in', () => {
    expect(problems(withStations(['0', '0'], ['20', '-30']))).toEqual([
      { kind: 'too-close', stations: ['Station 1', 'Station 2'], min: 35 },
    ]);
    const grid = [0, 80, 160].flatMap((z) => [0, 80, 160].map((x): [string, string] => [String(x), String(z)]));
    expect(problems(withStations(...grid))).toEqual([{ kind: 'boxed-in', station: 'Station 5', room: 98 }]);
  });
});
