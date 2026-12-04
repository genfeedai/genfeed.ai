import { ButtonVariant } from '@genfeedai/contracts';
import type { CreatorSectionProps } from '@props/content/creator.props';
import { Button } from '@ui/primitives/button';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';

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
      <h2 className="px-1 text-xs font-medium uppercase tracking-[0.18em] text-foreground/50">
        {title}
      </h2>
      {children}
      {href ? (
        <Button
          asChild
          className="h-12 w-full justify-center rounded-full"
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          <Link href={href}>
            View more {title.toLowerCase()}
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </Button>
      ) : null}
    </section>
  );
}
