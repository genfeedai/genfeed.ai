import { getAppSignUpUrl } from '@data/app-links';
import { getStandaloneRelatedLinks } from '@data/related-links.data';
import { ButtonSize, ButtonVariant, CardPadding } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import RelatedLinks from '@web-components/content/RelatedLinks';
import MarketingEntrance from '@web-components/MarketingEntrance';
import EditorialPoster from '@web-components/marketing/EditorialPoster';
import PageLayout from '@web-components/PageLayout';
import { Check, Quote, ShieldCheck, X } from 'lucide-react';
import Link from 'next/link';

interface PathStep {
  description: string;
  step: string;
  title: string;
}

interface ScorecardDimension {
  description: string;
  title: string;
}

/**
 * The six-step path: interview and corpus are the expert's truth and taste;
 * profile, score, first system, and weekly digest are what Genfeed builds
 * from them. Numbered to match the "How It Works" pattern used across
 * `use-cases/[slug]` and `agent`.
 */
const PATH_STEPS: PathStep[] = [
  {
    description:
      'Answer a structured interview about who you serve, what you believe, and what makes you different. This is the source of truth Genfeed builds from — not a generic brief filled in once and forgotten.',
    step: '01',
    title: 'Positioning interview',
  },
  {
    description:
      'Feed in your talks, newsletters, posts, and call notes. Genfeed reads your own material as brand memory instead of guessing your voice from a form.',
    step: '02',
    title: 'Corpus intake',
  },
  {
    description:
      'Genfeed generates a harness — a structured voice and positioning profile built from your corpus and interview, not a template shared across every account.',
    step: '03',
    title: 'Voice profile',
  },
  {
    description:
      'The profile is scored against six positioning dimensions, so you see exactly what is strong and what is missing before a single post goes out.',
    step: '04',
    title: 'Positioning scorecard',
  },
  {
    description:
      'Review a first content plan generated from your interview and corpus. Nothing renders or schedules until you approve it.',
    step: '05',
    title: 'First content system',
  },
  {
    description:
      'Every week, see what won and what to record next — the call, talk, or post that will feed the corpus and sharpen the system.',
    step: '06',
    title: 'Weekly digest',
  },
];

/**
 * The positioning scorecard breaks the "score" step (04) into the six
 * dimensions the issue calls out explicitly.
 */
const SCORECARD_DIMENSIONS: ScorecardDimension[] = [
  {
    description:
      'Whether your point of view is specific enough to be memorable, not just correct.',
    title: 'Attractive character',
  },
  {
    description:
      'The moment that explains why you do this work — sourced from your own interview, not invented.',
    title: 'Origin story',
  },
  {
    description:
      'The single belief that, if your audience adopted it, would make everything else you say obvious.',
    title: 'Big Domino',
  },
  {
    description:
      'What has changed in your market that makes the old way of doing things obsolete.',
    title: 'New opportunity',
  },
  {
    description:
      'The proof — talks, clients, results, credentials — that backs up the claim before anyone asks for it.',
    title: 'Authority signals',
  },
  {
    description:
      'What you say that a generic expert in your category would not, and why it matters.',
    title: 'Differentiation',
  },
];

const HERO_VISUAL = (
  <EditorialPoster
    detail="You supply the truth and the taste — the interview, the corpus, the judgment call on what's worth saying. Genfeed supplies the system and the loop that turns it into content, every week."
    eyebrow="For experts, coaches, and founders"
    footer={<span>Reviewed and approved by you, every time</span>}
    items={[
      { label: 'You bring', value: 'Your interview, talks, and call notes' },
      { label: 'Genfeed builds', value: 'A scored positioning profile' },
      {
        label: 'You review',
        value: 'The first content plan, before anything runs',
      },
      {
        label: 'You get',
        value: 'A weekly digest of what won and what to record next',
      },
    ]}
    subtitle="Not another AI tool to operate"
    title="Your Brand OS, built from what you already know"
  />
);

export default function ExpertsContent() {
  const signUpHref = getAppSignUpUrl('?accountType=EXPERT');

  return (
    <MarketingEntrance>
      <PageLayout
        compact
        description="Built for consultants, coaches, founders, and practitioners who know their business cold but never wanted to become an AI-tool operator. You bring the truth and the taste; Genfeed brings the system and the loop."
        heroActions={
          <>
            <ButtonTracked
              asChild
              size={ButtonSize.PUBLIC}
              trackingData={{ action: 'build_brand_os' }}
              trackingName="experts_hero_click"
            >
              <a href={signUpHref} rel="noopener noreferrer" target="_blank">
                Build your Brand OS
              </a>
            </ButtonTracked>
            <ButtonTracked
              asChild
              size={ButtonSize.PUBLIC}
              trackingData={{ action: 'self_host' }}
              trackingName="experts_hero_click"
              variant={ButtonVariant.SECONDARY}
            >
              <Link href="/self-hosted">Self-host Genfeed</Link>
            </ButtonTracked>
          </>
        }
        heroVisual={HERO_VISUAL}
        title="You supply the truth, Genfeed supplies the system"
      >
        {/* Six-step path */}
        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <Heading as="h2" className="mb-2" size="2xl">
            The six-step path
          </Heading>
          <Text as="p" className="mb-8" color="muted">
            One workflow, from your first interview to a running weekly
            operation.
          </Text>
          <GridFrame>
            <GridFrameRow as="ol" columns={1}>
              {PATH_STEPS.map((item) => (
                <GridFrameCell
                  as="li"
                  className="flex items-start gap-5"
                  key={item.step}
                >
                  <CardIcon
                    tone="neutral"
                    size="lg"
                    isBordered
                    icon={
                      <span className="text-muted-foreground tabular-nums">
                        {item.step}
                      </span>
                    }
                  />
                  <div>
                    <Heading as="h3" className="mb-1" size="lg">
                      {item.title}
                    </Heading>
                    <Text as="p" color="muted" size="sm">
                      {item.description}
                    </Text>
                  </div>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
        </section>

        {/* Positioning scorecard breakdown */}
        <section className="gsap-section max-w-6xl mx-auto pb-16 px-6">
          <Heading as="h2" className="mb-2" size="2xl">
            The positioning scorecard
          </Heading>
          <Text as="p" className="mb-8" color="muted">
            Step 04 scores your profile against six dimensions before Genfeed
            drafts anything.
          </Text>
          <GridFrame>
            <GridFrameRow className="gsap-grid" columns={3}>
              {SCORECARD_DIMENSIONS.map((dimension) => (
                <GridFrameCell
                  as="article"
                  className="gsap-card"
                  key={dimension.title}
                >
                  <Heading as="h3" className="mb-2" size="lg">
                    {dimension.title}
                  </Heading>
                  <Text as="p" color="muted" size="sm">
                    {dimension.description}
                  </Text>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
        </section>

        {/* Before / after — illustrative example, not a customer testimonial */}
        <section className="gsap-section max-w-6xl mx-auto pb-16 px-6">
          <Heading as="h2" className="mb-2" size="2xl">
            Grounded in your corpus, not a prompt
          </Heading>
          <Text as="p" className="mb-8" color="muted">
            An illustrative example — not a real customer post — of the
            difference between a prompt with no source and a post pulled from an
            expert&apos;s own material.
          </Text>
          <GridFrame>
            <GridFrameRow columns={2}>
              <GridFrameCell padding="lg">
                <div className="mb-4 flex items-center gap-2">
                  <X className="size-4 text-destructive" />
                  <Text size="sm" weight="semibold">
                    Generic AI post
                  </Text>
                </div>
                <Text as="p" className="leading-6" color="muted" size="sm">
                  &ldquo;Consistency is everything. The best founders show up
                  every day and share value with their audience.&rdquo;
                </Text>
              </GridFrameCell>
              <GridFrameCell padding="lg">
                <div className="mb-4 flex items-center gap-2">
                  <Check className="size-4 text-success" />
                  <Text size="sm" weight="semibold">
                    Grounded in your corpus
                  </Text>
                </div>
                <Text as="p" className="leading-6" color="muted" size="sm">
                  &ldquo;I used to think consistency meant posting daily. Then I
                  watched three clients burn out chasing a schedule instead of a
                  point of view. The founders who compound aren&apos;t the ones
                  who post the most — they&apos;re the ones whose last ten posts
                  you&apos;d recognize as theirs blindfolded.&rdquo;
                </Text>
                <div className="mt-4 flex items-center gap-2 border-t border-border pt-4">
                  <Quote className="size-3.5 shrink-0 text-muted-foreground" />
                  <Text color="muted" size="xs" weight="medium">
                    Source: your 2024 keynote transcript
                  </Text>
                </div>
              </GridFrameCell>
            </GridFrameRow>
          </GridFrame>
        </section>

        {/* Approval gate — no autonomous publishing claim */}
        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <Card padding={CardPadding.XL}>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <CardIcon
                tone="neutral"
                size="lg"
                isBordered
                icon={<ShieldCheck className="size-5 text-foreground" />}
              />
              <div className="flex flex-col gap-2">
                <Heading as="h2" size="xl">
                  Nothing publishes without your approval
                </Heading>
                <Text as="p" color="muted" size="sm">
                  Publish approval is on by default for every expert account.
                  Genfeed drafts the positioning scorecard and the first content
                  system from your corpus and interview; you review and approve
                  before anything renders, schedules, or goes out. There is no
                  autonomous-publishing mode you have to opt out of — approval
                  is the starting state.
                </Text>
              </div>
            </div>
          </Card>
        </section>

        {/* Final CTA */}
        <section className="max-w-4xl mx-auto pb-16 px-6">
          <GridFrame>
            <GridFrameRow>
              <GridFrameCell className="flex flex-col items-center gap-6 text-center sm:p-12">
                <div>
                  <Heading as="h2" className="mb-2" size="2xl">
                    Build your Brand OS
                  </Heading>
                  <Text as="p" className="mx-auto max-w-lg" color="muted">
                    Start with the positioning interview. Your corpus, your
                    scorecard, and your first reviewable content plan follow
                    from there.
                  </Text>
                </div>
                <div className="flex flex-row flex-wrap items-center justify-center gap-4">
                  <ButtonTracked
                    asChild
                    size={ButtonSize.PUBLIC}
                    trackingData={{ action: 'build_brand_os' }}
                    trackingName="experts_cta_click"
                  >
                    <a
                      href={signUpHref}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      Build your Brand OS
                    </a>
                  </ButtonTracked>
                  <ButtonTracked
                    asChild
                    size={ButtonSize.PUBLIC}
                    trackingData={{ action: 'self_host' }}
                    trackingName="experts_cta_click"
                    variant={ButtonVariant.SECONDARY}
                  >
                    <Link href="/self-hosted">Self-host Genfeed</Link>
                  </ButtonTracked>
                </div>
              </GridFrameCell>
            </GridFrameRow>
          </GridFrame>
        </section>
        <RelatedLinks
          links={getStandaloneRelatedLinks('/experts')}
          title="Keep exploring"
        />
      </PageLayout>
    </MarketingEntrance>
  );
}
