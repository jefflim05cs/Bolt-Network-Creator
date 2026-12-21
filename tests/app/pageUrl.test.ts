import { describe, expect, it } from 'vitest';
import { connectPageToUrl, createApp, type PageUrlHost } from '../../src/app';

/** A stand-in browser with a history list, the back and forward buttons, and typed addresses. */
function fakeBrowser(startHash = '') {
  const entries = [startHash];
  let index = 0;
  const listeners = new Set<() => void>();
  const hashOf = (url: string) => (url.includes('#') ? url.slice(url.indexOf('#')) : '');
  const go = (to: number) => {
    const before = entries[index];
    index = to;
    if (entries[index] !== before) for (const l of listeners) l();
  };

  const host: PageUrlHost = {
    location: {
      get hash() {
        return entries[index]!;
      },
      pathname: '/app/',
      search: '',
    },
    history: {
      pushState(_d, _u, url) {
        entries.splice(index + 1, Infinity, hashOf(url));
        index += 1;
      },
      replaceState(_d, _u, url) {
        entries[index] = hashOf(url);
      },
    },
    addEventListener: (_t, l) => listeners.add(l),
    removeEventListener: (_t, l) => listeners.delete(l),
  };

  return {
    host,
    entries,
    back: () => go(index - 1),
    forward: () => go(index + 1),
    typeHash(hash: string) {
      host.history.pushState(null, '', hash);
      for (const l of listeners) l();
    },
    listenerCount: () => listeners.size,
  };
}

/** An app with two stations that pass the checks. */
function readyApp() {
  const app = createApp();
  for (const x of ['0', '500']) {
    app.commands.addStation();
    const id = app.getState().stations.at(-1)!.id;
    app.commands.setStationCoordinate(id, 'x', x);
    app.commands.setStationCoordinate(id, 'z', '0');
  }
  return app;
}

describe('connectPageToUrl', () => {
  it('gives each page its own address', () => {
    const app = readyApp();
    const browser = fakeBrowser();
    connectPageToUrl(app, browser.host);

    expect(browser.host.location.hash).toBe('');
    app.commands.showPage('network');
    expect(browser.host.location.hash).toBe('#/network');
    app.commands.showPage('stations');
    expect(browser.host.location.hash).toBe('');
    expect(browser.entries).toEqual(['', '#/network', '']);
  });

  it('switches pages with the back and forward buttons', () => {
    const app = readyApp();
    const browser = fakeBrowser();
    connectPageToUrl(app, browser.host);
    app.commands.showPage('network');

    browser.back();
    expect(app.getState().page).toBe('stations');
    browser.forward();
    expect(app.getState().page).toBe('network');
    expect(browser.entries).toEqual(['', '#/network']);
  });

  it('opens the page a typed address asks for', () => {
    const app = readyApp();
    const browser = fakeBrowser();
    connectPageToUrl(app, browser.host);

    browser.typeHash('#/network');
    expect(app.getState().page).toBe('network');
  });

  it('keeps the station checks when the address asks for the network page', () => {
    const app = createApp();
    const browser = fakeBrowser('#/network');
    connectPageToUrl(app, browser.host);

    expect(app.getState().page).toBe('stations');
    expect(browser.entries).toEqual(['']);
  });

  it('refuses the forward button when the stations no longer pass the checks', () => {
    const app = readyApp();
    const browser = fakeBrowser();
    connectPageToUrl(app, browser.host);
    app.commands.showPage('network');
    browser.back();
    app.commands.removeStation(app.getState().stations[0]!.id);

    browser.forward();
    expect(app.getState().page).toBe('stations');
    expect(browser.host.location.hash).toBe('');
  });

  it('treats an unknown address as the station list', () => {
    const app = readyApp();
    const browser = fakeBrowser('#/nowhere');
    connectPageToUrl(app, browser.host);

    expect(app.getState().page).toBe('stations');
    expect(browser.host.location.hash).toBe('');
  });

  it('stops following the address once disconnected', () => {
    const app = readyApp();
    const browser = fakeBrowser();
    const disconnect = connectPageToUrl(app, browser.host);
    disconnect();

    expect(browser.listenerCount()).toBe(0);
    app.commands.showPage('network');
    expect(browser.host.location.hash).toBe('');
  });
});
