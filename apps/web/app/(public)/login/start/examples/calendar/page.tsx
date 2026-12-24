import type { Metadata } from 'next';
import { Suspense } from 'react';
import SignedOutCalendar from '@/features/signed-out-start/examples/SignedOutCalendar';
import SignedOutExampleLoading from '@/features/signed-out-start/examples/SignedOutExampleLoading';
import { getSignedOutExampleMetadata } from '@/features/signed-out-start/examples/signed-out-example-metadata';
import { readSignedOutExamples } from '@/features/signed-out-start/examples/signed-out-examples.server';

export function generateMetadata(): Promise<Metadata> {
  return getSignedOutExampleMetadata('publishing');
}

async function Examples() {
  const { posts } = await readSignedOutExamples();
  return <SignedOutCalendar posts={posts} />;
}

export default function SignedOutCalendarPage() {
  return (
    <Suspense fallback={<SignedOutExampleLoading section="publishing" />}>
      <Examples />
    </Suspense>
  );
}
