import type {
  ExecutionResult,
  WorkflowInputVariable,
} from '@/features/workflows/services/workflow-api';

export interface ExecutionPanelProps {
  workflowId: string;
  runId?: string;
  onClose: () => void;
  onTerminalExecution?: (
    execution: Pick<ExecutionResult, 'id' | 'status'>,
  ) => void;
}

export interface WorkflowRunPanelProps {
  inputVariables: WorkflowInputVariable[];
  isRunning: boolean;
  onClose: () => void;
  onRun: (
    inputValues: Record<string, unknown>,
    options: { saveDefaults: boolean },
  ) => Promise<void> | void;
}

export interface WorkflowEditorContextPanelProps {
  /** Progress of the open run, or null when no run is open. */
  execution: ExecutionPanelProps | null;
  /** The inputs a run needs before it starts, or null when nobody is asked for them. */
  runInputs: WorkflowRunPanelProps | null;
}
