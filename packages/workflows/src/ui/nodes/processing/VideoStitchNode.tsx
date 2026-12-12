'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
  ComponentSize,
} from '@genfeedai/contracts';
import type {
  AudioCodec,
  TransitionType,
  VideoStitchNodeData,
} from '@genfeedai/contracts/types';
import { NodeStatusEnum } from '@genfeedai/contracts/types';
import { Button } from '@genfeedai/ui/primitives/button';
import { Checkbox } from '@genfeedai/ui/primitives/checkbox';
import { Label } from '@genfeedai/ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@genfeedai/ui/primitives/select';
import { Slider } from '@genfeedai/ui/primitives/slider';
import Spinner from '@genfeedai/ui/primitives/spinner';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import type { NodeProps } from '@xyflow/react';
import { Layers, RefreshCw, Zap } from 'lucide-react';
import { memo, useCallback } from 'react';
import { useExecutionStore } from '../../stores/execution';
import { useWorkflowStore } from '../../stores/workflow';
import { BaseNode } from '../BaseNode';

const TRANSITIONS: { value: TransitionType; label: string }[] = [
  { label: 'Cut (No transition)', value: 'cut' },
  { label: 'Crossfade', value: 'crossfade' },
  { label: 'Fade to Black', value: 'fade' },
  { label: 'Wipe', value: 'wipe' },
];

const AUDIO_CODECS: { value: AudioCodec; label: string; hint: string }[] = [
  { hint: 'Best compatibility', label: 'AAC', value: 'aac' },
  { hint: 'Legacy fallback', label: 'MP3', value: 'mp3' },
];

function VideoStitchNodeComponent(props: NodeProps) {
  const { id, data } = props;
  const nodeData = data as VideoStitchNodeData;
  const inputVideos = nodeData.inputVideos ?? [];
  const updateNodeData = useWorkflowStore((state) => state.updateNodeData);
  const executeNode = useExecutionStore((state) => state.executeNode);

  const handleTransitionChange = useCallback(
    (value: string) => {
      updateNodeData<VideoStitchNodeData>(id, {
        transitionType: value as TransitionType,
      });
    },
    [id, updateNodeData],
  );

  const handleDurationChange = useCallback(
    ([value]: number[]) => {
      updateNodeData<VideoStitchNodeData>(id, {
        transitionDuration: value,
      });
    },
    [id, updateNodeData],
  );

  const handleLoopToggle = useCallback(
    (checked: boolean | 'indeterminate') => {
      if (typeof checked === 'boolean') {
        updateNodeData<VideoStitchNodeData>(id, {
          seamlessLoop: checked,
        });
      }
    },
    [id, updateNodeData],
  );

  const handleAudioCodecChange = useCallback(
    (value: string) => {
      updateNodeData<VideoStitchNodeData>(id, {
        audioCodec: value as AudioCodec,
      });
    },
    [id, updateNodeData],
  );

  const handleQualityToggle = useCallback(
    (checked: boolean | 'indeterminate') => {
      if (typeof checked === 'boolean') {
        updateNodeData<VideoStitchNodeData>(id, {
          outputQuality: checked ? 'draft' : 'full',
        });
      }
    },
    [id, updateNodeData],
  );

  const handleProcess = useCallback(() => {
    updateNodeData(id, { status: NodeStatusEnum.PROCESSING });
    executeNode(id);
  }, [id, executeNode, updateNodeData]);

  return (
    <BaseNode {...props}>
      <div className="space-y-3">
        <Card
          gap={CardGap.NONE}
          padding={CardPadding.SM}
          variant={CardVariant.INSET}
        >
          <div className="text-xs text-muted-foreground">
            Input Videos: {inputVideos.length}
          </div>
          {inputVideos.length > 0 && (
            <div className="mt-1 flex gap-1 flex-wrap">
              {inputVideos.map((video, index) => (
                <CardIcon
                  key={video}
                  tone="primary"
                  size="xs"
                  icon={index + 1}
                />
              ))}
            </div>
          )}
        </Card>

        <div>
          <Label
            className="text-xs text-muted-foreground font-normal"
            htmlFor={`video-stitch-transition-${id}`}
          >
            Transition
          </Label>
          <Select
            value={nodeData.transitionType}
            onValueChange={handleTransitionChange}
          >
            <SelectTrigger
              id={`video-stitch-transition-${id}`}
              className="nodrag h-8 w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TRANSITIONS.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Transition Duration */}
        {nodeData.transitionType !== 'cut' && (
          <div>
            <div
              className="text-xs text-muted-foreground"
              id={`video-stitch-duration-${id}`}
            >
              Duration: {nodeData.transitionDuration.toFixed(1)}s
            </div>
            <Slider
              aria-labelledby={`video-stitch-duration-${id}`}
              value={[nodeData.transitionDuration]}
              min={0.1}
              max={2}
              step={0.1}
              onValueChange={handleDurationChange}
              className="nodrag w-full"
            />
          </div>
        )}

        {/* Seamless Loop Toggle */}
        <div className="flex items-center gap-2 nodrag">
          <Checkbox
            id={`seamless-loop-${id}`}
            checked={nodeData.seamlessLoop}
            onCheckedChange={handleLoopToggle}
          />
          <Label
            htmlFor={`seamless-loop-${id}`}
            className="text-foreground cursor-pointer font-normal"
          >
            Seamless Loop
          </Label>
        </div>

        {/* Audio Codec */}
        <div>
          <Label
            className="text-xs text-muted-foreground font-normal"
            htmlFor={`video-stitch-audio-codec-${id}`}
          >
            Audio Codec
          </Label>
          <Select
            value={nodeData.audioCodec}
            onValueChange={handleAudioCodecChange}
          >
            <SelectTrigger
              id={`video-stitch-audio-codec-${id}`}
              className="nodrag h-8 w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {AUDIO_CODECS.map((codec) => (
                <SelectItem key={codec.value} value={codec.value}>
                  {codec.label} - {codec.hint}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Draft Quality Toggle */}
        <div className="flex items-center gap-2 nodrag">
          <Checkbox
            id={`draft-quality-${id}`}
            checked={nodeData.outputQuality === 'draft'}
            onCheckedChange={handleQualityToggle}
          />
          <Label
            htmlFor={`draft-quality-${id}`}
            className="text-sm text-foreground cursor-pointer flex items-center gap-1 font-normal leading-normal"
          >
            <Zap className="size-3.5" />
            Draft Quality
          </Label>
          {nodeData.outputQuality === 'draft' && (
            <span className="text-xs text-muted-foreground">
              (720p, faster)
            </span>
          )}
        </div>

        {/* Output Preview */}
        {nodeData.outputVideo && (
          <div className="relative">
            <VideoPlayer
              src={nodeData.outputVideo}
              ariaLabel="Stitched video output"
              mediaClassName="object-cover"
              className="nodrag nowheel w-full h-20 rounded overflow-hidden"
              config={{
                autoPlay: false,
                controls: true,
                loop: nodeData.seamlessLoop,
                muted: false,
                playsInline: true,
                preload: 'metadata',
              }}
            />
            <Button
              withWrapper={false}
              variant={ButtonVariant.OVERLAY}
              size={ButtonSize.ICON}
              onClick={handleProcess}
              disabled={nodeData.status === 'processing'}
              className="absolute top-1 right-1 size-6"
            >
              <RefreshCw className="size-3.5" />
            </Button>
          </div>
        )}

        {/* Process Button */}
        {!nodeData.outputVideo && (
          <Button
            withWrapper={false}
            variant={ButtonVariant.DEFAULT}
            size={ButtonSize.SM}
            onClick={handleProcess}
            disabled={
              inputVideos.length < 2 || nodeData.status === 'processing'
            }
            className="w-full"
          >
            {nodeData.status === 'processing' ? (
              <Spinner size={ComponentSize.SM} />
            ) : (
              <Layers className="size-4" />
            )}
            {nodeData.status === 'processing'
              ? 'Stitching...'
              : 'Stitch Videos'}
          </Button>
        )}

        {inputVideos.length < 2 && !nodeData.outputVideo && (
          <div className="text-xs text-muted-foreground text-center">
            Connect at least 2 videos to stitch
          </div>
        )}
      </div>
    </BaseNode>
  );
}

export const VideoStitchNode = memo(VideoStitchNodeComponent);
