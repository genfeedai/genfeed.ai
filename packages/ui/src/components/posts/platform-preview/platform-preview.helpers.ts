import {
  formatPlatformLabel,
  TargetValidationState,
} from '@genfeedai/contracts';
import type {
  PlatformPreviewStatus,
  PlatformPreviewTarget,
  ResolvedPlatformPreviewTarget,
} from '@genfeedai/props/components/platform-preview.props';

const LEADING_AT_PATTERN = /^@/;
const HTTP_URL_PATTERN = /https?:\/\/[^\s<>"']+/i;
const TRAILING_PUNCTUATION_PATTERN = /[.,;:!?)\]}]+$/;

export function formatHandle(handle?: string): string | undefined {
  const normalizedHandle = handle?.trim();
  if (!normalizedHandle) {
    return undefined;
  }

  return normalizedHandle.startsWith('@')
    ? normalizedHandle
    : `@${normalizedHandle}`;
}

export function getAuthorName(target: PlatformPreviewTarget): string {
  return (
    target.author?.name?.trim() ||
    target.author?.handle?.trim().replace(LEADING_AT_PATTERN, '') ||
    (formatPlatformLabel(target.platform) ?? target.platform)
  );
}

/** Null when nothing is known to be wrong, but a check is missing. */
export function getPreviewStatus(
  target: ResolvedPlatformPreviewTarget,
): PlatformPreviewStatus | null {
  if (
    target.validation.validationState === TargetValidationState.INVALID ||
    target.validation.errors.length > 0
  ) {
    return {
      className: 'border-destructive/20 bg-destructive/10 text-destructive',
      messageKey: 'blocked',
    };
  }

  if (
    target.validation.validationState === TargetValidationState.WARNING ||
    target.validation.warnings.length > 0
  ) {
    return {
      className: 'border-warning/20 bg-warning/10 text-warning',
      messageKey: 'warnings',
    };
  }

  if (target.isPrivacyUnchecked) {
    return null;
  }

  return {
    className: 'border-success/20 bg-success/10 text-success',
    messageKey: 'valid',
  };
}

export function extractFirstUrl(text: string): string | null {
  return (
    text
      .match(HTTP_URL_PATTERN)?.[0]
      .replace(TRAILING_PUNCTUATION_PATTERN, '') ?? null
  );
}

const WWW_PREFIX = /^www\./;

export function getUrlDomain(url: string): string {
  return URL.canParse(url)
    ? new URL(url).hostname.replace(WWW_PREFIX, '')
    : url;
}
