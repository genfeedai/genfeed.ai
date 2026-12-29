import { ButtonSize, ButtonVariant, CardVariant } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

interface LeaderboardCardProps {
  children: ReactNode;
  className?: string;
  isLoading?: boolean;
  title: string;
  /** Where "View all" goes. Without it the card has no button. */
  viewAllHref?: string;
}

/**
 * The one frame for every ranked listing (top posts, organizations, brands):
 * the title and "View all" sit above the card, and the card fills the height
 * of its row so neighbouring listings line up.
 */
export default function LeaderboardCard({
  children,
  className,
  isLoading = false,
  title,
  viewAllHref,
}: LeaderboardCardProps) {
  const translate = useTranslations('common');

  return (
    <Card
      className={className ?? 'h-full'}
      headerAction={
        viewAllHref ? (
          // The button is taller than the title line: without the negative
          // margin this card starts lower than a neighbour with no button.
          <Button
            asChild
            className="-my-1.5"
            size={ButtonSize.XS}
            variant={ButtonVariant.SECONDARY}
          >
            <Link href={viewAllHref}>{translate('actions.viewAll')}</Link>
          </Button>
        ) : undefined
      }
      isLoading={isLoading}
      label={title}
      variant={CardVariant.DEFAULT}
    >
      {children}
    </Card>
  );
}
