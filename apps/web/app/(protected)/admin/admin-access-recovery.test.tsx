import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import adminOverview from '../../../messages/en/pages/adminOverview.json';
import AdminAccessRecovery from './admin-access-recovery';

const { checking: CHECKING, title: FAILURE_TITLE } =
  adminOverview.accessUnverified;
const ADMIN_PAGE = 'Admin page';

/** Stands in for the server: what it decides each time the page is refreshed. */
const server = {
  answer: async () => {},
  isReachable: false,
  openChecks: 0,
  mostOpenChecks: 0,
  showAdminPage: () => {},
};

const router = {
  refresh: async () => {
    server.openChecks += 1;
    server.mostOpenChecks = Math.max(server.mostOpenChecks, server.openChecks);
    await server.answer();
    server.openChecks -= 1;
    if (server.isReachable) {
      server.showAdminPage();
    }
  },
};

vi.mock('next/navigation', () => ({
  useRouter: () => router,
}));

function AdminRoute() {
  const [isAdmin, setIsAdmin] = useState(false);
  server.showAdminPage = () => setIsAdmin(true);
  return isAdmin ? <p>{ADMIN_PAGE}</p> : <AdminAccessRecovery />;
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function runAutomaticChecks() {
  await advance(1_000);
  await advance(1_000);
  await advance(1_000);
}

function renderRoute() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ pages: { adminOverview } }}>
      <AdminRoute />
    </NextIntlClientProvider>,
  );
}

describe('AdminAccessRecovery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    server.answer = async () => {};
    server.isReachable = false;
    server.openChecks = 0;
    server.mostOpenChecks = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens the admin page by itself once the server answers', async () => {
    renderRoute();
    await advance(1_000);
    expect(screen.getByText(CHECKING)).toBeTruthy();
    expect(screen.queryByText(FAILURE_TITLE)).toBeNull();

    server.isReachable = true;
    await advance(1_000);
    expect(screen.getByText(ADMIN_PAGE)).toBeTruthy();
  });

  it('stops asking after three checks and says so', async () => {
    renderRoute();
    await runAutomaticChecks();
    expect(screen.getByRole('alert').textContent).toContain(FAILURE_TITLE);

    // One more check would now open the page.
    server.isReachable = true;
    await advance(600_000);
    expect(screen.getByRole('alert').textContent).toContain(FAILURE_TITLE);
    expect(screen.queryByText(ADMIN_PAGE)).toBeNull();
  });

  it('waits for a slow answer instead of asking on top of it', async () => {
    let sendAnswer = () => {};
    server.answer = () =>
      new Promise((resolve) => {
        sendAnswer = resolve;
      });
    renderRoute();
    await runAutomaticChecks();
    await advance(1_000);
    expect(screen.getByText(CHECKING)).toBeTruthy();
    expect(server.mostOpenChecks).toBe(1);

    server.isReachable = true;
    await act(async () => sendAnswer());
    expect(screen.getByText(ADMIN_PAGE)).toBeTruthy();
  });

  it('opens the admin page when the visitor tries again', async () => {
    renderRoute();
    await runAutomaticChecks();

    server.isReachable = true;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await advance(0);

    expect(screen.getByText(ADMIN_PAGE)).toBeTruthy();
    expect(screen.queryByText(FAILURE_TITLE)).toBeNull();
  });

  it('asks nothing more once it is gone', async () => {
    const { unmount } = renderRoute();
    unmount();
    await advance(600_000);

    expect(server.mostOpenChecks).toBe(0);
  });
});
