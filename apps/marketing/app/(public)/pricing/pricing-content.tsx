import { getAppSignUpUrl } from '@data/app-links';
import { BOOKING_HREF } from '@data/booking.data';
import { getStandaloneRelatedLinks } from '@data/related-links.data';
import {
  ButtonSize,
  ButtonVariant,
  SubscriptionTier,
} from '@genfeedai/contracts';
import type { PlanTier } from '@genfeedai/pricing';
import {
  AVATAR_CREDIT_COSTS,
  formatPrice,
  getLaunchPrice,
  getPlanByTier,
  getPlanLabel,
  IMAGE_CREDIT_COSTS,
  TIER_PLAN_ENTITLEMENTS,
  VIDEO_CREDIT_COSTS,
  VOICE_CREDIT_COSTS,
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
import type { ReactElement } from 'react';
import {
  buildPricingCompareRows,
  COMPARE_CHECKMARK,
  getCompareColumnLabels,
} from './pricing-compare.data';

/**
 * The page asks one question: Pay As You Go, Creator or Pro (featured). Team,
 * Scale and the done-with-you service sit below as small boxes, so they read as
 * a footnote for teams rather than three more choices. The compare table holds
 * their details. Names resolve from @genfeedai/pricing.
 */
const SOLO_PLAN_ORDER = ['creator', 'pro'] as const satisfies PlanTier[];
const TEAM_PLAN_ORDER = ['team', 'scale'] as const satisfies PlanTier[];

/** Self-serve subscription tiers that carry a full card on this page. */
type CardTier = (typeof SOLO_PLAN_ORDER)[number];

const TEAM_SEATS = {
  scale: TIER_PLAN_ENTITLEMENTS[SubscriptionTier.SCALE].seatLimit,
  team: TIER_PLAN_ENTITLEMENTS[SubscriptionTier.TEAM].seatLimit,
};

/** Pay As You Go has no monthly fee; `formatPrice(0)` would read "Free". */
const PAYG_MONTHLY_PRICE = '$0';

const ENGLISH_PLANS_COPY = getPricingCopy(DEFAULT_MARKETING_LOCALE).plans;

/** One tracking name for every plan button; `plan` in the event says which. */
const PRICING_PLAN_CLICK = 'pricing_plan_click';
const FEATURED_TIER: PlanTier = 'pro';

interface OutputCostRow {
  /** Absent when the price depends on the length of the output. */
  credits?: number;
  /** Upper bound when the output's price depends on how it is rendered. */
  maxCredits?: number;
  /** Position of the row's label in `copy.outputs.labels`. */
  labelIndex: 0 | 1 | 2 | 3 | 4 | 5;
}

const OUTPUT_COSTS: OutputCostRow[] = [
  {
    credits: IMAGE_CREDIT_COSTS.image1kTo2k.minCredits,
    labelIndex: 0,
    maxCredits: IMAGE_CREDIT_COSTS.image1kTo2k.maxCredits,
  },
  { credits: IMAGE_CREDIT_COSTS.image4k, labelIndex: 1 },
  {
    credits: VIDEO_CREDIT_COSTS.video8s.minCredits,
    labelIndex: 2,
    maxCredits: VIDEO_CREDIT_COSTS.video8s.maxCredits,
  },
  {
    credits: AVATAR_CREDIT_COSTS.avatar4s.minCredits,
    labelIndex: 3,
    maxCredits: AVATAR_CREDIT_COSTS.avatar4s.maxCredits,
  },
  {
    credits: VOICE_CREDIT_COSTS.voice1kCharacters.minCredits,
    labelIndex: 4,
    maxCredits: VOICE_CREDIT_COSTS.voice1kCharacters.maxCredits,
  },
  { labelIndex: 5 },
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
    plan.tier === 'payg' || plan.tier === 'creator' || plan.tier === 'pro'
      ? (copy.planFeatures?.[plan.tier] ?? plan.features)
      : plan.features;

  return plan.includedCredits == null
    ? [...features]
    : [getPriceQualifier(plan, copy.plans), ...features];
}

/** Bullets under a full card's price. */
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
  tier,
}: {
  copy: PricingPageCopy;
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
    </NeuralGridItem>
  );
}

/** A small box for a team offer: name, price, a line of facts and its button. */
function CompactPlan({
  children,
  facts,
  from,
  name,
  perMonth,
  plan,
  price,
}: {
  /** The link the button renders. */
  children: ReactElement;
  facts: readonly string[];
  /** Word before a starting price, e.g. "From". */
  from?: string;
  name: string;
  perMonth: string;
  /** Plan named in the click event. */
  plan: string;
  price: number | null;
}) {
  return (
    <NeuralGridItem
      padding="sm"
      className="gsap-card flex min-w-0 flex-col justify-between gap-3 p-5"
      aria-label={name}
    >
      <div className="flex items-baseline justify-between gap-3">
        <Heading as="h3" size="sm">
          {name}
        </Heading>
        <Text className="whitespace-nowrap" color="muted" size="sm">
          {from ? `${from} ` : null}
          <span className="font-semibold tabular-nums text-foreground">
            {formatPrice(price)}
          </span>
          {perMonth}
        </Text>
      </div>
      <div className="flex items-center justify-between gap-4">
        <MetaLine items={[...facts]} />
        <ButtonTracked
          asChild
          className="shrink-0"
          size={ButtonSize.SM}
          trackingData={{ plan }}
          trackingName={PRICING_PLAN_CLICK}
          variant={ButtonVariant.SECONDARY}
        >
          {children}
        </ButtonTracked>
      </div>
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
              <SubscriptionCard copy={copy} key={tier} tier={tier} />
            ))}
          </NeuralGrid>
        </WebSection>

        <WebSection maxWidth="full" py="sm" className="pt-0 md:pt-0">
          <NeuralGrid columns={3} className="gsap-grid md:grid-cols-3">
            {TEAM_PLAN_ORDER.map((tier) => {
              const plan = getPlanByTier(tier);
              return (
                <CompactPlan
                  facts={[
                    getPriceQualifier(plan, copy.plans),
                    copy.plans.seats(TEAM_SEATS[tier]),
                  ]}
                  key={tier}
                  name={getPlanLabel(tier)}
                  perMonth={copy.plans.perMonth}
                  plan={tier}
                  price={plan.price}
                >
                  <a
                    href={plan.ctaHref || BOOKING_HREF}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {copy.planCtas?.[tier] || plan.cta || copy.plans.getStarted}
                  </a>
                </CompactPlan>
              );
            })}

            <CompactPlan
              facts={copy.doneWithYou.facts}
              from={copy.plans.from}
              name={copy.doneWithYou.name}
              perMonth={copy.plans.perMonth}
              plan="done_with_you"
              price={serviceOffering.startingMonthlyPrice}
            >
              <Link href={BOOKING_HREF}>{copy.doneWithYou.cta}</Link>
            </CompactPlan>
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
                    {row.credits === undefined
                      ? copy.outputs.pricedByLength
                      : copy.outputs.creditsRange(row.credits, row.maxCredits)}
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
