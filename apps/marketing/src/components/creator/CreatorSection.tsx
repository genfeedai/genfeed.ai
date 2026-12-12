import { ButtonVariant } from '@genfeedai/contracts';
import type { CreatorSectionProps } from '@props/content/creator.props';
import { buttonVariants } from '@ui/primitives/button.variants';
import { Text } from '@ui/typography/text';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';

const VIEW_MORE_CLASS = 'h-12 w-full justify-center rounded-full';

/**
 * One kind of content on the profile: a small label, the first tiles, and a
 * full-width "View more" button to the kind's own view when there is more than
 * the section shows. `total` hides a section with nothing in it.
 */
export default function CreatorSection({
  children,
  href,
  title,
  total,
}: CreatorSectionProps): React.ReactElement | null {
  if (total === 0) {
    return null;
  }

  return (
    <section className="space-y-3">
      <Text as="h2" variant="eyebrow" size="xs" className="px-1">
        {title}
      </Text>
      {children}
      {href ? (
        <Link
          className={buttonVariants({
            className: VIEW_MORE_CLASS,
            variant: ButtonVariant.SECONDARY,
          })}
          href={href}
        >
          View more {title.toLowerCase()}
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      ) : null}
    </section>
  );
}
