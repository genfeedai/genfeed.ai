'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  IPublicYoutubeClipperRecommendation,
  IPublicYoutubeClipperToolSession,
} from '@genfeedai/contracts/interfaces';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import { Form } from '@ui/primitives/form';
import { Progress } from '@ui/primitives/progress';
import { Heading } from '@ui/typography/heading';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import {
  WEBSITE_ANALYTICS_EVENTS,
  type WebsiteAnalyticsEventProperties,
} from '@website-src/analytics/analytics-events';
import { captureWebsiteAnalyticsEvent } from '@website-src/analytics/posthog-client';
import { loadPublicService } from '@website-src/api/load-public-service';
import { buildAuthHandoffHref } from '@website-src/auth/auth-handoff';
import { uploadToolVideo } from '@website-src/tools/upload-tool-video';
import VideoFileField, {
  getVideoFileProblem,
} from '@website-src/tools/video-file-field';
import { Clock3, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';

const POLL_INTERVAL_MS = 2_000;

type YoutubeClipperEvent =
  | typeof WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_ANALYSIS_COMPLETED
  | typeof WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_AUTH_HANDOFF
  | typeof WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_PREVIEW_COMPLETED
  | typeof WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_PREVIEW_REQUESTED
  | typeof WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_TOOL_SUBMITTED
  | typeof WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_TOOL_VIEWED;

function captureYoutubeClipEvent<E extends YoutubeClipperEvent>(
  event: E,
  properties: WebsiteAnalyticsEventProperties[E],
): void {
  captureWebsiteAnalyticsEvent(event, properties);
}

function formatTimestamp(seconds: number): string {
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const remainder = wholeSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`;
}

function RecommendationCard({
  disabled,
  index,
  onPreview,
  recommendation,
}: {
  readonly disabled: boolean;
  readonly index: number;
  readonly onPreview: () => void;
  readonly recommendation: IPublicYoutubeClipperRecommendation;
}): React.ReactElement {
  return (
    <article className="grid gap-4 bg-background p-5 shadow-border">
      <div className="flex items-start justify-between gap-4">
        <div>
          <Text variant="eyebrow" size="xs">
            <MetaLine
              isInline
              items={[
                <>
                  {'Clip '}
                  {index + 1}
                </>,
                recommendation.clipType,
              ]}
            />
          </Text>
          <Heading as="h3" className="mt-2" size="lg">
            {recommendation.title}
          </Heading>
        </div>
        <span className="shrink-0 text-xs font-semibold text-muted-foreground">
          {formatTimestamp(recommendation.startTime)}–
          {formatTimestamp(recommendation.endTime)}
        </span>
      </div>
      <Text className="text-sm leading-6 text-muted-foreground">
        {recommendation.summary}
      </Text>
      <div className="flex flex-wrap gap-2">
        {recommendation.tags.slice(0, 4).map((tag) => (
          <span
            className="bg-gray-100 px-2 py-1 text-xs text-muted-foreground"
            key={tag}
          >
            {tag}
          </span>
        ))}
      </div>
      <Button
        ariaLabel={`Generate free preview for ${recommendation.title}`}
        isDisabled={disabled}
        label="Generate free preview"
        onClick={onPreview}
        size={ButtonSize.PUBLIC}
        variant={ButtonVariant.SECONDARY}
        withWrapper={false}
      />
    </article>
  );
}

export default function YoutubeClipperContent(): React.ReactElement {
  const [file, setFile] = useState<File | null>(null);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [session, setSession] =
    useState<IPublicYoutubeClipperToolSession | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const viewedRef = useRef(false);
  const analysisOutcomeRef = useRef<'failed' | 'ready' | null>(null);
  const previewOutcomeRef = useRef<'failed' | 'ready' | null>(null);
  const authCapturedRef = useRef(new Set<'sign_in' | 'sign_up'>());

  // use-effect-audit: ignore sends one analytics event when the tool is first viewed
  useEffect(() => {
    if (viewedRef.current) {
      return;
    }
    viewedRef.current = true;
    captureYoutubeClipEvent(
      WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_TOOL_VIEWED,
      {
        surface: 'youtube_clipper',
      },
    );
  }, []);

  // use-effect-audit: ignore poll timer; cleanup drops stale responses
  useEffect(() => {
    if (!session?.previewToken) {
      return;
    }
    const shouldPoll =
      ['analyzing', 'queued'].includes(session.status) ||
      ['generating', 'queued'].includes(session.preview.status);
    if (!shouldPoll) {
      return;
    }

    const abortController = new AbortController();
    const timeout = window.setTimeout(() => {
      loadPublicService()
        .then((publicService) =>
          publicService.getPublicYoutubeClipper(session.previewToken),
        )
        .then((nextSession) => {
          if (!abortController.signal.aborted) {
            setSession(nextSession);
          }
        })
        .catch(() => {
          if (!abortController.signal.aborted) {
            setError(
              'We could not refresh this result. Retrying automatically.',
            );
          }
        });
    }, POLL_INTERVAL_MS);

    return () => {
      abortController.abort();
      window.clearTimeout(timeout);
    };
  }, [session]);

  // use-effect-audit: ignore sends one analytics event per analysis outcome
  useEffect(() => {
    if (!session || !['failed', 'ready'].includes(session.status)) {
      return;
    }
    const outcome = session.status as 'failed' | 'ready';
    if (analysisOutcomeRef.current === outcome) {
      return;
    }
    analysisOutcomeRef.current = outcome;
    captureYoutubeClipEvent(
      WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_ANALYSIS_COMPLETED,
      { outcome },
    );
  }, [session]);

  // use-effect-audit: ignore sends one analytics event per preview outcome
  useEffect(() => {
    if (!session || !['failed', 'ready'].includes(session.preview.status)) {
      return;
    }
    const outcome = session.preview.status as 'failed' | 'ready';
    if (previewOutcomeRef.current === outcome) {
      return;
    }
    previewOutcomeRef.current = outcome;
    captureYoutubeClipEvent(
      WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_PREVIEW_COMPLETED,
      { outcome },
    );
  }, [session]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting || !file) {
      return;
    }
    const problem = getVideoFileProblem(file);
    if (problem) {
      setError(problem);
      return;
    }
    setIsSubmitting(true);
    setError(null);
    setSession(null);
    analysisOutcomeRef.current = null;
    previewOutcomeRef.current = null;
    captureYoutubeClipEvent(
      WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_TOOL_SUBMITTED,
      { surface: 'youtube_clipper' },
    );
    try {
      setUploadPercent(0);
      const uploadToken = await uploadToolVideo(file, setUploadPercent);
      setUploadPercent(null);
      const nextSession = await (
        await loadPublicService()
      ).createPublicYoutubeClipper(uploadToken, crypto.randomUUID());
      setSession(nextSession);
    } catch {
      setError(
        'We could not start on your video. Check your connection and try again.',
      );
    } finally {
      setUploadPercent(null);
      setIsSubmitting(false);
    }
  };

  const requestPreview = async (
    recommendation: IPublicYoutubeClipperRecommendation,
    index: number,
  ) => {
    if (!session) {
      return;
    }
    setError(null);
    captureYoutubeClipEvent(
      WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_PREVIEW_REQUESTED,
      { recommendationRank: (index + 1) as 1 | 2 | 3 },
    );
    try {
      setSession(
        await (await loadPublicService()).requestPublicYoutubeClipperPreview(
          session.previewToken,
          recommendation.id,
        ),
      );
    } catch {
      setError('The free preview could not be started. Please try again.');
    }
  };

  const captureAuthHandoff = (authMode: 'sign_in' | 'sign_up') => {
    if (authCapturedRef.current.has(authMode)) {
      return;
    }
    authCapturedRef.current.add(authMode);
    captureYoutubeClipEvent(
      WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_AUTH_HANDOFF,
      { authMode },
    );
  };

  const previewLocked = session?.preview.status !== 'available';
  const previewInFlight =
    session?.preview.status === 'generating' ||
    session?.preview.status === 'queued';

  return (
    <section className="container mx-auto grid gap-10 px-6 py-20 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="grid gap-8">
        <Form
          className="bg-background p-5 shadow-border sm:p-6"
          aria-label="Video to transcript and clips"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <VideoFileField
            description="MP4, MOV or WebM with spoken audio, up to 60 minutes and 1 GB. Your video is deleted within a day unless you continue in Studio."
            isDisabled={isSubmitting}
            onChange={setFile}
            uploadPercent={uploadPercent}
          />
          {error ? (
            <Text className="text-sm text-destructive" role="alert">
              {error}
            </Text>
          ) : null}
          <Button
            ariaLabel="Analyze video"
            isDisabled={!file || isSubmitting}
            isLoading={isSubmitting}
            label="Find my clips"
            size={ButtonSize.PUBLIC}
            type="submit"
            withWrapper={false}
          />
        </Form>

        {session && ['analyzing', 'queued'].includes(session.status) ? (
          <div
            aria-live="polite"
            className="grid gap-3 bg-background p-6 shadow-border"
          >
            <Text className="text-sm font-semibold">
              Analyzing transcript and clip moments…
            </Text>
            <Progress
              aria-label={`${session.progress}% complete`}
              size="xs"
              tone="neutral"
              value={Math.max(2, session.progress)}
            />
          </div>
        ) : null}

        {session?.status === 'failed' ? (
          <Text className="bg-background p-6 text-sm text-destructive shadow-border">
            This video could not be analyzed. Use a video with spoken audio, up
            to 60 minutes long.
          </Text>
        ) : null}

        {session?.status === 'ready' ? (
          <>
            <section className="grid gap-4" aria-labelledby="clipper-results">
              <div>
                <Heading as="h2" id="clipper-results">
                  Three moments worth clipping
                </Heading>
                <Text className="mt-2 text-sm text-muted-foreground">
                  Choose once: this free session renders one preview clip.
                </Text>
              </div>
              <div className="grid gap-4">
                {session.recommendations.map((recommendation, index) => (
                  <RecommendationCard
                    disabled={previewLocked}
                    index={index}
                    key={recommendation.id}
                    onPreview={() => void requestPreview(recommendation, index)}
                    recommendation={recommendation}
                  />
                ))}
              </div>
            </section>

            <section className="grid gap-4" aria-labelledby="transcript">
              <Heading as="h2" id="transcript">
                Timestamped transcript
              </Heading>
              <div className="max-h-[34rem] overflow-y-auto bg-background p-5 shadow-border">
                <DefinitionList variant="properties">
                  {session.transcript.map((segment) => (
                    <DefinitionRow key={`${segment.start}-${segment.end}`}>
                      <DefinitionTerm className="font-mono">
                        {formatTimestamp(segment.start)}
                      </DefinitionTerm>
                      <DefinitionDetail className="leading-6">
                        {segment.text}
                      </DefinitionDetail>
                    </DefinitionRow>
                  ))}
                </DefinitionList>
              </div>
            </section>
          </>
        ) : null}
      </div>

      <aside className="grid content-start gap-5">
        <div className="grid gap-4 bg-background p-6 shadow-border">
          <Sparkles aria-hidden="true" className="size-5" />
          <Heading as="h2" size="lg">
            Free session includes
          </Heading>
          <ul className="grid gap-3 text-sm leading-6 text-muted-foreground">
            <li>Full timestamped transcript</li>
            <li>Three ranked clip recommendations</li>
            <li>One rendered vertical preview</li>
          </ul>
          <Text className="text-xs leading-5 text-muted-foreground">
            <Clock3 aria-hidden="true" className="mr-1 inline size-3.5" />
            Temporary results expire automatically. Your video is never sent to
            product analytics.
          </Text>
        </div>

        {session?.preview.status === 'generating' ||
        session?.preview.status === 'queued' ? (
          <div aria-live="polite" className="bg-background p-6 shadow-border">
            <Text className="text-sm font-semibold">
              Rendering your preview…
            </Text>
          </div>
        ) : null}

        {session?.preview.status === 'failed' ? (
          <Text className="bg-background p-6 text-sm text-destructive shadow-border">
            Preview rendering failed. Your transcript and recommendations are
            still available until this session expires.
          </Text>
        ) : null}

        {session?.preview.status === 'ready' && session.preview.url ? (
          <div
            className="grid gap-4 bg-background p-5 shadow-border"
            data-ph-no-capture
          >
            <Heading as="h2" size="lg">
              Your free preview
            </Heading>
            <VideoPlayer
              src={session.preview.url}
              className="h-auto"
              mediaClassName="h-auto aspect-[9/16] object-contain"
            />
          </div>
        ) : null}

        {session?.status === 'ready' ? (
          <div className="grid gap-3 bg-background p-6 shadow-border">
            <Heading as="h2" size="lg">
              Make the rest in Studio
            </Heading>
            <Text className="text-sm leading-6 text-muted-foreground">
              Create a workspace to keep this transcript, recommendations, and
              preview as a real Clipper project.
            </Text>
            {previewInFlight ? (
              <Text className="text-sm leading-6 text-muted-foreground">
                Finish rendering this preview before continuing so it is saved
                with the Studio project.
              </Text>
            ) : (
              <>
                <Button asChild size={ButtonSize.PUBLIC} withWrapper={false}>
                  <Link
                    data-ph-no-capture
                    href={buildAuthHandoffHref(
                      'sign-up',
                      'clipToolToken',
                      session.previewToken,
                    )}
                    onClick={() => captureAuthHandoff('sign_up')}
                  >
                    Create workspace and continue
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
                      'clipToolToken',
                      session.previewToken,
                    )}
                    onClick={() => captureAuthHandoff('sign_in')}
                  >
                    Sign in and continue
                  </Link>
                </Button>
              </>
            )}
          </div>
        ) : null}
      </aside>
    </section>
  );
}
