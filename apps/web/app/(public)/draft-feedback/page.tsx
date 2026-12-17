import type { Metadata } from 'next';
import GuestFeedback from './content';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};
export default function DraftFeedbackPage() {
  return <GuestFeedback />;
}
