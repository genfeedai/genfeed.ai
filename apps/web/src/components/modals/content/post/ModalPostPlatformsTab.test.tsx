import '@testing-library/jest-dom/vitest';

import type { MultiPostSchema } from '@genfeedai/client/schemas';
import {
  CredentialPlatform,
  IngredientCategory,
  PostCategory,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  ICredential,
  IIngredient,
  IPostPlatformConfig,
} from '@genfeedai/contracts/interfaces';
import type { ChannelVideoAlertsProps } from '@genfeedai/props/publisher/channel-video.props';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { UseFormReturn } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';
import ModalPostPlatformsTab, {
  buildComposerPreviewTargets,
} from '@/components/modals/content/post/ModalPostPlatformsTab';

vi.mock('@/components/channel-video/ChannelVideoAlerts', () => ({
  default: ({ channels, media }: ChannelVideoAlertsProps) =>
    media.map((item) =>
      channels.map(({ credentialId }) => (
        <p key={credentialId}>{`checks ${item.id} for ${credentialId}`}</p>
      )),
    ),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock(
  '@genfeedai/hooks/data/content/use-posting-sets/use-posting-sets',
  () => ({
    usePostingSets: () => ({
      createSet,
      expandError: null,
      expandSet: vi.fn(),
      isExpanding: false,
      isLoading: false,
      isSaving: false,
      saveError: null,
      sets: [{ id: 'saved', label: 'Launch team', targets: [] }],
    }),
  }),
);

vi.mock(
  '@genfeedai/hooks/data/content/use-posting-signatures/use-posting-signatures',
  () => ({
    usePostingSignatures: () => ({
      isLoading: false,
      signatures: [],
    }),
  }),
);

const createSet = vi.hoisted(() => vi.fn());
const postPrompt = vi.hoisted(() =>
  vi.fn(async (_prompt: { original: string }) => ({ id: 'generated' })),
);
vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ post: postPrompt }),
}));

const TEST_MIN_DATE = new Date('2025-01-01T00:00:00.000Z');

const createFormStub = (): UseFormReturn<MultiPostSchema> =>
  ({
    watch: vi.fn((field: string) => {
      if (field === 'globalLabel') {
        return 'Global Label';
      }

      if (field === 'globalDescription') {
        return 'Global Description';
      }

      return '';
    }),
  }) as unknown as UseFormReturn<MultiPostSchema>;

function platformConfig(
  overrides: Partial<IPostPlatformConfig> = {},
): IPostPlatformConfig {
  return {
    credentialId: 'cred-instagram',
    customScheduledDate: '',
    description: 'Instagram launch copy',
    enabled: true,
    handle: 'genfeed-instagram',
    label: 'Instagram launch',
    overrideSchedule: false,
    platform: CredentialPlatform.INSTAGRAM,
    targetExecutionState: TargetExecutionState.SCHEDULED,
    visibility: PostVisibility.PUBLIC,
    ...overrides,
  };
}

describe('ModalPostPlatformsTab', () => {
  it.each([
    ['title', 'Instagram launch'],
    ['caption', 'Instagram launch copy'],
  ])(
    'enhances the channel %s instead of replacing it with the shared text',
    async (field, expected) => {
      postPrompt.mockClear();
      render(
        <ModalPostPlatformsTab
          credentials={[]}
          isConnecting={false}
          onConnect={vi.fn()}
          form={createFormStub()}
          ingredients={[
            { category: IngredientCategory.IMAGE, id: 'img' } as IIngredient,
          ]}
          platformConfigs={[platformConfig()]}
          isLoading={false}
          togglePlatform={vi.fn()}
          updatePlatformConfig={vi.fn()}
          getMinDateTime={() => TEST_MIN_DATE}
          scheduleTimezone="UTC"
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: /^Edit / }));
      const button = screen.getByRole('button', {
        name: `Enhance ${field} with AI`,
      });
      expect(button).not.toHaveTextContent('Generate');
      fireEvent.click(button);
      await waitFor(() =>
        expect(postPrompt.mock.calls[0]?.[0].original).toBe(expected),
      );
    },
  );

  it('selects the saved account group after the inline save succeeds', async () => {
    createSet.mockResolvedValueOnce({ id: 'saved' });
    render(
      <ModalPostPlatformsTab
        credentials={[]}
        isConnecting={false}
        onConnect={vi.fn()}
        form={createFormStub()}
        ingredients={[
          { category: IngredientCategory.IMAGE, id: 'img' } as IIngredient,
        ]}
        platformConfigs={[platformConfig()]}
        isLoading={false}
        togglePlatform={vi.fn()}
        updatePlatformConfig={vi.fn()}
        getMinDateTime={() => TEST_MIN_DATE}
        scheduleTimezone="UTC"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save Set' }));
    fireEvent.change(screen.getByPlaceholderText('Set name'), {
      target: { value: 'Launch team' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save set' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Saved posting set')).toHaveTextContent(
        'Launch team',
      ),
    );
    expect(createSet).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Launch team',
        targets: [expect.objectContaining({ credentialId: 'cred-instagram' })],
      }),
    );
  });

  it('checks the video for the selected channels only', () => {
    render(
      <ModalPostPlatformsTab
        credentials={[]}
        isConnecting={false}
        onConnect={vi.fn()}
        form={createFormStub()}
        ingredients={[
          { category: IngredientCategory.VIDEO, id: 'video-1' } as IIngredient,
        ]}
        platformConfigs={[
          platformConfig(),
          platformConfig({
            credentialId: 'cred-twitter',
            enabled: false,
            platform: CredentialPlatform.TWITTER,
          }),
        ]}
        isLoading={false}
        togglePlatform={vi.fn()}
        updatePlatformConfig={vi.fn()}
        getMinDateTime={() => TEST_MIN_DATE}
        scheduleTimezone="UTC"
      />,
    );

    expect(
      screen.getByText('checks video-1 for cred-instagram'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('checks video-1 for cred-twitter'),
    ).not.toBeInTheDocument();
  });

  it('calls togglePlatform once when enabling a connected platform', () => {
    const togglePlatform = vi.fn();

    render(
      <ModalPostPlatformsTab
        credentials={[]}
        isConnecting={false}
        onConnect={vi.fn()}
        form={createFormStub()}
        ingredients={[]}
        platformConfigs={[
          platformConfig({
            credentialId: 'cred-twitter',
            enabled: false,
            platform: CredentialPlatform.TWITTER,
          }),
        ]}
        isLoading={false}
        togglePlatform={togglePlatform}
        updatePlatformConfig={vi.fn()}
        getMinDateTime={() => TEST_MIN_DATE}
        scheduleTimezone="UTC"
      />,
    );

    fireEvent.click(screen.getByRole('switch', { name: /^Publish to/ }));

    expect(togglePlatform).toHaveBeenCalledOnce();
    expect(togglePlatform).toHaveBeenCalledWith('cred-twitter');
    expect(screen.getByLabelText('Saved posting set')).toBeInTheDocument();
  });

  it('previews every selected channel and switches between their overrides', async () => {
    render(
      <ModalPostPlatformsTab
        credentials={[]}
        isConnecting={false}
        onConnect={vi.fn()}
        form={createFormStub()}
        ingredients={[]}
        platformConfigs={[
          platformConfig(),
          platformConfig({
            credentialId: 'cred-twitter',
            description: 'X-specific launch copy',
            handle: 'genfeed-x',
            label: '',
            platform: CredentialPlatform.TWITTER,
          }),
        ]}
        isLoading={false}
        togglePlatform={vi.fn()}
        updatePlatformConfig={vi.fn()}
        getMinDateTime={() => TEST_MIN_DATE}
        scheduleTimezone="UTC"
      />,
    );

    fireEvent.click(screen.getByText('Preview'));
    expect(
      await screen.findByRole('article', {
        name: 'Instagram platform preview',
      }),
    ).toBeVisible();
    const preview = screen.getByLabelText('Platform preview');
    expect(within(preview).getByText('Instagram launch copy')).toBeVisible();

    fireEvent.click(screen.getByRole('radio', { name: '@genfeed-x, X' }));

    expect(
      screen.getByRole('article', { name: 'X (Twitter) platform preview' }),
    ).toBeVisible();
    expect(within(preview).getByText('X-specific launch copy')).toBeVisible();
  });

  it('omits disabled, disconnected, and invalid channel selections', () => {
    const targets = buildComposerPreviewTargets(
      [
        platformConfig(),
        platformConfig({
          credentialId: 'cred-twitter',
          enabled: false,
          platform: CredentialPlatform.TWITTER,
        }),
        platformConfig({
          credentialId: '',
          platform: CredentialPlatform.LINKEDIN,
        }),
        platformConfig({
          credentialId: 'cred-youtube',
          isCredentialValid: false,
          platform: CredentialPlatform.YOUTUBE,
        }),
      ],
      [],
    );

    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({
      caption: 'Instagram launch copy',
      platform: CredentialPlatform.INSTAGRAM,
      title: 'Instagram launch',
    });
  });

  it('shares the exact selected media with every channel preview', () => {
    const ingredient = {
      category: IngredientCategory.GIF,
      id: 'media-1',
      ingredientUrl: 'https://cdn.example.com/launch.gif',
      metadataLabel: 'Launch animation',
      thumbnailUrl: 'https://cdn.example.com/launch.jpg',
    } as unknown as IIngredient;

    const targets = buildComposerPreviewTargets(
      [
        platformConfig(),
        platformConfig({
          credentialId: 'cred-twitter',
          platform: CredentialPlatform.TWITTER,
        }),
      ],
      [ingredient],
    );

    expect(targets).toHaveLength(2);
    for (const target of targets) {
      expect(target.media).toEqual([
        expect.objectContaining({
          alt: 'Launch animation',
          id: 'media-1',
          isAnimated: true,
          url: 'https://cdn.example.com/launch.gif',
        }),
      ]);
    }
    expect(targets[0]?.settings).toMatchObject({ placement: 'feed' });
    expect(targets[0]?.publishMode).toBe('scheduled');
  });

  it('maps existing channel choices into canonical preview settings', () => {
    const targets = buildComposerPreviewTargets(
      [
        platformConfig({
          category: PostCategory.VIDEO,
        }),
        platformConfig({
          credentialId: 'cred-youtube',
          platform: CredentialPlatform.YOUTUBE,
          visibility: PostVisibility.UNLISTED,
        }),
      ],
      [],
    );

    expect(targets[0]?.settings).toMatchObject({ placement: 'reel' });
    expect(targets[1]?.settings).toMatchObject({ privacyStatus: 'unlisted' });
    expect(targets[1]?.settings).not.toHaveProperty('madeForKids');
  });

  it('says so when the preview has no channel to show', async () => {
    render(
      <ModalPostPlatformsTab
        credentials={[]}
        isConnecting={false}
        onConnect={vi.fn()}
        form={createFormStub()}
        ingredients={[]}
        platformConfigs={[platformConfig({ enabled: false })]}
        isLoading={false}
        togglePlatform={vi.fn()}
        updatePlatformConfig={vi.fn()}
        getMinDateTime={() => TEST_MIN_DATE}
        scheduleTimezone="UTC"
      />,
    );

    expect(screen.queryByLabelText('Platform preview')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Preview'));
    expect(
      await screen.findByText('Turn on a channel to see how it will look.'),
    ).toBeVisible();
  });

  it('lists channels without a preview on the Channels panel', () => {
    render(
      <ModalPostPlatformsTab
        credentials={[]}
        isConnecting={false}
        onConnect={vi.fn()}
        form={createFormStub()}
        ingredients={[]}
        platformConfigs={[platformConfig()]}
        isLoading={false}
        togglePlatform={vi.fn()}
        updatePlatformConfig={vi.fn()}
        getMinDateTime={() => TEST_MIN_DATE}
        scheduleTimezone="UTC"
      />,
    );

    expect(screen.getByRole('list', { name: 'Channels' })).toBeVisible();
    expect(screen.queryByLabelText('Platform preview')).not.toBeInTheDocument();
  });
});

it('preserves exact account IDs and supplies each connected account identity to the composer previews', () => {
  const makeAccount = (id: string, name: string): ICredential => ({
    id,
    brandId: 'brand-1',
    organizationId: 'org-1',
    userId: 'user-1',
    platform: CredentialPlatform.TWITTER,
    externalName: name,
    externalHandle: name.toLowerCase(),
    externalAvatar: `https://example.com/${id}.jpg`,
    isConnected: true,
    isDeleted: false,
    createdAt: '',
    updatedAt: '',
  });
  const targets = buildComposerPreviewTargets(
    [
      platformConfig({
        credentialId: 'first',
        platform: CredentialPlatform.TWITTER,
      }),
      platformConfig({
        credentialId: 'second',
        platform: CredentialPlatform.TWITTER,
      }),
    ],
    [],
    '',
    '',
    {
      brandId: 'brand-1',
      organizationId: 'org-1',
      selectedBrand: {
        id: 'brand-1',
        organizationId: 'org-1',
        label: 'Genfeed',
        logoUrl: 'https://example.com/logo.jpg',
      },
      credentials: [
        makeAccount('second', 'Second'),
        makeAccount('first', 'First'),
      ],
    },
  );
  expect(
    targets.map((target) => ({ id: target.id, author: target.author })),
  ).toEqual([
    {
      id: 'first',
      author: {
        name: 'First',
        handle: 'first',
        avatarUrl: 'https://example.com/first.jpg',
      },
    },
    {
      id: 'second',
      author: {
        name: 'Second',
        handle: 'second',
        avatarUrl: 'https://example.com/second.jpg',
      },
    },
  ]);
});

it('keeps the target handle when its connected account cannot be resolved', () => {
  // Credentials are still loading, or the credential was disconnected. The
  // brand fallback must not replace the target's own stored handle.
  const targets = buildComposerPreviewTargets(
    [
      platformConfig({
        credentialId: 'cred-twitter',
        handle: 'genfeed-x',
        platform: CredentialPlatform.TWITTER,
      }),
    ],
    [],
    '',
    '',
    {
      brandId: 'brand-1',
      organizationId: 'org-1',
      selectedBrand: {
        id: 'brand-1',
        organizationId: 'org-1',
        label: 'Genfeed',
        logoUrl: 'https://example.com/logo.jpg',
      },
      credentials: [],
    },
  );

  expect(targets[0]?.author).toMatchObject({
    handle: 'genfeed-x',
    name: 'Genfeed',
  });
});

describe('ModalPostPlatformsTab long X posts', () => {
  it('warns on the X channel of an account with no long posts', () => {
    render(
      <ModalPostPlatformsTab
        credentials={[
          {
            id: 'cred-twitter',
            isConnected: true,
            platform: CredentialPlatform.TWITTER,
            warmupSignals: {
              twitterAuthorized: {
                evidence: [
                  {
                    key: 'profile-completeness-signal',
                    value: { subscriptionType: 'None' },
                  },
                ],
              },
            },
          } as unknown as ICredential,
        ]}
        isConnecting={false}
        onConnect={vi.fn()}
        form={createFormStub()}
        ingredients={[]}
        platformConfigs={[
          platformConfig({
            credentialId: 'cred-twitter',
            description: 'a'.repeat(281),
            platform: CredentialPlatform.TWITTER,
          }),
        ]}
        isLoading={false}
        togglePlatform={vi.fn()}
        updatePlatformConfig={vi.fn()}
        getMinDateTime={() => TEST_MIN_DATE}
        scheduleTimezone="UTC"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Edit / }));

    expect(
      screen.getByText(/does not have long posts|no long posts/i),
    ).toBeInTheDocument();
  });
});
