import {
  OrganizationCategory,
  SubscriptionStatus,
  SubscriptionTier,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  parseClaimHandle,
  parseReferralCode,
} from '@genfeedai/contracts/constants';
import type {
  DashboardPreferences,
  ISetting,
  ISignupAttribution,
  OnboardingAccessMode,
} from '@genfeedai/contracts/interfaces';
import {
  extractBrandDomain,
  hasSignupAttribution,
  readSignupAttributionParams,
  resolveExternalReferrerDomain,
  toSignupAttributionParams,
} from '@genfeedai/helpers';
import { EnvironmentService } from '@services/core/environment.service';

const DIGITS_ONLY_PATTERN = /^\d+$/;

export const ONBOARDING_ACCESS_SOURCE = 'oss-onboarding';

const SUBSCRIPTION_TIER_LABELS: Record<string, string> = {
  [SubscriptionTier.FREE]: 'Free',
  [SubscriptionTier.CREATOR]: 'Creator',
  [SubscriptionTier.PRO]: 'Pro',
  [SubscriptionTier.TEAM]: 'Team',
  [SubscriptionTier.SCALE]: 'Scale',
  [SubscriptionTier.ENTERPRISE]: 'Enterprise',
};

const SUBSCRIPTION_STATUS_LABELS: Record<string, string> = {
  [SubscriptionStatus.ACTIVE]: 'Active',
  [SubscriptionStatus.TRIALING]: 'Trialing',
  [SubscriptionStatus.PAST_DUE]: 'Past due',
  [SubscriptionStatus.CANCELLED]: 'Canceled',
  [SubscriptionStatus.INCOMPLETE]: 'Incomplete',
  [SubscriptionStatus.INCOMPLETE_EXPIRED]: 'Incomplete (expired)',
  [SubscriptionStatus.UNPAID]: 'Unpaid',
  [SubscriptionStatus.PAUSED]: 'Paused',
};

/** Human-readable label for a subscription tier value; falls back to a humanized raw value. */
export function formatSubscriptionTierLabel(tier?: string | null): string {
  if (!tier) {
    return 'None';
  }

  return SUBSCRIPTION_TIER_LABELS[tier] ?? tier;
}

/** Human-readable label for a subscription status value; falls back to a humanized raw value. */
export function formatSubscriptionStatusLabel(status?: string | null): string {
  if (!status) {
    return 'No active subscription';
  }

  return SUBSCRIPTION_STATUS_LABELS[status] ?? status;
}

export const ONBOARDING_STORAGE_KEYS = {
  accessMode: 'gf_onboarding_access_mode',
  accountType: 'gf_onboarding_account_type',
  brandDomain: 'gf_brand_domain',
  brandName: 'gf_brand_name',
  claimHandle: 'gf_claim_handle',
  contentType: 'gf_onboarding_content_type',
  followHandle: 'gf_follow_handle',
  previewUrl: 'gf_onboarding_preview_url',
  referralCode: 'gf_referral_code',
  selectedCredits: 'gf_selected_credits',
  selectedPlan: 'gf_selected_plan',
  signupAttribution: 'gf_signup_attribution',
  source: 'gf_onboarding_source',
} as const;

/**
 * Account type preselected by a signup CTA (e.g. `?accountType=EXPERT` from
 * the website Expert page). Only real `OrganizationCategory` values pass.
 */
export function parseOnboardingAccountType(
  value?: string | null,
): OrganizationCategory | null {
  const normalized = value?.trim().toUpperCase();
  return (
    Object.values(OrganizationCategory).find(
      (category) => category === normalized,
    ) ?? null
  );
}

/**
 * Account types an organization only reaches by choosing them. New
 * organizations default to BUSINESS, so an existing BUSINESS or CREATOR
 * category is not evidence of a choice and brand setup may replace it.
 */
const PRESERVED_ONBOARDING_ACCOUNT_TYPES: ReadonlySet<OrganizationCategory> =
  new Set([OrganizationCategory.AGENCY, OrganizationCategory.EXPERT]);

/**
 * Account type the brand step writes: an organization's existing EXPERT or
 * AGENCY type, otherwise the signup CTA hint, otherwise CREATOR. Brand setup
 * never overwrites a specialised path an organization already chose, whether
 * onboarding is replayed without the hint or a stale hint is still stored.
 */
export function resolveBrandStepAccountType(
  requestedAccountType: OrganizationCategory | null,
  existingAccountType: OrganizationCategory | null,
): OrganizationCategory {
  if (
    existingAccountType &&
    PRESERVED_ONBOARDING_ACCOUNT_TYPES.has(existingAccountType)
  ) {
    return existingAccountType;
  }

  return requestedAccountType ?? OrganizationCategory.CREATOR;
}

type OnboardingHandoffStorage = Pick<Storage, 'setItem'> &
  Partial<Pick<Storage, 'getItem'>>;

function normalizeOnboardingAccessMode(
  value: unknown,
): OnboardingAccessMode | null {
  if (value === 'server' || value === 'byok' || value === 'cloud') {
    return value;
  }

  return null;
}

function readTrimmedParam(params: URLSearchParams, key: string): string | null {
  const value = params.get(key)?.trim();
  return value || null;
}

export function parsePositiveInteger(value?: string | null): string | null {
  const normalizedValue = value?.trim();

  if (!normalizedValue || !DIGITS_ONLY_PATTERN.test(normalizedValue)) {
    return null;
  }

  const parsed = Number.parseInt(normalizedValue, 10);
  return parsed > 0 ? String(parsed) : null;
}

/** Stripe price ids the checkout API accepts (mirrors CreateCheckoutSessionDto). */
const STRIPE_PRICE_ID_PATTERN = /^price_[a-zA-Z0-9]+$/;

/**
 * Marketing CTAs hand off a subscription plan as a human-readable slug
 * (e.g. `/sign-up?plan=pro` for the website Pro card). The checkout
 * endpoint only accepts Stripe price ids — `CreateCheckoutSessionDto` enforces
 * `^price_...$` — so a raw slug would be rejected (400) before checkout is ever
 * created. Resolve known subscription slugs to their configured
 * price id at handoff time; anything else (already-price ids, the free `payg`
 * slug, unknown values) passes through unchanged.
 */
function buildPlanSlugPriceIdMap(): Record<string, string | undefined> {
  const { creator, pro, scale, team } = EnvironmentService.plans;

  return {
    creator,
    pro,
    scale,
    team,
  };
}

/**
 * Resolve a `?plan=` handoff value into a Stripe price id when possible.
 * Returns `null` for empty input and for a known subscription slug whose
 * price id is not configured. Already-formed price ids and unknown slugs
 * are returned untouched so existing behavior (e.g. the free `payg` handoff)
 * is preserved.
 */
export function resolveSelectedPlanParam(
  rawPlan?: string | null,
  planSlugPriceIds: Record<
    string,
    string | undefined
  > = buildPlanSlugPriceIdMap(),
): string | null {
  const trimmed = rawPlan?.trim();
  if (!trimmed) {
    return null;
  }

  if (STRIPE_PRICE_ID_PATTERN.test(trimmed)) {
    return trimmed;
  }

  const slug = trimmed.toLowerCase();
  if (Object.hasOwn(planSlugPriceIds, slug)) {
    // A known subscription slug whose Stripe price is not configured has no
    // valid checkout target; forwarding the slug would fail the checkout DTO.
    return planSlugPriceIds[slug] || null;
  }

  return trimmed;
}

/**
 * `?plan=payg` and `?plan=free` are free handoffs, not a paid-plan signal.
 * Signup and onboarding-completion funnel events must classify a plan the
 * same way, or the signup->checkout funnel alert skews toward a near-zero
 * conversion rate (genfeedai/genfeed.ai#4969, #5311).
 */
export function isFreePlanHandoff(rawPlan?: string | null): boolean {
  const normalizedPlan = rawPlan?.trim().toLowerCase();
  return normalizedPlan === 'payg' || normalizedPlan === 'free';
}

/** Canonical paid-plan-intent predicate shared by SIGNUP_STARTED and SIGNUP_COMPLETED. */
export function hasPaidPlanIntent(rawPlan?: string | null): boolean {
  return Boolean(rawPlan?.trim()) && !isFreePlanHandoff(rawPlan);
}

export function getSelectedOnboardingAccessMode(
  settings?: Pick<ISetting, 'dashboardPreferences'> | null,
): OnboardingAccessMode | null {
  return normalizeOnboardingAccessMode(
    settings?.dashboardPreferences?.onboarding?.accessMode,
  );
}

// Canonical implementations live in `@genfeedai/helpers` so the signup-prefill
// worker derives the exact same brand domain and label the UI shows.
export {
  deriveBrandNameFromDomain,
  extractBrandDomain,
} from '@genfeedai/helpers';

export function buildOnboardingAccessSettingsPatch(input: {
  accessMode: OnboardingAccessMode;
  currentSettings?: Pick<ISetting, 'dashboardPreferences'> | null;
  selectedAt?: string;
  source?: string;
}): Pick<ISetting, 'dashboardPreferences'> {
  const currentDashboardPreferences =
    input.currentSettings?.dashboardPreferences ?? ({} as DashboardPreferences);

  return {
    dashboardPreferences: {
      ...currentDashboardPreferences,
      onboarding: {
        ...currentDashboardPreferences.onboarding,
        accessMode: input.accessMode,
        selectedAt: input.selectedAt ?? new Date().toISOString(),
        source:
          input.source ??
          currentDashboardPreferences.onboarding?.source ??
          ONBOARDING_ACCESS_SOURCE,
      },
      scopes: currentDashboardPreferences.scopes ?? {},
    },
  };
}

export function buildGenfeedCloudSignupUrl(input?: {
  accessMode?: OnboardingAccessMode;
  brandDomain?: string | null;
  brandName?: string | null;
  source?: string | null;
}): string {
  const url = new URL(APP_ROUTES.SIGN_UP, EnvironmentService.apps.app);
  const brandDomain = extractBrandDomain(input?.brandDomain);
  const brandName = input?.brandName?.trim();
  const accessMode =
    normalizeOnboardingAccessMode(input?.accessMode) ?? 'cloud';
  const source = input?.source?.trim() || ONBOARDING_ACCESS_SOURCE;

  url.searchParams.set('accessMode', accessMode);
  url.searchParams.set('source', source);

  if (brandName) {
    url.searchParams.set('brandName', brandName);
  }

  if (brandDomain) {
    url.searchParams.set('brandDomain', brandDomain);
  }

  return url.toString();
}

export function persistOnboardingHandoffParams(
  search: string | URLSearchParams,
  storage: OnboardingHandoffStorage = localStorage,
  planSlugPriceIds: Record<
    string,
    string | undefined
  > = buildPlanSlugPriceIdMap(),
): void {
  const params =
    typeof search === 'string' ? new URLSearchParams(search) : search;
  const selectedPlan = resolveSelectedPlanParam(
    readTrimmedParam(params, 'plan'),
    planSlugPriceIds,
  );
  const selectedCredits = parsePositiveInteger(params.get('credits'));
  const brandDomain = extractBrandDomain(params.get('brandDomain'));
  const brandName = readTrimmedParam(params, 'brandName');
  const accessMode = normalizeOnboardingAccessMode(params.get('accessMode'));
  const source = readTrimmedParam(params, 'source');
  const referralCode = parseReferralCode(params.get('ref'));
  const claimHandle = parseClaimHandle(params.get('handle'));
  const followHandle = parseClaimHandle(params.get('follow'));
  const accountType = parseOnboardingAccountType(params.get('accountType'));

  if (selectedPlan) {
    storage.setItem(ONBOARDING_STORAGE_KEYS.selectedPlan, selectedPlan);
  }

  if (accountType) {
    storage.setItem(ONBOARDING_STORAGE_KEYS.accountType, accountType);
  }

  if (selectedCredits) {
    storage.setItem(ONBOARDING_STORAGE_KEYS.selectedCredits, selectedCredits);
  }

  if (brandDomain) {
    storage.setItem(ONBOARDING_STORAGE_KEYS.brandDomain, brandDomain);
  }

  if (brandName) {
    storage.setItem(ONBOARDING_STORAGE_KEYS.brandName, brandName);
  }

  if (claimHandle) {
    storage.setItem(ONBOARDING_STORAGE_KEYS.claimHandle, claimHandle);
  }

  if (followHandle) {
    storage.setItem(ONBOARDING_STORAGE_KEYS.followHandle, followHandle);
  }

  if (accessMode) {
    storage.setItem(ONBOARDING_STORAGE_KEYS.accessMode, accessMode);
  }

  if (source) {
    storage.setItem(ONBOARDING_STORAGE_KEYS.source, source);
  }

  const storedReferralCode = parseReferralCode(
    storage.getItem?.(ONBOARDING_STORAGE_KEYS.referralCode),
  );
  if (referralCode && !storedReferralCode) {
    storage.setItem(ONBOARDING_STORAGE_KEYS.referralCode, referralCode);
  }
}

type SignupAttributionStorage = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * Remember where this visitor came from when the sign-up page loads, and
 * return the source now on record. The
 * marketing site forwards its first-touch source on the sign-up URL; a visitor
 * who lands on the app directly falls back to the page's own referrer. An empty
 * record is still stored so post-signup can tell "direct" from "never seen".
 * A stored source wins over a later visit unless it recorded nothing.
 */
export function persistSignupAttribution(
  input: { search: string; referrer: string; hostname: string },
  storage: SignupAttributionStorage = localStorage,
): ISignupAttribution {
  const stored = storage.getItem(ONBOARDING_STORAGE_KEYS.signupAttribution);
  const storedAttribution =
    stored === null
      ? null
      : readSignupAttributionParams(new URLSearchParams(stored));
  if (storedAttribution && hasSignupAttribution(storedAttribution)) {
    return storedAttribution;
  }

  const attribution = readSignupAttributionParams(
    new URLSearchParams(input.search),
  );
  if (!attribution.referrerDomain) {
    const referrerDomain = resolveExternalReferrerDomain(
      input.referrer,
      input.hostname,
    );
    if (referrerDomain) {
      attribution.referrerDomain = referrerDomain;
    }
  }

  if (storedAttribution && !hasSignupAttribution(attribution)) {
    return storedAttribution;
  }

  storage.setItem(
    ONBOARDING_STORAGE_KEYS.signupAttribution,
    toSignupAttributionParams(attribution).toString(),
  );
  return attribution;
}

/**
 * The attribution post-signup should record, as one whole record: the stored
 * first touch, or the callback URL's forwarded source on a cross-device magic
 * link. Null when neither exists, so an unknown signup stays unknown.
 */
export function resolvePendingSignupAttribution(
  searchParams: Pick<URLSearchParams, 'get'>,
  storage: Pick<Storage, 'getItem'> = localStorage,
): ISignupAttribution | null {
  const stored = storage.getItem(ONBOARDING_STORAGE_KEYS.signupAttribution);
  const storedAttribution =
    stored === null
      ? null
      : readSignupAttributionParams(new URLSearchParams(stored));
  if (storedAttribution && hasSignupAttribution(storedAttribution)) {
    return storedAttribution;
  }

  const forwarded = readSignupAttributionParams(searchParams);
  if (hasSignupAttribution(forwarded)) {
    return forwarded;
  }

  return storedAttribution;
}
