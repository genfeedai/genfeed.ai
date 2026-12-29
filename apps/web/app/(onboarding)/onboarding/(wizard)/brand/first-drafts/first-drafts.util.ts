import type { OnboardingDraftPlatform } from '@genfeedai/contracts/interfaces';
import type {
  FirstDraftsPhase,
  FirstDraftsStepId,
  FirstDraftsWorkingStep,
  ResolveStepsOptions,
} from '@/features/onboarding/props/first-drafts.props';

const WHITESPACE_CHAR_PATTERN = /\s/;
const WHITESPACE_PATTERN = /\s+/;
const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;

const HANDLE_PATTERN = /^@([A-Za-z0-9_]{1,15})$/;

/** A bare `@handle` is an X profile; anything else is passed through for the API to normalize. */
export function toOnboardingLink(input: string): string {
  const value = input.trim();
  const handle = HANDLE_PATTERN.exec(value);
  return handle ? `https://x.com/${handle[1]}` : value;
}

const X_ACCOUNT_PATTERN =
  /^(?:(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/)?@?([a-z0-9_]{1,15})(?:[/?#].*)?$/i;

/** The `@handle` in what a member typed for X: with or without `@`, or a profile link. */
export function toXHandle(input: string): string | null {
  const handle = X_ACCOUNT_PATTERN.exec(input.trim())?.[1];
  return handle ? `@${handle}` : null;
}

const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i;

/**
 * Whether the brand link could be a real web address: a hostname with a TLD,
 * no spaces or commas. Catches typos like `na` or `my site,com` before a scan
 * is spent on them; the API still decides whether the page is reachable.
 */
export function isValidOnboardingLink(input: string): boolean {
  const value = toOnboardingLink(input);
  if (!value || WHITESPACE_CHAR_PATTERN.test(value)) return false;
  try {
    const url = new URL(
      HTTP_PROTOCOL_PREFIX_PATTERN.test(value) ? value : `https://${value}`,
    );
    return HOSTNAME_PATTERN.test(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Whether the text answers "tell me what you're building" instead of naming a
 * page: several words, and not a web address split by a stray space.
 */
export function isBrandDescription(input: string): boolean {
  const words = input.trim().split(WHITESPACE_PATTERN);
  return words.length > 2 || (words.length === 2 && !words.some(hasLinkShape));
}

function hasLinkShape(word: string): boolean {
  return word.startsWith('@') || isValidOnboardingLink(word);
}

export function toStepId(
  phase: FirstDraftsPhase,
  workingStep: FirstDraftsWorkingStep,
): FirstDraftsStepId {
  if (phase === 'url' || phase === 'context' || phase === 'interview')
    return 'brand';
  if (phase === 'working')
    return workingStep === 'scanning' ? 'brand' : 'posts';
  return phase === 'review' ? 'posts' : phase;
}

/**
 * Where finished posts leave the member. The first ones can already be taken
 * further while the rest are written, so nobody is called back to the drafts.
 */
export function toReview(current: FirstDraftsPhase): FirstDraftsPhase {
  return current === 'channels' || current === 'publish' ? current : 'review';
}

/**
 * The steps this member sees, and the screen they are on. A saved step that
 * this member does not see falls back to the channels, which every member has.
 */
export function resolveSteps({
  hasTrial,
  savedPhase,
  workingStep,
}: ResolveStepsOptions): {
  phase: FirstDraftsPhase;
  stepIds: FirstDraftsStepId[];
} {
  const stepIds: FirstDraftsStepId[] = [
    'brand',
    ...(hasTrial ? (['trial'] as const) : []),
    'posts',
    'channels',
    'publish',
  ];
  return {
    phase: stepIds.includes(toStepId(savedPhase, workingStep))
      ? savedPhase
      : 'channels',
    stepIds,
  };
}

export function waitFor(
  milliseconds: number,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

const REWRITE_COMMAND_PATTERN =
  /^rewrite(?:\s+(?:the\s+)?)?(x|twitter|instagram|ig|linkedin)(?:\s+post|\s+draft)?$/i;

export function resolveRewritePlatform(
  text: string,
): OnboardingDraftPlatform | null {
  const match = REWRITE_COMMAND_PATTERN.exec(text.trim());
  if (!match) return null;
  const raw = match[1]?.toLowerCase();
  if (raw === 'x' || raw === 'twitter') return 'twitter';
  if (raw === 'instagram' || raw === 'ig') return 'instagram';
  if (raw === 'linkedin') return 'linkedin';
  return null;
}

export function readOrganizationLabel(
  organization: unknown,
): string | undefined {
  if (!organization || typeof organization !== 'object') return undefined;
  if ('label' in organization && typeof organization.label === 'string') {
    return organization.label.trim() || undefined;
  }
  if ('name' in organization && typeof organization.name === 'string') {
    return organization.name.trim() || undefined;
  }
  return undefined;
}
