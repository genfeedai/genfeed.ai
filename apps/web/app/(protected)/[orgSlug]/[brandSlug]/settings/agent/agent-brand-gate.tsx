'use client';

import Loading from '@ui/loading/default/Loading';
import { EmptyState } from '@ui/primitives/empty-state';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';

/** Holds an agent page back until its brand is known, and says when it is not. */
export default function AgentBrandGate({ children }: { children: ReactNode }) {
  const t = useTranslations('pages.brandAgentSettings');
  const { brand, hasBrandId, isLoading } = useBrandDetail();
  if (!hasBrandId || isLoading) {
    return <Loading isFullSize={false} />;
  }
  if (!brand) {
    return (
      <div className="p-5 sm:p-6">
        <EmptyState surface="card" title={t('brandMissing')} />
      </div>
    );
  }

  return children;
}
