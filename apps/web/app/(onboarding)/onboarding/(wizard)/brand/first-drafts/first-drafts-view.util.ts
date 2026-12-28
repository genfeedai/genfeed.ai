import type {
  BrandInterviewAnswerValue,
  IOnboardingDraftContext,
  IOnboardingScanResult,
} from '@genfeedai/contracts/interfaces';
import type {
  FirstDraftsCheckout,
  FirstDraftsPhase,
  FirstDraftsUnderstood,
} from '@/features/onboarding/props/first-drafts.props';

const RESUMABLE_PHASES: readonly FirstDraftsPhase[] = ['channels', 'desktop'];

/** The onboarding view this session last saved, if it can be read. */
export function readStoredView(storageKey: string): unknown {
  try {
    const saved = sessionStorage.getItem(storageKey);
    return saved ? JSON.parse(saved) : null;
  } catch {
    return null;
  }
}

export function readUrl(view: unknown): string {
  return typeof view === 'object' &&
    view !== null &&
    'url' in view &&
    typeof view.url === 'string'
    ? view.url
    : '';
}

export function readCheckout(value: string | null): FirstDraftsCheckout | null {
  return value === 'success' || value === 'cancelled' ? value : null;
}

/**
 * The step a member left from or was sent back to (an account provider's
 * return URL, a link from the workspace). Only the steps after the drafts can
 * resume, and only once a run exists.
 */
export function resolveResumePhase(
  step: string | null,
  view: unknown,
): FirstDraftsPhase | null {
  const saved =
    typeof view === 'object' &&
    view !== null &&
    'phase' in view &&
    typeof view.phase === 'string'
      ? view.phase
      : null;
  return (
    RESUMABLE_PHASES.find((phase) => phase === step) ??
    RESUMABLE_PHASES.find((phase) => phase === saved) ??
    null
  );
}

/** The answers a member gave in place of a link; they wait for the payment. */
export function readContext(view: unknown): IOnboardingDraftContext | null {
  if (typeof view !== 'object' || view === null || !('context' in view))
    return null;
  const saved = view.context;
  if (typeof saved !== 'object' || saved === null) return null;
  const offer =
    'offer' in saved && typeof saved.offer === 'string' ? saved.offer : '';
  const audience =
    'audience' in saved && typeof saved.audience === 'string'
      ? saved.audience
      : '';
  return offer || audience
    ? { ...(audience ? { audience } : {}), ...(offer ? { offer } : {}) }
    : null;
}

export function readInterviewView(view: unknown): {
  isInterview: boolean;
  isPending: boolean;
  answers: Record<string, BrandInterviewAnswerValue>;
} {
  if (
    typeof view !== 'object' ||
    view === null ||
    !('isInterview' in view) ||
    view.isInterview !== true
  )
    return { isInterview: false, isPending: false, answers: {} };
  const answers: Record<string, BrandInterviewAnswerValue> = {};
  if (
    'interviewAnswers' in view &&
    typeof view.interviewAnswers === 'object' &&
    view.interviewAnswers !== null
  ) {
    for (const [key, value] of Object.entries(view.interviewAnswers)) {
      if (
        typeof value === 'string' ||
        (Array.isArray(value) &&
          value.every((item) => typeof item === 'string'))
      )
        answers[key] = value;
    }
  }
  return {
    isInterview: true,
    isPending: 'phase' in view && view.phase === 'interview',
    answers,
  };
}

export function readHasBrandInput(view: unknown): boolean {
  return (
    typeof view === 'object' &&
    view !== null &&
    'hasBrandInput' in view &&
    view.hasBrandInput === true
  );
}

export function readUnderstood(view: unknown): FirstDraftsUnderstood | null {
  if (typeof view !== 'object' || view === null || !('understood' in view))
    return null;
  const saved = view.understood;
  if (typeof saved !== 'object' || saved === null) return null;
  const offer =
    'offer' in saved && typeof saved.offer === 'string' ? saved.offer : '';
  const audience =
    'audience' in saved && typeof saved.audience === 'string'
      ? saved.audience
      : '';
  return offer || audience
    ? { ...(audience ? { audience } : {}), ...(offer ? { offer } : {}) }
    : null;
}

export function readScannedTone(view: unknown): string | null {
  if (typeof view !== 'object' || view === null || !('tone' in view))
    return null;
  return typeof view.tone === 'string' && view.tone.trim()
    ? view.tone.trim()
    : null;
}

/** The first offer and audience the scan found on the site, if it found any. */
export function readScanUnderstood(
  scan: IOnboardingScanResult,
): FirstDraftsUnderstood | null {
  const suggestions = scan.summary?.suggestions;
  const offer = suggestions?.offers[0];
  const audience = suggestions?.audiences[0];
  return offer || audience
    ? { ...(audience ? { audience } : {}), ...(offer ? { offer } : {}) }
    : null;
}

/** The member's own answers win over what was understood before. */
export function mergeUnderstood(
  current: FirstDraftsUnderstood | null,
  { audience, offer }: IOnboardingDraftContext,
): FirstDraftsUnderstood {
  return {
    ...current,
    ...(audience ? { audience } : {}),
    ...(offer ? { offer } : {}),
  };
}
