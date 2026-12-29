import { queryClientWrapper } from '@app-tests/query-client.harness';
import OnboardingProvider from '@contexts/onboarding/onboarding-context';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  IBrandKitDraft,
  IBrandOnboardingScan,
  IBrandOsRevision,
} from '@genfeedai/contracts/interfaces';
import type { Brand } from '@genfeedai/models/organization/brand.model';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import BrandContent from './brand-content';

type StepsPayload = { onboardingStepsCompleted: string[] };

/** The signed-in member, the open page and what the API holds for them. */
const world = vi.hoisted(() => ({
  isDesktop: false,
  isNeverPaid: undefined as boolean | undefined,
  isSingleStep: false,
  /** Pages the wizard sent the member to. */
  pages: [] as string[],
  scope: {} as {
    brandId: string;
    brands: Brand[];
    isBrandScopeResolved: boolean;
    organizationId: string;
    refreshBrands: () => Promise<void>;
    selectedBrand: Brand;
  },
  search: new URLSearchParams(),
  token: 'token' as string | null,
  user: {} as {
    email: string;
    id: string;
    isOnboardingCompleted?: boolean;
    onboardingStepsCompleted: string[];
  },
}));

/** The API: what is stored, plus a way to hold or refuse one operation. */
const server = vi.hoisted(() => {
  const held = new Map<string, Promise<void>>();
  const state = {
    accountTypes: [] as unknown[],
    exports: [] as string[],
    failures: {} as Record<string, Error | undefined>,
    organizations: {} as Record<string, object>,
    /** Brands whose guide was read. */
    readBrands: new Set<string>(),
    revisions: [] as IBrandOsRevision[],
    saves: 0,
    scan: null as IBrandOnboardingScan | null,
    scans: [] as Array<{ brandId: string; url: string }>,
    steps: null as string[] | null,
    stepSaves: 0,
    user: {} as { isOnboardingCompleted?: boolean },
    /** Operations that arrived and are being held. */
    waiting: [] as string[],
  };
  return {
    hold(operation: string): () => void {
      let release: () => void = () => undefined;
      held.set(
        operation,
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      return release;
    },
    async pass(operation: string): Promise<void> {
      const gate = held.get(operation);
      if (gate) {
        held.delete(operation);
        state.waiting.push(operation);
        await gate;
      }
      const failure = state.failures[operation];
      if (failure) {
        delete state.failures[operation];
        throw failure;
      }
    },
    reset() {
      held.clear();
      Object.assign(state, {
        accountTypes: [],
        exports: [],
        failures: {},
        organizations: {},
        readBrands: new Set<string>(),
        revisions: [],
        saves: 0,
        scan: null,
        scans: [],
        stepSaves: 0,
        steps: null,
        user: {},
        waiting: [],
      });
    },
    state,
  };
});

const services = vi.hoisted(() => {
  const { pass, state } = server;
  const replaceRevision = (
    id: string,
    seenAt: string,
    changes: Partial<IBrandOsRevision>,
  ) => {
    const current = state.revisions.find((revision) => revision.id === id);
    if (current?.updatedAt !== seenAt) throw new Error('409: guide changed');
    const next = { ...current, ...changes };
    state.revisions = state.revisions.map((revision) =>
      revision.id === id ? next : revision,
    );
    return next;
  };
  return {
    brands: {
      approveBrandOsRevision: async (
        _brandId: string,
        id: string,
        seenAt: string,
      ) =>
        replaceRevision(id, seenAt, {
          status: 'APPROVED' as IBrandOsRevision['status'],
        }),
      getBrandOsExport: async (brandId: string) => ({
        brandId,
        canPublish: false,
        digest: null,
        generatedAt: null,
        id: brandId,
        publicUrl: null,
        publishedAt: null,
        publishedRevisionId: null,
        revisionId: null,
        revisionUrl: null,
        schemaVersion: '1',
        state: 'unavailable',
      }),
      getBrandOsScan: async (brandId: string) => {
        state.readBrands.add(brandId);
        await pass('readScan');
        return state.scan;
      },
      listBrandOsRevisions: async (brandId: string) => {
        state.readBrands.add(brandId);
        return state.revisions.filter(
          (revision) => revision.brandId === brandId,
        );
      },
      publishBrandOsDesign: async (brandId: string) => {
        state.exports.push(brandId);
      },
      startBrandOsScan: async (
        brandId: string,
        { requestId, url }: { requestId: string; url: string },
      ) => {
        state.scans.push({ brandId, url });
        await pass('scan');
        state.scan = {
          brandId,
          id: requestId,
          revisionId: state.revisions[0]?.id,
          startedAt: '2026-10-01T00:00:00Z',
          status: 'ready',
          url,
        } as IBrandOnboardingScan;
        return state.scan;
      },
      updateBrandOsRevision: async (
        _brandId: string,
        id: string,
        body: { content: IBrandKitDraft; updatedAt: string },
      ) => {
        await pass('saveGuide');
        state.saves += 1;
        return replaceRevision(id, body.updatedAt, {
          content: body.content,
          updatedAt: `2026-10-01T00:0${state.saves}:00Z`,
        });
      },
    },
    onboarding: {
      updateOnboarding: async (_userId: string, payload: StepsPayload) => {
        state.stepSaves += 1;
        state.steps = payload.onboardingStepsCompleted;
        await pass('saveStep');
      },
    },
    organizations: {
      patchSettings: async (id: string, settings: object) => {
        await pass('organization');
        state.organizations[id] = settings;
      },
      updateAccountType: async (...change: unknown[]) => {
        state.accountTypes.push(change);
      },
    },
    users: {
      patchMe: async (changes: { isOnboardingCompleted: boolean }) => {
        Object.assign(state.user, changes);
        await pass('user');
      },
    },
  };
});
const getToken = async () => {
  await server.pass('auth');
  return world.token;
};
const refetchUser = async () => {
  await server.pass('refetch');
  world.user = { ...world.user, ...server.state.user };
};
const getBrands = async () => services.brands;
const go = (path: string) => {
  world.pages.push(path);
};

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => world.scope,
}));
vi.mock('@contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => ({
    currentUser: world.user,
    isLoading: false,
    refetchUser,
  }),
}));
vi.mock('@genfeedai/config/deployment', () => ({
  hasSingleStepOnboarding: () => world.isSingleStep,
  isDesktopClient: () => world.isDesktop,
  isSaaS: () => world.isNeverPaid !== undefined,
}));
vi.mock('./first-drafts/first-drafts-onboarding', () => ({
  default: () => <p>First drafts flow</p>,
}));
vi.mock('@services/auth/auth.service', () => ({
  AuthService: {
    getInstance: () => ({
      getBootstrap: async () => ({
        access: { isNeverPaid: world.isNeverPaid, isSuperAdmin: false },
      }),
    }),
  },
}));
vi.mock('@/hooks/feature-flags/use-feature-flag/use-feature-flag', () => ({
  useFeatureFlag: () => true,
}));
vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    getToken,
    orgId: world.scope.organizationId,
    userId: world.user.id,
  }),
}));
vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: (read: () => Promise<string | null>) => read(),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getBrands,
}));
vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => 'owner',
}));
vi.mock('@services/social/brands.service', () => ({
  BrandsService: { getInstance: () => services.brands },
}));
vi.mock('@services/organization/organizations.service', () => ({
  OrganizationsService: { getInstance: () => services.organizations },
}));
vi.mock('@services/organization/users.service', () => ({
  UsersService: { getInstance: () => services.users },
}));
vi.mock('@genfeedai/services/onboarding/user-onboarding.service', () => ({
  UserOnboardingService: { getInstance: () => services.onboarding },
}));
vi.mock(
  '@genfeedai/contexts/providers/protected-bootstrap/client-protected-bootstrap',
  () => ({ clearClientProtectedBootstrapCache: () => undefined }),
);
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/onboarding/brand',
  useRouter: () => ({ push: go, replace: go }),
  useSearchParams: () => world.search,
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  const cache = new Map<string, ReturnType<typeof translateFromCatalog>>();
  return {
    useTranslations: (namespace: string) => {
      const translate = cache.get(namespace) ?? translateFromCatalog(namespace);
      cache.set(namespace, translate);
      return translate;
    },
  };
});

const brand = (id: string, organizationId: string, isDeleted = false) =>
  ({
    id,
    isDeleted,
    organization: {
      accountType: 'EXPERT',
      id: organizationId,
      slug: organizationId,
    },
    organizationId,
  }) as unknown as Brand;

function selectBrand(id = 'brand-1', organizationId = 'org-1') {
  const selected = brand(id, organizationId);
  world.scope = {
    brandId: id,
    brands: [selected],
    isBrandScopeResolved: true,
    organizationId,
    refreshBrands: async () => undefined,
    selectedBrand: selected,
  };
}

function revision(overrides: Partial<IBrandOsRevision> = {}): IBrandOsRevision {
  const brandId = overrides.brandId ?? 'brand-1';
  return {
    approvedAt: null,
    approvedById: null,
    brandId,
    content: {
      assetCandidates: [],
      brandId,
      diagnostics: [],
      evidence: [],
      fields: {
        description: {
          applyActionDefault: 'accept',
          diagnostics: [],
          evidence: [],
          group: 'profile',
          key: 'description',
          label: 'Description',
          ownerPath: 'brand.description',
          proposedValue: 'Saved description',
        },
      },
      id: 'draft',
      organizationId: 'org-1',
      readiness: {
        diagnostics: [],
        missingFields: [],
        requiredFields: [],
        score: 1,
        status: 'complete',
      },
      sourceType: 'manual',
      status: 'ready',
    },
    createdAt: '2026-10-01T00:00:00Z',
    exportSchemaVersion: '1',
    id: 'revision-1',
    organizationId: 'org-1',
    status: 'DRAFT',
    updatedAt: '2026-10-01T00:00:00Z',
    version: 1,
    ...overrides,
  };
}

const wizard = () => (
  <OnboardingProvider>
    <BrandContent />
  </OnboardingProvider>
);
const renderWizard = () => render(wizard(), { wrapper: queryClientWrapper() });
async function openWizard() {
  const view = renderWizard();
  await screen.findByRole('button', { name: /^Description$/ });
  return view;
}
async function openDescription() {
  const trigger = await screen.findByRole('button', { name: /^Description$/ });
  if (trigger.getAttribute('data-state') !== 'open') fireEvent.click(trigger);
  return screen.findByLabelText('Description');
}
const describeBrand = async (value: string) =>
  fireEvent.change(await openDescription(), { target: { value } });
const website = () => screen.getByLabelText('Website URL');
const press = async (name: string) => {
  const button = await screen.findByRole('button', { name });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
};
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setImmediate(resolve));
  });
const isHeld = (operation: string) =>
  waitFor(() => expect(server.state.waiting).toEqual([operation]));
const storedDescription = () =>
  server.state.revisions[0].content.fields.description?.proposedValue;

const SCAN_FAILED =
  "We couldn't finish reading your website. Your saved guide is unchanged.";

/** Everything the wizard could have changed on the member's behalf. */
const stored = () => {
  const { accountTypes, exports, organizations, revisions, steps, user } =
    server.state;
  return structuredClone({
    accountTypes,
    exports,
    organizations,
    revisions,
    steps,
    user,
  });
};

/** Ways in which the selected brand is not one the member may open. */
const UNAUTHORIZED: Record<string, () => void> = {
  'a brand of another organization': () => {
    world.scope.organizationId = 'other-org';
  },
  'a brand they do not belong to': () => {
    world.scope.brands = [brand('other-brand', 'other-org')];
  },
  'a deleted brand': () => {
    world.scope.selectedBrand = brand('brand-1', 'org-1', true);
    world.scope.brands = [world.scope.selectedBrand];
  },
  'no brand': () => {
    world.scope.brandId = '';
    world.scope.organizationId = '';
  },
};

describe('the brand step of the onboarding wizard', () => {
  // The step loads its panel on demand; have it ready before the first test.
  beforeAll(async () => {
    await import('./brand-guide-panel');
  }, 60_000);

  beforeEach(() => {
    window.localStorage.clear();
    Object.assign(world, {
      isDesktop: false,
      isNeverPaid: undefined,
      isSingleStep: false,
      pages: [],
      search: new URLSearchParams(),
      token: 'token',
      user: {
        email: 'owner@gmail.com',
        id: 'user-1',
        onboardingStepsCompleted: [],
      },
    });
    selectBrand();
    server.reset();
    server.state.revisions = [revision()];
  });

  it('shows the first drafts flow when onboarding has a single step', async () => {
    world.isSingleStep = true;

    renderWizard();

    expect(await screen.findByText('First drafts flow')).toBeVisible();
    expect(screen.queryByLabelText('Website URL')).toBeNull();
  });

  it('shows that it is loading while the brand is not known', async () => {
    world.scope.isBrandScopeResolved = false;

    renderWizard();

    expect(
      await screen.findByRole('status', { name: 'Setting up your workspace' }),
    ).toBeVisible();
    await settle();
    expect(server.state.readBrands.size).toBe(0);
    expect(server.state.scans).toEqual([]);
  });

  describe('the website scan', () => {
    it.each([
      ['their work email', 'owner@acme.com', '', 'https://acme.com'],
      [
        'the domain they signed up with',
        'owner@gmail.com',
        'brandDomain=suggested.example&accountType=CREATOR',
        'https://suggested.example',
      ],
    ])(
      'scans the website known from %s once, and changes nothing else',
      async (_source, email, search, url) => {
        world.user.email = email;
        world.search = new URLSearchParams(search);
        localStorage.setItem('gf_onboarding_account_type', 'CREATOR');
        const before = stored();

        await openWizard();

        expect(
          await screen.findByText('Website details are ready to review.'),
        ).toBeVisible();
        await settle();
        expect(screen.queryByText(SCAN_FAILED)).toBeNull();
        expect(website()).toHaveValue(url);
        expect(server.state.scans).toEqual([{ brandId: 'brand-1', url }]);
        expect(stored()).toEqual(before);
      },
    );

    it('waits for a website when none is known', async () => {
      await openWizard();
      await settle();

      expect(website()).toHaveValue('');
      expect(server.state.scans).toEqual([]);
      expect(
        screen.getByText("Connect publishing accounts when you're ready."),
      ).toBeVisible();
      expect(screen.queryByText('Your first content')).toBeNull();
    });

    it('shows an earlier scan again without repeating it', async () => {
      server.state.scan = {
        brandId: 'brand-1',
        id: 'scan-1',
        revisionId: 'revision-1',
        startedAt: '2026-10-01T00:00:00Z',
        status: 'ready',
        url: 'https://retained.example',
      } as IBrandOnboardingScan;

      const first = await openWizard();
      first.unmount();
      await openWizard();

      await waitFor(() =>
        expect(website()).toHaveValue('https://retained.example'),
      );
      expect(server.state.scans).toEqual([]);
    });

    it('keeps unsaved corrections when a scan brings a new revision', async () => {
      const finishScan = server.hold('scan');
      server.hold('saveGuide');
      await openWizard();
      await describeBrand('Unsaved correction');
      fireEvent.change(website(), {
        target: { value: '  example.com:443/path  ' },
      });

      await press('Scan website');
      await isHeld('scan');
      expect(server.state.scans).toEqual([
        { brandId: 'brand-1', url: 'example.com:443/path' },
      ]);
      expect(website()).toBeDisabled();

      server.state.revisions = [
        revision({ id: 'revision-2', version: 2 }),
        revision(),
      ];
      await act(async () => finishScan());

      expect(
        await screen.findByText(
          'New revisions are available. Save or discard your edits before refreshing history.',
        ),
      ).toBeVisible();
      expect(await openDescription()).toHaveValue('Unsaved correction');
    });

    it('keeps the saved guide open when the scan state cannot be read', async () => {
      server.state.failures.readScan = new Error('PRIVATE_PROVIDER_ERROR');
      await openWizard();

      expect(await openDescription()).toBeEnabled();
      expect(screen.queryByText(/PRIVATE_PROVIDER_ERROR/)).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Scan website' }),
      ).toBeDisabled();
      await press('Review saved details');
      expect(
        screen.getByRole('heading', {
          name: 'Review and approve your brand guide',
        }),
      ).toHaveFocus();

      fireEvent.change(website(), { target: { value: 'example.com' } });
      await press('Try scanning again');
      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Try scanning again' }),
        ).toBeNull(),
      );
      expect(server.state.scans).toEqual([]);
    });
  });

  describe('the guide', () => {
    it('saves corrections and approves them as two separate steps', async () => {
      await openWizard();
      await press('Add details manually');
      expect(
        screen.getByRole('heading', {
          name: 'Review and approve your brand guide',
        }),
      ).toHaveFocus();

      await describeBrand('Owner correction');
      await press('Save draft');
      expect(
        await screen.findByText('Your brand guide has been saved.'),
      ).toBeVisible();
      expect(storedDescription()).toBe('Owner correction');
      expect(server.state.revisions[0].status).toBe('DRAFT');

      await press('Approve revision');
      expect(
        await screen.findByText('Your brand guide is approved.'),
      ).toBeVisible();
      expect(server.state.revisions[0].status).toBe('APPROVED');
      expect(world.pages).toEqual([]);
    });

    it('saves corrections by itself while Continue stays available', async () => {
      await openWizard();
      await describeBrand('Auto-saved correction');
      const next = screen.getByRole('button', { name: 'Continue' });
      expect(next).toBeEnabled();

      await waitFor(
        () => expect(storedDescription()).toBe('Auto-saved correction'),
        { timeout: 4_000 },
      );
      expect(
        await screen.findByText('Your brand guide has been saved.'),
      ).toBeVisible();
      expect(server.state.revisions[0].status).toBe('DRAFT');

      fireEvent.click(next);
      fireEvent.click(next);
      await waitFor(() =>
        expect(world.pages).toEqual(['/onboarding/positioning']),
      );
      await settle();
      expect(world.pages).toHaveLength(1);
      expect(server.state.stepSaves).toBe(1);
      expect(server.state.saves).toBe(1);
    }, 10_000);
  });

  describe('Continue', () => {
    it('records the step and moves on, approved or not', async () => {
      await openWizard();

      await press('Continue');

      await waitFor(() =>
        expect(world.pages).toEqual(['/onboarding/positioning']),
      );
      expect(server.state.steps).toEqual(['brand']);
      expect(server.state.revisions[0].status).toBe('DRAFT');
    });

    it('asks before it leaves unsaved corrections behind', async () => {
      let isLeaving = false;
      vi.stubGlobal('confirm', () => isLeaving);
      await openWizard();
      await describeBrand('Unsaved');

      await press('Continue');
      await settle();
      expect(server.state.steps).toBeNull();
      expect(world.pages).toEqual([]);

      isLeaving = true;
      await press('Continue');
      await waitFor(() => expect(world.pages).toHaveLength(1));
      expect(server.state.steps).toEqual(['brand']);
    });

    it.each([
      ['auth', null],
      ['saveStep', ['brand']],
      ['refetch', ['brand']],
    ])(
      'does not move on after the member opened another brand (%s)',
      async (operation, steps) => {
        const view = await openWizard();
        const release = server.hold(operation);
        await press('Continue');
        await isHeld(operation);

        selectBrand('brand-2', 'org-2');
        view.rerender(wizard());
        selectBrand();
        view.rerender(wizard());
        await act(async () => release());
        await settle();

        expect(world.pages).toEqual([]);
        expect(server.state.steps).toEqual(steps);
      },
    );

    it('does not move a member who already left the wizard', async () => {
      const view = await openWizard();
      const release = server.hold('saveStep');
      await press('Continue');
      await isHeld('saveStep');

      view.unmount();
      await act(async () => release());
      await settle();

      expect(server.state.steps).toEqual(['brand']);
      expect(world.pages).toEqual([]);
    });
  });

  describe('Skip', () => {
    it('completes onboarding for the selected brand, not the first one', async () => {
      selectBrand('brand-2', 'org-2');
      world.scope.brands.unshift(brand('brand-1', 'org-1'));
      server.state.revisions = [revision({ brandId: 'brand-2' })];
      await openWizard();
      expect([...server.state.readBrands]).toEqual(['brand-2']);

      await press('Skip');

      await waitFor(() => expect(world.pages).toEqual(['/']));
      expect(server.state.organizations).toEqual({
        'org-2': { isFirstLogin: false },
      });
      expect(server.state.user).toEqual({ isOnboardingCompleted: true });
    });

    it.each([
      [true, APP_ROUTES.ONBOARDING.PLANS],
      [false, '/'],
    ])(
      'leads a Cloud organization that never paid (%s) to %s',
      async (isNeverPaid, page) => {
        world.isNeverPaid = isNeverPaid;
        await openWizard();

        await press('Skip');

        await waitFor(() => expect(world.pages).toEqual([page]));
      },
    );

    it('leaves only once the app knows onboarding is complete', async () => {
      await openWizard();
      const release = server.hold('refetch');

      await press('Skip');
      await isHeld('refetch');
      expect(server.state.user).toEqual({ isOnboardingCompleted: true });
      expect(world.pages).toEqual([]);

      await act(async () => release());
      await waitFor(() => expect(world.pages).toEqual(['/']));
      expect(world.user.isOnboardingCompleted).toBe(true);
    });

    it.each(Object.keys(UNAUTHORIZED))(
      'works with %s, which is neither read nor changed',
      async (scope) => {
        UNAUTHORIZED[scope]();
        renderWizard();
        expect(
          await screen.findByRole('button', { name: 'Continue' }),
        ).toBeDisabled();

        await press('Skip');

        await waitFor(() => expect(world.pages).toEqual(['/']));
        expect(server.state.user).toEqual({ isOnboardingCompleted: true });
        expect(server.state.organizations).toEqual({});
        expect(server.state.steps).toBeNull();
        expect(server.state.readBrands.size).toBe(0);
        expect(server.state.scans).toEqual([]);
      },
    );

    it.each(['a token', 'a user'])(
      'changes nothing without %s',
      async (missing) => {
        if (missing === 'a token') world.token = null;
        else world.user.id = '';
        const before = stored();
        renderWizard();

        await press('Skip');

        expect(await screen.findByRole('alert')).toHaveTextContent(
          "We couldn't skip onboarding",
        );
        expect(stored()).toEqual(before);
        expect(world.pages).toEqual([]);
      },
    );

    it.each([
      ['auth', {}, {}],
      ['organization', { 'org-1': { isFirstLogin: false } }, {}],
      [
        'user',
        { 'org-1': { isFirstLogin: false } },
        { isOnboardingCompleted: true },
      ],
    ])(
      'stops after %s when the member opens another brand',
      async (operation, organizations, user) => {
        const view = await openWizard();
        const release = server.hold(operation);
        await press('Skip');
        await isHeld(operation);

        selectBrand('brand-2', 'org-2');
        view.rerender(wizard());
        await act(async () => release());
        await settle();

        expect(server.state.organizations).toEqual(organizations);
        expect(server.state.user).toEqual(user);
        expect(world.pages).toEqual([]);
      },
    );

    it('says it failed in plain words and keeps the guide open', async () => {
      server.state.failures.organization = new Error('PRIVATE_API_ERROR');
      await openWizard();

      await press('Skip');

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent("We couldn't skip onboarding");
      expect(alert).not.toHaveTextContent('PRIVATE_API_ERROR');
      expect(await openDescription()).toBeVisible();
      expect(server.state.user).toEqual({});
      expect(world.pages).toEqual([]);
    });

    it('sends a signed-out Desktop member to sign in', async () => {
      world.isDesktop = true;
      world.token = null;
      world.scope.brands = [];
      const before = stored();
      renderWizard();

      await press('Skip');

      await waitFor(() => expect(world.pages).toEqual([APP_ROUTES.LOGIN]));
      expect(stored()).toEqual(before);
    });
  });
});
