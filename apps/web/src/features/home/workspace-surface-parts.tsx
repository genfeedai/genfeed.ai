'use client';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
export function ErrorLine({
  description,
  onRetry,
}: {
  description: string;
  onRetry: () => Promise<void>;
}) {
  const translate = useTranslations('common');

  return (
    <div
      className="mx-4 my-3 flex flex-wrap items-center gap-3 border-l-2 border-destructive py-1 pl-3 text-sm text-foreground/70 sm:mx-5"
      role="alert"
    >
      <TriangleAlert
        aria-hidden="true"
        className="size-4 shrink-0 text-destructive"
      />
      <span className="min-w-0 flex-1">{description}</span>
      <Button
        onClick={() => {
          void onRetry();
        }}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
      >
        <RefreshCw aria-hidden="true" className="size-3.5" />
        {translate('actions.retry')}
      </Button>
    </div>
  );
}

export function EmptyLine({ description }: { description: ReactNode }) {
  return (
    <div
      className="flex flex-1 items-center px-4 py-3 text-sm text-muted-foreground sm:px-5"
      data-testid="workspace-empty-state"
    >
      {description}
    </div>
  );
}

export function SurfaceTitleLink({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="transition-colors hover:text-foreground/80 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      {children}
    </Link>
  );
}
