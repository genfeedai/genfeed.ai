import { Stepper } from '@ui/primitives/stepper';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import Image from 'next/image';
import { filmCopy } from './film-copy';
import { FILM_STEPS, progressCopy } from './film-progress-copy';

/** The waits after paying; `confirm` lasts until the payment reaches us. */
export type FilmStage = 'confirm' | 'script' | 'scenes' | 'render' | 'failed';

/** Where a paid film stands, for the buyer who has just come back from paying. */
export function FilmProgress({
  locale,
  posterUrl,
  stage,
}: {
  locale: MarketingLocale;
  posterUrl?: string;
  stage: FilmStage;
}) {
  const { t } = filmCopy(locale);
  const p = progressCopy(locale);
  const isFailed = stage === 'failed';
  const isConfirming = stage === 'confirm';
  return (
    <section className="grid items-center gap-8 sm:grid-cols-[2fr_3fr]">
      {posterUrl && (
        <Image
          unoptimized
          src={posterUrl}
          width={405}
          height={720}
          className="order-last mx-auto max-h-[40vh] w-auto rounded-2xl sm:order-none sm:max-h-[60vh]"
          alt={t('preview')}
        />
      )}
      <div className="space-y-6">
        <div
          className="space-y-2 text-center sm:text-left"
          role={isFailed ? 'alert' : 'status'}
        >
          <h2 className="text-2xl font-semibold">
            {p(isFailed ? 'stoppedTitle' : `${stage}Title`)}
          </h2>
          <p className="text-foreground/70">
            {isFailed
              ? p('stoppedBody')
              : isConfirming
                ? p('confirmBody')
                : t(stage === 'render' ? 'render' : 'writing')}
          </p>
        </div>
        {!isFailed && (
          <>
            <Stepper
              currentStep={isConfirming ? 0 : FILM_STEPS.indexOf(stage)}
              isBusy
              orientation="vertical"
              steps={FILM_STEPS.map((id) => ({
                id,
                label: p(id === 'paid' && isConfirming ? 'confirm' : id),
              }))}
            />
            <p className="text-sm text-foreground/70">{p('close')}</p>
          </>
        )}
      </div>
    </section>
  );
}
