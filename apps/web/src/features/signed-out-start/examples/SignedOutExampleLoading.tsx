import { Skeleton } from '@ui/primitives/skeleton';
import type { SignedOutExampleSection } from '../props/signed-out-examples.props';
import SignedOutExampleFrame from './SignedOutExampleFrame';

interface SignedOutExampleLoadingProps {
  section: SignedOutExampleSection;
}

/** The page's heading and suggestions while its posts are read. */
export default function SignedOutExampleLoading({
  section,
}: SignedOutExampleLoadingProps) {
  return (
    <SignedOutExampleFrame section={section}>
      <Skeleton className="h-96 w-full rounded-card" />
    </SignedOutExampleFrame>
  );
}
