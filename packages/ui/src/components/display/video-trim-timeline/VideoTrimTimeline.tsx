'use client';

import { ComponentSize } from '@genfeedai/contracts';
import { formatMinutesSeconds } from '@genfeedai/helpers/formatting/duration/duration.helper';
import type { VideoTrimTimelineProps } from '@genfeedai/props/ui/media/video-trim-timeline.props';
import { Alert } from '@ui/primitives/alert';
import { Slider } from '@ui/primitives/slider';
import Spinner from '@ui/primitives/spinner';
import { useMemo } from 'react';

export default function VideoTrimTimeline({
  videoDuration,
  startTime,
  endTime,
  thumbnails,
  isGeneratingThumbnails,
  onRangeChange,
}: VideoTrimTimelineProps) {
  const trimDuration = endTime - startTime;

  // Generate marks for the timeline
  const marks = useMemo(() => {
    const marksObj: Record<number, string> = {};
    const intervals = 5; // Show 5 time markers

    for (let i = 0; i <= intervals; i++) {
      const time = (videoDuration / intervals) * i;
      marksObj[time] = formatMinutesSeconds(time);
    }

    return marksObj;
  }, [videoDuration]);

  return (
    <div className="w-full space-y-4">
      <div className="relative w-full h-20 overflow-hidden bg-muted">
        {isGeneratingThumbnails ? (
          <div className="flex items-center justify-center h-full">
            <Spinner size={ComponentSize.SM} />
            <span className="ml-2 text-sm">Generating timeline…</span>
          </div>
        ) : thumbnails.length > 0 ? (
          <div className="flex h-full">
            {thumbnails.map((thumbnail) => (
              <div
                key={thumbnail.dataUrl}
                className="flex-1 h-full bg-cover bg-center border-r border-white/10 last:border-r-0"
                style={{
                  backgroundImage: `url(${thumbnail.dataUrl})`,
                }}
              />
            ))}
          </div>
        ) : (
          <div className="flex items-center justify-center h-full text-sm text-foreground/60">
            No thumbnails available
          </div>
        )}

        {/* Overlay showing selected range */}
        <div
          className="absolute top-0 bottom-0 bg-primary/20 border-l-2 border-r-2 border-primary pointer-events-none"
          style={{
            left: `${(startTime / videoDuration) * 100}%`,
            right: `${((videoDuration - endTime) / videoDuration) * 100}%`,
          }}
        />
      </div>

      <div className="px-2">
        <Slider
          min={0}
          max={videoDuration}
          step={0.1}
          value={[startTime, endTime]}
          onValueChange={(values) => {
            const nextStart = values[0];
            const nextEnd = values[1];
            if (nextStart === undefined || nextEnd === undefined) {
              return;
            }
            onRangeChange([nextStart, nextEnd]);
          }}
          className="h-8"
        />
        <div className="mt-1 flex justify-between text-xs text-foreground/60">
          {Object.entries(marks).map(([time, label]) => (
            <span key={time} className="tabular-nums">
              {label}
            </span>
          ))}
        </div>
      </div>

      {/* Time Display */}
      <div className="flex items-center justify-between text-sm">
        <div className="flex items-center gap-4">
          <div>
            <span className="text-foreground/60">Start:</span>
            <span className="ml-2 font-mono font-semibold tabular-nums">
              {formatMinutesSeconds(startTime)}
            </span>
          </div>
          <div>
            <span className="text-foreground/60">End:</span>
            <span className="ml-2 font-mono font-semibold tabular-nums">
              {formatMinutesSeconds(endTime)}
            </span>
          </div>
        </div>
        <div>
          <span className="text-foreground/60">Duration:</span>
          {/* ui-guard-allow:inline-message-hand-built -- tinted duration value, not a message */}
          <span
            className={`ml-2 font-mono font-semibold tabular-nums ${
              trimDuration < 2 || trimDuration > 15
                ? 'text-destructive'
                : 'text-success'
            }`}
          >
            {formatMinutesSeconds(trimDuration)}
          </span>
        </div>
      </div>

      {/* Validation Message */}
      {(trimDuration < 2 || trimDuration > 15) && (
        <Alert variant="warning" className="text-sm">
          Clip duration must be between 2 and 15 seconds
        </Alert>
      )}

      {/* Instructions */}
      <div className="text-xs text-foreground/60 text-center">
        Drag the handles to select a 2-15 second clip
      </div>
    </div>
  );
}
