import { ButtonSize } from '@genfeedai/contracts';
import { EnvironmentService } from '@services/core/environment.service';
import PricingStrip from '@ui/marketing/PricingStrip';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import FaqGrid from '@web-components/content/FaqGrid';
import MarketingEntrance from '@web-components/MarketingEntrance';
import EditorialPoster from '@web-components/marketing/EditorialPoster';
import PageLayout from '@web-components/PageLayout';

const signupUrl = new URL('/sign-up', EnvironmentService.apps.app);
signupUrl.searchParams.set('utm_source', 'website');
signupUrl.searchParams.set('utm_campaign', 'turbo');
export const TURBO_SIGNUP_HREF = signupUrl.toString();

const STEPS = [
  { title: 'Sign up', description: 'Create your Genfeed account in a minute.' },
  {
    title: 'Tell us about your business',
    description: "Your website, what you sell, who it's for and how you talk.",
  },
  {
    title: 'Get your first posts',
    description:
      'Turbo drafts on-brand images, video and captions, ready to review.',
  },
  {
    title: 'Swipe to approve',
    description: "Keep what fits, skip what doesn't, schedule the rest.",
  },
];

const FAQS = [
  {
    question: 'Do I need a credit card?',
    answer: 'No. Create your account and your first posts come with it.',
  },
  {
    question: 'What if my website says little about my business?',
    answer:
      "Turbo asks a few quick questions before generating, so drafts aren't generic.",
  },
  {
    question: 'Which platforms?',
    answer:
      'Drafts follow the platforms in your brand strategy; you choose where to schedule.',
  },
  {
    question: 'Does anything post automatically?',
    answer: 'No. You approve every post.',
  },
];

function TurboSignupButton() {
  return (
    <ButtonTracked
      asChild
      size={ButtonSize.PUBLIC}
      trackingData={{ action: 'start_signup' }}
      trackingName="turbo_signup_click"
    >
      <a href={TURBO_SIGNUP_HREF}>Start with Turbo</a>
    </ButtonTracked>
  );
}

export default function TurboContent() {
  return (
    <MarketingEntrance>
      <PageLayout
        compact
        description="Tell Genfeed about your business once. Turbo drafts images, video and captions that sound like you."
        heroActions={
          <div className="flex flex-col items-start gap-3">
            <TurboSignupButton />
          </div>
        }
        heroVisual={
          <EditorialPoster
            eyebrow="Turbo"
            title="Your brand in, on-brand content out"
            items={STEPS.map((step) => ({
              label: step.title,
              value: step.description,
            }))}
          />
        }
        showFooter={false}
        title="Your brand in, on-brand content out"
      >
        <section className="gsap-section max-w-6xl mx-auto pb-16 px-6">
          <Heading as="h2" className="mb-8" size="2xl">
            How it works
          </Heading>
          <GridFrame>
            <GridFrameRow as="ol" className="gsap-grid" columns={2}>
              {STEPS.map((step) => (
                <GridFrameCell
                  as="li"
                  className="gsap-card"
                  key={step.title}
                  padding="lg"
                >
                  <Heading as="h3" className="mb-2" size="lg">
                    {step.title}
                  </Heading>
                  <Text as="p" color="muted" size="sm">
                    {step.description}
                  </Text>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
        </section>
        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <Heading as="h2" className="mb-2" size="2xl">
            Nothing posts without you
          </Heading>
          <Text as="p" color="muted">
            Every draft waits for your approval. Reject one and tell us why; we
            keep your reason with it.
          </Text>
        </section>
        <section className="gsap-section max-w-4xl mx-auto pb-16 px-6">
          <Heading as="h2" className="mb-2" size="2xl">
            Learns from what you approve
          </Heading>
          <Text as="p" color="muted">
            Drafts you approve become examples for your next batches, and once
            you have published posts, the ones that perform guide them too.
          </Text>
        </section>
        <section className="max-w-4xl mx-auto pb-16 px-6">
          <GridFrame>
            <GridFrameRow>
              <GridFrameCell className="flex flex-col items-center gap-6 text-center sm:p-12">
                <PricingStrip />
                <div className="flex flex-row flex-wrap items-center justify-center gap-4">
                  <TurboSignupButton />
                </div>
              </GridFrameCell>
            </GridFrameRow>
          </GridFrame>
        </section>
        <section className="gsap-section max-w-6xl mx-auto pb-16 px-6">
          <Heading as="h2" className="mb-8" size="2xl">
            Frequently asked questions
          </Heading>
          <FaqGrid items={FAQS} />
        </section>
        <section className="max-w-4xl mx-auto pb-16 px-6">
          <GridFrame>
            <GridFrameRow>
              <GridFrameCell className="flex flex-col items-center gap-6 text-center sm:p-12">
                <Heading as="h2" size="2xl">
                  Ready when you are
                </Heading>
                <TurboSignupButton />
              </GridFrameCell>
            </GridFrameRow>
          </GridFrame>
        </section>
      </PageLayout>
    </MarketingEntrance>
  );
}
