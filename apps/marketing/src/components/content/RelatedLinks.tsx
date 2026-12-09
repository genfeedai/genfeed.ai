import type { RelatedLink } from '@data/related-links.data';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import Link from 'next/link';

export interface RelatedLinksProps {
  links: readonly RelatedLink[];
  title?: string;
  className?: string;
}

/**
 * Pages worth visiting next, in the body of the page. The links come from
 * `@data/related-links.data`, which keeps every page reachable from several
 * others without adding to the top bar or the footer.
 */
export default function RelatedLinks({
  className,
  links,
  title = 'Keep exploring',
}: RelatedLinksProps): React.ReactElement | null {
  if (links.length === 0) {
    return null;
  }

  return (
    <nav
      aria-label={title}
      className={`mx-auto w-full max-w-6xl px-6 pb-20 ${className ?? ''}`}
    >
      <Heading as="h2" className="mb-6" size="2xl">
        {title}
      </Heading>
      <GridFrame>
        <GridFrameRow as="ul" columns={3}>
          {links.map((link) => (
            <GridFrameCell as="li" isInteractive key={link.href} padding="none">
              <Link className="block h-full p-5" href={link.href}>
                <Text as="span" className="block" weight="semibold">
                  {link.label}
                </Text>
                <Text as="span" className="mt-1 block" color="muted" size="sm">
                  {link.description}
                </Text>
              </Link>
            </GridFrameCell>
          ))}
        </GridFrameRow>
      </GridFrame>
    </nav>
  );
}
