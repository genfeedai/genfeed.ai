import type { IModel } from '@genfeedai/contracts/interfaces';

export interface ModelBrowserModalProps {
  hasError: boolean;
  isLoading: boolean;
  isOpen: boolean;
  models: readonly IModel[];
  onClose: () => void;
  onSelect: (model: IModel) => void;
  selectedKey?: string;
}

export interface WorkflowModelFieldProps {
  catalog: Pick<ModelBrowserModalProps, 'models' | 'hasError' | 'isLoading'>;
  onChange: (modelKey: string) => void;
  value: string;
}
