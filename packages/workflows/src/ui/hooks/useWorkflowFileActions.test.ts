import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkflowStore } from '../stores/workflow';
import { useWorkflowFileActions } from './useWorkflowFileActions';

function chooseFile(contents: string) {
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(
    function choose(this: HTMLInputElement) {
      Object.defineProperty(this, 'files', {
        value: [new File([contents], 'flow.json')],
      });
      this.dispatchEvent(new Event('change'));
    },
  );
}

beforeEach(() => {
  useWorkflowStore.getState().clearWorkflow();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useWorkflowFileActions', () => {
  it('downloads the open workflow as a named JSON file', async () => {
    let exported: Blob | undefined;
    let fileName = '';
    vi.stubGlobal('URL', {
      createObjectURL: (blob: Blob) => {
        exported = blob;
        return 'blob:workflow';
      },
      revokeObjectURL: () => undefined,
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
      function download(this: HTMLAnchorElement) {
        fileName = this.download;
      },
    );
    useWorkflowStore.getState().setWorkflowName('My  Flow');

    renderHook(() =>
      useWorkflowFileActions(vi.fn()),
    ).result.current.exportToFile();

    expect(fileName).toBe('my-flow.json');
    expect(exported?.type).toBe('application/json');
  });

  it('loads a chosen workflow file into the editor', async () => {
    chooseFile(JSON.stringify({ edges: [], name: 'Imported flow', nodes: [] }));

    renderHook(() =>
      useWorkflowFileActions(vi.fn()),
    ).result.current.importFromFile();

    await waitFor(() => {
      expect(useWorkflowStore.getState().workflowName).toBe('Imported flow');
    });
  });

  it.each([
    ['is not JSON', 'not json'],
    ['is not a workflow', JSON.stringify({ hello: 'world' })],
  ])('reports a file that %s and keeps the open workflow', async (_, text) => {
    useWorkflowStore.getState().setWorkflowName('Open flow');
    chooseFile(text);
    let hasFailed = false;

    renderHook(() =>
      useWorkflowFileActions(() => {
        hasFailed = true;
      }),
    ).result.current.importFromFile();

    await waitFor(() => expect(hasFailed).toBe(true));
    expect(useWorkflowStore.getState().workflowName).toBe('Open flow');
  });

  it('reports a file the browser cannot read', async () => {
    chooseFile('{}');
    vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(
      function fail(this: FileReader) {
        this.dispatchEvent(new ProgressEvent('error'));
      },
    );
    let hasFailed = false;

    renderHook(() =>
      useWorkflowFileActions(() => {
        hasFailed = true;
      }),
    ).result.current.importFromFile();

    expect(hasFailed).toBe(true);
  });
});
