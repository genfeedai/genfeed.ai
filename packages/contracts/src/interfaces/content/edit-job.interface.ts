import type {
  IVisualCodeSettings,
  IVisualSandboxReceipt,
} from './visual-code.interface';

export type EditRecipe =
  | { operation: 'trim'; startSeconds: number; durationSeconds: number }
  | { operation: 'motion'; settings: IVisualCodeSettings };

export interface IEditJob {
  id: string;
  version: 1;
  recipe: EditRecipe;
  inputAssetIds: string[];
  outputs: ['mp4'];
  limits: { deadlineMs: number; outputBytes: number };
}

export interface IEditReceipt extends IVisualSandboxReceipt {
  runner: 'desktop' | 'cloud';
  toolchain: string;
  outputAssetIds: string[];
}
