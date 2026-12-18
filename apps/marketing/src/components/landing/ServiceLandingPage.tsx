import { getAppSignUpUrl, SIGN_UP_LABEL, SIGN_UP_OFFER } from '@data/app-links';
import { BOOKING_HREF, BOOKING_PAGE_SLUG } from '@data/booking.data';
import { getLandingRelatedLinks } from '@data/related-links.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { ServiceLandingActionsProps } from '@props/website/service-landing.props';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import PublicShell from '@ui/shell/PublicShell';
import { Text } from '@ui/typography/text';
import ConnectAgentButton from '@web-components/buttons/connect-agent/ConnectAgentButton';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import FaqGrid from '@web-components/content/FaqGrid';
import {
  CtaSection,
  NeuralGrid,
  NeuralGridItem,
  WebSection,
} from '@web-components/content/NeuralGrid';
import RelatedLinks from '@web-components/content/RelatedLinks';
import BookingSection from '@web-components/landing/BookingSection';
import DoneWithYouScope from '@web-components/landing/DoneWithYouScope';
import LandingExample from '@web-components/landing/LandingExample';
import LandingFooter from '@web-components/landing/LandingFooter';
import { pitchLandingConfigBySlug } from '@web-components/landing/pitch-pages.data';
import {
  type ServiceLandingConfig,
  serviceLandingConfigBySlug,
} from '@web-components/landing/service-landings.data';
import MarketingEntrance from '@web-components/MarketingEntrance';
import SectionHeader from '@web-components/marketing/SectionHeader';
import PageLayout from '@web-components/PageLayout';
import LandingTopbar from '@web-components/shell/topbars/LandingTopbar';
import { BadgeCheck, CalendarRange } from 'lucide-react';
import Link from 'next/link';

export interface ServiceLandingPageProps {
  // Pages pass the slug and the config is looked up here, on the server. As
  // a client component this page shipped every landing's copy (~14 KB gzip)
  // to render one of them.
  slug: string;
}

// Marks the hero CTA; the topbar hides its own while this is on screen.
const HERO_CTA_SELECTOR = '[data-landing-hero-cta]';

const SIGN_UP_HREF = getAppSignUpUrl();

// Product acquisition pages sell one path: connect the agent you already use.
// Most of their traffic is a bio link opened on a phone, so a second button
// only splits the tap. Service offers keep self-serve and direct booking links.
function LandingActions({
  slug,
}: ServiceLandingActionsProps): React.ReactElement {
  if (serviceLandingConfigBySlug[slug]?.isAgentFirst) {
    return (
      <ConnectAgentButton
        className="w-full sm:w-auto"
        label="Connect Agent"
        trackingName={`${slug}_landing_click`}
      />
    );
  }
  const isBookingPage = slug === BOOKING_PAGE_SLUG;

  const bookCall = (
    <ButtonTracked
      asChild
      key="book"
      size={ButtonSize.PUBLIC}
      trackingData={{ action: 'book_call', page: slug }}
      trackingName="service_landing_click"
      variant={isBookingPage ? undefined : ButtonVariant.SECONDARY}
    >
      <Link href={BOOKING_HREF}>Book a call</Link>
    </ButtonTracked>
  );
  const startCreating = (
    <ButtonTracked
      asChild
      key="start"
      size={ButtonSize.PUBLIC}
      trackingData={{ action: 'start_signup', page: slug }}
      trackingName="service_landing_click"
    >
      <a href={SIGN_UP_HREF}>{SIGN_UP_LABEL}</a>
    </ButtonTracked>
  );

  // The done-with-you offer has no self-serve plan: the call is the only way in.
  if (isBookingPage) return bookCall;

  return <>{[startCreating, bookCall]}</>;
}

export default function ServiceLandingPage({
  slug,
}: ServiceLandingPageProps): React.ReactElement {
  const config = (serviceLandingConfigBySlug[slug] ??
    pitchLandingConfigBySlug[slug]) as ServiceLandingConfig;
  const isBookingPage = slug === BOOKING_PAGE_SLUG;
  const topbar = (
    <LandingTopbar
      ctaHref={isBookingPage ? BOOKING_HREF : SIGN_UP_HREF}
      ctaLabel={
        config.isAgentFirst
          ? 'Connect Agent'
          : isBookingPage
            ? 'Book a call'
            : SIGN_UP_LABEL
      }
      hideActionWhileVisible={
        config.isAgentFirst ? HERO_CTA_SELECTOR : undefined
      }
      secondaryCtaHref={
        config.isAgentFirst || isBookingPage ? undefined : BOOKING_HREF
      }
      secondaryCtaLabel={
        config.isAgentFirst || isBookingPage ? undefined : 'Book a call'
      }
      primaryAction={
        config.isAgentFirst ? (
          <ConnectAgentButton
            label="Connect Agent"
            className="h-11 px-2 text-xs tracking-label sm:px-5 sm:text-sm"
            trackingName={`${slug}_landing_click`}
          />
        ) : undefined
      }
    />
  );

  return (
    <PublicShell topbar={topbar}>
      <MarketingEntrance cards={false}>
        <PageLayout
          isHeroVisualStacked={config.isAgentFirst}
          title={
            <>
              {config.heroTitle} <span>{config.heroAccent}</span>
            </>
          }
          description={config.heroDescription}
          heroActions={
            config.isAgentFirst ? (
              <div className="w-full sm:w-auto" data-landing-hero-cta>
                <LandingActions slug={slug} />
              </div>
            ) : (
              <LandingActions slug={slug} />
            )
          }
          heroDetails={
            isBookingPage ? (
              <div>
                <Text
                  as="p"
                  className="text-3xl tabular-nums tracking-tight"
                  weight="semibold"
                >
                  {config.priceLabel}
                </Text>
                <Text as="p" className="mt-2" color="muted" size="sm">
                  {config.priceNote}
                </Text>
              </div>
            ) : undefined
          }
          showFooter={false}
        >
          <WebSection maxWidth="md" className="pt-0">
            <GridFrame>
              <GridFrameRow className="md:grid-cols-[1.4fr_0.8fr]">
                <GridFrameCell padding="lg">
                  <Text as="p" className="mb-6" variant="lede">
                    {config.intro}
                  </Text>

                  <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                    <span className="border border-border px-3 py-2 text-muted-foreground">
                      {config.isAgentFirst
                        ? SIGN_UP_OFFER
                        : isBookingPage
                          ? 'Contract per customer'
                          : 'Self-serve, pay per output'}
                    </span>
                    <span className="border border-border px-3 py-2 text-muted-foreground">
                      {config.priceLabel ??
                        (config.isAgentFirst
                          ? 'Use the agent you already have'
                          : 'Custom, scoped on a call')}
                    </span>
                    {config.priceNote ? (
                      <span className="border border-border px-3 py-2">
                        {config.priceNote}
                      </span>
                    ) : null}
                    <span className="border border-border px-3 py-2">
                      {config.priceCtaHint ??
                        (config.isAgentFirst
                          ? 'Approve before publishing'
                          : 'Book a call to scope it')}
                    </span>
                  </div>
                </GridFrameCell>

                <GridFrameCell className="bg-gray-100" padding="lg">
                  <Text
                    as="p"
                    className="mb-4 flex items-center gap-2"
                    variant="eyebrow"
                    color="gray-800"
                  >
                    <CalendarRange className="size-4" />
                    {config.fitLabel}
                  </Text>
                  <ul className="space-y-4">
                    {config.fitSignals.map((signal) => (
                      <li
                        key={signal}
                        className="flex gap-3 text-sm text-muted-foreground"
                      >
                        <BadgeCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <span>{signal}</span>
                      </li>
                    ))}
                  </ul>
                </GridFrameCell>
              </GridFrameRow>
            </GridFrame>
          </WebSection>

          {config.example ? <LandingExample example={config.example} /> : null}

          <WebSection maxWidth="xl" className="gsap-section">
            <SectionHeader
              title={config.outcomesTitle}
              description={config.outcomesDescription}
            />

            <NeuralGrid columns={3} className="gsap-grid">
              {config.outcomes.map((outcome) => (
                <NeuralGridItem
                  key={outcome.title}
                  icon={outcome.icon}
                  title={outcome.title}
                  description={outcome.description}
                  className="gsap-card"
                  padding="lg"
                />
              ))}
            </NeuralGrid>
          </WebSection>

          <WebSection bg="bordered" maxWidth="xl" className="gsap-section">
            <SectionHeader
              title={config.deliverablesTitle}
              description={config.deliverablesDescription}
            />

            <NeuralGrid columns={3}>
              {config.deliverableBuckets.map((bucket) => (
                <NeuralGridItem
                  key={bucket.title}
                  title={bucket.title}
                  padding="lg"
                >
                  <ul className="space-y-3">
                    {bucket.items.map((item) => (
                      <li
                        key={item}
                        className="border-b border-border pb-3 text-sm text-muted-foreground last:border-b-0 last:pb-0"
                      >
                        {item}
                      </li>
                    ))}
                  </ul>
                </NeuralGridItem>
              ))}
            </NeuralGrid>

            <GridFrame className="mt-8">
              <GridFrameRow as="ul" columns={4}>
                {config.includes.map((item) => (
                  <GridFrameCell
                    as="li"
                    className="text-sm text-muted-foreground"
                    key={item}
                    padding="sm"
                  >
                    {item}
                  </GridFrameCell>
                ))}
              </GridFrameRow>
            </GridFrame>
          </WebSection>

          <WebSection maxWidth="xl" className="gsap-section">
            <SectionHeader
              title={config.processTitle}
              description={config.processDescription}
            />

            <NeuralGrid columns={4}>
              {config.process.map((step) => (
                // Every step is one step. Tinting the first and last read as two
                // cards being highlighted for a reason nobody could name.
                <NeuralGridItem
                  key={step.step}
                  padding="lg"
                  title={step.step}
                  description={step.description}
                />
              ))}
            </NeuralGrid>
          </WebSection>

          <WebSection bg="bordered" maxWidth="md" className="gsap-section">
            <SectionHeader
              title={config.faqTitle}
              description={config.faqDescription}
            />

            <FaqGrid items={config.faqs} />
          </WebSection>

          <RelatedLinks
            className="pt-20"
            links={getLandingRelatedLinks(slug)}
            title="More from Genfeed"
          />

          {slug === BOOKING_PAGE_SLUG ? (
            <>
              <DoneWithYouScope />
              <BookingSection />
            </>
          ) : (
            <CtaSection
              bg="subtle"
              title={config.closingTitle}
              description={config.closingDescription}
            >
              <LandingActions slug={slug} />
            </CtaSection>
          )}
        </PageLayout>

        <LandingFooter />
      </MarketingEntrance>
    </PublicShell>
  );
}
