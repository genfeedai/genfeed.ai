import PlatformPreview from '@ui/posts/platform-preview/PlatformPreview';
import { Skeleton } from '@ui/primitives/skeleton';
import type { FirstDraftsPostSlotProps } from '@/features/onboarding/props/first-drafts.props';

const PORTRAIT_SIZE = { height: 1000, width: 800 };
const LANDSCAPE_SIZE = { height: 720, width: 1280 };

/**
 * A post that is not written yet: the channel's own preview with its media
 * still to come. Compact beside the plan tiles, full size on the posts step
 * while the post is being written.
 */
export default function PostSlot({
  avatarUrl,
  brandName,
  isFull = false,
  label,
  platform,
}: FirstDraftsPostSlotProps) {
  const size = platform === 'instagram' ? PORTRAIT_SIZE : LANDSCAPE_SIZE;
  return (
    <div
      className={isFull ? 'min-w-0' : 'min-w-0 opacity-80'}
      data-testid={`onboarding-slot-${platform}`}
    >
      <PlatformPreview
        {...(isFull ? {} : { presentation: 'compact' as const })}
        renderMedia={() => <Skeleton className="absolute inset-0 size-full" />}
        showValidation={false}
        statusLabel={label}
        target={{
          author: { avatarUrl, name: brandName },
          caption: '',
          id: `slot-${platform}`,
          media: [
            {
              id: `slot-${platform}-media`,
              kind: 'image',
              ...(isFull ? size : {}),
            },
          ],
          platform,
        }}
      />
    </div>
  );
}
