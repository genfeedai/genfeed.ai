import { resetLastBrandSave } from '@genfeedai/contexts/providers/protected-bootstrap/last-brand-save';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failingImageUrls } from '../../../../tests/image-loading.stub';

const ALPHA = {
  brand: null,
  brands: [] as object[],
  id: 'org_alpha',
  isActive: true,
  isOwner: true,
  label: 'Alpha',
  logoUrl: null as string | null,
  slug: 'alpha',
};
const BRAVO = {
  ...ALPHA,
  brands: [{ id: 'brand_9', label: 'Comet', logoUrl: null, slug: 'comet' }],
  id: 'org_bravo',
  isActive: false,
  label: 'Bravo',
  slug: 'bravo',
};
const MOONRISE = {
  id: 'brand_1',
  label: 'Moonrise',
  logoUrl: undefined as string | undefined,
  organization: { id: 'org_alpha', slug: 'alpha' },
  slug: 'moonrise',
};
const SUNSET = {
  ...MOONRISE,
  id: 'brand_2',
  label: 'Sunset',
  slug: 'sunset',
};

const state = vi.hoisted(() => ({
  access: { isLoading: false, isSuperAdmin: false },
  brandId: 'brand_1',
  brands: [] as object[],
  isDesktop: false,
  isSubscriptionActive: true,
  notifyError: vi.fn(),
  openBrandCreateModal: vi.fn(),
  openExternalPath: vi.fn(),
  organization: {
    confirmedOrganizationId: 'org_alpha' as string | null,
    organizations: [] as object[],
    pendingOrganizationId: null as string | null,
    status: 'matched',
    switchOrganization: vi.fn(),
  },
  patchMeBrand: vi.fn(),
  createOrganization: vi.fn(),
  pathname: '/alpha/moonrise/library/assets',
  platformRole: 'USER',
  prefetch: vi.fn(),
  push: vi.fn(),
  refreshBrands: vi.fn(),
  search: '',
  setBrandId: vi.fn(),
  setOrganizationId: vi.fn(),
  tier: 'scale' as string | null,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ prefetch: state.prefetch, push: state.push }),
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('@/hooks/ui/use-is-desktop-client/use-is-desktop-client', () => ({
  useIsDesktopClient: () => state.isDesktop,
}));
vi.mock('@/lib/desktop/runtime', () => ({
  getDesktopBridge: () => ({
    app: { openExternalPath: state.openExternalPath },
  }),
}));
vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => ({
    currentUser: { platformRole: state.platformRole },
  }),
}));
vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    createOrganization: state.createOrganization,
    patchMeBrand: state.patchMeBrand,
  }),
}));
vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({ useRoutedOrganization: () => state.organization }),
);
vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({ useAccessState: () => state.access }),
);
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useBrandCreateModal: () => ({
      openBrandCreateModal: state.openBrandCreateModal,
    }),
  }),
);
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: state.brandId,
    brands: state.brands,
    refreshBrands: state.refreshBrands,
    selectedBrand: null,
    setBrandId: state.setBrandId,
    setOrganizationId: state.setOrganizationId,
    settings: { subscriptionTier: state.tier },
  }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ brandSlug: 'moonrise', orgSlug: 'alpha' }),
}));
vi.mock('@/hooks/data/subscription/use-subscription/use-subscription', () => ({
  useSubscription: () => ({ isSubscriptionActive: state.isSubscriptionActive }),
}));
vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => ({ error: state.notifyError }) },
}));

import { SidebarCloseContext } from '@/components/shell/app-sidebar/sidebar-close.context';
import type { ScopeSwitcherProps } from '@/props/ui/scope-switcher.props';
import ScopeSwitcher from './ScopeSwitcher';

const ON_BRAND = { brandSlug: 'moonrise', orgSlug: 'alpha' };
const ON_ORGANIZATION = { orgSlug: 'alpha' };

const switcher = (props: Partial<ScopeSwitcherProps> = ON_BRAND) => (
  <ScopeSwitcher variant="row" {...props} />
);
const trigger = () => screen.getByTestId('scope-switcher-trigger');
const clearBrand = () => screen.queryByTestId('clear-brand-selection');
const openMenu = () => fireEvent.click(trigger());
const group = (name: string) => within(screen.getByRole('group', { name }));
const openOrganization = (name: RegExp) =>
  fireEvent.click(screen.getByRole('option', { name }));
const optionNames = (name: string) =>
  group(name)
    .getAllByRole('option')
    .map(({ textContent }) => textContent);

describe('ScopeSwitcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetLastBrandSave();
    window.history.replaceState(null, '', '/');
    Element.prototype.scrollIntoView = vi.fn();
    Object.assign(state, {
      access: { isLoading: false, isSuperAdmin: false },
      brandId: 'brand_1',
      brands: [MOONRISE, SUNSET],
      isDesktop: false,
      isSubscriptionActive: true,
      pathname: '/alpha/moonrise/library/assets',
      platformRole: 'USER',
      search: '',
      tier: 'scale',
    });
    Object.assign(state.organization, {
      confirmedOrganizationId: 'org_alpha',
      organizations: [ALPHA, BRAVO],
      pendingOrganizationId: null,
      status: 'matched',
    });
    state.organization.switchOrganization.mockResolvedValue('bravo');
    state.openExternalPath.mockResolvedValue(undefined);
    state.patchMeBrand.mockResolvedValue({});
  });

  describe('the control', () => {
    it('names the brand with its organization under it', () => {
      render(switcher());

      expect(trigger()).toHaveTextContent(/MoonriseAlpha$/);
      expect(trigger()).toHaveAccessibleName(
        'Switch brand or organization, Moonrise, Alpha',
      );
    });

    it('names the organization, for all its brands, without a brand', () => {
      render(switcher(ON_ORGANIZATION));

      expect(trigger()).toHaveTextContent(/AlphaAll brands$/);
      expect(trigger()).toHaveAccessibleName(
        'Switch brand or organization, Alpha',
      );
      expect(clearBrand()).toBeNull();
    });

    it('is one line in the top bar', () => {
      render(switcher({ ...ON_BRAND, variant: 'compact' }));

      expect(trigger()).toHaveTextContent(/Moonrise$/);
    });

    it('falls back to initials and asks for fresh logos when one has expired', async () => {
      const logoUrl = 'https://cdn.test/logos/moonrise.png?Signature=expired';
      failingImageUrls.add(logoUrl);
      state.brands = [{ ...MOONRISE, logoUrl }];
      render(switcher());

      await waitFor(() => expect(state.refreshBrands).toHaveBeenCalledOnce());
      expect(trigger().querySelector('img')).toBeNull();
    });

    it.each([
      '/settings',
      '/settings/personal',
      '/settings/help',
      '/alpha/~/settings/personal',
      '/alpha/~/settings/notifications',
    ])('goes away on your own settings: %s', (pathname) => {
      state.pathname = pathname;
      const { container } = render(switcher({}));

      expect(container).toBeEmptyDOMElement();
    });

    it('goes away in Admin', () => {
      const { container } = render(
        switcher({ ...ON_BRAND, isAdminChrome: true }),
      );

      expect(container).toBeEmptyDOMElement();
    });

    it.each(['/', '/connect'])('stays on %s', (pathname) => {
      state.pathname = pathname;
      render(switcher({}));

      expect(trigger()).toHaveTextContent('Moonrise');
    });
  });

  describe('the menu', () => {
    it('nests the brands under their organization, open on the one in use', () => {
      render(switcher());
      openMenu();

      expect(optionNames('Organizations')).toEqual([
        expect.stringMatching(/Alpha$/),
        'All brands',
        expect.stringMatching(/Moonrise$/),
        expect.stringMatching(/Sunset$/),
        'New brand',
        expect.stringMatching(/Bravo$/),
      ]);
      expect(
        screen
          .getAllByRole('option')
          .filter((row) => row.hasAttribute('aria-current'))
          .map((row) => row.textContent),
      ).toEqual([
        expect.stringMatching(/Alpha$/),
        expect.stringMatching(/Moonrise$/),
      ]);
    });

    it('opens one organization at a time', () => {
      render(switcher());
      openMenu();
      openOrganization(/Bravo$/);

      expect(optionNames('Bravo')).toEqual([
        'All brands',
        expect.stringMatching(/Comet$/),
      ]);
      expect(screen.queryByRole('group', { name: 'Alpha' })).toBeNull();
      expect(state.organization.switchOrganization).not.toHaveBeenCalled();
    });

    it('finds a brand of any organization by name', () => {
      render(switcher());
      openMenu();
      fireEvent.change(
        screen.getByPlaceholderText('Search brands and organizations'),
        { target: { value: 'com' } },
      );

      expect(optionNames('Organizations')).toEqual([
        expect.stringMatching(/Bravo$/),
        expect.stringMatching(/Comet$/),
      ]);
    });

    it('lists the brands alone where there are no organizations', () => {
      Object.assign(state.organization, {
        confirmedOrganizationId: null,
        organizations: [],
      });
      render(switcher());
      openMenu();

      expect(optionNames('Brands')).toHaveLength(2);
      fireEvent.click(screen.getByRole('option', { name: /Sunset$/ }));
      expect(state.push).toHaveBeenCalledWith('/alpha/sunset/library/assets');
    });

    it('links each row to its settings, connectors and public profile', () => {
      render(switcher());
      openMenu();

      const links = Object.fromEntries(
        screen
          .getAllByRole('link')
          .map((link) => [
            link.getAttribute('aria-label'),
            link.getAttribute('href'),
          ]),
      );
      expect(links).toMatchObject({
        'Open Bravo connectors':
          '/bravo/~/workspace/overview?connectors=agents',
        'Open Bravo settings':
          '/bravo/~/workspace/overview?settings=organization%2Fgeneral',
        'Open Sunset connectors':
          '/alpha/sunset/workspace/overview?connectors=socials',
        'Open Sunset public profile': expect.stringMatching(/sunset$/),
        'Open Sunset settings':
          '/alpha/sunset/workspace/overview?settings=brand%2Fprofile',
      });
    });

    it('adds and manages brands from under their organization', () => {
      const onClose = vi.fn();
      render(
        <SidebarCloseContext.Provider value={onClose}>
          {switcher()}
        </SidebarCloseContext.Provider>,
      );
      openMenu();
      fireEvent.click(screen.getByRole('option', { name: 'New brand' }));
      expect(state.openBrandCreateModal).toHaveBeenCalledOnce();

      openMenu();
      fireEvent.click(screen.getByRole('button', { name: 'Manage brands' }));
      expect(state.push).toHaveBeenCalledWith(
        '/alpha/moonrise/library/assets?settings=organization%2Fbrands',
        { scroll: false },
      );
      expect(onClose).toHaveBeenCalledOnce();
    });

    it.each(['/alpha/~/apps', '/alpha/~/settings/general'])(
      'opens the Overview of a brand picked on %s, which has no brand',
      (pathname) => {
        state.pathname = pathname;
        render(switcher(ON_ORGANIZATION));
        expect(trigger()).toHaveTextContent(/Alpha$/);
        openMenu();
        fireEvent.click(screen.getByRole('option', { name: /Sunset$/ }));

        expect(state.push).toHaveBeenCalledWith(
          '/alpha/sunset/workspace/overview',
        );
      },
    );
  });

  describe('switching brand', () => {
    it('shows the brand and moves there before the choice is saved', () => {
      state.patchMeBrand.mockReturnValue(new Promise(() => undefined));
      render(switcher());
      openMenu();
      fireEvent.click(screen.getByRole('option', { name: /Sunset$/ }));

      expect(trigger()).toHaveTextContent('Sunset');
      expect(state.setBrandId).toHaveBeenCalledWith('brand_2');
      expect(state.setOrganizationId).toHaveBeenCalledWith('org_alpha');
      expect(state.push).toHaveBeenCalledWith('/alpha/sunset/library/assets');
    });

    it('follows the real brand again once the page changes it', () => {
      const { rerender } = render(switcher());
      openMenu();
      fireEvent.click(screen.getByRole('option', { name: /Sunset$/ }));
      state.brandId = 'brand_2';
      rerender(switcher({ brandSlug: 'sunset', orgSlug: 'alpha' }));
      state.brandId = 'brand_1';
      rerender(switcher());

      expect(trigger()).toHaveTextContent('Moonrise');
    });

    it('keeps the switch when saving it fails', async () => {
      state.patchMeBrand.mockRejectedValue(new Error('offline'));
      render(switcher());
      openMenu();
      await act(async () =>
        fireEvent.click(screen.getByRole('option', { name: /Sunset$/ })),
      );

      expect(state.patchMeBrand).toHaveBeenCalledExactlyOnceWith('brand_2');
      expect(trigger()).toHaveTextContent('Sunset');
    });

    it('leaves the open conversation, which belongs to the last brand', () => {
      state.pathname = '/alpha/moonrise/agent/cm00000000000000000000001';
      render(switcher());
      openMenu();
      fireEvent.click(screen.getByRole('option', { name: /Sunset$/ }));

      expect(state.push).toHaveBeenCalledWith('/alpha/sunset/agent/new');
    });
  });

  describe('clearing the brand', () => {
    it.each([
      ['/alpha/moonrise/library/assets', '/alpha/~/library/assets'],
      ['/alpha/moonrise/agent/cm00000000000000000000001', '/alpha/~/agent/new'],
      // There is no such page for an organization.
      ['/alpha/moonrise/settings/publishing', '/alpha/~/settings/brands'],
    ])('goes from %s to %s', (pathname, href) => {
      state.pathname = pathname;
      render(switcher());
      fireEvent.click(
        screen.getByRole('button', { name: 'Clear brand selection' }),
      );

      expect(state.setBrandId).toHaveBeenCalledWith('');
      expect(state.push).toHaveBeenCalledWith(href);
      expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('also happens by picking all brands of the organization in use', () => {
      render(switcher());
      openMenu();
      fireEvent.click(screen.getByRole('option', { name: 'All brands' }));

      expect(state.push).toHaveBeenCalledWith('/alpha/~/library/assets');
      expect(state.organization.switchOrganization).not.toHaveBeenCalled();
    });
  });

  describe('switching organization', () => {
    const pickBravo = () => {
      openMenu();
      openOrganization(/Bravo$/);
      fireEvent.click(screen.getByRole('option', { name: 'All brands' }));
    };

    it('opens the same page in the other organization', async () => {
      render(switcher());
      pickBravo();

      expect(state.prefetch).toHaveBeenCalledWith('/bravo/~/library/assets');
      await waitFor(() =>
        expect(state.push).toHaveBeenCalledWith('/bravo/~/library/assets'),
      );
      expect(
        state.organization.switchOrganization,
      ).toHaveBeenCalledExactlyOnceWith('org_bravo', expect.any(Function));
    });

    it('follows where the member went while the switch was confirming', async () => {
      state.search = 'settings=organization:general';
      let confirmSwitch: (slug: string) => void = () => undefined;
      state.organization.switchOrganization.mockReturnValue(
        new Promise<string>((resolve) => {
          confirmSwitch = resolve;
        }),
      );
      const { rerender } = render(switcher());
      pickBravo();
      expect(state.prefetch).toHaveBeenCalledWith(
        '/bravo/~/library/assets?settings=organization%3Ageneral',
      );

      // The member closes Settings and opens Analytics before the API answers.
      state.pathname = '/alpha/moonrise/analytics';
      state.search = '';
      rerender(switcher());
      await act(async () => confirmSwitch('bravo'));

      expect(state.push).toHaveBeenCalledWith('/bravo/~/analytics');
    });

    it('shows the chosen organization at once, without the brands of the last one', () => {
      Object.assign(state.organization, {
        confirmedOrganizationId: null,
        pendingOrganizationId: 'org_bravo',
        status: 'switching',
      });
      render(switcher());

      expect(trigger()).toHaveTextContent(/Bravo$/);
      expect(trigger()).not.toHaveTextContent('Moonrise');
      expect(clearBrand()).toBeNull();
    });

    it('opens a brand of another organization in one step', async () => {
      state.pathname = '/alpha/moonrise/agent/cm00000000000000000000001';
      render(switcher());
      openMenu();
      openOrganization(/Bravo$/);
      fireEvent.click(screen.getByRole('option', { name: /Comet$/ }));

      expect(state.prefetch).toHaveBeenCalledWith('/bravo/comet/agent/new');
      await waitFor(() =>
        expect(state.push).toHaveBeenCalledExactlyOnceWith(
          '/bravo/comet/agent/new',
        ),
      );
      expect(
        state.organization.switchOrganization,
      ).toHaveBeenCalledExactlyOnceWith('org_bravo', expect.any(Function));
    });

    it('tells the member once when the switch was refused', () => {
      state.organization.switchOrganization.mockImplementation(
        async (_id: string, onRefused: () => void) => {
          onRefused();
          return null;
        },
      );
      render(switcher());
      pickBravo();

      expect(state.notifyError).toHaveBeenCalledExactlyOnceWith(
        'Could not switch organization. You are still in the previous one.',
      );
      expect(state.push).not.toHaveBeenCalled();
    });
  });

  describe('a new organization', () => {
    const newOrganization = () =>
      screen.queryByRole('button', { name: 'New organization' });

    it.each<[string, () => void, boolean]>([
      ['a plan without a limit', () => undefined, true],
      [
        'a plan at its limit',
        () => Object.assign(state, { tier: 'free' }),
        false,
      ],
      [
        'a plan whose organizations belong to someone else',
        () => {
          state.tier = 'free';
          state.organization.organizations = [{ ...ALPHA, isOwner: false }];
        },
        true,
      ],
      [
        'no subscription',
        () => Object.assign(state, { isSubscriptionActive: false }),
        false,
      ],
      [
        'a superadmin without a subscription',
        () => {
          state.isSubscriptionActive = false;
          state.access = { isLoading: false, isSuperAdmin: true };
        },
        true,
      ],
      [
        'access that is not known yet',
        () => {
          state.access = { isLoading: true, isSuperAdmin: true };
        },
        false,
      ],
    ])('is offered as the account allows: %s', (_case, arrange, isOffered) => {
      arrange();
      render(switcher());
      openMenu();

      expect(newOrganization() !== null).toBe(isOffered);
    });

    it('opens in the new organization once it is made', async () => {
      state.createOrganization.mockResolvedValue({
        brand: { id: 'brand_new', label: 'Globex' },
        organization: { id: 'org_new', label: 'Globex', slug: 'globex' },
      });
      render(switcher());
      openMenu();
      expect(screen.queryByLabelText(/^Name/)).toBeNull();
      fireEvent.click(newOrganization() as HTMLElement);

      const dialog = within(
        await screen.findByRole('dialog', {}, { timeout: 5_000 }),
      );
      fireEvent.change(dialog.getAllByRole('textbox')[0] as HTMLElement, {
        target: { value: 'Globex' },
      });
      fireEvent.click(dialog.getByRole('button', { name: /^Create/ }));

      await waitFor(() =>
        expect(state.push).toHaveBeenCalledWith('/globex/~/library/assets'),
      );
    });

    it('says so in the dialog when it could not be made', async () => {
      state.createOrganization.mockRejectedValue(new Error('network'));
      render(switcher());
      openMenu();
      fireEvent.click(newOrganization() as HTMLElement);
      const dialog = within(
        await screen.findByRole('dialog', {}, { timeout: 5_000 }),
      );
      fireEvent.change(dialog.getAllByRole('textbox')[0] as HTMLElement, {
        target: { value: 'Globex' },
      });
      fireEvent.click(dialog.getByRole('button', { name: /^Create/ }));

      expect(await dialog.findByRole('alert')).toHaveTextContent(
        'Could not create the organization. Try again.',
      );
    });

    it('opens in the browser for a superadmin on the desktop app', () => {
      Object.assign(state, {
        isDesktop: true,
        isSubscriptionActive: false,
        platformRole: 'SUPERADMIN',
      });
      render(switcher());
      openMenu();
      fireEvent.click(newOrganization() as HTMLElement);

      expect(state.openExternalPath).toHaveBeenCalledWith(
        expect.stringMatching(/^\/alpha\/.*\?createOrganization=1$/),
      );
      expect(
        screen.queryByRole('dialog', { name: /organization/i }),
      ).toBeNull();
    });

    it.each([true, false])(
      'checks the account before a link opens the dialog (allowed: %s)',
      async (isAllowed) => {
        state.isSubscriptionActive = false;
        state.access = { isLoading: false, isSuperAdmin: isAllowed };
        state.search = 'createOrganization=1&keep=yes';
        window.history.replaceState(null, '', `/?${state.search}`);
        render(switcher());

        const dialog = await screen.findByRole(
          'dialog',
          {},
          { timeout: 5_000 },
        );
        expect(within(dialog).queryAllByRole('textbox').length > 0).toBe(
          isAllowed,
        );
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => expect(window.location.search).toBe('?keep=yes'));
      },
    );
  });
});
