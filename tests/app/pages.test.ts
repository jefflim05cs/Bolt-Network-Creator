import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';

describe('page commands', () => {
  it('starts on the station list', () => {
    expect(createApp().getState().page).toBe('stations');
  });

  it('switches pages and keeps the stations', () => {
    const app = createApp();
    app.commands.addStation();
    app.commands.showPage('network');
    expect(app.getState().page).toBe('network');
    app.commands.showPage('stations');
    expect(app.getState().page).toBe('stations');
    expect(app.getState().stations).toHaveLength(1);
  });

  it('does not notify subscribers when the page is already showing', () => {
    const app = createApp();
    const listener = vi.fn();
    app.subscribe(listener);
    app.commands.showPage('stations');
    expect(listener).not.toHaveBeenCalled();
  });
});
