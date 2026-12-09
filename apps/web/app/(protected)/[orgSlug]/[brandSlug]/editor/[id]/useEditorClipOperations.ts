import type { IEditorProject } from '@genfeedai/contracts/interfaces';
import { useCallback, useEffect } from 'react';
import {
  canSplitClipAtFrame,
  computeTotalDurationFrames,
  deleteClipFromTracks,
  splitClipAtFrame,
} from './editor-clip-ops.util';

interface UseEditorClipOperationsOptions {
  currentFrame: number;
  defaultFps: number;
  isReadOnly: boolean;
  onSelectClip: (clipId: string | null) => void;
  project: IEditorProject | null;
  selectedClipId: string | null;
  selectedTrackId: string | null;
  updateProject: (updates: Partial<IEditorProject>) => void;
}

export function useEditorClipOperations({
  currentFrame,
  defaultFps,
  isReadOnly,
  onSelectClip,
  project,
  selectedClipId,
  selectedTrackId,
  updateProject,
}: UseEditorClipOperationsOptions) {
  const canSplitClip =
    !isReadOnly &&
    Boolean(
      project &&
        canSplitClipAtFrame(
          project.tracks,
          selectedTrackId,
          selectedClipId,
          currentFrame,
        ),
    );

  const canDeleteClip =
    !isReadOnly &&
    Boolean(
      project &&
        selectedTrackId &&
        selectedClipId &&
        !project.tracks.find((track) => track.id === selectedTrackId)?.isLocked,
    );

  const handleSplitClip = useCallback(() => {
    if (isReadOnly || !project || !selectedTrackId || !selectedClipId) {
      return;
    }
    const split = splitClipAtFrame(
      project.tracks,
      selectedTrackId,
      selectedClipId,
      currentFrame,
      () => `clip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    );
    if (!split) {
      return;
    }
    updateProject({ tracks: split.tracks });
    onSelectClip(split.rightClipId);
  }, [
    currentFrame,
    isReadOnly,
    onSelectClip,
    project,
    selectedClipId,
    selectedTrackId,
    updateProject,
  ]);

  const handleDeleteClip = useCallback(() => {
    if (isReadOnly || !project || !selectedTrackId || !selectedClipId) {
      return;
    }
    const updatedTracks = deleteClipFromTracks(
      project.tracks,
      selectedTrackId,
      selectedClipId,
    );
    if (!updatedTracks) {
      return;
    }
    const fps = project.settings.fps || defaultFps;
    updateProject({
      totalDurationFrames: computeTotalDurationFrames(updatedTracks, fps * 5),
      tracks: updatedTracks,
    });
    onSelectClip(null);
  }, [
    defaultFps,
    isReadOnly,
    onSelectClip,
    project,
    selectedClipId,
    selectedTrackId,
    updateProject,
  ]);

  return {
    canDeleteClip,
    canSplitClip,
    handleDeleteClip,
    handleSplitClip,
  };
}

interface UseEditorKeyboardShortcutsOptions {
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

export function useEditorKeyboardShortcuts({
  canDeleteClip,
  currentFrame,
  onDeleteClip,
  onPlayPause,
  onRedo,
  onSave,
  onSeek,
  onSeekEnd,
  onSeekStart,
  onSplitClip,
  onStepBack,
  onStepForward,
  onUndo,
  totalDurationFrames,
}: UseEditorKeyboardShortcutsOptions) {
  // use-effect-audit: ignore subscribes to browser events
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      ) {
        return;
      }
      switch (e.key) {
        case ' ':
          e.preventDefault();
          onPlayPause();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (e.shiftKey) {
            onSeek(Math.max(0, currentFrame - 10));
          } else {
            onStepBack();
          }
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (e.shiftKey) {
            onSeek(Math.min(totalDurationFrames - 1, currentFrame + 10));
          } else {
            onStepForward();
          }
          break;
        case 'Home':
          e.preventDefault();
          onSeekStart();
          break;
        case 'End':
          e.preventDefault();
          onSeekEnd();
          break;
        case 's':
          if (e.metaKey || e.ctrlKey) {
            e.preventDefault();
            onSave();
          }
          break;
        case 'z':
        case 'Z':
          if (e.metaKey || e.ctrlKey) {
            e.preventDefault();
            if (e.shiftKey) {
              onRedo();
            } else {
              onUndo();
            }
          }
          break;
        case 'y':
          if (e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            onRedo();
          }
          break;
        case 'b':
        case 'B':
          if (e.metaKey || e.ctrlKey) {
            e.preventDefault();
            onSplitClip();
          }
          break;
        case 'Delete':
        case 'Backspace':
          if (canDeleteClip) {
            e.preventDefault();
            onDeleteClip();
          }
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    canDeleteClip,
    currentFrame,
    onDeleteClip,
    onPlayPause,
    onRedo,
    onSave,
    onSeek,
    onSeekEnd,
    onSeekStart,
    onSplitClip,
    onStepBack,
    onStepForward,
    onUndo,
    totalDurationFrames,
  ]);
}
