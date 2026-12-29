import { CardGap, CardPadding } from '@genfeedai/contracts';
import { PROMPT_CATALOG_DATA } from '@genfeedai/contracts/constants/prompt-catalog.generated';
import Card from '@ui/card/Card';
import Image from 'next/image';
import { useTranslations } from 'next-intl';

/** The catalog pictures shown before a Brand Kit exists, by catalog key. */
const EXAMPLES = [
  { key: 'studio-profile-picture', messageKey: 'portraits' },
  { key: 'studio-animation', messageKey: 'animations' },
  { key: 'studio-banner', messageKey: 'banners' },
  { key: 'studio-youtube-thumbnail', messageKey: 'thumbnails' },
] as const;

/** What Genfeed makes, under the first question of onboarding. */
export default function OnboardingStartExamples() {
  const t = useTranslations(
    'pages.onboarding.firstDrafts.conversation.examples',
  );

  return (
    <section
      aria-labelledby="onboarding-start-examples"
      className="flex flex-col gap-3 px-4 pb-8 md:px-6"
    >
      <h2 className="text-sm font-semibold" id="onboarding-start-examples">
        {t('title')}
      </h2>
      <ul className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {EXAMPLES.map(({ key, messageKey }) => {
          const cover = PROMPT_CATALOG_DATA.find(
            (prompt) => prompt.key === key,
          )?.cover;
          return cover ? (
            <li key={key}>
              <Card
                className="overflow-hidden"
                gap={CardGap.NONE}
                padding={CardPadding.NONE}
              >
                <div className="relative aspect-[3/2] bg-muted lg:aspect-square">
                  <Image
                    alt=""
                    className="object-cover"
                    fill
                    loading="eager"
                    sizes="(min-width: 1024px) 25vw, 50vw"
                    src={cover}
                    unoptimized
                  />
                </div>
                <p className="p-3 text-sm font-medium">{t(messageKey)}</p>
              </Card>
            </li>
          ) : null;
        })}
      </ul>
    </section>
  );
}
