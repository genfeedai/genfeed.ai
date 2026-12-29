import '@testing-library/jest-dom/vitest';
import { paginatedResponse } from '@app-tests/paginated-response';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import { PageScope } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BotsPage from './automation/bots/bots-page';
import TrainingSourcesTab from './automation/trainings/[id]/sources/training-sources-tab';
import TrainingImagesTab from './automation/trainings/[id]/training-images-tab';
import BlacklistsList from './content/elements/blacklists/blacklists-list';
import CameraMovementsList from './content/elements/camera-movements/camera-movements-list';
import CamerasList from './content/elements/cameras/cameras-list';
import LensesList from './content/elements/lenses/lenses-list';
import LightingsList from './content/elements/lightings/lightings-list';
import MoodsList from './content/elements/moods/moods-list';
import ScenesList from './content/elements/scenes/scenes-list';
import SoundsList from './content/elements/sounds/sounds-list';
import StylesList from './content/elements/styles/styles-list';
import FoldersListModals from './content/folders/folders-list-modals';
import FontFamiliesList from './content/font-families/font-families-list';
import PresetsList from './content/presets/presets-list';
import TagsList from './content/tags/tags-list';
import TemplatesPage from './content/templates/templates-page';
import ReferralRewardsList from './customers/affiliate-rewards/referral-rewards-list';
import SubscriptionsList from './customers/subscriptions/subscriptions-list';
import UsersList from './customers/users/users-list';
import AnnouncementsPage from './platform/announcements/announcements-page';
import RolesList from './platform/roles/roles-list';

const server = vi.hoisted(() => ({ totalDocs: 1 }));

vi.mock('next-intl', async (importOriginal) => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    ...(await importOriginal<typeof import('next-intl')>()),
    useLocale: () => 'en',
    useTranslations: translateFromCatalog,
  };
});

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'training-1' }),
  usePathname: () => '/admin/list',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => {
  const { TEST_VIEWER } = await import('@app-tests/query-client.harness');
  return { useAuthIdentity: () => ({ ...TEST_VIEWER, isSignedIn: true }) };
});

// Every read of every list answers with the same server total.
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => {
  const service = new Proxy(
    {},
    {
      get: (_target, method) =>
        method === 'then'
          ? undefined
          : async () =>
              // The billing endpoint names its rows and total differently.
              Object.assign(
                paginatedResponse([], {
                  totalDocs: server.totalDocs,
                  totalPages: 1,
                }),
                { data: [], totalDocs: server.totalDocs },
              ),
    },
  );
  const getService = async () => service;
  return { useAuthedService: () => getService };
});

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: vi.fn() }) }),
);

vi.mock('@/components/lazy/modal/LazyModal', () => ({
  LazyElementCreateModal: () => null,
  LazyModalBlacklist: () => null,
  LazyModalFolder: () => null,
  LazyModalPreset: () => null,
  LazyModalSound: () => null,
  LazyModalStyle: () => null,
  LazyModalTag: () => null,
}));

vi.mock('@contexts/content/training-context/training-context', () => ({
  useTraining: () => ({
    training: { brand: 'brand-1', id: 'training-1', model: 'model-1' },
  }),
}));

const scope = PageScope.SUPERADMIN;

const LISTS: [one: string, many: string, list: () => ReactElement][] = [
  ['1 bot', '2 bots', () => <BotsPage />],
  ['1 source', '2 sources', () => <TrainingSourcesTab />],
  ['1 image', '2 images', () => <TrainingImagesTab />],
  ['1 blacklist', '2 blacklists', () => <BlacklistsList scope={scope} />],
  [
    '1 camera movement',
    '2 camera movements',
    () => <CameraMovementsList scope={scope} />,
  ],
  ['1 camera', '2 cameras', () => <CamerasList scope={scope} />],
  ['1 lens', '2 lenses', () => <LensesList scope={scope} />],
  ['1 lighting', '2 lightings', () => <LightingsList scope={scope} />],
  ['1 mood', '2 moods', () => <MoodsList scope={scope} />],
  ['1 scene', '2 scenes', () => <ScenesList scope={scope} />],
  ['1 sound', '2 sounds', () => <SoundsList scope={scope} />],
  ['1 style', '2 styles', () => <StylesList scope={scope} />],
  [
    '1 folder',
    '2 folders',
    () => (
      <FoldersListModals
        onConfirm={vi.fn()}
        scope={scope}
        totals={{ totalDocs: server.totalDocs, totalPages: 1 }}
      />
    ),
  ],
  [
    '1 font family',
    '2 font families',
    () => <FontFamiliesList scope={scope} />,
  ],
  ['1 preset', '2 presets', () => <PresetsList scope={scope} />],
  ['1 tag', '2 tags', () => <TagsList filter="all" scope={scope} />],
  ['1 template', '2 templates', () => <TemplatesPage />],
  ['1 reward', '2 rewards', () => <ReferralRewardsList />],
  ['1 organization', '2 organizations', () => <SubscriptionsList />],
  ['1 user', '2 users', () => <UsersList />],
  [
    '1 announcement',
    '2 announcements',
    () => <AnnouncementsPage defaultTab="history" />,
  ],
  ['1 role', '2 roles', () => <RolesList />],
];

describe('admin list totals', () => {
  beforeEach(() => {
    server.totalDocs = 1;
  });

  it.each(LISTS)('counts one record as "%s"', async (one, _many, list) => {
    render(list(), { wrapper: queryClientWrapper() });

    expect(await screen.findByText(one)).toBeVisible();
  });

  it.each(LISTS)(
    'counts two records, not "%s" but "%s"',
    async (_one, many, list) => {
      server.totalDocs = 2;
      render(list(), { wrapper: queryClientWrapper() });

      expect(await screen.findByText(many)).toBeVisible();
    },
  );
});
