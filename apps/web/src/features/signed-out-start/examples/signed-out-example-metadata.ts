import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import type { SignedOutExampleSection } from '../props/signed-out-examples.props';
import { SIGNED_OUT_EXAMPLE_SECTIONS } from './signed-out-example-sections';

export async function getSignedOutExampleMetadata(
  section: SignedOutExampleSection,
): Promise<Metadata> {
  const t = await getTranslations(`common.signedOutStart.examples.${section}`);

  return {
    alternates: {
      canonical: `https://app.genfeed.ai${SIGNED_OUT_EXAMPLE_SECTIONS[section].href}`,
    },
    description: t('description'),
    robots: { follow: false, index: false },
    title: `${t('title')} | Genfeed`,
    twitter: { card: 'summary' },
  };
}
