'use client';

import { getAppLoginUrl } from '@data/app-links';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  IPublicYoutubeLongFormToolResult,
  PublicYoutubeLongFormOutputType,
} from '@genfeedai/contracts/interfaces';
import { CopyButton } from '@ui/buttons/CopyButton';
import { Button } from '@ui/primitives/button';
import { Form } from '@ui/primitives/form';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import {
  WEBSITE_ANALYTICS_EVENTS,
  type WebsiteAnalyticsEventProperties,
} from '@website-src/analytics/analytics-events';
import { captureWebsiteAnalyticsEvent } from '@website-src/analytics/posthog-client';
import { uploadToolVideo } from '@website-src/tools/upload-tool-video';
import VideoFileField, {
  getVideoFileProblem,
} from '@website-src/tools/video-file-field';
import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';

const OUTPUT_OPTIONS: ReadonlyArray<{
  description: string;
  label: string;
  value: PublicYoutubeLongFormOutputType;
}> = [
  {
    description: 'Editorial long-form with clear sections and a conclusion.',
    label: 'Article',
    value: 'article',
  },
  {
    description: 'Professional, insight-led writing for LinkedIn Articles.',
    label: 'LinkedIn article',
    value: 'linkedin-article',
  },
  {
    description: 'A sharp thesis and compact sections for X Articles.',
    label: 'X article',
    value: 'x-article',
  },
  {
    description: 'A complete issue with sections, takeaways, and a CTA.',
    label: 'Newsletter',
    value: 'newsletter',
  },
];

type LongFormEvent =
  | typeof WEBSITE_ANALYTICS_EVENTS.YOUTUBE_LONG_FORM_COMPLETED
  | typeof WEBSITE_ANALYTICS_EVENTS.YOUTUBE_LONG_FORM_SUBMITTED
  | typeof WEBSITE_ANALYTICS_EVENTS.YOUTUBE_LONG_FORM_VIEWED;

function captureLongFormEvent<E extends LongFormEvent>(
  event: E,
  properties: WebsiteAnalyticsEventProperties[E],
): void {
  captureWebsiteAnalyticsEvent(event, properties);
}

/** The API calls load on submit, keeping the auth and API clients off first load. */
const loadRequests = () => import('./long-form-requests');

export default function YoutubeLongFormContent(): React.ReactElement {
  const [file, setFile] = useState<File | null>(null);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const uploadedRef = useRef<{ file: File; uploadToken: string } | null>(null);
  const [outputType, setOutputType] =
    useState<PublicYoutubeLongFormOutputType>('article');
  const [result, setResult] = useState<IPublicYoutubeLongFormToolResult | null>(
    null,
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const viewedRef = useRef(false);

  // use-effect-audit: ignore sends one analytics event when the tool is first viewed
  useEffect(() => {
    if (viewedRef.current) {
      return;
    }
    viewedRef.current = true;
    captureLongFormEvent(WEBSITE_ANALYTICS_EVENTS.YOUTUBE_LONG_FORM_VIEWED, {
      surface: 'youtube_long_form',
    });
  }, []);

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
    setResult(null);
    captureLongFormEvent(WEBSITE_ANALYTICS_EVENTS.YOUTUBE_LONG_FORM_SUBMITTED, {
      outputType,
    });

    try {
      // One upload serves every format the visitor tries for the same file.
      if (uploadedRef.current?.file !== file) {
        setUploadPercent(0);
        uploadedRef.current = {
          file,
          uploadToken: await uploadToolVideo(file, setUploadPercent),
        };
        setUploadPercent(null);
      }
      const { createLongForm } = await loadRequests();
      const generated = await createLongForm(
        uploadedRef.current.uploadToken,
        outputType,
      );
      setResult(generated);
      captureLongFormEvent(
        WEBSITE_ANALYTICS_EVENTS.YOUTUBE_LONG_FORM_COMPLETED,
        { outcome: 'ready', outputType },
      );
    } catch {
      uploadedRef.current = null;
      setError(
        'This video could not be transformed. Use a video with spoken audio, up to 60 minutes long, and try again.',
      );
      captureLongFormEvent(
        WEBSITE_ANALYTICS_EVENTS.YOUTUBE_LONG_FORM_COMPLETED,
        { outcome: 'failed', outputType },
      );
    } finally {
      setUploadPercent(null);
      setIsSubmitting(false);
    }
  };

  return (
    <section className="container mx-auto grid gap-10 px-6 py-20 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="grid gap-8">
        <Form
          spacing="section"
          className="bg-background p-5 shadow-border sm:p-6"
          aria-label="Video to article and newsletter"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <VideoFileField
            description="MP4, MOV or WebM with spoken audio, up to 60 minutes and 1 GB."
            isDisabled={isSubmitting}
            onChange={setFile}
            uploadPercent={uploadPercent}
          />

          <fieldset className="grid gap-3">
            <legend className="text-sm font-semibold">Output format</legend>
            <OptionTileGroup
              ariaLabel="Output format"
              columns={2}
              onValueChange={setOutputType}
              value={outputType}
            >
              {OUTPUT_OPTIONS.map((option) => (
                <OptionTile
                  description={option.description}
                  key={option.value}
                  title={option.label}
                  value={option.value}
                />
              ))}
            </OptionTileGroup>
          </fieldset>

          {error ? (
            <Text className="text-sm text-destructive" role="alert">
              {error}
            </Text>
          ) : null}

          <Button
            ariaLabel="Transform video"
            isDisabled={!file || isSubmitting}
            isLoading={isSubmitting}
            label={isSubmitting ? 'Writing long-form text…' : 'Create text'}
            size={ButtonSize.PUBLIC}
            type="submit"
            withWrapper={false}
          />
        </Form>

        {isSubmitting && uploadPercent === null ? (
          <div
            aria-live="polite"
            className="grid gap-2 bg-background p-6 shadow-border"
          >
            <Text className="text-sm font-semibold">
              Transcribing and writing…
            </Text>
            <Text className="text-sm text-muted-foreground">
              Long videos take longer. Keep this tab open while the workflow
              completes.
            </Text>
          </div>
        ) : null}

        {result ? (
          <article className="grid gap-5 bg-background p-6 shadow-border">
            <div className="grid gap-2">
              <Text variant="eyebrow" size="xs">
                {OUTPUT_OPTIONS.find(
                  (option) => option.value === result.outputType,
                )?.label ?? result.outputType}
              </Text>
              <Heading as="h2">{result.title}</Heading>
              <Text className="text-sm leading-6 text-muted-foreground">
                {result.summary}
              </Text>
            </div>
            <pre className="whitespace-pre-wrap font-sans text-sm leading-7 text-foreground">
              {result.content}
            </pre>
            <CopyButton
              ariaLabel="Copy generated long-form text"
              isSilent
              label="Copy text"
              showLabel
              size={ButtonSize.PUBLIC}
              value={`# ${result.title}\n\n${result.summary}\n\n${result.content}`}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            />
            {result.contentId ? null : (
              <div className="grid gap-3 bg-gray-100 p-4">
                <Text className="text-sm leading-6 text-muted-foreground">
                  Sign in before your next run to save the generated text in
                  your workspace.
                </Text>
                <Button
                  asChild
                  size={ButtonSize.PUBLIC}
                  variant={ButtonVariant.SECONDARY}
                  withWrapper={false}
                >
                  <Link href={getAppLoginUrl()}>
                    Sign in to save future results
                  </Link>
                </Button>
              </div>
            )}
          </article>
        ) : null}
      </div>

      <aside className="h-fit bg-background p-6 shadow-border">
        <Sparkles aria-hidden="true" className="size-5" />
        <Heading as="h2" className="mt-4" size="lg">
          One transcript, four formats
        </Heading>
        <Text className="mt-3 text-sm leading-6 text-muted-foreground">
          Every format uses the same source and transcription actions. Only the
          selected output is generated. Signed-in results are saved to your
          workspace. Your video is deleted within a day.
        </Text>
      </aside>
    </section>
  );
}
