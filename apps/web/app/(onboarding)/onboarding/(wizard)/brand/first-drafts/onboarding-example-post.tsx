import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import PlatformPreview from '@ui/posts/platform-preview/PlatformPreview';
import { useTranslations } from 'next-intl';
import { useId } from 'react';

/** The product picture of the example brand on the website's home page. */
const EXAMPLE_IMAGE = cdnAsset('/assets/site/home/ads/serum.webp');

/** One finished post, so the first question shows what answering it leads to. */
export default function OnboardingExamplePost() {
  const t = useTranslations('pages.onboarding.firstDrafts.start.example');
  const titleId = useId();

  return (
    <figure
      aria-labelledby={titleId}
      className="mx-auto flex w-full max-w-sm flex-col gap-2"
    >
      <figcaption
        className="text-center text-sm text-muted-foreground"
        id={titleId}
      >
        {t('title')}
      </figcaption>
      <PlatformPreview
        isPublished
        mediaMaxHeight="clamp(6rem, 100dvh - 41rem, 12rem)"
        showValidation={false}
        target={{
          author: {
            avatarUrl: EXAMPLE_IMAGE,
            handle: 'maisondune',
            name: 'Maison Dune',
          },
          caption: t('caption'),
          id: 'onboarding-example',
          media: [
            {
              alt: t('imageAlt'),
              height: 800,
              id: 'onboarding-example-image',
              kind: 'image',
              url: EXAMPLE_IMAGE,
              width: 640,
            },
          ],
          platform: 'instagram',
        }}
      />
    </figure>
  );
}
