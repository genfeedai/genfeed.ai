import { isIP } from 'node:net';
import { EVENT_SLUGS } from '@genfeedai/contracts/constants';
import { isRecord } from '@genfeedai/utils/data/extract.util';

const FBP = /^fb\.\d\.\d{13}\.\d{1,20}$/;
const FBC = /^fb\.\d\.\d{13}\.[\w-]{1,500}$/;
const PRIVATE_VALUE = new RegExp(
  String.raw`session_id|cs_(?:test|live)_|\/\/|(?:${EVENT_SLUGS.join('|')})\/|(?:^|[^\w-])[\w-]{43}(?:$|[^\w-])`,
  'i',
);

function safeSignal(value: unknown): string | undefined {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 1024 &&
    !PRIVATE_VALUE.test(value)
    ? value
    : undefined;
}

// Consent Mode uses one explicit choice for both ad_storage and ad_user_data.
// A regional default or an attribution parameter is never evidence of consent.
export function checkoutMetaConsent(
  cookies: Record<string, unknown> | undefined,
  ip: string,
  userAgent?: string,
) {
  if (cookies?.genfeed_consent !== 'granted') return undefined;
  return readMetaConsent({
    granted: true,
    fbp: cookies._fbp,
    fbc: cookies._fbc,
    ip,
    userAgent,
  });
}

export function readMetaConsent(value: unknown): EventMetaConsent | undefined {
  if (!isRecord(value) || value.granted !== true) return undefined;
  const fbp = safeSignal(value.fbp);
  const fbc = safeSignal(value.fbc);
  return {
    granted: true,
    fbp: fbp && FBP.test(fbp) ? fbp : undefined,
    fbc: fbc && FBC.test(fbc) ? fbc : undefined,
    ip: typeof value.ip === 'string' && isIP(value.ip) ? value.ip : undefined,
    userAgent: safeSignal(value.userAgent),
  };
}

export type EventMetaConsent = {
  granted: true;
  fbp?: string;
  fbc?: string;
  ip?: string;
  userAgent?: string;
};
