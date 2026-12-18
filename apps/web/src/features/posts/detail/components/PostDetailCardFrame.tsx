import { CardGap, CardPadding } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import type { PostDetailCardFrameProps } from '@/features/posts/props/post-detail-card-frame.props';

/** The bordered card of one post in the thread, written or still to write. */
export default function PostDetailCardFrame({
  children,
  footer,
  isFocused = false,
  position,
}: PostDetailCardFrameProps) {
  return (
    <Card padding={CardPadding.NONE} gap={CardGap.NONE}>
      <div className="flex items-start gap-3 p-4">
        {position === undefined ? null : (
          <CardIcon
            className="transition-colors duration-200"
            tone={isFocused ? 'inverse' : 'neutral'}
            size="sm"
            shape="full"
            icon={position}
          />
        )}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {footer}
    </Card>
  );
}
