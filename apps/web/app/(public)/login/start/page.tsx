import { isOfferedCatalogWorkflow } from '@genfeedai/contracts/constants/workflow-catalog.constant';
import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import PromptEarlySendScript from '@ui/prompt-editor/PromptEarlySendScript';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { pickCatalogTechniques } from '@/features/agents/start-screen/pick-techniques.util';
import SignedOutThread from '@/features/signed-out-start/SignedOutThread';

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

// The catalog is large, so it stays on the server; the page gets what it shows.
const TECHNIQUES = pickCatalogTechniques(
  WORKFLOW_CATALOG_DATA.filter(({ key }) => isOfferedCatalogWorkflow(key)),
);

export default function SignedOutStartPage() {
  return (
    <>
      <PromptEarlySendScript />
      <SignedOutThread techniques={TECHNIQUES} />
    </>
  );
}
