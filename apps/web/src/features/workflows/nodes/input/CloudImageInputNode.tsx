'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { BaseNode } from '@genfeedai/workflows/ui/nodes';
import {
  selectUpdateNodeData,
  useWorkflowStore,
} from '@genfeedai/workflows/ui/stores';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { Input } from '@ui/primitives/input';
import { OptionSelect } from '@ui/primitives/option-select';
import type { NodeProps } from '@xyflow/react';
import Image from 'next/image';
import { memo, useCallback, useMemo, useState } from 'react';
import { HelpText } from '@/features/workflows/components/ui/status';
import {
  buildWorkflowMediaNodePatch,
  clearCurrentWorkflowMedia,
  createWorkflowMediaSelectionConfig,
  createWorkflowMediaUrlConfig,
  getWorkflowMediaConfig,
  setWorkflowMediaSource,
  type WorkflowMediaSource,
} from '@/features/workflows/nodes/input/media-picker';
import { useWorkflowMediaPicker } from '@/features/workflows/nodes/input/useWorkflowMediaPicker';
import { useWorkflowMediaPreviewUrl } from '@/features/workflows/nodes/input/useWorkflowMediaPreviewUrl';

const IMAGE_SOURCE_OPTIONS: Array<{
  value: WorkflowMediaSource;
  label: string;
}> = [
  { label: 'Library', value: 'library' },
  { label: 'Brand References', value: 'brand-references' },
  { label: 'URL', value: 'url' },
];

function ImageIcon({
  className = 'h-4 w-4',
}: {
  className?: string;
}): React.JSX.Element {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <polyline points="21,15 16,10 5,21" />
    </svg>
  );
}

function CloudImageInputNodeComponent(props: NodeProps): React.JSX.Element {
  const { data, id } = props;
  const updateNodeData = useWorkflowStore(selectUpdateNodeData);
  const openPicker = useWorkflowMediaPicker('image');
  const mediaConfig = useMemo(
    () => getWorkflowMediaConfig(data, 'image'),
    [data],
  );
  const [urlValue, setUrlValue] = useState(mediaConfig.url ?? '');

  const previewUrl = useWorkflowMediaPreviewUrl('image', mediaConfig);

  const applyConfig = useCallback(
    (nextConfig: ReturnType<typeof getWorkflowMediaConfig>) => {
      updateNodeData(id, buildWorkflowMediaNodePatch('image', nextConfig));
    },
    [id, updateNodeData],
  );

  const handleSourceChange = useCallback(
    (source: string) => {
      applyConfig(
        setWorkflowMediaSource(mediaConfig, source as WorkflowMediaSource),
      );
    },
    [applyConfig, mediaConfig],
  );

  const handleLoadUrl = useCallback(() => {
    const trimmedUrl = urlValue.trim();
    if (trimmedUrl.length === 0) {
      return;
    }

    applyConfig(createWorkflowMediaUrlConfig(mediaConfig, trimmedUrl));
  }, [applyConfig, mediaConfig, urlValue]);

  const handleSelectMedia = useCallback(() => {
    if (mediaConfig.source === 'url') {
      return;
    }

    const selectionSource = mediaConfig.source;

    openPicker({
      onPick: (selection) => {
        if (!selection) {
          return;
        }

        applyConfig(
          createWorkflowMediaSelectionConfig(
            mediaConfig,
            selectionSource,
            selection,
          ),
        );
      },
      selectedItemId: mediaConfig.itemId,
      selectedReferenceIds:
        selectionSource === 'brand-references' && mediaConfig.itemId
          ? [mediaConfig.itemId]
          : [],
      source: selectionSource,
    });
  }, [applyConfig, mediaConfig, openPicker]);

  const handleClear = useCallback(() => {
    applyConfig(clearCurrentWorkflowMedia(mediaConfig));
  }, [applyConfig, mediaConfig]);

  const pickerLabel =
    mediaConfig.source === 'brand-references'
      ? 'Select Reference'
      : 'Select Media';

  return (
    <BaseNode
      {...props}
      title="Image"
      titleElement={
        <div className="flex items-center gap-2">
          <ImageIcon />
          <span>Image</span>
        </div>
      }
    >
      <div className="space-y-3">
        <FormControl label="Source">
          <OptionSelect
            ariaLabel="Image source"
            onValueChange={handleSourceChange}
            options={IMAGE_SOURCE_OPTIONS}
            value={mediaConfig.source}
          />
        </FormControl>

        {mediaConfig.source === 'url' ? (
          <div key={mediaConfig.url ?? ''} className="space-y-2">
            <Input
              aria-label="Image URL"
              label="Image URL"
              placeholder="https://..."
              value={urlValue}
              onChange={(event) => setUrlValue(event.target.value)}
            />
            <div className="flex gap-2">
              <Button
                className="w-full"
                size={ButtonSize.SM}
                textTransform="none"
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
                onClick={handleLoadUrl}
                disabled={urlValue.trim().length === 0}
              >
                Load URL
              </Button>
              {mediaConfig.resolvedUrl && (
                <Button
                  size={ButtonSize.SM}
                  textTransform="none"
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                  onClick={handleClear}
                >
                  Clear
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            <Button
              className="w-full"
              size={ButtonSize.SM}
              textTransform="none"
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
              onClick={handleSelectMedia}
            >
              {pickerLabel}
            </Button>
            {mediaConfig.resolvedUrl && (
              <Button
                size={ButtonSize.SM}
                textTransform="none"
                variant={ButtonVariant.GHOST}
                withWrapper={false}
                onClick={handleClear}
              >
                Clear
              </Button>
            )}
          </div>
        )}

        {previewUrl ? (
          <div className="space-y-2">
            <div
              className={
                'overflow-hidden rounded bg-black/20' // design-system-allow-content-color -- media letterbox
              }
            >
              <Image
                unoptimized
                src={previewUrl}
                alt={mediaConfig.label ?? 'Selected image'}
                className="h-28 w-full object-contain outline-media"
                width={800}
                height={600}
              />
            </div>
            <div className="space-y-1 text-2xs text-muted-foreground">
              {mediaConfig.label && <p>{mediaConfig.label}</p>}
              {mediaConfig.dimensions && (
                <p>
                  {mediaConfig.dimensions.width}x{mediaConfig.dimensions.height}
                </p>
              )}
              {mediaConfig.itemId && (
                <p className="break-all">Item ID: {mediaConfig.itemId}</p>
              )}
            </div>
          </div>
        ) : (
          <HelpText>
            {mediaConfig.source === 'brand-references'
              ? 'Pick a brand reference from the gallery.'
              : mediaConfig.source === 'url'
                ? 'Paste a direct image URL.'
                : 'Pick an image from the gallery.'}
          </HelpText>
        )}
      </div>
    </BaseNode>
  );
}

export const CloudImageInputNode = memo(CloudImageInputNodeComponent);
