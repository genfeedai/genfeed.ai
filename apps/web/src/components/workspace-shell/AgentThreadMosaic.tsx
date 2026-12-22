import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { canOptimizeImageSource } from '@genfeedai/utils/media/image-optimization.util';
import Image from 'next/image';
import type { AgentThreadMosaicProps } from '@/components/workspace-shell/props/agent-threads-panel.props';

/** Two to four pictures in one frame; the last says how many more there are. */
export default function AgentThreadMosaic({
  assets,
  count,
}: AgentThreadMosaicProps) {
  const hiddenCount = count - assets.length;

  return (
    <span
      className={cn(
        'absolute inset-0 grid grid-cols-2 gap-0.5 bg-menu',
        assets.length > 2 && 'grid-rows-2',
      )}
      data-testid="agent-thread-picture-mosaic"
    >
      {assets.map(({ thumbnailUrl, url }, index) => (
        <span
          className={cn(
            'relative overflow-hidden bg-border',
            assets.length === 3 && index === 0 && 'row-span-2',
          )}
          key={url}
        >
          <Image
            alt=""
            className="object-cover"
            fill
            sizes="28px"
            src={thumbnailUrl ?? url}
            unoptimized={!canOptimizeImageSource(thumbnailUrl ?? url)}
          />
          {hiddenCount > 0 && index === assets.length - 1 ? (
            <span
              className={
                'absolute inset-0 flex items-center justify-center bg-black/60 text-2xs font-semibold tabular-nums text-white' /* design-system-allow-content-color -- sits on media */
              }
            >
              +{hiddenCount}
            </span>
          ) : null}
        </span>
      ))}
    </span>
  );
}
