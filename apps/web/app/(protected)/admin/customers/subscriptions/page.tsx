import SubscriptionsList from '@protected/customers/subscriptions/subscriptions-list';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('subscriptions');

export default function SubscriptionsPage() {
  return (
    <Suspense fallback={null}>
      <SubscriptionsList />
    </Suspense>
  );
}
