'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import type { SignedOutSampleSection } from './props/signed-out-start.props';
import SignedOutShell from './SignedOutShell';

const SAMPLE_SECTIONS: readonly SignedOutSampleSection[] = [
  'library',
  'calendar',
  'analytics',
];

function SignedOutStartContent() {
  const requested = useSearchParams().get('section');
  const section = SAMPLE_SECTIONS.find((sample) => sample === requested);

  return <SignedOutShell section={section ?? 'new'} />;
}

/** The address names the open sample, so Back and reload keep it. */
export default function SignedOutStart() {
  return (
    <Suspense fallback={<SignedOutShell section="new" />}>
      <SignedOutStartContent />
    </Suspense>
  );
}
