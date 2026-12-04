import { act, cleanup, render, screen } from '@testing-library/react';
import { Toaster, toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DeploymentVersionWatcher from '@/components/version/DeploymentVersionWatcher';

// The watcher reads its own build id once, at import time.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_BUILD_ID = 'build-1';
});

const desktopClient = vi.hoisted(() => vi.fn());
vi.mock('@genfeedai/config/deployment', () => ({
  isDesktopClient: desktopClient,
}));

const POLL_INTERVAL_MS = 60_000;

/** A fake version endpoint that records every request it answers. */
function serverReports(buildId: string): { requests: string[] } {
  const requests: string[] = [];
  vi.stubGlobal(
    'fetch',
    async (
      url: string,
    ): Promise<{ json: () => Promise<unknown>; ok: true }> => {
      requests.push(url);
      return { json: async () => ({ buildId }), ok: true };
    },
  );
  return { requests };
}

async function renderWatcher(): Promise<{ unmount: () => void }> {
  const view = render(
    <>
      <Toaster />
      <DeploymentVersionWatcher />
    </>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return view;
}

describe('DeploymentVersionWatcher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    desktopClient.mockReturnValue(false);
  });

  afterEach(() => {
    cleanup();
    toast.dismiss();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('skips an immediate check on mount and polls once per interval on the web', async () => {
    const server = serverReports('build-1');

    const { unmount } = await renderWatcher();
    expect(server.requests).toEqual([]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    });
    expect(server.requests).toEqual(['/api/version']);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    });
    expect(server.requests).toHaveLength(2);

    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    });
    expect(server.requests).toHaveLength(2);
  });

  it('does not prompt while the server runs the build this session loaded', async () => {
    serverReports('build-1');

    await renderWatcher();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    });

    expect(screen.queryByText('A new version is available')).toBeNull();
  });

  it('prompts once, with a Refresh action, when the server runs a newer build', async () => {
    const server = serverReports('build-2');

    await renderWatcher();
    expect(server.requests).toEqual([]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getAllByText('A new version is available')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy();
    // Once prompted it stops asking the server.
    expect(server.requests).toHaveLength(1);
  });

  it('does not fetch or poll on desktop', async () => {
    desktopClient.mockReturnValue(true);
    const server = serverReports('build-2');

    await renderWatcher();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(server.requests).toEqual([]);
    expect(screen.queryByText('A new version is available')).toBeNull();
  });
});
