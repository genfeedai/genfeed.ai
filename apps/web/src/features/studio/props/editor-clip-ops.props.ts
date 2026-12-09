import type { IEditorProject } from '@genfeedai/contracts/interfaces';

export interface UseEditorClipOperationsOptions {
  currentFrame: number;
  defaultFps: number;
  isReadOnly: boolean;
  onSelectClip: (clipId: string | null) => void;
  project: IEditorProject | null;
  selectedClipId: string | null;
  selectedTrackId: string | null;
  updateProject: (updates: Partial<IEditorProject>) => void;
}

export interface EditorKeyDownHandlerOptions {
  canDeleteClip: boolean;
  currentFrame: number;
  onDeleteClip: () => void;
  onPlayPause: () => void;
  onRedo: () => void;
  onSave: () => void;
  onSeek: (frame: number) => void;
  onSeekEnd: () => void;
  onSeekStart: () => void;
  onSplitClip: () => void;
  onStepBack: () => void;
  onStepForward: () => void;
  onUndo: () => void;
  totalDurationFrames: number;
}
