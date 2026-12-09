'use client';

import { ButtonVariant, EditorTrackType } from '@genfeedai/contracts';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Toggle } from '@ui/primitives/toggle';
import { useTranslations } from 'next-intl';
import { useCallback, useRef, useState } from 'react';
import type {
  ClipBlockProps,
  EditorTimelineProps,
  TrackRowProps,
} from '@/features/studio/props/editor-timeline.props';
import { formatTimelineFrameTime } from './editor-time-format.util';

function TimeRuler({
  totalFrames,
  fps,
  zoom,
}: {
  totalFrames: number;
  fps: number;
  zoom: number;
}) {
  const markers: { frame: number; label: string; major: boolean }[] = [];

  const secondFrames = fps;
  const interval =
    zoom > 2 ? secondFrames : zoom > 0.5 ? secondFrames * 5 : secondFrames * 10;

  for (let frame = 0; frame <= totalFrames; frame += interval) {
    markers.push({
      frame,
      label: formatTimelineFrameTime(frame, fps),
      major: frame % (secondFrames * 5) === 0,
    });
  }

  return (
    <div
      className="relative h-6 border-b border-border bg-muted/50"
      style={{ width: `${totalFrames * zoom}px` }}
    >
      {markers.map((marker) => (
        <div
          key={marker.frame}
          className="absolute top-0 flex flex-col items-center"
          style={{ left: `${marker.frame * zoom}px` }}
        >
          <div
            className={`w-px ${marker.major ? 'h-4 bg-foreground/60' : 'h-2 bg-foreground/20'}`}
          />
          {marker.major && (
            <span className="text-2xs text-muted-foreground whitespace-nowrap">
              {marker.label}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function TrackRow({
  track,
  zoom,
  isReadOnly,
  selectedClipId,
  onTrackUpdate,
  onClipSelect,
  onClipMove,
  onClipResize,
}: TrackRowProps) {
  const trackLabel =
    track.type === EditorTrackType.VIDEO
      ? 'Video'
      : track.type === EditorTrackType.AUDIO
        ? 'Audio'
        : 'Text';

  return (
    <div className="flex border-b border-border">
      {/* Track header */}
      <div className="flex w-48 shrink-0 items-center gap-2 border-r border-border bg-card px-3 py-2">
        <Badge variant="secondary">{trackLabel}</Badge>
        <span className="truncate text-sm font-medium">{track.name}</span>
        <div className="ml-auto flex items-center gap-1">
          <Toggle
            disabled={isReadOnly}
            pressed={track.isMuted}
            onPressedChange={(isMuted) => onTrackUpdate({ isMuted })}
            size="sm"
            aria-label={track.isMuted ? 'Unmute' : 'Mute'}
            title={track.isMuted ? 'Unmute' : 'Mute'}
          >
            {track.isMuted ? 'Muted' : 'Mute'}
          </Toggle>
          <Toggle
            disabled={isReadOnly}
            pressed={track.isLocked}
            onPressedChange={(isLocked) => onTrackUpdate({ isLocked })}
            size="sm"
            aria-label={track.isLocked ? 'Unlock' : 'Lock'}
            title={track.isLocked ? 'Unlock' : 'Lock'}
          >
            {track.isLocked ? 'Locked' : 'Lock'}
          </Toggle>
        </div>
      </div>

      {/* Track content area */}
      <div className="relative h-16 flex-1 bg-muted/20">
        {track.clips.map((clip) => (
          <ClipBlock
            key={clip.id}
            clip={clip}
            trackType={track.type}
            zoom={zoom}
            isSelected={selectedClipId === clip.id}
            isLocked={track.isLocked || isReadOnly}
            onSelect={() => onClipSelect(clip.id)}
            onMove={(newFrame) => onClipMove(clip.id, newFrame)}
            onResize={(newDuration, fromStart) =>
              onClipResize(clip.id, newDuration, fromStart)
            }
          />
        ))}
      </div>
    </div>
  );
}

function ClipBlock({
  clip,
  trackType,
  zoom,
  isSelected,
  isLocked,
  onSelect,
  onMove,
  onResize,
}: ClipBlockProps) {
  const translateText = useTranslations('pages.studioEditorPanels.timeline');

  const clipRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState<'start' | 'end' | null>(null);
  const dragStartRef = useRef({ duration: 0, startFrame: 0, x: 0 });

  const handleMouseDown = useCallback(
    (e: React.MouseEvent, type: 'move' | 'resize-start' | 'resize-end') => {
      if (isLocked) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      onSelect();

      dragStartRef.current = {
        duration: clip.durationFrames,
        startFrame: clip.startFrame,
        x: e.clientX,
      };

      if (type === 'move') {
        setIsDragging(true);
      } else {
        setIsResizing(type === 'resize-start' ? 'start' : 'end');
      }

      const handleMouseMove = (e: MouseEvent) => {
        const deltaX = e.clientX - dragStartRef.current.x;
        const deltaFrames = Math.round(deltaX / zoom);

        if (type === 'move') {
          const newStart = Math.max(
            0,
            dragStartRef.current.startFrame + deltaFrames,
          );
          onMove(newStart);
        } else if (type === 'resize-start') {
          const newDuration = Math.max(
            1,
            dragStartRef.current.duration - deltaFrames,
          );
          onResize(newDuration, true);
        } else {
          const newDuration = Math.max(
            1,
            dragStartRef.current.duration + deltaFrames,
          );
          onResize(newDuration, false);
        }
      };

      const handleMouseUp = () => {
        setIsDragging(false);
        setIsResizing(null);
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [
      clip.startFrame,
      clip.durationFrames,
      zoom,
      isLocked,
      onSelect,
      onMove,
      onResize,
    ],
  );

  const bgColor =
    trackType === EditorTrackType.VIDEO
      ? 'bg-foreground/70'
      : trackType === EditorTrackType.AUDIO
        ? 'bg-foreground/50'
        : 'bg-foreground/20';

  return (
    /* biome-ignore lint/a11y/useSemanticElements: complex drag-and-drop timeline clip with nested resize handles */
    <div
      ref={clipRef}
      role="button"
      tabIndex={-1}
      aria-label={translateText('timelineClip')}
      className={`absolute top-1 bottom-1 ${bgColor} ${
        isSelected ? 'ring-2 ring-primary ring-offset-1' : ''
      } ${isDragging || isResizing ? 'opacity-80' : ''} ${
        isLocked ? 'cursor-not-allowed opacity-60' : 'cursor-move'
      }`}
      style={{
        left: `${clip.startFrame * zoom}px`,
        minWidth: '20px',
        width: `${clip.durationFrames * zoom}px`,
      }}
      onMouseDown={(e) => handleMouseDown(e, 'move')}
    >
      {/* Resize handles */}
      {!isLocked && (
        <>
          <Button
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
            tabIndex={-1}
            ariaLabel={translateText('resizeClipStart')}
            className={
              'absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/20' // design-system-allow-content-color
            }
            onMouseDown={(e) => handleMouseDown(e, 'resize-start')}
          />
          <Button
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
            tabIndex={-1}
            ariaLabel={translateText('resizeClipEnd')}
            className={
              'absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/20' // design-system-allow-content-color
            }
            onMouseDown={(e) => handleMouseDown(e, 'resize-end')}
          />
        </>
      )}

      {/* Clip thumbnail/preview */}
      {clip.thumbnailUrl && clip.durationFrames * zoom > 40 && (
        <div
          className="absolute left-2 top-1 bottom-1 w-10 bg-cover bg-center"
          style={{ backgroundImage: `url(${clip.thumbnailUrl})` }}
        />
      )}

      {/* Clip label */}
      {clip.durationFrames * zoom > 60 && (
        <span
          className={
            'absolute left-14 top-1/2 -translate-y-1/2 truncate text-xs text-white font-medium px-1' // design-system-allow-content-color
          }
        >
          {clip.textOverlay?.text || 'Clip'}
        </span>
      )}
    </div>
  );
}

function EditorTimeline({
  tracks,
  currentFrame,
  totalFrames,
  fps,
  zoom,
  isReadOnly = false,
  onSeek,
  onTrackUpdate,
  onClipMove,
  onClipResize,
  onClipSelect,
  selectedClipId,
}: EditorTimelineProps) {
  const translateText = useTranslations('pages.studioEditorPanels.timeline');

  const containerRef = useRef<HTMLDivElement>(null);
  const [_isDraggingPlayhead, setIsDraggingPlayhead] = useState(false);

  const handleTimelineClick = useCallback(
    (e: React.MouseEvent) => {
      if (!containerRef.current) {
        return;
      }
      const rect = containerRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left + containerRef.current.scrollLeft - 192; // 192 = track header width
      const frame = Math.max(0, Math.min(totalFrames, Math.round(x / zoom)));
      onSeek(frame);
    },
    [totalFrames, zoom, onSeek],
  );

  const handlePlayheadDrag = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setIsDraggingPlayhead(true);

      const handleMouseMove = (e: MouseEvent) => {
        if (!containerRef.current) {
          return;
        }
        const rect = containerRef.current.getBoundingClientRect();
        const x = e.clientX - rect.left + containerRef.current.scrollLeft - 192;
        const frame = Math.max(0, Math.min(totalFrames, Math.round(x / zoom)));
        onSeek(frame);
      };

      const handleMouseUp = () => {
        setIsDraggingPlayhead(false);
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [totalFrames, zoom, onSeek],
  );

  return (
    <div
      ref={containerRef}
      className="relative flex flex-col overflow-auto border border-border bg-background"
    >
      {/* Time ruler row */}
      <div className="flex sticky top-0 z-20 bg-background">
        <div className="w-48 shrink-0 border-r border-b border-border bg-card px-3 py-1">
          <span className="text-xs text-muted-foreground">
            {formatTimelineFrameTime(currentFrame, fps)}
          </span>
        </div>
        <Button
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
          className="flex-1 relative text-left"
          onClick={handleTimelineClick}
          ariaLabel={translateText('timelineRulerClickToSeek')}
        >
          <TimeRuler totalFrames={totalFrames} fps={fps} zoom={zoom} />
        </Button>
      </div>

      {/* Tracks */}
      <div className="relative">
        {tracks.map((track) => (
          <TrackRow
            key={track.id}
            track={track}
            zoom={zoom}
            isReadOnly={isReadOnly}
            selectedClipId={selectedClipId}
            onTrackUpdate={(updates) => onTrackUpdate(track.id, updates)}
            onClipSelect={(clipId) => onClipSelect(track.id, clipId)}
            onClipMove={(clipId, frame) => onClipMove(track.id, clipId, frame)}
            onClipResize={(clipId, duration, fromStart) =>
              onClipResize(track.id, clipId, duration, fromStart)
            }
          />
        ))}

        {/* Playhead */}
        <Button
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
          tabIndex={-1}
          ariaLabel={translateText('timelinePlayhead')}
          className="absolute top-0 bottom-0 w-0.5 bg-foreground z-10 cursor-ew-resize"
          style={{ left: `${192 + currentFrame * zoom}px` }}
          onMouseDown={handlePlayheadDrag}
        >
          <div className="absolute -top-1 left-1/2 -translate-x-1/2 size-3 bg-foreground rounded-full" />
        </Button>
      </div>

      {/* Empty state */}
      {tracks.length === 0 && (
        <div className="flex items-center justify-center h-32 text-muted-foreground">
          {translateText('noTracksAddAVideo')}
        </div>
      )}
    </div>
  );
}

export default EditorTimeline;
