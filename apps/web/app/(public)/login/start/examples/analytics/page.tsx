import type { Metadata } from 'next';
import { Suspense } from 'react';
import SignedOutAnalytics from '@/features/signed-out-start/examples/SignedOutAnalytics';
import SignedOutExampleLoading from '@/features/signed-out-start/examples/SignedOutExampleLoading';
import { getSignedOutExampleMetadata } from '@/features/signed-out-start/examples/signed-out-example-metadata';
import { readSignedOutExamples } from '@/features/signed-out-start/examples/signed-out-examples.server';

export function generateMetadata(): Promise<Metadata> {
  return getSignedOutExampleMetadata('analytics');
}

async function Examples() {
  return <SignedOutAnalytics {...(await readSignedOutExamples())} />;
}

export default function SignedOutAnalyticsPage() {
  return (
    <Suspense fallback={<SignedOutExampleLoading section="analytics" />}>
      <Examples />
    </Suspense>
  );
}
