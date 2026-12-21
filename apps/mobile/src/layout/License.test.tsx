import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LicenseGate } from './License';
import { licenseStore, resetLicenseForTests } from '../state/license';

const info = (o: Record<string, unknown>) =>
  JSON.stringify({ channel: 'production', debug: false, daysLeft: 0, periodDays: 3, billing: { status: 'ready', pending: false }, ...o });

function renderGate() {
  return render(
    <MemoryRouter initialEntries={['/live']}>
      <Routes>
        <Route element={<LicenseGate />}>
          <Route path="/live" element={<p>live screen</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('LicenseGate states', () => {
  afterEach(() => { delete window.NexusAndroid; resetLicenseForTests(); });

  it('fresh install: "checking" first (never a fresh trial), then the paywall when the server says expired', () => {
    window.NexusAndroid = { play: () => true, version: () => 't', licenseInfo: () => info({ status: 'checking', locked: true }) };
    renderGate();
    expect(screen.queryByText('live screen')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Checking licence…' })).toBeInTheDocument();
    act(() => { licenseStore.receive(info({ status: 'expired', locked: true })); });
    expect(screen.getByRole('heading', { name: 'Your free trial has ended' })).toBeInTheDocument();
    expect(screen.queryByText('live screen')).toBeNull();
  });

  it('opens the screen once the shell confirms an active trial', () => {
    window.NexusAndroid = { play: () => true, version: () => 't', licenseInfo: () => info({ status: 'checking', locked: true }) };
    renderGate();
    act(() => { licenseStore.receive(info({ status: 'trial', daysLeft: 2, locked: false })); });
    expect(screen.getByText('live screen')).toBeInTheDocument();
  });

  it('debug builds never lock, even while checking or expired', () => {
    window.NexusAndroid = { play: () => true, version: () => 't', licenseInfo: () => info({ status: 'expired', locked: true, debug: true }) };
    renderGate();
    expect(screen.getByText('live screen')).toBeInTheDocument();
  });
});
