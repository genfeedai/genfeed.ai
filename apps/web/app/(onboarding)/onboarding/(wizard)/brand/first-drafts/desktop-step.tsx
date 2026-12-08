import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { FirstDraftsDesktopPreviewProps } from '@/features/onboarding/props/first-drafts.props';
import {
  DESKTOP_DOWNLOAD_URL,
  DESKTOP_PAGE_URL,
} from '@/lib/navigation/desktop-links';
import DesktopPreview from './desktop-preview';
import StepHeader from './step-header';

/**
 * The last step on a Mac: Genfeed Desktop is where people use the agent, so
 * the web onboarding ends by helping them download it. The picture is the
 * app's own Agent screen, not an illustration.
 */
export default function DesktopStep(props: FirstDraftsDesktopPreviewProps) {
  const t = useTranslations('pages.onboarding.firstDrafts.desktop');
  return (
    <section className="mx-auto grid w-full max-w-5xl items-center gap-8 lg:grid-cols-[minmax(0,320px)_1fr]">
      <div className="flex flex-col gap-5">
        <StepHeader description={t('description')} title={t('title')} />
        <div className="flex flex-wrap items-center gap-3">
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          >
            <a
              href={DESKTOP_DOWNLOAD_URL}
              rel="noopener noreferrer"
              target="_blank"
            >
              <Download aria-hidden="true" className="size-4" />
              {t('download')}
            </a>
          </Button>
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <a
              href={DESKTOP_PAGE_URL}
              rel="noopener noreferrer"
              target="_blank"
            >
              {t('learnMore')}
            </a>
          </Button>
        </div>
      </div>
      <DesktopPreview {...props} />
    </section>
  );
}
