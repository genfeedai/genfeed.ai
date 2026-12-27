// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const location = vi.hoisted(() => ({ search: '' }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/moonrise/workspace/overview',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(location.search),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));

import { useSettingsHref } from './use-settings-href';

const PAGE = '/acme/moonrise/workspace/overview';
const resolve = (path: string) =>
  renderHook(() => useSettingsHref()).result.current(path);

describe('useSettingsHref', () => {
  beforeEach(() => {
    location.search = 'settings=brand%2Fagent&keep=1';
  });

  it('links to the route outside the modal', () => {
    location.search = '';
    expect(resolve('/settings/agent/context')).toBe(
      '/acme/moonrise/settings/agent/context',
    );
  });

  it('stays in the modal, over the same page', () => {
    expect(resolve('/settings/agent/context')).toBe(
      `${PAGE}?settings=brand%2Fagent%2Fcontext&keep=1`,
    );
  });

  it('keeps the section a link points at', () => {
    expect(resolve('/settings/brand-kit#voice')).toBe(
      `${PAGE}?settings=brand%2Fbrand-kit&keep=1#voice`,
    );
  });

  it("carries a page's selection and drops the previous one", () => {
    location.search =
      'settings=brand%2Fagent%2Freceipts&receiptId=old&revision=2';
    expect(resolve('/settings/agent/receipts?receiptId=new')).toBe(
      `${PAGE}?settings=brand%2Fagent%2Freceipts&receiptId=new`,
    );
    expect(resolve('/settings/agent')).toBe(`${PAGE}?settings=brand%2Fagent`);
  });

  it('opens a page both scopes have in the open scope', () => {
    expect(resolve('/settings/usage')).toContain('settings=brand%2Fusage');
    location.search = 'settings=organization%2Fgeneral';
    expect(resolve('/settings/usage')).toContain(
      'settings=organization%2Fusage',
    );
  });

  it('keeps the address of a page the modal does not have', () => {
    expect(resolve('/settings/models')).toBe('/acme/moonrise/settings/models');
    expect(resolve('/settings/agent/nope')).toBe(
      '/acme/moonrise/settings/agent/nope',
    );
  });
});
