import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import adminOverview from '../../../messages/en/pages/adminOverview.json';
import AdminAccessRecovery from './admin-access-recovery';

const refreshMock = vi.fn();
const router = { refresh: refreshMock };

vi.mock('next/navigation', () => ({
  useRouter: () => router,
}));

const FAILURE_TITLE = adminOverview.accessUnverified.title;

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function renderRecovery() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ pages: { adminOverview } }}>
      <AdminAccessRecovery />
    </NextIntlClientProvider>,
  );
}

describe('AdminAccessRecovery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    refreshMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks the server again by itself, without showing a failure', async () => {
    renderRecovery();
    await advance(1_000);

    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(FAILURE_TITLE)).toBeNull();
    expect(
      screen.getByText(adminOverview.accessUnverified.checking),
    ).toBeTruthy();
  });

  it('stops asking after three checks and says so', async () => {
    renderRecovery();
    await advance(1_000);
    await advance(1_000);
    await advance(1_000);
    expect(screen.getByRole('alert').textContent).toContain(FAILURE_TITLE);

    await advance(600_000);
    expect(refreshMock).toHaveBeenCalledTimes(3);
  });

  it('waits for a slow answer before asking again', async () => {
    let answer = () => {};
    refreshMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
    );
    renderRecovery();
    await advance(1_000);
    await advance(10_000);
    expect(refreshMock).toHaveBeenCalledTimes(1);

    await act(async () => answer());
    await advance(1_000);
    expect(refreshMock).toHaveBeenCalledTimes(2);
    // React holds every later transition back until this one settles.
    await act(async () => answer());
  });

  it('checks again when the visitor asks', async () => {
    renderRecovery();
    await advance(1_000);
    await advance(1_000);
    await advance(1_000);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await advance(0);

    expect(refreshMock).toHaveBeenCalledTimes(4);
    expect(screen.queryByText(FAILURE_TITLE)).toBeNull();
  });

  it('asks nothing more once it is gone', async () => {
    const { unmount } = renderRecovery();
    await advance(1_000);
    unmount();
    await advance(600_000);

    expect(refreshMock).toHaveBeenCalledTimes(1);
  });
});
