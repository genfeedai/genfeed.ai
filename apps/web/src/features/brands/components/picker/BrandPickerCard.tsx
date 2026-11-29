'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import DateText from '@ui/time/DateText';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Fragment } from 'react';
import type {
  BrandFact,
  BrandFactsProps,
  BrandPickerCardProps,
} from '@/features/brands/props/brand-picker-card.props';

/** One line of known facts; empty fields are left out, never placeholders. */
export function BrandFacts({ brand, className }: BrandFactsProps) {
  const translate = useTranslations('pages.organizationLanding');
  const facts: BrandFact[] = [];

  if (brand.slug) {
    facts.push({ id: 'slug', node: `@${brand.slug}` });
  }

  if (brand.totalCredentials > 0) {
    facts.push({
      id: 'platforms',
      node: translate('platformCount', { count: brand.totalCredentials }),
    });
  }

  if (brand.createdAt) {
    facts.push({
      id: 'created',
      node: <DateText hasTime={false} value={brand.createdAt} />,
    });
  }

  if (facts.length === 0) {
    return null;
  }

  return (
    <p
      className={cn(
        'min-w-0 truncate text-xs text-muted-foreground',
        className,
      )}
      data-testid="org-brand-facts"
    >
      {facts.map((fact, index) => (
        <Fragment key={fact.id}>
          {index > 0 ? <span aria-hidden="true"> · </span> : null}
          {fact.node}
        </Fragment>
      ))}
    </p>
  );
}

/**
 * The one card for choosing a brand: logo (initials when it has none), name
 * and a line of facts. The org landing and Discovery's brand gate both use it,
 * so a brand looks the same wherever the user picks one.
 */
export function BrandPickerCard({
  brand,
  href,
  'data-testid': dataTestId = 'brand-picker-card',
}: BrandPickerCardProps) {
  return (
    <Link className="block h-full" data-testid={dataTestId} href={href}>
      <Card isInteractive className="h-full">
        <div className="flex items-center gap-3">
          <BrandAvatar
            alt={brand.label}
            name={brand.label}
            size="lg"
            src={brand.logoUrl}
          />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-semibold text-foreground">
              {brand.label}
            </h3>
            <BrandFacts brand={brand} className="mt-0.5" />
          </div>
        </div>
      </Card>
    </Link>
  );
}
