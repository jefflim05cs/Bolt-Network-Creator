import { describe, expect, it, vi } from 'vitest';
import { createApp, selectStationList } from '../../src/app';

function names(app: ReturnType<typeof createApp>) {
  return selectStationList(app.getState()).rows.map((r) => r.name);
}

describe('station commands', () => {
  it('starts empty', () => {
    const view = selectStationList(createApp().getState());
    expect(view.rows).toEqual([]);
    expect(view.count).toBe(0);
    expect(view.canAdd).toBe(true);
  });

  it('adds stations with blank coordinates, flagged as required', () => {
    const app = createApp();
    app.commands.addStation();
    const [row] = selectStationList(app.getState()).rows;
    expect(row).toMatchObject({ name: 'Station 1', xText: '', zText: '', xError: 'required', zError: 'required' });
  });

  it('keeps invalid text and reports its error', () => {
    const app = createApp();
    app.commands.addStation();
    const id = app.getState().stations[0]!.id;
    app.commands.setStationCoordinate(id, 'x', '12.5');
    app.commands.setStationCoordinate(id, 'z', '-300');
    const [row] = selectStationList(app.getState()).rows;
    expect(row).toMatchObject({ xText: '12.5', xError: 'not-whole-number', zText: '-300', zError: null });
  });

  it('renames the stations after a removed one', () => {
    const app = createApp();
    for (let i = 0; i < 5; i++) app.commands.addStation();
    app.commands.setStationCoordinate(app.getState().stations[2]!.id, 'x', '30');
    app.commands.removeStation(app.getState().stations[1]!.id);

    expect(names(app)).toEqual(['Station 1', 'Station 2', 'Station 3', 'Station 4']);
    // The old Station 3 is now Station 2 and keeps its coordinates.
    expect(selectStationList(app.getState()).rows[1]!.xText).toBe('30');
  });

  it('stops at 225 stations', () => {
    const app = createApp();
    for (let i = 0; i < 230; i++) app.commands.addStation();
    const view = selectStationList(app.getState());
    expect(view.count).toBe(225);
    expect(view.canAdd).toBe(false);
  });

  it('only notifies subscribers when something changed', () => {
    const app = createApp();
    const listener = vi.fn();
    app.subscribe(listener);

    app.commands.addStation();
    const id = app.getState().stations[0]!.id;
    app.commands.setStationCoordinate(id, 'x', '5');
    app.commands.setStationCoordinate(id, 'x', '5'); // same text
    app.commands.removeStation(9999); // unknown id
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
