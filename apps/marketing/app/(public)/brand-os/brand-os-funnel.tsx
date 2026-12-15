'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { IBrandOsPreview } from '@genfeedai/contracts/interfaces';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { Textarea } from '@ui/primitives/textarea';
import { Text } from '@ui/typography/text';
import { useEarlyInput } from '@web-hooks/ui/use-early-input';
import {
  WEBSITE_ANALYTICS_EVENTS,
  type WebsiteAnalyticsEventProperties,
} from '@website-src/analytics/analytics-events';
import { captureWebsiteAnalyticsEvent } from '@website-src/analytics/posthog-client';
import { loadPublicService } from '@website-src/api/load-public-service';
import { buildAuthHandoffHref } from '@website-src/auth/auth-handoff';
import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  BrandOSPreviewState,
  type BrandOSPreviewStateName,
} from './brand-os-preview-state';

function captureBrandOsWebsiteEvent<
  E extends
    | typeof WEBSITE_ANALYTICS_EVENTS.BRAND_OS_AUTH_HANDOFF
    | typeof WEBSITE_ANALYTICS_EVENTS.BRAND_OS_CTA_VIEWED
    | typeof WEBSITE_ANALYTICS_EVENTS.BRAND_OS_INTAKE_STARTED
    | typeof WEBSITE_ANALYTICS_EVENTS.BRAND_OS_PREVIEW_COMPLETED,
>(event: E, properties: WebsiteAnalyticsEventProperties[E]): void {
  captureWebsiteAnalyticsEvent(event, properties);
}

function resolvePreviewState(
  preview: IBrandOsPreview,
): 'blocked' | 'partial' | 'ready' {
  if (preview.draft.status === 'blocked') {
    return 'blocked';
  }
  if (
    preview.draft.status === 'partial' ||
    preview.draft.status === 'missing'
  ) {
    return 'partial';
  }
  return 'ready';
}

function isBlockedPreviewError(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('response' in error)) {
    return false;
  }
  const response = (error as { response?: { status?: number } }).response;
  return response?.status === 400 || response?.status === 422;
}

export function BrandOsFunnel(): React.ReactElement {
  const [url, setUrl] = useState('');
  const [guidance, setGuidance] = useState('');
  const [preview, setPreview] = useState<IBrandOsPreview | null>(null);
  const [state, setState] = useState<BrandOSPreviewStateName>('idle');
  const [error, setError] = useState<string | null>(null);
  const intakeCapturedRef = useRef(false);
  const viewedRef = useRef(false);
  const handoffCapturedRef = useRef(new Set<'sign_in' | 'sign_up'>());
  const previewInFlightRef = useRef(false);

  // use-effect-audit: ignore sends one analytics event when the funnel is first viewed
  useEffect(() => {
    if (viewedRef.current) {
      return;
    }
    viewedRef.current = true;
    captureBrandOsWebsiteEvent(WEBSITE_ANALYTICS_EVENTS.BRAND_OS_CTA_VIEWED, {
      surface: 'brand_os',
    });
  }, []);

  const handleInputStarted = (kind: 'manual' | 'url') => {
    setPreview(null);
    setError(null);
    setState('input-started');
    if (!intakeCapturedRef.current) {
      intakeCapturedRef.current = true;
      captureBrandOsWebsiteEvent(
        WEBSITE_ANALYTICS_EVENTS.BRAND_OS_INTAKE_STARTED,
        { intakeKind: kind },
      );
    }
  };

  const handleUrlChange = (value: string) => {
    setUrl(value);
    if (value.trim()) {
      setGuidance('');
      handleInputStarted('url');
    } else if (!guidance.trim()) {
      setState('idle');
    }
  };

  const handleGuidanceChange = (value: string) => {
    setGuidance(value);
    if (value.trim()) {
      setUrl('');
      handleInputStarted('manual');
    } else if (!url.trim()) {
      setState('idle');
    }
  };

  const urlRef = useEarlyInput(handleUrlChange);
  const guidanceRef = useEarlyInput<HTMLTextAreaElement>(handleGuidanceChange);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (previewInFlightRef.current) {
      return;
    }
    const normalizedUrl = url.trim();
    const normalizedGuidance = guidance.trim();
    if (Boolean(normalizedUrl) === Boolean(normalizedGuidance)) {
      setError('Enter either one public URL or manual guidance.');
      setState('missing-evidence');
      return;
    }

    setError(null);
    setPreview(null);
    setState('scanning');
    previewInFlightRef.current = true;
    try {
      const result = await (await loadPublicService()).previewBrandOs({
        ...(normalizedGuidance ? { guidance: normalizedGuidance } : {}),
        ...(normalizedUrl ? { url: normalizedUrl } : {}),
      });
      const nextState = resolvePreviewState(result);
      setPreview(result);
      setState(nextState);
      captureBrandOsWebsiteEvent(
        WEBSITE_ANALYTICS_EVENTS.BRAND_OS_PREVIEW_COMPLETED,
        { outcome: nextState },
      );
    } catch (previewError) {
      const nextState = isBlockedPreviewError(previewError)
        ? 'blocked'
        : 'error';
      setState(nextState);
      setError(
        nextState === 'blocked'
          ? 'That source cannot be scanned safely. Use a public URL or manual guidance.'
          : 'The preview service is temporarily unavailable. Your input was not saved.',
      );
      captureBrandOsWebsiteEvent(
        WEBSITE_ANALYTICS_EVENTS.BRAND_OS_PREVIEW_COMPLETED,
        { outcome: nextState },
      );
    } finally {
      previewInFlightRef.current = false;
    }
  };

  const captureHandoff = (authMode: 'sign_in' | 'sign_up') => {
    if (handoffCapturedRef.current.has(authMode)) {
      return;
    }
    handoffCapturedRef.current.add(authMode);
    captureBrandOsWebsiteEvent(WEBSITE_ANALYTICS_EVENTS.BRAND_OS_AUTH_HANDOFF, {
      authMode,
    });
  };

  return (
    <div className="grid gap-6">
      <Form
        className="bg-background p-5 shadow-border sm:p-6"
        aria-label="Brand OS preview intake"
        onSubmit={(event) => void handleSubmit(event)}
      >
        <Field
          description="Public http or https pages only. Private networks and redirect escapes are blocked."
          label="Website URL"
        >
          <Input
            ref={urlRef}
            autoComplete="url"
            maxLength={2048}
            placeholder="https://example.com"
            type="url"
            value={url}
            onChange={(event) => handleUrlChange(event.target.value)}
          />
        </Field>

        <div
          aria-hidden="true"
          className="text-center text-xs text-muted-foreground"
        >
          or
        </div>

        <Field
          description="Up to 12,000 characters. Guidance stays in the preview payload and never enters the auth URL or analytics."
          label="Manual brand guidance"
        >
          <Textarea
            ref={guidanceRef}
            maxLength={12000}
            placeholder="Describe your audience, voice, positioning, and visual direction."
            rows={5}
            value={guidance}
            onChange={(event) => handleGuidanceChange(event.target.value)}
          />
        </Field>

        {error ? (
          <Text className="text-sm text-destructive" role="alert">
            {error}
          </Text>
        ) : null}

        <Button
          ariaLabel="Build Brand OS preview"
          isDisabled={state === 'scanning' || (!url.trim() && !guidance.trim())}
          isLoading={state === 'scanning'}
          label="Build preview"
          size={ButtonSize.PUBLIC}
          type="submit"
          withWrapper={false}
        />
      </Form>

      <BrandOSPreviewState
        announce
        draft={preview?.draft}
        scaleRole="monument"
        state={state}
      />

      {preview ? (
        <div
          aria-live="polite"
          className="flex flex-col gap-3 bg-background p-5 shadow-border sm:p-6"
          data-brand-os-state="conversion-prompted"
        >
          <Text className="text-sm leading-6 text-muted-foreground">
            Save this source-backed draft to a workspace. Only the short-lived
            opaque handoff token crosses authentication.
          </Text>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button asChild size={ButtonSize.PUBLIC} withWrapper={false}>
              <Link
                data-ph-no-capture
                href={buildAuthHandoffHref(
                  'sign-up',
                  'brandOsToken',
                  preview.previewToken,
                )}
                onClick={() => captureHandoff('sign_up')}
              >
                Create workspace and save
              </Link>
            </Button>
            <Button
              asChild
              size={ButtonSize.PUBLIC}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <Link
                data-ph-no-capture
                href={buildAuthHandoffHref(
                  'login',
                  'brandOsToken',
                  preview.previewToken,
                )}
                onClick={() => captureHandoff('sign_in')}
              >
                Sign in and save
              </Link>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
