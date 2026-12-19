import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkflowUIRunRequest } from '../provider/types';
import {
  configureExecutionHttpClient,
  configureRunConfirmation,
} from '../stores/execution/executionApi';
import { useExecutionStore } from '../stores/execution/executionStore';
import { useWorkflowStore } from '../stores/workflow';
import { BottomBar } from './BottomBar';

class StubEventSource {
  onerror = null;
  onmessage = null;
  close(): void {}
}

const startedRuns: string[] = [];

beforeEach(() => {
  vi.stubGlobal('EventSource', StubEventSource);
  startedRuns.length = 0;
  configureExecutionHttpClient({
    post: (async (url: string) => {
      startedRuns.push(url);
      return {
        id: `exec-${startedRuns.length}`,
        nodeResults: [],
        status: 'running',
      };
    }) as never,
  });
  useWorkflowStore.setState({
    edges: [],
    isDirty: false,
    nodes: [
      {
        data: { label: 'Image', status: 'idle' },
        id: 'image',
        position: { x: 0, y: 0 },
        type: 'imageGen',
      } as never,
    ],
    selectedNodeIds: [],
    validateWorkflow: () => ({ errors: [], isValid: true, warnings: [] }),
    workflowId: 'wf-1',
  });
  useExecutionStore.setState({ isRunning: false, lastFailedNodeId: null });
});

afterEach(() => {
  configureExecutionHttpClient(undefined);
  configureRunConfirmation(undefined);
  vi.unstubAllGlobals();
});

function startBatchOfThree(): void {
  render(<BottomBar />);
  const increment = screen.getAllByRole('button')[1];
  fireEvent.click(increment);
  fireEvent.click(increment);
  fireEvent.click(screen.getByRole('button', { name: 'Run' }));
}

it('asks once for a whole batch, then starts every run of it', async () => {
  const questions: WorkflowUIRunRequest[] = [];
  configureRunConfirmation(async (request) => {
    questions.push(request);
    return true;
  });

  startBatchOfThree();
  for (const count of [1, 2, 3]) {
    await vi.waitFor(() => expect(startedRuns).toHaveLength(count));
    await vi.waitFor(() =>
      expect(useExecutionStore.getState().executionId).toBe(`exec-${count}`),
    );
    act(() => useExecutionStore.setState({ isRunning: false }));
  }

  await screen.findByRole('button', { name: 'Run' });
  expect(startedRuns).toHaveLength(3);
  expect(questions).toEqual([{ inputValues: {}, runs: 3, workflowId: 'wf-1' }]);
});

it('starts no run of a declined batch', async () => {
  let questionCount = 0;
  configureRunConfirmation(async () => {
    questionCount += 1;
    return false;
  });

  startBatchOfThree();

  await vi.waitFor(() => expect(questionCount).toBe(1));
  await screen.findByRole('button', { name: 'Run' });
  expect(startedRuns).toEqual([]);
});
