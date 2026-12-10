'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import type { EventPageConfig } from '@genfeedai/contracts/constants';
import { ClipboardService } from '@services/core/clipboard.service';
import Card from '@ui/card/Card';
import ImageLightbox from '@ui/layouts/lightbox/ImageLightbox';
import { Button } from '@ui/primitives/button';
import Spinner from '@ui/primitives/spinner';
import { WEBSITE_ANALYTICS_EVENTS } from '@website-src/analytics/analytics-events';
import { countLabel, fillCopy } from '@website-src/i18n/copy/christmas';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { Download, Share2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import ChristmasAddLooksDialog from './christmas-add-looks-dialog';
import {
  claimEventOrder,
  EventApiError,
  type EventOrderView,
  getEventOrder,
} from './christmas-api';
import { genfeedSignUpUrl } from './christmas-attribution';
import ChristmasDiscoverLink from './christmas-discover-link';
import { lookText } from './christmas-format';
import ChristmasPageViewed from './christmas-page-viewed';
import { createPollStore, usePollSnapshot } from './christmas-poll-store';
import ChristmasResendDialog from './christmas-resend-dialog';
import { savePhotos } from './christmas-save-photos';
import ChristmasShareDialog from './christmas-share-dialog';
import { trackChristmas } from './christmas-track';

const POLL_MS = 4000;
const MAX_POLLS = 150;

export interface ChristmasPhotosProps {
  config: EventPageConfig;
  copy: ChristmasCopy;
  locale: MarketingLocale;
  token: string;
}

function isFinished(order: EventOrderView): boolean {
  return order.status === 'ready' || order.status === 'failed';
}

/**
 * The private photos page. The link is the only key, so the page says nothing
 * about the buyer beyond the masked address, is never indexed or cached, and
 * Share sends this same link.
 */
export default function ChristmasPhotos({
  config,
  copy,
  locale,
  token,
}: ChristmasPhotosProps): React.ReactElement {
  const orderStore = useMemo(
    () =>
      createPollStore<EventOrderView>({
        fetch: () => getEventOrder(token),
        intervalMs: POLL_MS,
        isDone: isFinished,
        isGone: (error) =>
          error instanceof EventApiError &&
          (error.status === 404 || error.status === 410),
        maxPolls: MAX_POLLS,
      }),
    [token],
  );
  const { data: order, status: loadState } = usePollSnapshot(orderStore);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isResendOpen, setIsResendOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [isClaiming, setIsClaiming] = useState(false);
  const [claimedEmail, setClaimedEmail] = useState<string | null>(null);
  const [claimError, setClaimError] = useState('');

  const shareUrl =
    typeof window === 'undefined' ? '' : window.location.href.split('#')[0];
  const images = order?.looks.flatMap((look) => look.images) ?? [];
  const viewerItems =
    order?.looks.flatMap((look) => {
      const label = lookText(copy, { ...look, description: '' }).label;
      return look.images.map((image, index) => ({
        alt: `${label || look.label} ${index + 1}`,
        height: image.height,
        src: image.url,
        width: image.width,
      }));
    }) ?? [];
  const isWorking = order !== null && !isFinished(order);

  function flash(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(''), 2400);
  }

  async function handleSave() {
    trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_DOWNLOAD_CLICKED, {
      lookCount: order?.looks.length,
      surface: 'photos',
    });
    setIsShareOpen(false);
    flash(copy.photos.downloadSaved);
    await savePhotos(images, 'genfeed-christmas');
  }

  function handleShareOpen() {
    trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_SHARE_CLICKED, {
      surface: 'photos',
    });
    setIsShareOpen(true);
  }

  async function handleCopy() {
    const isCopied = await ClipboardService.getInstance().copyToClipboard(
      shareUrl,
      { isSilent: true },
    );
    flash(isCopied ? copy.photos.copied : shareUrl);
    setIsShareOpen(false);
  }

  async function handleNativeShare() {
    try {
      await navigator.share({
        text: copy.photos.shareText,
        title: copy.photos.shareText,
        url: shareUrl,
      });
    } catch {
      // A dismissed sheet is a choice, not a failure.
    }
    setIsShareOpen(false);
  }

  function handleAddOpen() {
    trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_MORE_LOOKS_CLICKED, {
      surface: 'photos',
    });
    setIsAddOpen(true);
  }

  async function handleClaim() {
    if (isClaiming) return;
    setIsClaiming(true);
    setClaimError('');
    trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_DISCOVER_CLICKED, {
      surface: 'photos',
    });
    try {
      const claimed = await claimEventOrder(token);
      if (claimed === null) {
        // The claim route is not live yet: a plain sign-up is the way in.
        window.location.assign(genfeedSignUpUrl('photos'));
        return;
      }
      setClaimedEmail(claimed.emailMasked || copy.thanks.unknown);
    } catch {
      setClaimError(copy.photos.claimFailed);
    }
    setIsClaiming(false);
  }

  if (loadState === 'gone' || loadState === 'error') {
    return (
      <div className="container mx-auto max-w-xl px-6 pb-16 pt-4">
        <h1 className="text-4xl font-semibold leading-tight tracking-[-0.02em]">
          {loadState === 'gone'
            ? copy.photos.expiredTitle
            : copy.photos.heading}
        </h1>
        <p className="mt-3 text-foreground/70">
          {loadState === 'gone'
            ? copy.photos.expiredBody
            : copy.photos.loadFailed}
        </p>
        <Button
          className="mt-4"
          onClick={() => setIsResendOpen(true)}
          size={ButtonSize.SM}
          textTransform="none"
          variant={ButtonVariant.LINK}
        >
          {copy.footer.resend}
        </Button>
        <ChristmasResendDialog
          copy={copy}
          locale={locale}
          onOpenChange={setIsResendOpen}
          open={isResendOpen}
        />
      </div>
    );
  }

  const expires = order
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
        new Date(order.expiresAt),
      )
    : '';

  return (
    <div className="mx-auto max-w-2xl px-6 pb-32 pt-2">
      <ChristmasPageViewed surface="photos" />
      <p className="inline-flex rounded-full border border-border px-3 py-1 text-xs font-semibold text-foreground/70">
        {copy.photos.badge}
      </p>
      <h1 className="mt-3 text-4xl font-semibold leading-tight tracking-[-0.02em] sm:text-5xl">
        {copy.photos.heading}
      </h1>

      {order === null ? (
        <p className="mt-4 flex items-center gap-2 text-foreground/70">
          <Spinner className="size-4" />
          {copy.photos.generating}
        </p>
      ) : (
        <p className="mt-2 text-foreground/70">
          {fillCopy(copy.photos.meta, {
            date: expires,
            photos: countLabel(copy, 'photos', order.photoCount, locale),
          })}
        </p>
      )}

      {isWorking ? (
        <div
          className="mt-6 rounded-xl border border-border bg-card p-5"
          role="status"
        >
          <p className="flex items-center gap-2 font-semibold">
            <Spinner className="size-4" />
            {copy.photos.generating}
          </p>
          <p className="mt-1.5 text-sm text-foreground/70">
            {copy.photos.generatingBody}
          </p>
        </div>
      ) : null}

      {order?.looks.map((look, lookIndex) => {
        const text = lookText(copy, { ...look, description: '' });
        const firstIndex = order.looks
          .slice(0, lookIndex)
          .reduce((count, earlier) => count + earlier.images.length, 0);
        return (
          <section className="mt-8" key={look.key}>
            <h2 className="mb-2 text-base font-semibold">
              {text.label || look.label}
            </h2>
            {look.images.length > 0 ? (
              <ul className="grid grid-cols-3 gap-2">
                {look.images.map((image, index) => (
                  <li
                    className="overflow-hidden rounded-lg bg-card"
                    key={image.url}
                  >
                    <button
                      className="block size-full cursor-zoom-in"
                      onClick={() => setViewerIndex(firstIndex + index)}
                      type="button"
                    >
                      {/* Signed, short-lived URLs from the events API: not optimizable by the image loader. */}
                      {/* biome-ignore lint/performance/noImgElement: signed URL */}
                      <img
                        alt={`${text.label || look.label} ${index + 1}`}
                        className="aspect-[4/5] size-full object-cover"
                        height={image.height}
                        loading="lazy"
                        src={image.url}
                        width={image.width}
                      />
                    </button>
                  </li>
                ))}
              </ul>
            ) : order.status === 'failed' ? (
              <p className="text-sm text-foreground/70">
                {copy.photos.failedLook}
              </p>
            ) : null}
          </section>
        );
      })}

      <ImageLightbox
        index={viewerIndex ?? 0}
        items={viewerItems}
        onClose={() => setViewerIndex(null)}
        onIndexChange={setViewerIndex}
        open={viewerIndex !== null}
      />

      {order ? (
        <>
          <Card
            className="mt-10"
            isSelected
            padding={CardPadding.LG}
            variant={CardVariant.BORDERED}
          >
            <p className="font-semibold">{copy.photos.addMoreTitle}</p>
            <p className="mt-1.5 text-sm text-foreground/70">
              {copy.photos.addMoreBody}
            </p>
            <Button
              className="mt-4 w-full"
              onClick={handleAddOpen}
              size={ButtonSize.PUBLIC}
            >
              {copy.photos.addMore}
            </Button>
          </Card>

          <Card
            className="mt-3"
            padding={CardPadding.LG}
            variant={CardVariant.BORDERED}
          >
            {claimedEmail === null ? (
              <>
                <p className="font-semibold">{copy.photos.claimTitle}</p>
                <p className="mt-1.5 text-sm text-foreground/70">
                  {copy.photos.claimBody}
                </p>
                {claimError ? (
                  <p className="mt-3 text-sm text-destructive" role="alert">
                    {claimError}
                  </p>
                ) : null}
                <Button
                  className="mt-4 w-full"
                  disabled={isClaiming}
                  onClick={() => void handleClaim()}
                  size={ButtonSize.PUBLIC}
                  variant={ButtonVariant.SECONDARY}
                >
                  {isClaiming ? (
                    <Spinner className="size-4" />
                  ) : (
                    copy.photos.claim
                  )}
                </Button>
              </>
            ) : (
              <div role="status">
                <p className="font-semibold">{copy.photos.claimSentTitle}</p>
                <p className="mt-1.5 text-sm text-foreground/70">
                  {fillCopy(copy.photos.claimSentBody, { email: claimedEmail })}
                </p>
              </div>
            )}
          </Card>

          <div className="mt-6 text-xs text-foreground/60">
            <p>{copy.photos.onlyLink}</p>
            <Button
              onClick={() => setIsResendOpen(true)}
              size={ButtonSize.INLINE}
              textTransform="none"
              variant={ButtonVariant.LINK}
            >
              {copy.photos.lostLink}
            </Button>
          </div>

          <p className="mt-10 flex items-center justify-center gap-1.5 pb-24 text-xs text-foreground/50">
            {copy.genfeed.kicker}
            <ChristmasDiscoverLink
              size={ButtonSize.INLINE}
              surface="photos"
              textTransform="none"
              variant={ButtonVariant.LINK}
            >
              {copy.photos.discoverCta}
            </ChristmasDiscoverLink>
          </p>

          <div className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background">
            <div className="mx-auto flex max-w-2xl gap-2.5 px-6 pb-4 pt-3">
              <Button
                className="flex-1"
                disabled={images.length === 0}
                onClick={() => void handleSave()}
                size={ButtonSize.PUBLIC}
              >
                <Download aria-hidden="true" className="size-4" />
                {copy.photos.download}
              </Button>
              <Button
                onClick={handleShareOpen}
                size={ButtonSize.PUBLIC}
                variant={ButtonVariant.SECONDARY}
              >
                <Share2 aria-hidden="true" className="size-4" />
                {copy.photos.share}
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {notice ? (
        <p
          className="fixed inset-x-6 bottom-24 z-40 mx-auto w-fit rounded-full bg-foreground px-5 py-2.5 text-sm font-semibold text-background"
          role="status"
        >
          {notice}
        </p>
      ) : null}

      {order ? (
        <ChristmasAddLooksDialog
          config={config}
          copy={copy}
          locale={locale}
          onOpenChange={setIsAddOpen}
          open={isAddOpen}
          token={token}
        />
      ) : null}
      <ChristmasShareDialog
        copy={copy}
        onCopy={() => void handleCopy()}
        onOpenChange={setIsShareOpen}
        onSave={() => void handleSave()}
        onShare={() => void handleNativeShare()}
        open={isShareOpen}
        shareUrl={shareUrl}
      />
      <ChristmasResendDialog
        copy={copy}
        locale={locale}
        onOpenChange={setIsResendOpen}
        open={isResendOpen}
      />
    </div>
  );
}
