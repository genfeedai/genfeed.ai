'use client';

import { CardPadding, CardVariant, ComponentSize } from '@genfeedai/contracts';
import type { DownloadNodeData } from '@genfeedai/contracts/types';
import { Button } from '@genfeedai/ui/primitives/button';
import { InlineMessage } from '@genfeedai/ui/primitives/inline-message';
import { Input } from '@genfeedai/ui/primitives/input';
import LoadingOverlay from '@genfeedai/ui/primitives/loading-overlay';
import Spinner from '@genfeedai/ui/primitives/spinner';
import Card from '@ui/card/Card';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import type { NodeProps } from '@xyflow/react';
import { Clock, Download } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { memo, useCallback, useState } from 'react';
import { useExecutionStore } from '../../stores/execution';
import { useWorkflowStore } from '../../stores/workflow';
import { BaseNode } from '../BaseNode';

const URL_EXTENSION_PATTERN = /\.(\w+)(?:\?.*)?$/;

/**
 * Extract file extension from URL or use fallback based on input type
 */
function getExtensionFromUrl(url: string, inputType: string): string {
  try {
    const urlPath = new URL(url).pathname;
    const match = urlPath.match(URL_EXTENSION_PATTERN);
    if (match) {
      const ext = match[1].toLowerCase();
      // Normalize common extensions
      if (ext === 'jpeg') return 'jpg';
      if (['jpg', 'png', 'webp', 'gif', 'mp4', 'webm', 'mov'].includes(ext)) {
        return ext;
      }
    }
  } catch {
    // Invalid URL, use fallback
  }
  // Fallback based on input type
  if (inputType === 'video') return 'mp4';
  if (inputType === 'image') return 'jpg';
  return 'txt';
}

function DownloadNodeComponent(props: NodeProps) {
  const { id, data } = props;
  const translate = useTranslations('pages.workflows.downloadNode');
  const nodeData = data as DownloadNodeData;
  const updateNodeData = useWorkflowStore((state) => state.updateNodeData);
  const edges = useWorkflowStore((state) => state.edges);
  const isRunning = useExecutionStore((state) => state.isRunning);
  const [isDownloading, setIsDownloading] = useState(false);
  const [failedMedia, setFailedMedia] = useState<string | null>(null);
  const isConnected = edges.some((edge) => edge.target === id);

  // Determine active input (image or video, whichever is connected)
  const activeMedia = nodeData.inputVideo || nodeData.inputImage;
  const activeType = nodeData.inputVideo
    ? 'video'
    : nodeData.inputImage
      ? 'image'
      : null;

  const fileExtension = activeMedia
    ? getExtensionFromUrl(activeMedia, activeType || 'image')
    : 'png';

  const handleFilenameChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      updateNodeData<DownloadNodeData>(id, { outputName: e.target.value });
    },
    [id, updateNodeData],
  );

  const handleDownload = useCallback(async () => {
    if (!activeMedia || isDownloading) return;

    setIsDownloading(true);
    setFailedMedia(null);
    try {
      // Fetch the file as a blob to bypass cross-origin restrictions
      const response = await fetch(activeMedia);
      const blob = await response.blob();

      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `${nodeData.outputName || 'output'}.${fileExtension}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      // Clean up the blob URL
      URL.revokeObjectURL(blobUrl);
    } catch (_error) {
      // A tab opened after the fetch is blocked, so offer the file as a link.
      setFailedMedia(activeMedia);
    } finally {
      setIsDownloading(false);
    }
  }, [activeMedia, nodeData.outputName, fileExtension, isDownloading]);

  return (
    <BaseNode {...props}>
      <div className="flex-1 flex flex-col gap-3 min-h-0">
        {activeMedia ? (
          <>
            {/* Preview */}
            {activeType === 'video' ? (
              <div
                className={
                  'relative aspect-video min-h-[120px] w-full overflow-hidden rounded-md bg-black/20' /* design-system-allow-content-color -- media letterbox and its caption */
                }
              >
                <VideoPlayer
                  src={activeMedia}
                  ariaLabel="Output video preview"
                  className="nodrag nowheel absolute inset-0 size-full overflow-hidden"
                  config={{
                    autoPlay: true,
                    controls: false,
                    loop: true,
                    muted: true,
                    playsInline: true,
                    preload: 'metadata',
                  }}
                />
                {nodeData.status === 'processing' && (
                  <LoadingOverlay message="Processing…" tone="media" />
                )}
              </div>
            ) : activeType === 'image' ? (
              <div
                className={
                  'relative aspect-[4/3] min-h-[120px] w-full overflow-hidden rounded-md bg-black/20' /* design-system-allow-content-color -- media letterbox and its caption */
                }
              >
                <Image
                  src={activeMedia}
                  alt="Output"
                  fill
                  sizes="300px"
                  className="object-contain cursor-pointer"
                  unoptimized
                />
                {nodeData.status === 'processing' && (
                  <LoadingOverlay message="Processing…" tone="media" />
                )}
              </div>
            ) : (
              <Card
                className="min-h-[60px] flex-1 overflow-y-auto"
                padding={CardPadding.SM}
                variant={CardVariant.INSET}
              >
                <p className="text-sm">{String(activeMedia)}</p>
              </Card>
            )}

            {/* Editable filename */}
            <div className="flex items-center gap-1">
              <Input
                value={nodeData.outputName || 'output'}
                onChange={handleFilenameChange}
                className="flex-1"
                placeholder="filename"
              />
              <span className="text-xs text-muted-foreground">
                .{fileExtension}
              </span>
            </div>

            {/* Download button */}
            <Button
              withWrapper={false}
              className="w-full"
              onClick={handleDownload}
              disabled={isDownloading}
            >
              {isDownloading ? (
                <Spinner size={ComponentSize.SM} />
              ) : (
                <Download className="size-4" />
              )}
              {isDownloading ? 'Downloading…' : 'Download'}
            </Button>
            {failedMedia === activeMedia && (
              <InlineMessage size="xs" tone="error">
                {translate('failed')}{' '}
                <a
                  className="underline"
                  href={activeMedia}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  {translate('openFile')}
                </a>
              </InlineMessage>
            )}
          </>
        ) : isConnected && isRunning ? (
          <div
            className={
              'relative flex h-20 flex-col items-center justify-center bg-black/20' /* design-system-allow-content-color -- media letterbox and its caption */
            }
          >
            <div className="flex flex-col items-center gap-2">
              <Spinner size={ComponentSize.XL} tone="primary" />
              <span
                className={
                  'text-xs text-white/80' /* design-system-allow-content-color -- media letterbox and its caption */
                }
              >
                Generating…
              </span>
            </div>
          </div>
        ) : isConnected ? (
          <div className="flex h-20 flex-col items-center justify-center text-muted-foreground">
            <Clock className="mb-2 size-5 opacity-30" />
            <span className="text-xs">Waiting for input…</span>
            <span className="mt-1 text-2xs opacity-60">
              Run workflow to generate
            </span>
          </div>
        ) : (
          <div className="flex h-20 flex-col items-center justify-center text-muted-foreground">
            <Download className="mb-2 size-5 opacity-30" />
            <span className="text-xs">Connect image or video</span>
          </div>
        )}
      </div>
    </BaseNode>
  );
}

export const DownloadNode = memo(DownloadNodeComponent);
