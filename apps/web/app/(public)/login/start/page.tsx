import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import SignedOutStart from '@/features/signed-out-start/SignedOutStart';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('common.signedOutStart');

  return {
    alternates: { canonical: 'https://app.genfeed.ai/login/start' },
    description: t('pageDescription'),
    robots: { follow: false, index: false },
    title: `${t('pageTitle')} | Genfeed`,
    twitter: { card: 'summary' },
  };
}

export default function SignedOutStartPage() {
  return <SignedOutStart />;
}
