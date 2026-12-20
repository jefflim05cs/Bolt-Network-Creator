// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createApp } from '../../src/app';
import { App } from '../../src/ui/App';
import { AppProvider } from '../../src/ui/AppContext';

afterEach(cleanup);

function setup() {
  const app = createApp();
  render(
    <AppProvider value={app}>
      <App />
    </AppProvider>,
  );
  return { app, user: userEvent.setup() };
}

describe('StationListView', () => {
  it('adds, edits and removes stations', async () => {
    const { user } = setup();
    expect(screen.getByText('No stations yet.')).toBeTruthy();

    const add = screen.getByRole('button', { name: 'Add station' });
    await user.click(add);
    await user.click(add);
    await user.click(add);

    const x = screen.getByLabelText('Station 2 X') as HTMLInputElement;
    expect(x.value).toBe('');
    expect(x.getAttribute('aria-invalid')).toBe('true');

    await user.type(x, '-128');
    expect(x.value).toBe('-128');
    expect(x.getAttribute('aria-invalid')).toBe('false');

    const z = screen.getByLabelText('Station 2 Z');
    await user.type(z, '4.5');
    expect(screen.getByText('Must be a whole number.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Remove Station 1' }));
    // Old Station 2 is renamed Station 1 and keeps its entries.
    expect((screen.getByLabelText('Station 1 X') as HTMLInputElement).value).toBe('-128');
    expect(screen.queryByLabelText('Station 3 X')).toBeNull();
    expect(screen.getByText('2 / 225 stations')).toBeTruthy();
  });

  it('disables adding at the station limit', async () => {
    const { app, user } = setup();
    for (let i = 0; i < 224; i++) app.commands.addStation();
    const add = await screen.findByRole('button', { name: 'Add station' });
    await user.click(add);
    expect((add as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('The network is full (225 stations).')).toBeTruthy();
  });

  it('lists what stops a network from being generated', async () => {
    const { user } = setup();
    const generate = screen.getByRole('button', { name: 'Generate Network' }) as HTMLButtonElement;
    expect(generate.disabled).toBe(true);
    expect(screen.getByText('Add at least 2 stations to generate a network.')).toBeTruthy();

    const add = screen.getByRole('button', { name: 'Add station' });
    await user.click(add);
    await user.click(add);
    expect(screen.getByText('Fix the coordinate errors above.')).toBeTruthy();

    for (const label of ['Station 1 X', 'Station 1 Z', 'Station 2 X', 'Station 2 Z']) await user.type(screen.getByLabelText(label), '0');
    expect(screen.getByText('Station 1 and Station 2 are at the same position.')).toBeTruthy();

    await user.clear(screen.getByLabelText('Station 2 X'));
    await user.type(screen.getByLabelText('Station 2 X'), '20');
    expect(
      screen.getByText('Station 1 and Station 2 are too close: stations must be at least 35 blocks apart in X or Z.'),
    ).toBeTruthy();

    await user.type(screen.getByLabelText('Station 2 X'), '0'); // 200
    expect(generate.disabled).toBe(false);
    expect(screen.queryByRole('list')).toBeNull();
  });
});
