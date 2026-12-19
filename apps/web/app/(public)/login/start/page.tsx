import type { Metadata } from 'next';
import SignedOutStart from '@/features/signed-out-start/SignedOutStart';

export const metadata: Metadata = {
  alternates: { canonical: 'https://app.genfeed.ai/login/start' },
  description:
    'See Genfeed before you sign in: start a thread, look around with sample content, and get the Mac app.',
  robots: { follow: false, index: false },
  title: 'Start | Genfeed',
  twitter: { card: 'summary' },
};

export default function SignedOutStartPage() {
  return <SignedOutStart />;
}
