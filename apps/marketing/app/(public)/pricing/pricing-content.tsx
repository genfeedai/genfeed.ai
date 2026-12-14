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
 * Two rows of three. The first is for one person: Pay As You Go, Creator and
 * Pro (featured). The second is for teams: Team, Scale (with the Enterprise
 * call under it) and the done-with-you service, sold on a call. Names
 * resolve from @genfeedai/pricing.
 */
const SOLO_PLAN_ORDER = ['creator', 'pro'] as const satisfies PlanTier[];
const TEAM_PLAN_ORDER = ['team', 'scale'] as const satisfies PlanTier[];

/** Self-serve subscription tiers that carry a card on this page. */
type CardTier =
  | (typeof SOLO_PLAN_ORDER)[number]
  | (typeof TEAM_PLAN_ORDER)[number];

/** Pay As You Go has no monthly fee; `formatPrice(0)` would read "Free". */
const PAYG_MONTHLY_PRICE = '$0';
const ENTERPRISE_HREF = getPlanByTier('enterprise').ctaHref;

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
    plan.tier === 'team' ||
    plan.tier === 'scale'
      ? (copy.planFeatures?.[plan.tier] ?? plan.features)
      : plan.features;

  return plan.includedCredits == null
    ? [...features]
    : [getPriceQualifier(plan, copy.plans), ...features];
}

/** Bullets under a card's price; every card in both rows uses the same list. */
function FeatureList({ features }: { features: readonly string[] }) {
  return (
    <ul className="mb-auto space-y-3">
      {features.map((feature) => (
        <li key={feature} className="flex items-start gap-3">
          <CircleCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <Text color="muted" size="sm">
            {feature}
          </Text>
        </li>
      ))}
    </ul>
  );
}

const CARD_CLASS = 'relative gsap-card flex min-w-0 flex-col p-6 sm:p-6';

function SubscriptionCard({
  copy,
  locale,
  tier,
}: {
  copy: PricingPageCopy;
  locale: MarketingLocale;
  tier: CardTier;
}) {
  const plan = getPlanByTier(tier);
  const isFeatured = tier === FEATURED_TIER;
  const ctaHref = plan.ctaHref || BOOKING_HREF;
  const launchPrice = getLaunchPrice(tier);
  const launchTerm = isFeatured ? copy.plans.launchTerm : null;

  return (
    <NeuralGridItem
      padding="lg"
      className={cn(CARD_CLASS, isFeatured && 'bg-card hover:bg-card')}
      title={getPlanLabel(tier)}
      aria-label={getPlanLabel(tier)}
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

      <FeatureList features={getCardFeatures(plan, copy)} />

      <ButtonTracked
        asChild
        className="mt-8 w-full justify-center"
        size={ButtonSize.PUBLIC}
        trackingData={{ plan: tier }}
        trackingName={PRICING_PLAN_CLICK}
        variant={isFeatured ? ButtonVariant.DEFAULT : ButtonVariant.SECONDARY}
      >
        <a href={ctaHref} target="_blank" rel="noopener noreferrer">
          {copy.planCtas?.[tier] || plan.cta || copy.plans.getStarted}
        </a>
      </ButtonTracked>

      {tier === 'scale' && ENTERPRISE_HREF ? (
        <Link
          className="mt-3 text-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          href={localizeHref(ENTERPRISE_HREF, locale)}
        >
          {copy.plans.enterpriseLink}
        </Link>
      ) : null}
    </NeuralGridItem>
  );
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
            <NeuralGridItem
              padding="lg"
              className={CARD_CLASS}
              title={copy.plans.paygName}
              aria-label={copy.plans.paygName}
            >
              <div className="mb-2 flex items-baseline gap-1.5 whitespace-nowrap">
                <span className="text-4xl font-semibold tracking-tight tabular-nums xl:text-5xl">
                  {PAYG_MONTHLY_PRICE}
                </span>
                <Text color="muted" size="sm" weight="medium">
                  {copy.plans.perMonth}
                </Text>
              </div>
              <MetaLine
                as="p"
                size="sm"
                items={[
                  getPriceQualifier(getPlanByTier('payg'), copy.plans),
                  copy.plans.topUpFrom,
                ]}
              />
              <Text as="p" className="mb-6 mt-1" color="muted" size="sm">
                {copy.trialOffer}
              </Text>

              <FeatureList
                features={
                  copy.planFeatures?.payg ?? getPlanByTier('payg').features
                }
              />

              <ButtonTracked
                asChild
                className="mt-8 w-full justify-center"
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
            </NeuralGridItem>

            {SOLO_PLAN_ORDER.map((tier) => (
              <SubscriptionCard
                copy={copy}
                key={tier}
                locale={locale}
                tier={tier}
              />
            ))}
          </NeuralGrid>
        </WebSection>

        <WebSection maxWidth="full" py="sm" className="pt-0 md:pt-0">
          <NeuralGrid columns={3} className="gsap-grid md:grid-cols-3">
            {TEAM_PLAN_ORDER.map((tier) => (
              <SubscriptionCard
                copy={copy}
                key={tier}
                locale={locale}
                tier={tier}
              />
            ))}

            <NeuralGridItem
              padding="lg"
              className={CARD_CLASS}
              title={copy.doneWithYou.name}
              aria-label={copy.doneWithYou.name}
            >
              <div className="absolute right-6 top-6">
                <Badge variant="outline">{copy.plans.retainer}</Badge>
              </div>

              <div className="mb-6 flex items-baseline gap-1.5 whitespace-nowrap">
                <Text color="muted" size="sm">
                  {copy.plans.from}
                </Text>
                <span className="text-4xl font-semibold tracking-tight tabular-nums xl:text-5xl">
                  {formatPrice(serviceOffering.startingMonthlyPrice)}
                </span>
                <Text color="muted" size="sm" weight="medium">
                  {copy.plans.perMonth}
                </Text>
              </div>

              <FeatureList features={copy.doneWithYou.includes} />

              <ButtonTracked
                asChild
                className="mt-8 w-full justify-center"
                size={ButtonSize.PUBLIC}
                trackingData={{ plan: 'done_with_you' }}
                trackingName={PRICING_PLAN_CLICK}
                variant={ButtonVariant.SECONDARY}
              >
                <Link href={BOOKING_HREF}>{copy.doneWithYou.cta}</Link>
              </ButtonTracked>
            </NeuralGridItem>
          </NeuralGrid>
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
