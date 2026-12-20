// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createApp } from '../../src/app';
import { App } from '../../src/ui/App';
import { AppProvider } from '../../src/ui/AppContext';

afterEach(cleanup);

describe('Generate Network', () => {
  it('opens the network page and goes back to the stations', async () => {
    const app = createApp();
    const user = userEvent.setup();
    render(
      <AppProvider value={app}>
        <App />
      </AppProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Add station' }));
    await user.type(screen.getByLabelText('Station 1 X'), '100');

    await user.click(screen.getByRole('button', { name: 'Generate Network' }));
    expect(screen.getByRole('heading', { name: 'Network' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Stations' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Back to stations' }));
    expect(screen.getByRole('heading', { name: 'Stations' })).toBeTruthy();
    expect((screen.getByLabelText('Station 1 X') as HTMLInputElement).value).toBe('100');
  });
});
