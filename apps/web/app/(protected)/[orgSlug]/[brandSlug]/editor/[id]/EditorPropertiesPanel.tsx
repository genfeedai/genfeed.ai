'use client';

import { EditorTrackType } from '@genfeedai/contracts';
import type { IEditorClip } from '@genfeedai/contracts/interfaces';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Slider } from '@ui/primitives/slider';
import { Toggle } from '@ui/primitives/toggle';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { EditorPropertiesPanelProps } from '@/features/studio/props/editor-properties-panel.props';
import { formatPreciseFrameTime } from './editor-time-format.util';

function EditorPropertiesPanel({
  tracks,
  fps,
  isReadOnly = false,
  selectedTrackId,
  selectedClipId,
  onTrackUpdate,
}: EditorPropertiesPanelProps) {
  const translate = useTranslations('pages.studioEditorPanels.properties');

  const selectedTrack = selectedTrackId
    ? tracks.find((t) => t.id === selectedTrackId)
    : null;

  const selectedClip = (() => {
    if (!selectedTrack || !selectedClipId) return null;
    return selectedTrack.clips.find((c) => c.id === selectedClipId) ?? null;
  })();

  const handleClipUpdate = useCallback(
    (updates: Partial<IEditorClip>) => {
      if (!selectedTrackId || !selectedClipId || !selectedTrack) return;

      const updatedClips = selectedTrack.clips.map((clip) => {
        if (clip.id !== selectedClipId) return clip;
        return { ...clip, ...updates };
      });

      onTrackUpdate(selectedTrackId, { clips: updatedClips });
    },
    [selectedTrackId, selectedClipId, selectedTrack, onTrackUpdate],
  );

  const handleTrackNameUpdate = useCallback(
    (name: string) => {
      if (!selectedTrackId) return;
      onTrackUpdate(selectedTrackId, { name });
    },
    [selectedTrackId, onTrackUpdate],
  );

  const handleVolumeUpdate = useCallback(
    (volume: number) => {
      if (!selectedTrackId) return;
      onTrackUpdate(selectedTrackId, { volume });
    },
    [selectedTrackId, onTrackUpdate],
  );

  const handleToggleMute = useCallback(() => {
    if (!selectedTrack) return;
    onTrackUpdate(selectedTrack.id, { isMuted: !selectedTrack.isMuted });
  }, [selectedTrack, onTrackUpdate]);

  const handleToggleLock = useCallback(() => {
    if (!selectedTrack) return;
    onTrackUpdate(selectedTrack.id, { isLocked: !selectedTrack.isLocked });
  }, [selectedTrack, onTrackUpdate]);

  if (!selectedTrack || !selectedClip) {
    return (
      <div className="p-4 text-center text-muted-foreground">
        <span className="text-xs">{translate('selectAClipToView')}</span>
      </div>
    );
  }

  const trackTypeLabel =
    selectedTrack.type === EditorTrackType.VIDEO
      ? 'Video'
      : selectedTrack.type === EditorTrackType.AUDIO
        ? 'Audio'
        : 'Text';

  return (
    <div className="p-3 space-y-4">
      <h3 className="text-xs font-semibold text-muted-foreground uppercase">
        {translate('clipProperties')}
      </h3>

      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-sm">{trackTypeLabel}</span>
        </div>

        <div>
          <span className="text-xs text-muted-foreground block mb-1">
            {translate('trackName')}
          </span>
          <Input
            type="text"
            isDisabled={isReadOnly}
            value={selectedTrack.name}
            onChange={(e) => handleTrackNameUpdate(e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-2 border-t border-border pt-3">
        <h4 className="text-xs font-semibold text-muted-foreground uppercase">
          {translate('timing')}
        </h4>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <span className="text-xs text-muted-foreground block mb-1">
              {translate('start')}
            </span>
            <div className="text-sm font-mono bg-background shadow-border rounded px-2 py-1">
              {formatPreciseFrameTime(selectedClip.startFrame, fps)}
            </div>
          </div>
          <div>
            <span className="text-xs text-muted-foreground block mb-1">
              {translate('duration')}
            </span>
            <div className="text-sm font-mono bg-background shadow-border rounded px-2 py-1">
              {formatPreciseFrameTime(selectedClip.durationFrames, fps)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <span className="text-xs text-muted-foreground block mb-1">
              {translate('startFrame')}
            </span>
            <Input
              type="number"
              isDisabled={isReadOnly}
              min={0}
              value={selectedClip.startFrame}
              onChange={(e) =>
                handleClipUpdate({
                  startFrame: Math.max(0, Number(e.target.value)),
                })
              }
              className="w-full bg-background shadow-border rounded px-2 py-1 text-sm font-mono"
            />
          </div>
          <div>
            <span className="text-xs text-muted-foreground block mb-1">
              {translate('durationFrames')}
            </span>
            <Input
              type="number"
              isDisabled={isReadOnly}
              min={1}
              value={selectedClip.durationFrames}
              onChange={(e) =>
                handleClipUpdate({
                  durationFrames: Math.max(1, Number(e.target.value)),
                  sourceEndFrame:
                    selectedClip.sourceStartFrame +
                    Math.max(1, Number(e.target.value)),
                })
              }
              className="w-full bg-background shadow-border rounded px-2 py-1 text-sm font-mono"
            />
          </div>
        </div>
      </div>

      {(selectedTrack.type === EditorTrackType.VIDEO ||
        selectedTrack.type === EditorTrackType.AUDIO) && (
        <div className="space-y-2 border-t border-border pt-3">
          <h4 className="text-xs font-semibold text-muted-foreground uppercase">
            {translate('audio')}
          </h4>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground font-normal">
              {translate('trackVolume', { volume: selectedTrack.volume })}
            </Label>
            <Slider
              disabled={isReadOnly}
              min={0}
              max={100}
              step={1}
              value={[selectedTrack.volume]}
              onValueChange={([value]) => handleVolumeUpdate(value)}
            />
          </div>

          {selectedClip.volume !== undefined && (
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs text-muted-foreground font-normal">
                {translate('clipVolume', { volume: selectedClip.volume })}
              </Label>
              <Slider
                disabled={isReadOnly}
                min={0}
                max={100}
                step={1}
                value={[selectedClip.volume]}
                onValueChange={([value]) => handleClipUpdate({ volume: value })}
              />
            </div>
          )}

          <div className="flex gap-2">
            <Toggle
              className="flex-1"
              disabled={isReadOnly}
              onPressedChange={handleToggleMute}
              pressed={selectedTrack.isMuted}
              size="sm"
              variant="outline"
            >
              {selectedTrack.isMuted ? 'Muted' : 'Mute'}
            </Toggle>
            <Toggle
              className="flex-1"
              disabled={isReadOnly}
              onPressedChange={handleToggleLock}
              pressed={selectedTrack.isLocked}
              size="sm"
              variant="outline"
            >
              {selectedTrack.isLocked ? 'Locked' : 'Lock'}
            </Toggle>
          </div>
        </div>
      )}

      {/* Effects summary */}
      {selectedClip.effects.length > 0 && (
        <div className="space-y-2 border-t border-border pt-3">
          <h4 className="text-xs font-semibold text-muted-foreground uppercase">
            {translate('effectsCount', { count: selectedClip.effects.length })}
          </h4>
          <div className="space-y-1">
            {selectedClip.effects.map((effect) => (
              <div
                key={effect.type}
                className="flex items-center justify-between text-xs bg-muted/20 rounded px-2 py-1"
              >
                <span className="capitalize">{effect.type}</span>
                <span className="text-muted-foreground">
                  {effect.intensity}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default EditorPropertiesPanel;
