import { APP_USER_AGENT } from '@genfeedai/contracts/constants';
import type { ISignedInDevice } from '@genfeedai/contracts/interfaces';

type DeviceDescription = Pick<
  ISignedInDevice,
  'browser' | 'kind' | 'name' | 'os'
>;

const MAX_NAME_LENGTH = 60;
const UNPRINTABLE_PATTERN = /[\p{C}\p{Zl}\p{Zp}]/gu;
/** What the phone app's network stack sends when the app names nothing. */
const PHONE_APP_PATTERN = /CFNetwork\/|okhttp\//i;
const BROWSER_PATTERN = /^Mozilla\//;
const ELECTRON_PATTERN = /Electron\//;

/** First match wins: Edge and Opera also say Chrome, and Chrome says Safari. */
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/OPR\/|OPiOS\//, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/iPhone|iPod/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Macintosh|Mac OS X/, 'macOS'],
  [/Windows/, 'Windows'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

const findName = (
  names: readonly (readonly [RegExp, string])[],
  userAgent: string,
) => names.find(([pattern]) => pattern.test(userAgent))?.[1];

/** Shown to the person as it is, so keep it short and printable. */
export const cleanDeviceName = (name: string): string =>
  name.replace(UNPRINTABLE_PATTERN, '').trim().slice(0, MAX_NAME_LENGTH);

function readAppName(userAgent: string, prefix: string): string | undefined {
  return userAgent.startsWith(prefix)
    ? cleanDeviceName(userAgent.slice(prefix.length)) || undefined
    : undefined;
}

/**
 * Says what a session is signed in on, from what it reported at sign-in. The
 * report only names the device: it never decides what the session may do.
 */
export function describeDevice(session: {
  desktopApiKeyId: string | null;
  userAgent: string | null;
}): DeviceDescription {
  const userAgent = session.userAgent ?? '';
  if (userAgent === APP_USER_AGENT.CLI) {
    return { kind: 'other', name: APP_USER_AGENT.CLI };
  }
  if (session.desktopApiKeyId || ELECTRON_PATTERN.test(userAgent)) {
    return {
      kind: 'desktop',
      name: readAppName(userAgent, APP_USER_AGENT.DESKTOP),
    };
  }
  if (
    userAgent.startsWith(APP_USER_AGENT.PHONE.trimEnd()) ||
    PHONE_APP_PATTERN.test(userAgent)
  ) {
    return {
      kind: 'phone',
      name: readAppName(userAgent, APP_USER_AGENT.PHONE),
    };
  }
  if (BROWSER_PATTERN.test(userAgent)) {
    return {
      browser: findName(BROWSERS, userAgent),
      kind: 'browser',
      os: findName(SYSTEMS, userAgent),
    };
  }
  return { kind: 'other' };
}
