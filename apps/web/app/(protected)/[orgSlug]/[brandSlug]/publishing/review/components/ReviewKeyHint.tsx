import { Kbd } from '@ui/primitives/kbd';
import type { ReviewKeyHintProps } from '@/props/publishing/review-queue.props';

/** The key that does the same as the button it sits in; a phone has none. */
export default function ReviewKeyHint({ keyName }: ReviewKeyHintProps) {
  return (
    <Kbd
      aria-hidden="true"
      className="hidden bg-current/10 text-current sm:inline-flex"
      size="xs"
      variant="subtle"
    >
      {keyName}
    </Kbd>
  );
}
