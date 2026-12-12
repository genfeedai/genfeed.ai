import { getAppSignUpUrl } from '@data/app-links';
import { BOOKING_HREF } from '@data/booking.data';
import { getStandaloneRelatedLinks } from '@data/related-links.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PlanTier } from '@genfeedai/pricing';
import {
  AVATAR_CREDIT_COSTS,
  formatPrice,
  getLaunchPrice,
  getPlanByTier,
  getPlanLabel,
  IMAGE_CREDIT_COSTS,
  INTERNAL_CREDIT_COSTS,
  VIDEO_CREDIT_COSTS,
  type websitePlans,
} from '@genfeedai/pricing';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Badge } from '@ui/primitives/badge';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@ui/primitives/table';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { Heading } from '@ui/typography/heading';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import AgentFirstActions from '@web-components/buttons/agent-first-actions/AgentFirstActions';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import FaqGrid from '@web-components/content/FaqGrid';
import {
  CtaSection,
  NeuralGrid,
  NeuralGridItem,
  WebSection,
} from '@web-components/content/NeuralGrid';
import RelatedLinks from '@web-components/content/RelatedLinks';
import { serviceOffering } from '@web-components/landing/service-offering.data';
import MarketingEntrance from '@web-components/MarketingEntrance';
import SectionHeader from '@web-components/marketing/SectionHeader';
import PageLayout from '@web-components/PageLayout';
import ProofTestimonials from '@web-components/proof/ProofTestimonials';
import { getPricingCopy } from '@website-src/i18n/copy/pricing';
import type { PricingPageCopy } from '@website-src/i18n/copy/pricing-types';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import { CircleCheck } from 'lucide-react';
import Link from 'next/link';
import {
  buildPricingCompareRows,
  COMPARE_CHECKMARK,
  getCompareColumnLabels,
} from './pricing-compare.data';

/**
 * Subscription cards, in order. Names resolve from @genfeedai/pricing. The
 * third card is the done-with-you service, sold on a call, and PAYG sits in
 * its own block below.
 */
const PLAN_ORDER: PlanTier[] = ['creator', 'pro', 'scale'];

const ENGLISH_PLANS_COPY = getPricingCopy(DEFAULT_MARKETING_LOCALE).plans;

/** One tracking name for every plan button; `plan` in the event says which. */
const PRICING_PLAN_CLICK = 'pricing_plan_click';
const FEATURED_TIER: PlanTier = 'pro';

interface OutputCostRow {
  credits: number;
  /** Upper bound when the output's price depends on how it is rendered. */
  maxCredits?: number;
  /** Position of the row's label in `copy.outputs.labels`. */
  labelIndex: 0 | 1 | 2 | 3 | 4 | 5;
  hasPerMinuteSuffix?: boolean;
}

const OUTPUT_COSTS: OutputCostRow[] = [
  {
    credits: IMAGE_CREDIT_COSTS.image1kTo2k.minCredits,
    labelIndex: 0,
    maxCredits: IMAGE_CREDIT_COSTS.image1kTo2k.maxCredits,
  },
  { credits: IMAGE_CREDIT_COSTS.image4k, labelIndex: 1 },
  { credits: VIDEO_CREDIT_COSTS.video8s, labelIndex: 2 },
  {
    credits: AVATAR_CREDIT_COSTS.avatar4s.minCredits,
    labelIndex: 3,
    maxCredits: AVATAR_CREDIT_COSTS.avatar4s.maxCredits,
  },
  {
    credits: INTERNAL_CREDIT_COSTS.voicePerMinute,
    hasPerMinuteSuffix: true,
    labelIndex: 4,
  },
  {
    credits: INTERNAL_CREDIT_COSTS.articlePerPost,
    labelIndex: 5,
  },
];

function getOrderedPlans() {
  return PLAN_ORDER.map((tier) => getPlanByTier(tier));
}

/**
 * The single line under the price. It says one thing only: how many credits the
 * plan gives you. Everything else about the plan (seats, organizations, API) is
 * a bullet, so this line stays scannable and never duplicates the feature list.
 */
export function getPriceQualifier(
  plan: (typeof websitePlans)[number],
  copy: PricingPageCopy['plans'] = ENGLISH_PLANS_COPY,
): string {
  if (plan.type === 'payg') {
    return copy.noMonthlyFee;
  }

  if (plan.type === 'subscription') {
    if (plan.includedCredits == null) {
      return copy.monthlySubscription;
    }

    return copy.creditsIncluded(plan.includedCredits);
  }

  return copy.customCreditTerms;
}

/**
 * Card list: the included credits lead, then the plan's own features. A
 * translated page words the features itself; English reads the package.
 */
function getCardFeatures(
  plan: (typeof websitePlans)[number],
  copy: PricingPageCopy,
): string[] {
  const features =
    plan.tier === 'payg' ||
    plan.tier === 'creator' ||
    plan.tier === 'pro' ||
    plan.tier === 'scale'
      ? (copy.planFeatures?.[plan.tier] ?? plan.features)
      : plan.features;

  return plan.includedCredits == null
    ? [...features]
    : [getPriceQualifier(plan, copy.plans), ...features];
}

export default function PricingContent({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}) {
  const paygSignUpHref = getAppSignUpUrl('?plan=payg');
  const copy = getPricingCopy(locale);
  const isEnglish = locale === DEFAULT_MARKETING_LOCALE;
  const compareColumnLabels = getCompareColumnLabels(copy.plans.paygName);
  const relatedLinks =
    copy.cta.related?.map((link) => ({
      ...link,
      href: localizeHref(link.href, locale),
    })) ?? getStandaloneRelatedLinks('/pricing');

  return (
    <MarketingEntrance hero={false} sections={false}>
      <PageLayout compact locale={locale} title={copy.title}>
        <WebSection maxWidth="full" py="sm" className="pt-0 md:pt-0">
          <NeuralGrid columns={3} className="gsap-grid md:grid-cols-3">
            {getOrderedPlans().map((plan) => {
              const isFeatured = plan.tier === FEATURED_TIER;
              const ctaHref = plan.ctaHref || BOOKING_HREF;
              const launchPrice = getLaunchPrice(plan.tier);
              const launchTerm =
                plan.tier === FEATURED_TIER ? copy.plans.launchTerm : null;

              return (
                <NeuralGridItem
                  key={plan.tier}
                  padding="lg"
                  className={cn(
                    'relative gsap-card flex min-w-0 flex-col p-6 sm:p-6',
                    isFeatured && 'bg-card hover:bg-card',
                  )}
                  title={getPlanLabel(plan.tier)}
                  aria-label={getPlanLabel(plan.tier)}
                >
                  {isFeatured && launchPrice != null ? (
                    <div className="absolute right-6 top-6">
                      <Badge variant="outline">{copy.plans.launchBadge}</Badge>
                    </div>
                  ) : null}

                  <div className="mb-6 flex items-baseline gap-1.5 whitespace-nowrap">
                    {launchPrice != null ? (
                      <del className="text-xl font-medium tabular-nums text-muted-foreground">
                        {formatPrice(plan.price)}
                      </del>
                    ) : null}
                    <SimpleTooltip
                      isDisabled={launchTerm === null}
                      label={launchTerm ?? undefined}
                    >
                      <span
                        className="text-4xl font-semibold tracking-tight tabular-nums xl:text-5xl"
                        tabIndex={launchTerm === null ? undefined : 0}
                      >
                        {formatPrice(launchPrice ?? plan.price)}
                      </span>
                    </SimpleTooltip>
                    <Text color="muted" size="sm" weight="medium">
                      {copy.plans.perMonth}
                    </Text>
                  </div>

                  <ul className="mb-auto space-y-3">
                    {getCardFeatures(plan, copy).map((feature) => (
                      <li key={feature} className="flex items-start gap-3">
                        <CircleCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <Text color="muted" size="sm">
                          {feature}
                        </Text>
                      </li>
                    ))}
                  </ul>

                  <ButtonTracked
                    asChild
                    className="mt-8 w-full justify-center"
                    size={ButtonSize.PUBLIC}
                    trackingData={{ plan: plan.tier }}
                    trackingName={PRICING_PLAN_CLICK}
                    variant={
                      isFeatured
                        ? ButtonVariant.DEFAULT
                        : ButtonVariant.SECONDARY
                    }
                  >
                    <a href={ctaHref} target="_blank" rel="noopener noreferrer">
                      {(plan.tier === 'creator' ||
                      plan.tier === 'pro' ||
                      plan.tier === 'scale'
                        ? copy.planCtas?.[plan.tier]
                        : undefined) ||
                        plan.cta ||
                        copy.plans.getStarted}
                    </a>
                  </ButtonTracked>
                </NeuralGridItem>
              );
            })}
          </NeuralGrid>
        </WebSection>

        <WebSection maxWidth="full" py="sm" className="pt-0 md:pt-0">
          <GridFrame>
            <GridFrameRow columns={2}>
              <GridFrameCell
                aria-label={copy.plans.paygName}
                as="section"
                className="flex flex-col gap-6"
              >
                <div className="min-w-0">
                  <Heading as="h2" size="lg">
                    {copy.plans.paygName}
                  </Heading>
                  <MetaLine
                    as="p"
                    className="mt-1"
                    size="sm"
                    items={[
                      getPriceQualifier(getPlanByTier('payg'), copy.plans),
                      copy.plans.topUpFrom,
                    ]}
                  />
                  <Text as="p" className="mt-1" color="muted" size="sm">
                    {copy.trialOffer}
                  </Text>
                  <ul className="mt-4 flex flex-col gap-2">
                    {(
                      copy.planFeatures?.payg ?? getPlanByTier('payg').features
                    ).map((feature) => (
                      <li key={feature} className="flex items-start gap-2">
                        <CircleCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <Text color="muted" size="sm">
                          {feature}
                        </Text>
                      </li>
                    ))}
                  </ul>
                </div>
                <ButtonTracked
                  asChild
                  className="mt-auto w-full justify-center"
                  size={ButtonSize.PUBLIC}
                  trackingData={{ plan: 'payg' }}
                  trackingName={PRICING_PLAN_CLICK}
                  variant={ButtonVariant.SECONDARY}
                >
                  <a
                    href={paygSignUpHref}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {copy.planCtas?.payg ||
                      getPlanByTier('payg').cta ||
                      copy.plans.getStarted}
                  </a>
                </ButtonTracked>
              </GridFrameCell>

              <GridFrameCell
                aria-label={copy.doneWithYou.name}
                as="section"
                className="relative flex flex-col gap-6"
              >
                <div className="absolute right-6 top-6">
                  <Badge variant="outline">{copy.plans.retainer}</Badge>
                </div>
                <div className="min-w-0">
                  <Heading as="h2" size="lg">
                    {copy.doneWithYou.name}
                  </Heading>
                  <Text
                    as="p"
                    className="mt-1 flex items-baseline gap-1.5 whitespace-nowrap"
                  >
                    <Text color="muted" size="sm">
                      {copy.plans.from}
                    </Text>
                    <span className="text-2xl font-semibold tabular-nums">
                      {formatPrice(serviceOffering.startingMonthlyPrice)}
                    </span>
                    <Text color="muted" size="sm">
                      {copy.plans.perMonth}
                    </Text>
                  </Text>
                  <ul className="mt-4 flex flex-col gap-2">
                    {copy.doneWithYou.includes.map((feature) => (
                      <li key={feature} className="flex items-start gap-2">
                        <CircleCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <Text color="muted" size="sm">
                          {feature}
                        </Text>
                      </li>
                    ))}
                  </ul>
                </div>
                <ButtonTracked
                  asChild
                  className="mt-auto w-full justify-center"
                  size={ButtonSize.PUBLIC}
                  trackingData={{ plan: 'done_with_you' }}
                  trackingName={PRICING_PLAN_CLICK}
                  variant={ButtonVariant.SECONDARY}
                >
                  <Link href={BOOKING_HREF}>{copy.doneWithYou.cta}</Link>
                </ButtonTracked>
              </GridFrameCell>
            </GridFrameRow>
          </GridFrame>
        </WebSection>

        <WebSection maxWidth="lg" py="md">
          <SectionHeader title={copy.compare.title} className="mb-4" />
          <div className="overflow-hidden rounded-card border border-border bg-card">
            <Table aria-label={copy.compare.title} isStriped size="md">
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <span className="sr-only">
                      {copy.compare.featureHeader}
                    </span>
                  </TableHead>
                  {compareColumnLabels.map((label) => (
                    <TableHead key={label}>{label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {buildPricingCompareRows(copy.compare).map((row) => (
                  <TableRow key={row.label}>
                    <TableHead scope="row" variant="row">
                      {row.label}
                    </TableHead>
                    {row.values.map((value, index) => (
                      <TableCell
                        className="tabular-nums"
                        key={`${row.label}-${compareColumnLabels[index]}`}
                        tone="muted"
                      >
                        {value === COMPARE_CHECKMARK ? (
                          <span
                            role="img"
                            aria-label={copy.compare.included}
                            className="text-foreground"
                          >
                            {value}
                          </span>
                        ) : (
                          value
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </WebSection>

        {isEnglish ? <ProofTestimonials context="pricing" /> : null}

        <WebSection maxWidth="lg" py="md">
          <SectionHeader title={copy.outputs.title} className="mb-4" />

          <GridFrame>
            <GridFrameRow columns={3}>
              {OUTPUT_COSTS.map((row) => (
                <GridFrameCell
                  key={row.labelIndex}
                  className="flex items-baseline justify-between gap-4 px-5 py-4"
                  padding="none"
                >
                  <Text color="muted" size="sm">
                    {copy.outputs.labels[row.labelIndex]}
                  </Text>
                  <Text className="tabular-nums" size="sm" weight="semibold">
                    {copy.outputs.creditsRange(row.credits, row.maxCredits)}
                    {row.hasPerMinuteSuffix ? (
                      <Text className="ml-1" color="muted" size="sm">
                        {copy.outputs.perMinute}
                      </Text>
                    ) : null}
                  </Text>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
          <Text as="p" className="mt-3" variant="meta">
            {copy.outputs.note}
          </Text>
        </WebSection>

        <WebSection bg="bordered" maxWidth="md">
          <SectionHeader title={copy.faq.title} />

          <FaqGrid items={[...copy.faq.items]} />
        </WebSection>

        <CtaSection bg="subtle" title={copy.cta.title}>
          <AgentFirstActions
            connectAgentLabel={copy.cta.connectAgent}
            signUpHref={paygSignUpHref}
            signUpLabel={copy.cta.signUp}
            trackingName="pricing_cta_click"
          />
        </CtaSection>
        <RelatedLinks links={relatedLinks} title={copy.cta.relatedTitle} />
      </PageLayout>
    </MarketingEntrance>
  );
}
