import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdsCreatePage from '@/features/ads/AdsCreatePage';

const state = vi.hoisted(() => ({
  brand: {} as Record<string, unknown>,
  gateway: {
    createMetaDraft: vi.fn(),
    getMetaDraftDefaults: vi.fn(),
    listAccounts: vi.fn(),
  },
  openGallery: vi.fn(),
  role: 'admin',
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'demo', orgSlug: 'acme' }),
  usePathname: () => '/acme/demo/ads/create',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => state.brand,
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ orgId: 'org-1', userId: 'user-1' }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => state.gateway,
}));
vi.mock(
  '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect',
  () => ({ usePlatformOAuthConnect: () => vi.fn() }),
);
vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsModalHref: () => (tab: string) => `/settings-modal/${tab}`,
}));
vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => state.role,
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useGalleryModal: () => ({ openGallery: state.openGallery }),
    useUploadModal: () => ({ openUpload: vi.fn() }),
  }),
);
vi.mock('@ui/layout/container/Container', () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const complete = {
  adIds: ['ad-1'],
  adsManagerUrl: 'https://business.facebook.com/adsmanager',
  campaignId: 'campaign-1',
  outcome: 'complete',
  requestId: 'request',
};

function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AdsCreatePage />
    </QueryClientProvider>,
  );
}

function type(label: RegExp, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function chooseCategory(name: string): Promise<void> {
  fireEvent.click(
    screen.getByRole('combobox', { name: /Special ad category/ }),
  );
  fireEvent.click(await screen.findByRole('option', { name }));
}

async function fillIn(): Promise<void> {
  await screen.findByRole('button', { name: 'Review ad' });
  fireEvent.click(screen.getByRole('button', { name: /Library image/i }));
  type(/^Name/, 'Winter launch');
  type(/^Headline\b/, 'Winter coats');
  type(/^Text/, 'Warm all winter.');
  type(/^Link/, 'https://example.com/coats');
  await chooseCategory('None');
}

async function createIt(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Review ad' }));
  fireEvent.click(
    await screen.findByRole('button', { name: 'Create paused ad' }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  state.role = 'admin';
  state.brand = {
    selectedBrand: {
      credentials: [
        {
          adsCapability: 'ok',
          adsEditCapability: 'ok',
          id: 'google-login',
          isConnected: true,
          isDeleted: false,
          platform: 'google_ads',
        },
        {
          adsCapability: 'ok',
          adsEditCapability: 'ok',
          id: 'login-1',
          isConnected: true,
          isDeleted: false,
          platform: 'facebook',
        },
      ],
    },
    isBrandScopeResolved: true,
    isReady: true,
  };
  state.gateway.listAccounts.mockResolvedValue([
    {
      currency: 'EUR',
      id: 'act_1',
      name: 'Demo shop',
      platform: 'meta',
      status: '1',
    },
  ]);
  state.gateway.getMetaDraftDefaults.mockResolvedValue({
    country: 'MT',
    currency: 'EUR',
    minDailyBudget: 5,
  });
  state.openGallery.mockImplementation(({ onSelect }) =>
    onSelect([
      {
        category: 'image',
        id: 'image-1',
        ingredientUrl: 'https://example.com/coat.jpg',
        metadataLabel: 'Coat',
      },
    ]),
  );
});

describe('AdsCreatePage', () => {
  it('sends nothing until the reviewed ad is confirmed, and shows it is paused', async () => {
    state.gateway.createMetaDraft.mockResolvedValue(complete);
    show();
    await fillIn();
    fireEvent.click(screen.getByRole('button', { name: 'Review ad' }));

    const review = within(await screen.findByRole('dialog'));
    for (const text of [
      'Demo shop',
      '1 ad',
      'Winter coats',
      '€5.00 a day in total, once you turn it on',
      'Malta',
      '18–65+',
    ])
      expect(review.getByText(text)).toBeInTheDocument();
    expect(review.getByText(/created paused/)).toBeInTheDocument();
    expect(state.gateway.createMetaDraft).not.toHaveBeenCalled();

    fireEvent.click(review.getByRole('button', { name: 'Create paused ad' }));
    expect(
      await screen.findByText('The ad is created and paused'),
    ).toBeInTheDocument();
    expect(state.gateway.createMetaDraft.mock.calls).toEqual([
      [
        {
          adAccountId: 'act_1',
          assetIds: ['image-1'],
          body: 'Warm all winter.',
          credentialId: 'login-1',
          delivery: {
            ageMax: 65,
            ageMin: 18,
            countries: ['MT'],
            dailyBudget: 5,
          },
          headline: 'Winter coats',
          linkUrl: 'https://example.com/coats',
          name: 'Winter launch',
          requestId: expect.any(String),
          specialAdCategories: ['NONE'],
        },
      ],
    ]);
  });

  it('lists every combination before it is created, and carries on until all exist', async () => {
    const partial = { ...complete, outcome: 'partial', step: 'time_limit' };
    state.gateway.createMetaDraft
      .mockResolvedValueOnce({ ...partial, adIds: ['1', '2'] })
      .mockResolvedValueOnce({ ...partial, adIds: ['1', '2', '3'] })
      .mockResolvedValueOnce({ ...complete, adIds: ['1', '2', '3', '4'] });
    show();
    await fillIn();
    fireEvent.click(screen.getByRole('button', { name: 'Add headline' }));
    type(/^Headline 2/, 'Ready for snow');
    fireEvent.click(screen.getByRole('button', { name: 'Add text' }));
    type(/^Text 2/, 'Free delivery.');
    expect(screen.getByText(/This makes 4 ads/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review ad' }));

    const review = within(await screen.findByRole('dialog'));
    const rows = review.getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/\(1\).*Winter coats.*Warm all winter\./),
      expect.stringMatching(/\(2\).*Winter coats.*Free delivery\./),
      expect.stringMatching(/\(3\).*Ready for snow.*Warm all winter\./),
      expect.stringMatching(/\(4\).*Ready for snow.*Free delivery\./),
    ]);
    expect(state.gateway.createMetaDraft).not.toHaveBeenCalled();

    fireEvent.click(
      review.getByRole('button', { name: 'Create 4 paused ads' }),
    );
    expect(
      await screen.findByText('4 ads are created and paused'),
    ).toBeInTheDocument();
    const sent = state.gateway.createMetaDraft.mock.calls.map(
      ([input]) => input,
    );
    expect(sent).toHaveLength(3);
    expect(sent[0]).toMatchObject({
      extraBodies: ['Free delivery.'],
      extraHeadlines: ['Ready for snow'],
    });
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2]).toEqual(sent[0]);
  });

  it('keeps what is confirmed when a further request gets no answer', async () => {
    state.gateway.createMetaDraft
      .mockResolvedValueOnce({
        ...complete,
        outcome: 'partial',
        step: 'time_limit',
      })
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ ...complete, adIds: ['1', '2'] });
    show();
    await fillIn();
    fireEvent.click(screen.getByRole('button', { name: 'Add headline' }));
    type(/^Headline 2/, 'Ready for snow');
    fireEvent.click(screen.getByRole('button', { name: 'Review ad' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Create 2 paused ads' }),
    );
    expect(
      await screen.findByText('1 of 2 ads created so far'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'View campaigns' }),
    ).toHaveAttribute('href', expect.stringContaining('campaign=campaign-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(state.gateway.createMetaDraft).toHaveBeenCalledTimes(3),
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled(),
    );
    expect(screen.getByText('1 of 2 ads created so far')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'View campaigns' }),
    ).toHaveAttribute('href', expect.stringContaining('campaign=campaign-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByText('2 ads are created and paused'),
    ).toBeInTheDocument();
    const [[first], , , [last]] = state.gateway.createMetaDraft.mock.calls;
    expect(last).toEqual(first);
  });

  it('warns before the page closes only while ads are being created', async () => {
    let answer: (result: typeof complete) => void = () => undefined;
    state.gateway.createMetaDraft.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    show();
    await fillIn();
    fireEvent.click(screen.getByRole('button', { name: 'Review ad' }));
    const confirm = await screen.findByRole('button', {
      name: 'Create paused ad',
    });
    expect(leave()).toBe(false);
    fireEvent.click(confirm);
    expect(leave()).toBe(true);
    answer(complete);
    await screen.findByRole('link', { name: 'View campaigns' });
    expect(leave()).toBe(false);
  });

  it('stops and says how many exist when a further request gets no further', async () => {
    state.gateway.createMetaDraft.mockResolvedValue({
      ...complete,
      outcome: 'partial',
      step: 'time_limit',
    });
    show();
    await fillIn();
    fireEvent.click(screen.getByRole('button', { name: 'Add headline' }));
    type(/^Headline 2/, 'Ready for snow');
    fireEvent.click(screen.getByRole('button', { name: 'Review ad' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Create 2 paused ads' }),
    );
    expect(
      await screen.findByText('1 of 2 ads created so far'),
    ).toBeInTheDocument();
    expect(state.gateway.createMetaDraft).toHaveBeenCalledTimes(2);
  });

  it('asks for the special ad category instead of assuming one', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Review ad' }));
    expect(
      await screen.findByText('Choose a category, or None'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('refuses a budget below what Meta accepts', async () => {
    show();
    await fillIn();
    type(/^Daily budget/, '2');
    fireEvent.click(screen.getByRole('button', { name: 'Review ad' }));
    expect(await screen.findByText('Enter €5.00 or more')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['only part of it was created', { ...complete, outcome: 'partial' }],
    ['no answer came back', new Error('timeout')],
  ])('retries under the same id when %s', async (_name, first) => {
    if (first instanceof Error)
      state.gateway.createMetaDraft.mockRejectedValueOnce(first);
    else state.gateway.createMetaDraft.mockResolvedValueOnce(first);
    state.gateway.createMetaDraft.mockResolvedValueOnce(complete);
    show();
    await fillIn();
    await createIt();

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByText('The ad is created and paused'),
    ).toBeInTheDocument();
    const [[sent], [resent]] = state.gateway.createMetaDraft.mock.calls;
    expect(resent).toEqual(sent);
  });

  it('offers no second attempt when Meta gave no clear answer', async () => {
    state.gateway.createMetaDraft.mockResolvedValue({
      ...complete,
      outcome: 'review_required',
    });
    show();
    await fillIn();
    await createIt();
    expect(
      await screen.findByText('Check this ad in Meta Ads Manager'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Create another ad' }),
    ).toBeNull();
  });

  it('keeps the form after a refusal and sends the correction as a new ad', async () => {
    state.gateway.createMetaDraft
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: { data: {}, status: 400 },
      })
      .mockResolvedValueOnce(complete);
    show();
    await fillIn();
    await createIt();
    expect(await screen.findByText(/nothing was created/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Winter launch');

    type(/^Name/, 'Winter launch 2');
    await createIt();
    await waitFor(() =>
      expect(state.gateway.createMetaDraft).toHaveBeenCalledTimes(2),
    );
    const [[first], [second]] = state.gateway.createMetaDraft.mock.calls;
    expect(second.name).toBe('Winter launch 2');
    expect(second.requestId).not.toBe(first.requestId);
  });

  it('shows no form to someone who may not create ads', async () => {
    state.role = 'analytics';
    show();
    expect(
      await screen.findByText('Only owners and admins can create ads'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review ad' })).toBeNull();
    expect(state.gateway.getMetaDraftDefaults).not.toHaveBeenCalled();
  });
});
