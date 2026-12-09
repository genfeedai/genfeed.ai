'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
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
import { Input } from '@ui/primitives/input';
import Spinner from '@ui/primitives/spinner';
import { WEBSITE_ANALYTICS_EVENTS } from '@website-src/analytics/analytics-events';
import { countLabel, fillCopy } from '@website-src/i18n/copy/christmas';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { ArrowLeft, Check, ImagePlus, X } from 'lucide-react';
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
import {
  EMAIL_PATTERN,
  orderPrice,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
} from './christmas-format';
import ChristmasLookPicker from './christmas-look-picker';
import ChristmasResendDialog from './christmas-resend-dialog';
import { trackChristmas } from './christmas-track';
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
  const [selected, setSelected] = useState<string[]>(() =>
    config.looks.slice(0, 3).map((look) => look.key),
  );
  const [email, setEmail] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [isPaying, setIsPaying] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const getTurnstileToken = useEventTurnstile();

  const actions = useMemo<ChristmasFlowActions>(
    () => ({
      openFlow: () => setIsFlowOpen(true),
      openResend: () => setIsResendOpen(true),
    }),
    [],
  );

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) {
      setUploadState('failed');
      setUploadError(copy.upload.badType);
      return;
    }
    if (file.size > PHOTO_MAX_BYTES) {
      setUploadState('failed');
      setUploadError(copy.upload.tooBig);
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
      setUploadId(result.uploadId);
      setUploadState('uploaded');
      trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTO_UPLOADED, {
        surface: 'flow',
      });
    } catch {
      setUploadState('failed');
      setUploadError(copy.upload.failed);
    }
  }

  async function handlePay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setCheckoutError(copy.checkout.emailError);
      return;
    }
    if (!uploadId || isPaying) {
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
        slug: CHRISTMAS_SLUG,
        uploadId,
      });
      if (!url) {
        throw new Error('Checkout URL missing');
      }
      trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_CHECKOUT_STARTED, {
        lookCount: selected.length,
        surface: 'flow',
      });
      // Stays loading while the browser leaves for Stripe.
      window.location.assign(url);
    } catch {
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

  const price = orderPrice(config, selected.length);
  const isUploading = uploadState === 'uploading';

  return (
    <ChristmasFlowContext.Provider value={actions}>
      {children}
      <Dialog open={isFlowOpen} onOpenChange={setIsFlowOpen}>
        <DialogContent
          className="h-dvh max-h-dvh max-w-none gap-0 rounded-none p-0 sm:h-[min(860px,94dvh)] sm:max-w-md sm:rounded-2xl"
          showCloseButton={false}
        >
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
              <DialogBody className="px-5 pb-6 pt-2">
                <DialogTitle className="text-3xl font-semibold leading-tight">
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
                        <Spinner className="size-3" />
                        {copy.upload.uploading}
                      </Badge>
                    ) : null}
                  </div>
                ) : (
                  <div className="mt-5 aspect-[4/5] max-h-80 w-full rounded-xl border border-dashed border-border [&>div]:size-full">
                    <Button
                      className="size-full flex-col justify-center"
                      onClick={() => fileInput.current?.click()}
                      textTransform="none"
                      variant={ButtonVariant.GHOST}
                    >
                      <ImagePlus aria-hidden="true" className="size-9" />
                      <span className="mt-1 text-base font-semibold">
                        {copy.upload.choose}
                      </span>
                      <span className="text-sm font-normal text-muted-foreground">
                        {copy.upload.chooseHint}
                      </span>
                    </Button>
                  </div>
                )}
                {uploadError ? (
                  <p className="mt-3 text-sm text-destructive" role="alert">
                    {uploadError}
                  </p>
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
                  {fillCopy(copy.looksStep.sub, {
                    n: config.photosPerLook,
                  })}
                </DialogDescription>
                <div className="mt-4">
                  <ChristmasLookPicker
                    ariaLabel={copy.looksStep.title}
                    copy={copy}
                    looks={config.looks}
                    onChange={setSelected}
                    selected={selected}
                  />
                </div>
              </DialogBody>
              <DialogFooter className="border-t border-border p-5 sm:flex-col">
                <p className="flex justify-between text-sm text-muted-foreground">
                  <span>
                    {countLabel(copy, 'looks', selected.length, locale)},{' '}
                    {countLabel(
                      copy,
                      'photos',
                      selected.length * config.photosPerLook,
                      locale,
                    )}
                  </span>
                  <span>{copy.looksStep.oneTime}</span>
                </p>
                <Button
                  className="w-full"
                  disabled={selected.length === 0}
                  onClick={() => setStep('checkout')}
                  size={ButtonSize.PUBLIC}
                >
                  {copy.looksStep.continue}
                  {selected.length > 0 ? ` · ${price}` : ''}
                </Button>
              </DialogFooter>
            </>
          ) : null}

          {step === 'checkout' ? (
            <form
              className="flex min-h-0 flex-1 flex-col"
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
                <div className="mt-4 rounded-xl border border-border p-4">
                  <p className="flex justify-between font-semibold">
                    <span>{copy.checkout.order}</span>
                    <span>{price}</span>
                  </p>
                  <p className="mt-1.5 text-sm text-muted-foreground">
                    {countLabel(copy, 'looks', selected.length, locale)},{' '}
                    {countLabel(
                      copy,
                      'photos',
                      selected.length * config.photosPerLook,
                      locale,
                    )}
                  </p>
                </div>
                <div className="mt-5">
                  <Input
                    autoComplete="email"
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
                  <p className="mt-2 text-sm text-destructive" role="alert">
                    {checkoutError}
                  </p>
                ) : null}
                <p className="mt-4 text-xs text-muted-foreground">
                  {copy.checkout.note}
                </p>
              </DialogBody>
              <DialogFooter className="border-t border-border p-5">
                <Button
                  className={cn('w-full')}
                  disabled={isPaying}
                  size={ButtonSize.PUBLIC}
                  type="submit"
                >
                  {isPaying ? (
                    <>
                      <Spinner className="size-4" />
                      {copy.checkout.paying}
                    </>
                  ) : (
                    fillCopy(copy.checkout.pay, { price })
                  )}
                </Button>
              </DialogFooter>
            </form>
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
