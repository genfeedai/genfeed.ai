import type {
  IIngredient,
  IWorkflowExecution,
} from '@genfeedai/contracts/interfaces';
import type {
  ExecutionOutput,
  ExecutionResult,
} from '@/features/workflows/services/workflow-api';

export interface RunOutputsState {
  /** Assets by id, as far as this viewer may see them. */
  ingredients: Map<string, IIngredient>;
  isError: boolean;
  /** The outputs are known, the assets behind them not yet. */
  isLoadingMedia: boolean;
  /** Undefined until the first answer. */
  outputs: ExecutionOutput[] | undefined;
}

/** Text a step wrote. */
export interface RunText {
  nodeId: string;
  text: string;
}

/** One value the run was started with, ready to read. */
export interface RunInputText {
  key: string;
  label: string;
  value: string;
}

export interface RunMediaProps {
  ingredient?: IIngredient;
  isLoading: boolean;
  output: ExecutionOutput;
}

export interface RunResultCardProps extends RunMediaProps {
  isDownloading: boolean;
  onDownload: (ingredient: IIngredient) => void;
  onUseInPost: (ingredient: IIngredient) => void;
}

export interface RunResultGridProps {
  ingredients: Map<string, IIngredient>;
  isLoadingMedia: boolean;
  outputs: ExecutionOutput[];
}

export interface RunTextBlockProps {
  /** Names the text for its copy button. */
  label: string;
  text: string;
}

export interface RunThumbnailProps {
  execution: IWorkflowExecution;
  ingredient?: IIngredient;
}

export interface RunStepResultProps {
  execution: ExecutionResult;
  ingredients: Map<string, IIngredient>;
  outputs: ExecutionOutput[];
  step: ExecutionResult['nodeResults'][number];
}
