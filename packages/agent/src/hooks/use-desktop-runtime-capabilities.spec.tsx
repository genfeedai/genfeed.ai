// @vitest-environment jsdom
import type { IDesktopCliAgentRuntimeCapabilities } from '@genfeedai/contracts/desktop';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const RUNTIME_KEY = 'local/claude-cli';

const CAPABILITIES: IDesktopCliAgentRuntimeCapabilities = {
  configOptions: [],
  models: [{ id: 'opus', label: 'Opus' }],
  runtimeKey: RUNTIME_KEY,
  transport: 'cli-stream',
};

const listCapabilities = vi.fn();

async function renderCapabilities() {
  const { useDesktopRuntimeCapabilities } = await import(
    './use-desktop-runtime-capabilities'
  );
  return renderHook(() => useDesktopRuntimeCapabilities(RUNTIME_KEY));
}

describe('useDesktopRuntimeCapabilities', () => {
  beforeEach(() => {
    // The snapshots live in the module, so each test starts from a fresh one.
    vi.resetModules();
    listCapabilities.mockReset();
    vi.stubGlobal('genfeedDesktop', { agentRuntime: { listCapabilities } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['rejected', () => Promise.reject(new Error('offline'))],
    ['reported nothing', () => Promise.resolve([])],
  ])(
    'loads again for a later subscriber when the first load %s',
    async (_name, fail) => {
      listCapabilities.mockImplementationOnce(fail);
      listCapabilities.mockResolvedValue([CAPABILITIES]);

      const first = await renderCapabilities();
      await waitFor(() => expect(first.result.current.isLoading).toBe(false));
      expect(first.result.current.capabilities).toBeNull();
      first.unmount();

      const second = await renderCapabilities();
      await waitFor(() =>
        expect(second.result.current.capabilities).toEqual(CAPABILITIES),
      );
    },
  );

  it('loads again on an explicit retry after a failed load', async () => {
    listCapabilities.mockRejectedValueOnce(new Error('offline'));
    listCapabilities.mockResolvedValue([CAPABILITIES]);
    const { result } = await renderCapabilities();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => result.current.refresh());

    expect(result.current.isLoading).toBe(true);
    await waitFor(() =>
      expect(result.current.capabilities).toEqual(CAPABILITIES),
    );
  });

  it('keeps showing a load in progress when a retry arrives during it', async () => {
    const pending =
      Promise.withResolvers<IDesktopCliAgentRuntimeCapabilities[]>();
    listCapabilities.mockReturnValue(pending.promise);
    const { rerender, result } = await renderCapabilities();

    act(() => result.current.refresh());
    rerender();

    expect(result.current.isLoading).toBe(true);
    await act(async () => pending.resolve([CAPABILITIES]));
    expect(result.current.capabilities).toEqual(CAPABILITIES);
  });

  it('shares one load between subscribers and keeps its result for later ones', async () => {
    listCapabilities.mockResolvedValueOnce([CAPABILITIES]);
    listCapabilities.mockRejectedValue(new Error('should not load again'));

    const first = await renderCapabilities();
    const second = await renderCapabilities();
    await waitFor(() =>
      expect(second.result.current.capabilities).toEqual(CAPABILITIES),
    );
    first.unmount();
    second.unmount();

    const later = await renderCapabilities();
    expect(later.result.current).toMatchObject({
      capabilities: CAPABILITIES,
      isLoading: false,
    });
    expect(listCapabilities).toHaveBeenCalledTimes(1);
  });
});
