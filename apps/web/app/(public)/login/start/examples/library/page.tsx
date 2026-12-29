import type { Metadata } from 'next';
import { Suspense } from 'react';
import SignedOutExampleLoading from '@/features/signed-out-start/examples/SignedOutExampleLoading';
import SignedOutLibrary from '@/features/signed-out-start/examples/SignedOutLibrary';
import { getSignedOutExampleMetadata } from '@/features/signed-out-start/examples/signed-out-example-metadata';
import { readSignedOutExamples } from '@/features/signed-out-start/examples/signed-out-examples.server';

export function generateMetadata(): Promise<Metadata> {
  return getSignedOutExampleMetadata('library');
}

async function Examples() {
  const { posts } = await readSignedOutExamples();
  return <SignedOutLibrary posts={posts} />;
}

export default function SignedOutLibraryPage() {
  return (
    <Suspense fallback={<SignedOutExampleLoading section="library" />}>
      <Examples />
    </Suspense>
  );
}
