'use client';

import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import type { ReactNode } from 'react';
import NewsletterBrandGate from './NewsletterBrandGate';

export default function NewsletterScope({ children }: { children: ReactNode }) {
  const { brandId, isReady } = useCollectionScope();
  if (!isReady) return <p role="status">Loading newsletter…</p>;
  if (!brandId) return <NewsletterBrandGate title="Newsletter" />;
  return children;
}
