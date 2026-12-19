import type { WorkflowFile } from '@genfeedai/contracts/types';
import { useCallback } from 'react';
import { getWorkflowLogger } from '../stores/executionLogger';
import { useWorkflowStore } from '../stores/workflow';

const WHITESPACE_RUNS_PATTERN = /\s+/g;

/**
 * Validates workflow JSON structure before loading
 */
function isValidWorkflow(data: unknown): data is WorkflowFile {
  if (!data || typeof data !== 'object') return false;

  const workflow = data as Record<string, unknown>;

  if (typeof workflow.name !== 'string') return false;
  if (!Array.isArray(workflow.nodes)) return false;
  if (!Array.isArray(workflow.edges)) return false;

  for (const node of workflow.nodes) {
    if (!node || typeof node !== 'object') return false;
    const n = node as Record<string, unknown>;
    if (typeof n.id !== 'string') return false;
    if (typeof n.type !== 'string') return false;
    if (!n.position || typeof n.position !== 'object') return false;
  }

  for (const edge of workflow.edges) {
    if (!edge || typeof edge !== 'object') return false;
    const e = edge as Record<string, unknown>;
    if (typeof e.id !== 'string') return false;
    if (typeof e.source !== 'string') return false;
    if (typeof e.target !== 'string') return false;
  }

  return true;
}

/**
 * Saves the open workflow to a JSON file and loads one back into the editor.
 * `onImportFailed` runs when the chosen file can't be read or isn't a workflow.
 */
export function useWorkflowFileActions(onImportFailed: () => void) {
  const exportToFile = useCallback(() => {
    const workflow = useWorkflowStore.getState().exportWorkflow();
    const blob = new Blob([JSON.stringify(workflow, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${workflow.name.toLowerCase().replace(WHITESPACE_RUNS_PATTERN, '-')}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, []);

  const importFromFile = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          const data = JSON.parse(event.target?.result as string);

          if (!isValidWorkflow(data)) {
            getWorkflowLogger().error(
              '[WorkflowFile] Invalid workflow file structure',
            );
            onImportFailed();
            return;
          }

          useWorkflowStore.getState().loadWorkflow(data);
        } catch (error) {
          getWorkflowLogger().error(
            '[WorkflowFile] Failed to parse workflow file',
            {
              error,
            },
          );
          onImportFailed();
        }
      };
      reader.onerror = () => {
        getWorkflowLogger().error(
          '[WorkflowFile] Failed to read workflow file',
          {
            error: reader.error,
          },
        );
        onImportFailed();
      };
      reader.readAsText(file);
    };
    input.click();
  }, [onImportFailed]);

  return { exportToFile, importFromFile };
}
