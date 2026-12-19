// @vitest-environment jsdom
import { useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCloudWorkflowStore } from '@/features/workflows/stores/cloud-workflow-store';
import { useSaveWorkflowOnClose } from './use-save-workflow-on-close';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  service: { update: vi.fn() },
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => () => Promise.resolve(mocks.service),
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => ({ error: mocks.error }) },
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

function Canvas() {
  return <div ref={useSaveWorkflowOnClose('wf-1')} />;
}

async function closeCanvas(): Promise<void> {
  const { unmount } = render(<Canvas />);
  await act(async () => {
    unmount();
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe('useSaveWorkflowOnClose', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mocks.service.update.mockResolvedValue({ id: 'wf-1', inputVariables: [] });
    window.history.replaceState(null, '', '/acme/moonrise/agent/t1');
    useCloudWorkflowStore.getState().resetCloudState();
    useCloudWorkflowStore.setState({ workflowId: 'wf-1' });
    useWorkflowStore.setState({ isDirty: false, isSaving: false });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('saves a pending edit and lets go of the saved copy', async () => {
    useWorkflowStore.getState().setWorkflowName('Renamed');

    await closeCanvas();

    expect(mocks.service.update).toHaveBeenCalledWith(
      'wf-1',
      expect.objectContaining({ label: 'Renamed' }),
    );
    expect(useCloudWorkflowStore.getState().workflowId).toBeNull();
  });

  it('sends nothing when there is no edit to save', async () => {
    await closeCanvas();

    expect(mocks.service.update).not.toHaveBeenCalled();
  });

  it('leaves another workflow in the store alone', async () => {
    useWorkflowStore.getState().setWorkflowName('Renamed');
    useCloudWorkflowStore.setState({ workflowId: 'wf-2' });

    await closeCanvas();

    expect(mocks.service.update).not.toHaveBeenCalled();
    expect(useCloudWorkflowStore.getState().workflowId).toBe('wf-2');
  });

  it('keeps the stores when another canvas is already open', async () => {
    useWorkflowStore.getState().setWorkflowName('Renamed');
    window.history.replaceState(null, '', '/x?workflow-canvas=wf-1');

    await closeCanvas();

    expect(mocks.service.update).toHaveBeenCalled();
    expect(useCloudWorkflowStore.getState().workflowId).toBe('wf-1');
  });

  it('tells the person when the save fails and keeps the edit', async () => {
    useWorkflowStore.getState().setWorkflowName('Renamed');
    mocks.service.update.mockRejectedValue(new Error('Server is down'));

    await closeCanvas();

    expect(mocks.error).toHaveBeenCalledWith('Server is down');
    expect(useCloudWorkflowStore.getState().workflowId).toBe('wf-1');
    expect(useWorkflowStore.getState().isDirty).toBe(true);
  });
});
