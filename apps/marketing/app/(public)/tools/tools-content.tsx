import {
  CardGap,
  CardPadding,
  IS_YOUTUBE_OUTLIERS_PAUSED,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import PageLayout from '@web-components/PageLayout';
import { Cpu, FileText, Scissors, TrendingUp } from 'lucide-react';
import Link from 'next/link';

export default function ToolsContent(): React.ReactElement {
  return (
    <PageLayout
      compact
      description={`Choose an AI model${IS_YOUTUBE_OUTLIERS_PAUSED ? '' : ", find a channel's breakout videos,"} or turn a video you upload into useful content. Get a result before signup, then keep going in Genfeed.`}
      title="Free AI tools for models and content"
    >
      <section className="container mx-auto px-6 py-20">
        <div className="grid max-w-5xl gap-6 md:grid-cols-2">
          <Card
            gap={CardGap.LG}
            padding={CardPadding.XL}
            className="flex flex-col"
          >
            <Cpu aria-hidden="true" className="size-5" />
            <div>
              <Heading as="h2" size="xl">
                AI model selector
              </Heading>
              <Text as="p" className="mt-2 leading-6" color="muted" size="sm">
                Find AI models for images, video, writing, voice, and music.
                Compare live catalog matches instantly. No signup or API key.
              </Text>
            </div>
            <Link
              className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline"
              href="/tools/ai-model-selector"
            >
              Choose an AI model &rarr;
            </Link>
          </Card>
          <Card
            gap={CardGap.LG}
            padding={CardPadding.XL}
            className="flex flex-col"
          >
            <div className="flex size-11 items-center justify-center bg-gray-100">
              <FileText aria-hidden="true" className="size-5" />
            </div>
            <div>
              <Heading as="h2" size="xl">
                Video to article and newsletter
              </Heading>
              <Text as="p" className="mt-2 leading-6" color="muted" size="sm">
                Upload one video and turn it into a standard article, LinkedIn
                article, X article, or newsletter.
              </Text>
            </div>
            <Link
              className="text-sm font-semibold text-primary hover:underline"
              href="/tools/youtube-long-form"
            >
              Try the free tool &rarr;
            </Link>
          </Card>
          <Card
            gap={CardGap.LG}
            padding={CardPadding.XL}
            className="flex flex-col"
          >
            <div className="flex size-11 items-center justify-center bg-gray-100">
              <Scissors aria-hidden="true" className="size-5" />
            </div>
            <div>
              <Heading as="h2" size="xl">
                Video to transcript and clips
              </Heading>
              <Text as="p" className="mt-2 leading-6" color="muted" size="sm">
                Upload a video, get a timestamped transcript and three
                short-form clip opportunities, and render one preview free.
              </Text>
            </div>
            <Link
              className="text-sm font-semibold text-primary hover:underline"
              href="/tools/youtube-clipper"
            >
              Try the free tool &rarr;
            </Link>
          </Card>
          {IS_YOUTUBE_OUTLIERS_PAUSED ? null : (
            <Card
              gap={CardGap.LG}
              padding={CardPadding.XL}
              className="flex flex-col"
            >
              <div className="flex size-11 items-center justify-center bg-gray-100">
                <TrendingUp aria-hidden="true" className="size-5" />
              </div>
              <div>
                <Heading as="h2" size="xl">
                  YouTube outlier finder
                </Heading>
                <Text as="p" className="mt-2 leading-6" color="muted" size="sm">
                  Paste a channel and see the videos that got 3x or more of its
                  usual views.
                </Text>
              </div>
              <Link
                className="text-sm font-semibold text-primary hover:underline"
                href="/tools/youtube-outliers"
              >
                Try the free tool &rarr;
              </Link>
            </Card>
          )}
        </div>
      </section>
    </PageLayout>
  );
}
