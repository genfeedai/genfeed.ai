// @vitest-environment jsdom
import {
  APP_ROUTES,
  getSettingsLandingPath,
} from '@genfeedai/contracts/constants';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const location = vi.hoisted(() => ({
  brandSlug: 'moonrise' as string | undefined,
  search: '',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/moonrise/workspace/overview',
  useSearchParams: () => new URLSearchParams(location.search),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: location.brandSlug,
    href: (path: string) => `/acme/moonrise${path}`,
  }),
}));

import { useSettingsHref, useSettingsModalHref } from './use-settings-href';

const PAGE = '/acme/moonrise/workspace/overview';
const resolve = (path: string) =>
  renderHook(() => useSettingsHref()).result.current(path);

describe('useSettingsHref', () => {
  beforeEach(() => {
    location.brandSlug = 'moonrise';
    location.search = 'keep=1';
  });

  it('opens a page over the page on screen', () => {
    expect(resolve(APP_ROUTES.SETTINGS.CREDITS)).toBe(
      `${PAGE}?keep=1&settings=organization%2Fcredits`,
    );
  });

  it('switches page when the window is already open', () => {
    location.search = 'settings=brand%2Fagent&keep=1';
    expect(resolve(APP_ROUTES.SETTINGS.AGENT_CONTEXT)).toBe(
      `${PAGE}?settings=brand%2Fagent%2Fcontext&keep=1`,
    );
  });

  it('keeps the section a link points at', () => {
    expect(resolve(APP_ROUTES.SETTINGS.BRAND_KIT_VOICE)).toBe(
      `${PAGE}?keep=1&settings=brand%2Fbrand-kit#voice`,
    );
  });

  it("carries a page's selection and drops the previous one", () => {
    location.search =
      'settings=brand%2Fagent%2Freceipts&receiptId=old&revision=2';
    expect(resolve(`${APP_ROUTES.SETTINGS.AGENT_RECEIPTS}&receiptId=new`)).toBe(
      `${PAGE}?settings=brand%2Fagent%2Freceipts&receiptId=new`,
    );
    expect(resolve(APP_ROUTES.SETTINGS.AGENT)).toBe(
      `${PAGE}?settings=brand%2Fagent`,
    );
  });

  it('asks for a brand first when none is in scope', () => {
    location.brandSlug = undefined;
    expect(resolve(getSettingsLandingPath('brand/accounts'))).toBe(
      `${PAGE}?keep=1&settings=organization%2Fbrands`,
    );
    expect(
      renderHook(() => useSettingsModalHref()).result.current(
        'organization/general',
      ),
    ).toBe(`${PAGE}?keep=1&settings=organization%2Fgeneral`);
  });

  it('keeps the address of a page outside the window', () => {
    expect(resolve('/library/assets?type=video')).toBe(
      '/acme/moonrise/library/assets?type=video',
    );
    expect(resolve('/agent?settings=brand%2Fnope')).toBe(
      '/acme/moonrise/agent?settings=brand%2Fnope',
    );
  });
});
