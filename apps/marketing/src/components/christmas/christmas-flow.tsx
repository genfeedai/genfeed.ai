'use client';

import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import type { EventPageConfig } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@ui/primitives/dialog';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import Spinner from '@ui/primitives/spinner';
import { MetaLine } from '@ui/typography/meta-line';
import { WEBSITE_ANALYTICS_EVENTS } from '@website-src/analytics/analytics-events';
import type { FilmFunnelProperties } from '@website-src/analytics/film-funnel';
import { countLabel, fillCopy } from '@website-src/i18n/copy/christmas';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { ArrowLeft, Camera, Check, ImagePlus, X } from 'lucide-react';
import {
  type ChangeEvent,
  createContext,
  type FormEvent,
  type ReactNode,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CHRISTMAS_SLUG,
  startEventCheckout,
  uploadEventPhoto,
} from './christmas-api';
import { readEventAttribution } from './christmas-attribution';
import { ChristmasLights } from './christmas-festive';
import {
  EMAIL_PATTERN,
  MOST_POPULAR_PACK_PHOTOS,
  maxLooksFor,
  PHOTO_TYPES,
  packPrice,
  packsFor,
  packValue,
} from './christmas-format';
import ChristmasLookPicker from './christmas-look-picker';
import ChristmasPackPicker from './christmas-pack-picker';
import {
  isUploadablePhoto,
  type PhotoRefusal,
  preparePhoto,
} from './christmas-photo';
import ChristmasResendDialog from './christmas-resend-dialog';
import { trackChristmas } from './christmas-track';
import { filmFailure, trackOrderFailure } from './film-analytics';
import { useEventTurnstile } from './use-event-turnstile';

type Step = 'checkout' | 'looks' | 'upload';
type UploadState = 'failed' | 'idle' | 'uploading' | 'uploaded';

interface ChristmasFlowActions {
  openFlow: () => void;
  openResend: () => void;
}

const ChristmasFlowContext = createContext<ChristmasFlowActions | null>(null);

/** Opens the upload flow or the resend dialog from any button on the page. */
export function useChristmasFlow(): ChristmasFlowActions {
  const actions = useContext(ChristmasFlowContext);
  if (!actions) {
    throw new Error('useChristmasFlow needs a ChristmasFlowProvider');
  }
  return actions;
}

interface ChristmasFlowProviderProps {
  children: ReactNode;
  config: EventPageConfig;
  copy: ChristmasCopy;
  locale: MarketingLocale;
}

const STEP_NUMBER: Record<Step, number> = { checkout: 3, looks: 2, upload: 1 };

/**
 * The upload flow of /christmas as one dialog: photo, looks, then Stripe
 * Checkout. Nothing is kept on the device: the photo goes to the API as soon as
 * it is chosen, and the order is created at checkout.
 */
export function ChristmasFlowProvider({
  children,
  config,
  copy,
  locale,
}: ChristmasFlowProviderProps): React.ReactElement {
  const [isFlowOpen, setIsFlowOpen] = useState(false);
  const [isResendOpen, setIsResendOpen] = useState(false);
  const [step, setStep] = useState<Step>('upload');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<UploadState>('idle');
  const [uploadError, setUploadError] = useState('');
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [photos, setPhotos] = useState(
    () =>
      packsFor(config, locale).find(
        (pack) => pack.photos === MOST_POPULAR_PACK_PHOTOS,
      )?.photos ??
      packsFor(config, locale)[0]?.photos ??
      1,
  );
  const [selected, setSelected] = useState<string[]>(() =>
    config.looks
      .slice(0, Math.min(MOST_POPULAR_PACK_PHOTOS, config.looks.length))
      .map((look) => look.key),
  );
  const [email, setEmail] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [isPaying, setIsPaying] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  /** The latest photo choice; an earlier one still in flight is ignored. */
  const selection = useRef(0);
  const getTurnstileToken = useEventTurnstile();

  const actions = useMemo<ChristmasFlowActions>(
    () => ({
      openFlow: () => setIsFlowOpen(true),
      openResend: () => setIsResendOpen(true),
    }),
    [],
  );

  function trackFailure(
    action: 'submit_failed' | 'validation_blocked',
    stage: 'checkout' | 'upload',
    reason: FilmFunnelProperties['reason'],
  ) {
    trackOrderFailure({
      action,
      locale,
      product: 'photos',
      reason,
      stage,
      step: STEP_NUMBER[step],
    });
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen) {
      return;
    }
    selection.current += 1;
    const turn = selection.current;
    let file: File | PhotoRefusal = chosen;
    if (!isUploadablePhoto(chosen)) {
      // The previous upload must not be paid for while this one converts.
      setUploadId(null);
      setUploadError('');
      setUploadState('uploading');
      file = await preparePhoto(chosen);
      if (turn !== selection.current) return;
    }
    if (typeof file === 'string') {
      setUploadId(null);
      setUploadState('failed');
      trackFailure('validation_blocked', 'upload', file);
      setUploadError(
        file === 'file_size' ? copy.upload.tooBig : copy.upload.badType,
      );
      return;
    }

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl(URL.createObjectURL(file));
    setUploadId(null);
    setUploadError('');
    setUploadState('uploading');
    try {
      const turnstileToken = await getTurnstileToken();
      const result = await uploadEventPhoto(file, turnstileToken);
      if (turn !== selection.current) return;
      setUploadId(result.uploadId);
      setUploadState('uploaded');
      trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTO_UPLOADED, {
        locale,
        product: 'photos',
        surface: 'flow',
      });
    } catch (e) {
      if (turn !== selection.current) return;
      trackFailure('submit_failed', 'upload', filmFailure(e));
      setUploadState('failed');
      setUploadError(copy.upload.failed);
    }
  }

  async function handlePay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!isEmailValid || !uploadId || isPaying) {
      return;
    }
    setCheckoutError('');
    setIsPaying(true);
    try {
      const { url } = await startEventCheckout({
        attribution: readEventAttribution(window.location),
        email: trimmed,
        locale,
        lookKeys: selected,
        photos,
        slug: CHRISTMAS_SLUG,
        uploadId,
      });
      if (!url) {
        throw new Error('Checkout URL missing');
      }
      trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_CHECKOUT_STARTED, {
        locale,
        product: 'photos',
        ...packValue(config, photos, locale),
        lookCount: selected.length,
        photos,
        surface: 'flow',
      });
      // Stays loading while the browser leaves for Stripe.
      window.location.assign(url);
    } catch (e) {
      trackFailure('submit_failed', 'checkout', filmFailure(e));
      setIsPaying(false);
      setCheckoutError(copy.checkout.failed);
    }
  }

  function goBack() {
    if (step === 'checkout') {
      setStep('looks');
    } else if (step === 'looks') {
      setStep('upload');
    } else {
      setIsFlowOpen(false);
    }
  }

  const isEmailValid = EMAIL_PATTERN.test(email.trim());
  const price = packPrice(config, photos, locale);
  const maxLooks = maxLooksFor(config, photos, locale);

  /** A pack covers at most `maxLooks` looks: the newest picks stay. */
  function chooseLooks(keys: string[]) {
    setSelected(keys.length > maxLooks ? keys.slice(-maxLooks) : keys);
  }

  function choosePack(next: number) {
    setPhotos(next);
    setSelected((current) =>
      current.slice(0, maxLooksFor(config, next, locale)),
    );
  }
  const isUploading = uploadState === 'uploading';

  return (
    <ChristmasFlowContext.Provider value={actions}>
      {children}
      <Dialog open={isFlowOpen} onOpenChange={setIsFlowOpen}>
        <DialogContent
          className={cn(
            'gap-0 p-0',
            step === 'checkout'
              ? 'h-auto rounded-2xl'
              : 'h-dvh max-h-dvh max-w-none rounded-none sm:h-[min(860px,94dvh)] sm:max-w-md sm:rounded-2xl',
          )}
          showCloseButton={false}
          size={step === 'checkout' ? 'sm' : 'md'}
        >
          <ChristmasLights className="shrink-0" />
          <div className="flex shrink-0 items-center gap-1 px-3 pt-3">
            <Button
              aria-label={copy.flow.back}
              onClick={goBack}
              size={ButtonSize.ICON}
              variant={ButtonVariant.GHOST}
            >
              <ArrowLeft aria-hidden="true" className="size-5" />
            </Button>
            <p className="flex-1 text-sm text-muted-foreground">
              {fillCopy(copy.flow.step, { n: STEP_NUMBER[step] })}
            </p>
            <Button
              aria-label={copy.flow.close}
              onClick={() => setIsFlowOpen(false)}
              size={ButtonSize.ICON}
              variant={ButtonVariant.GHOST}
            >
              <X aria-hidden="true" className="size-5" />
            </Button>
          </div>

          {step === 'upload' ? (
            <>
              <DialogBody className="px-5 pb-4 pt-1">
                <DialogTitle className="text-2xl font-semibold leading-tight">
                  {copy.upload.title}
                </DialogTitle>
                <DialogDescription className="mt-1.5 text-base">
                  {copy.upload.sub}
                </DialogDescription>
                <Input
                  accept={PHOTO_TYPES.join(',')}
                  className="sr-only"
                  data-testid="christmas-photo-input"
                  inputRef={fileInput}
                  onChange={(event) => void handleFile(event)}
                  tabIndex={-1}
                  type="file"
                />
                {/* `capture` opens the front camera on a phone; a computer shows its file picker. */}
                <Input
                  accept={PHOTO_TYPES.join(',')}
                  capture="user"
                  className="sr-only"
                  data-testid="christmas-camera-input"
                  inputRef={cameraInput}
                  onChange={(event) => void handleFile(event)}
                  tabIndex={-1}
                  type="file"
                />
                {previewUrl ? (
                  <div className="relative mt-5 aspect-[4/5] max-h-80 w-full overflow-hidden rounded-xl bg-card">
                    {/* The visitor's own photo from this device: a blob URL, not an optimizable remote image. */}
                    {/* biome-ignore lint/performance/noImgElement: blob preview */}
                    <img
                      alt={copy.hero.yourPhoto}
                      className="size-full object-cover"
                      src={previewUrl}
                    />
                    <Button
                      className="absolute right-2.5 top-2.5"
                      onClick={() => fileInput.current?.click()}
                      size={ButtonSize.SM}
                      variant={ButtonVariant.OVERLAY}
                    >
                      {copy.upload.change}
                    </Button>
                    {isUploading ? (
                      <Badge
                        casing="normal"
                        className="absolute bottom-2.5 left-2.5"
                        shape="pill"
                        size="lg"
                        variant="overlay"
                      >
                        <Spinner size={ComponentSize.XS} />
                        {copy.upload.uploading}
                      </Badge>
                    ) : null}
                  </div>
                ) : (
                  <div
                    className="mt-5 flex aspect-[4/5] max-h-80 w-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[#c8102e]/70 bg-[#c8102e]/10 px-6" /* design-system-allow-content-color -- Christmas red */
                  >
                    <Button
                      className="w-full"
                      onClick={() => cameraInput.current?.click()}
                      size={ButtonSize.PUBLIC}
                    >
                      <Camera aria-hidden="true" className="size-5" />
                      {copy.upload.camera}
                    </Button>
                    <Button
                      className="w-full"
                      onClick={() => fileInput.current?.click()}
                      size={ButtonSize.PUBLIC}
                      variant={ButtonVariant.SECONDARY}
                    >
                      <ImagePlus aria-hidden="true" className="size-5" />
                      {copy.upload.choose}
                    </Button>
                    <p className="text-sm text-muted-foreground">
                      {copy.upload.chooseHint}
                    </p>
                  </div>
                )}
                {uploadError ? (
                  <InlineMessage className="mt-3" tone="error">
                    {uploadError}
                  </InlineMessage>
                ) : null}
                <ul className="mt-5 flex flex-col gap-2.5 text-sm text-muted-foreground">
                  {copy.upload.tips.map((tip) => (
                    <li className="flex items-center gap-2.5" key={tip}>
                      <Check
                        aria-hidden="true"
                        className="size-4 shrink-0 text-success"
                      />
                      {tip}
                    </li>
                  ))}
                </ul>
              </DialogBody>
              <DialogFooter className="border-t border-border p-5">
                <Button
                  className="w-full"
                  disabled={uploadState !== 'uploaded'}
                  onClick={() => setStep('looks')}
                  size={ButtonSize.PUBLIC}
                >
                  {copy.upload.next}
                </Button>
              </DialogFooter>
            </>
          ) : null}

          {step === 'looks' ? (
            <>
              <DialogBody className="px-5 pb-6 pt-2">
                <DialogTitle className="text-3xl font-semibold leading-tight">
                  {copy.looksStep.title}
                </DialogTitle>
                <DialogDescription className="mt-1.5 text-base">
                  {fillCopy(copy.looksStep.pickUpTo, {
                    n: countLabel(copy, 'looks', maxLooks, locale),
                  })}
                </DialogDescription>
                <p className="mb-2 mt-5 text-sm font-semibold">
                  {copy.looksStep.packTitle}
                </p>
                <ChristmasPackPicker
                  config={config}
                  copy={copy}
                  locale={locale}
                  onChange={choosePack}
                  value={photos}
                />
                <div className="mt-5">
                  <ChristmasLookPicker
                    ariaLabel={copy.looksStep.title}
                    copy={copy}
                    looks={config.looks}
                    onChange={chooseLooks}
                    selected={selected}
                  />
                </div>
              </DialogBody>
              <DialogFooter className="border-t border-border p-5 sm:flex-col">
                <p className="flex justify-between text-sm text-muted-foreground">
                  <span>
                    {countLabel(copy, 'photos', photos, locale)},{' '}
                    {countLabel(copy, 'looks', selected.length, locale)}
                  </span>
                  <span>{copy.looksStep.oneTime}</span>
                </p>
                <Button
                  className="w-full"
                  disabled={selected.length === 0}
                  onClick={() => setStep('checkout')}
                  size={ButtonSize.PUBLIC}
                >
                  <MetaLine
                    isInline
                    items={[
                      copy.looksStep.continue,
                      selected.length > 0 ? price : null,
                    ]}
                  />
                </Button>
              </DialogFooter>
            </>
          ) : null}

          {step === 'checkout' ? (
            <Form
              className="flex min-h-0 flex-1 flex-col"
              spacing="none"
              noValidate
              onSubmit={(event) => void handlePay(event)}
            >
              <DialogBody className="px-5 pb-6 pt-2">
                <DialogTitle className="text-3xl font-semibold leading-tight">
                  {copy.checkout.title}
                </DialogTitle>
                <DialogDescription className="sr-only">
                  {copy.checkout.note}
                </DialogDescription>
                <div className="mt-3 rounded-xl border border-border p-3">
                  <p className="flex justify-between font-semibold">
                    <span>{copy.checkout.order}</span>
                    <span>{price}</span>
                  </p>
                  <p className="mt-1.5 text-sm text-muted-foreground">
                    {countLabel(copy, 'photos', photos, locale)},{' '}
                    {countLabel(copy, 'looks', selected.length, locale)}
                  </p>
                </div>
                <div className="mt-4">
                  <Input
                    autoComplete="email"
                    size="touch"
                    hasError={Boolean(checkoutError)}
                    id="christmas-email"
                    inputMode="email"
                    label={copy.checkout.emailLabel}
                    name="email"
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder={copy.checkout.emailPlaceholder}
                    type="email"
                    value={email}
                  />
                </div>
                {checkoutError ? (
                  <InlineMessage className="mt-2" tone="error">
                    {checkoutError}
                  </InlineMessage>
                ) : null}
                <p className="mt-4 text-xs text-muted-foreground">
                  {copy.checkout.note}
                </p>
              </DialogBody>
              <DialogFooter className="border-t border-border p-4">
                <Button
                  className={cn('w-full')}
                  disabled={isPaying || !isEmailValid}
                  size={ButtonSize.PUBLIC}
                  type="submit"
                >
                  {isPaying ? (
                    <>
                      <Spinner size={ComponentSize.SM} />
                      {copy.checkout.paying}
                    </>
                  ) : (
                    fillCopy(copy.checkout.pay, { price })
                  )}
                </Button>
              </DialogFooter>
            </Form>
          ) : null}
        </DialogContent>
      </Dialog>
      <ChristmasResendDialog
        copy={copy}
        locale={locale}
        onOpenChange={setIsResendOpen}
        open={isResendOpen}
      />
    </ChristmasFlowContext.Provider>
  );
}
