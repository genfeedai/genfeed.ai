import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PublishPostCard } from '@genfeedai/agent/components/PublishPostCard';
import type {
  AgentPublishTargetProposal,
  AgentUiAction,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import { PostVisibility } from '@genfeedai/contracts';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../apps/web/tests/next-intl.stub'
  );

  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock('@hooks/data/content/use-posting-sets/use-posting-sets', () => ({
  usePostingSets: () => ({
    createSet: vi.fn(),
    expandError: null,
    expandSet: vi.fn(),
    isExpanding: false,
    isLoading: false,
    isSaving: false,
    saveError: null,
    sets: [],
  }),
}));

vi.mock(
  '@hooks/data/content/use-posting-signatures/use-posting-signatures',
  () => ({
    usePostingSignatures: () => ({
      isLoading: false,
      signatures: [],
    }),
  }),
);

vi.mock('@genfeedai/agent/components/PostMediaThumbnail', () => ({
  PostMediaThumbnail: ({
    media,
  }: {
    media?: { ingredientId: string; kind: string };
  }) => (
    <span data-testid="thumbnail">
      {media ? `${media.kind}:${media.ingredientId}` : 'none'}
    </span>
  ),
}));

const toggleEditor = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Edit post' }));
};

function makeTarget(
  overrides: Partial<AgentPublishTargetProposal>,
): AgentPublishTargetProposal {
  return {
    blockers: [],
    credentialId: 'cred-1',
    id: 'publish-target-cred-1',
    isSelected: true,
    label: 'LinkedIn',
    media: [{ id: 'ingredient-1', kind: 'image' }],
    platform: 'linkedin',
    settingFields: [
      {
        defaultValue: 'PUBLIC',
        key: 'visibility',
        label: 'Visibility',
        options: [
          { label: 'Public', value: 'PUBLIC' },
          { label: 'Connections', value: 'CONNECTIONS' },
        ],
        type: 'select',
      },
    ],
    settings: { visibility: 'PUBLIC' },
    visibility: PostVisibility.PUBLIC,
    warnings: [],
    ...overrides,
  };
}

describe('PublishPostCard', () => {
  it('resolves field labels through the host agent catalog', () => {
    const source = readFileSync(join(__dirname, 'PublishPostCard.tsx'), 'utf8');
    expect(source).toContain("useTranslations('agent.publishPostCard')");
    expect(source).not.toContain('const COPY =');
  });

  it('renders defaults and submits confirm_publish_post through the shared UI action handler', async () => {
    const onUiAction = vi.fn().mockResolvedValue(undefined);
    const action: AgentUiAction = {
      contentId: 'ingredient-1',
      data: {
        availablePlatforms: ['linkedin', 'twitter'],
      },
      description: 'Review and confirm.',
      id: 'publish-card-1',
      platforms: ['linkedin'],
      textContent: 'Initial caption',
      title: 'Publish selected content',
      type: 'publish_post_card',
    };

    render(<PublishPostCard action={action} onUiAction={onUiAction} />);

    fireEvent.change(screen.getByPlaceholderText('Optional caption override'), {
      target: { value: 'Updated caption' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'X' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Publish now' }));
    });

    expect(onUiAction).toHaveBeenCalledWith('confirm_publish_post', {
      caption: 'Updated caption',
      contentId: 'ingredient-1',
      platforms: ['linkedin', 'twitter'],
      scheduledAt: undefined,
      sourceActionId: 'publish-card-1',
      visibility: PostVisibility.PUBLIC,
    });
  });

  it('disables confirmation when no platforms are selected', () => {
    const action: AgentUiAction = {
      contentId: 'ingredient-2',
      data: {
        availablePlatforms: ['linkedin'],
      },
      id: 'publish-card-2',
      platforms: ['linkedin'],
      title: 'Publish selected content',
      type: 'publish_post_card',
    };

    render(<PublishPostCard action={action} />);

    fireEvent.click(screen.getByRole('button', { name: 'LinkedIn' }));

    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
  });

  it('normalizes a browser-local schedule before submitting the confirmed action', async () => {
    const onUiAction = vi.fn().mockResolvedValue(undefined);
    const action: AgentUiAction = {
      contentId: 'ingredient-3',
      data: {
        availablePlatforms: ['instagram'],
      },
      id: 'publish-card-3',
      platforms: ['instagram'],
      title: 'Schedule selected content',
      type: 'publish_post_card',
    };
    const localSchedule = '2099-07-18T09:00';

    render(<PublishPostCard action={action} onUiAction={onUiAction} />);

    fireEvent.change(screen.getByLabelText('Schedule for later'), {
      target: { value: localSchedule },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    });

    expect(onUiAction).toHaveBeenCalledWith('confirm_publish_post', {
      caption: undefined,
      contentId: 'ingredient-3',
      platforms: ['instagram'],
      scheduledAt: new Date(localSchedule).toISOString(),
      sourceActionId: 'publish-card-3',
      visibility: PostVisibility.PUBLIC,
    });
  });

  it('renders a prefilled ISO schedule as a datetime-local value', () => {
    const scheduledAt = '2099-07-18T09:00:00.000Z';
    const scheduledDate = new Date(scheduledAt);
    const pad = (part: number): string => String(part).padStart(2, '0');
    const expectedLocalValue = `${scheduledDate.getFullYear()}-${pad(scheduledDate.getMonth() + 1)}-${pad(scheduledDate.getDate())}T${pad(scheduledDate.getHours())}:${pad(scheduledDate.getMinutes())}`;
    const action: AgentUiAction = {
      contentId: 'ingredient-4',
      data: {
        availablePlatforms: ['linkedin'],
      },
      id: 'publish-card-4',
      platforms: ['linkedin'],
      scheduledAt,
      title: 'Schedule selected content',
      type: 'publish_post_card',
    };

    render(<PublishPostCard action={action} />);

    expect(screen.getByLabelText('Schedule for later')).toHaveValue(
      expectedLocalValue,
    );
  });

  it('shows every target and its effective per-channel content and settings', () => {
    const action: AgentUiAction = {
      contentId: 'ingredient-1',
      id: 'publish-card-multi',
      platforms: ['linkedin', 'twitter'],
      targets: [
        makeTarget({
          caption: 'Shared caption',
          credentialId: 'cred-linkedin',
          id: 'publish-target-cred-linkedin',
          label: 'LinkedIn',
          platform: 'linkedin',
        }),
        makeTarget({
          caption: 'Shared caption',
          credentialId: 'cred-twitter',
          id: 'publish-target-cred-twitter',
          label: 'X (Twitter)',
          platform: 'twitter',
          settingFields: [
            {
              defaultValue: 'everyone',
              key: 'replyPolicy',
              label: 'Who can reply',
              options: [
                { label: 'Everyone', value: 'everyone' },
                { label: 'Mentioned accounts', value: 'mentioned' },
              ],
              type: 'select',
            },
          ],
          settings: { replyPolicy: 'everyone' },
        }),
      ],
      textContent: 'Shared caption',
      title: 'Publish selected content',
      type: 'publish_post_card',
    };

    render(<PublishPostCard action={action} />);
    toggleEditor();

    expect(screen.getByLabelText('LinkedIn caption')).toBeInTheDocument();
    expect(screen.getByLabelText('X (Twitter) caption')).toBeInTheDocument();
    expect(screen.getByLabelText('Who can reply')).toHaveTextContent(
      'Everyone',
    );
    expect(
      screen.getByRole('button', { name: 'LinkedIn' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'X' })).toBeInTheDocument();
  });

  it('preserves other targets and the shared caption when one channel is edited', async () => {
    const onUiAction = vi.fn().mockResolvedValue(undefined);
    const action: AgentUiAction = {
      contentId: 'ingredient-1',
      id: 'publish-card-edit',
      platforms: ['linkedin', 'twitter'],
      targets: [
        makeTarget({
          credentialId: 'cred-linkedin',
          id: 'publish-target-cred-linkedin',
          label: 'LinkedIn',
          platform: 'linkedin',
        }),
        makeTarget({
          credentialId: 'cred-twitter',
          id: 'publish-target-cred-twitter',
          label: 'X (Twitter)',
          platform: 'twitter',
          settingFields: [
            {
              defaultValue: 'everyone',
              key: 'replyPolicy',
              label: 'Who can reply',
              options: [
                { label: 'Everyone', value: 'everyone' },
                { label: 'Mentioned accounts', value: 'mentioned' },
              ],
              type: 'select',
            },
          ],
          settings: { replyPolicy: 'everyone' },
        }),
      ],
      textContent: 'Shared caption',
      title: 'Publish selected content',
      type: 'publish_post_card',
    };

    render(<PublishPostCard action={action} onUiAction={onUiAction} />);
    toggleEditor();

    fireEvent.change(screen.getByLabelText('X (Twitter) caption'), {
      target: { value: 'X-only caption' },
    });
    expect(screen.getByLabelText('LinkedIn caption')).toHaveValue('');
    expect(
      screen.getByPlaceholderText('Optional caption override'),
    ).toHaveValue('Shared caption');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Publish now' }));
    });

    expect(onUiAction).toHaveBeenCalledWith(
      'confirm_publish_post',
      expect.objectContaining({
        caption: 'Shared caption',
        targets: [
          expect.objectContaining({
            caption: 'Shared caption',
            credentialId: 'cred-linkedin',
            platform: 'linkedin',
          }),
          expect.objectContaining({
            caption: 'X-only caption',
            credentialId: 'cred-twitter',
            platform: 'twitter',
          }),
        ],
      }),
    );
  });

  it('blocks confirmation with a target-specific capability reason', () => {
    const action: AgentUiAction = {
      contentId: 'ingredient-1',
      id: 'publish-card-blocked',
      platforms: ['youtube'],
      targets: [
        makeTarget({
          credentialId: 'cred-youtube',
          id: 'publish-target-cred-youtube',
          label: 'YouTube',
          media: [{ id: 'ingredient-1', kind: 'image' }],
          platform: 'youtube',
          settingFields: [
            {
              defaultValue: 'private',
              key: 'privacyStatus',
              label: 'Privacy',
              options: [
                { label: 'Public', value: 'public' },
                { label: 'Private', value: 'private' },
              ],
              required: true,
              type: 'select',
            },
          ],
          settings: { madeForKids: false, privacyStatus: 'private' },
        }),
      ],
      textContent: 'Launch clip',
      title: 'Publish selected content',
      type: 'publish_post_card',
    };

    render(<PublishPostCard action={action} />);

    expect(
      screen.getByText('YouTube does not support image media.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
  });

  it('gives two accounts on the same platform distinct toggle names', () => {
    const action: AgentUiAction = {
      contentId: 'ingredient-1',
      id: 'publish-card-two-accounts',
      platforms: ['linkedin'],
      targets: [
        makeTarget({
          credentialId: 'cred-linkedin-a',
          handle: 'studio-a',
          id: 'publish-target-cred-linkedin-a',
        }),
        makeTarget({
          credentialId: 'cred-linkedin-b',
          handle: 'studio-b',
          id: 'publish-target-cred-linkedin-b',
        }),
      ],
      textContent: 'Shared caption',
      title: 'Publish selected content',
      type: 'publish_post_card',
    };

    render(<PublishPostCard action={action} />);
    toggleEditor();

    expect(
      screen.getByRole('button', { name: '@studio-a, LinkedIn' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '@studio-b, LinkedIn' }),
    ).toBeInTheDocument();
  });

  describe('a ready post', () => {
    const scheduledAt = new Date(Date.now() + 86_400_000);
    scheduledAt.setSeconds(0, 0);

    function makeReadyAction(
      overrides: Partial<AgentUiActionOf<'publish_post_card'>> = {},
    ): AgentUiActionOf<'publish_post_card'> {
      return {
        contentId: 'ingredient-1',
        id: 'publish-card-ready',
        platforms: ['linkedin', 'twitter'],
        scheduledAt: scheduledAt.toISOString(),
        targets: [
          makeTarget({ handle: 'studio', id: 'target-linkedin' }),
          makeTarget({
            caption: 'Short copy for X',
            credentialId: 'cred-x',
            handle: 'studio_x',
            id: 'target-x',
            label: 'X (Twitter)',
            platform: 'twitter',
            settingFields: [],
            settings: { replyPolicy: 'everyone' },
          }),
        ],
        textContent: 'Shared copy',
        timeSuggestion: {
          basis: 'default',
          platform: 'linkedin',
          scheduledAt: scheduledAt.toISOString(),
          timezone: 'UTC',
        },
        title: 'Your post is ready',
        type: 'publish_post_card',
        ...overrides,
      };
    }

    it('schedules the post as shown with one tap', async () => {
      const onUiAction = vi.fn().mockResolvedValue(undefined);
      render(
        <PublishPostCard action={makeReadyAction()} onUiAction={onUiAction} />,
      );

      expect(screen.getByTestId('thumbnail')).toHaveTextContent(
        'image:ingredient-1',
      );
      expect(screen.getByText('Shared copy')).toBeInTheDocument();
      expect(screen.getByText('Short copy for X')).toBeInTheDocument();
      expect(screen.getByText('@studio')).toBeInTheDocument();
      expect(screen.getByText('@studio_x')).toBeInTheDocument();
      expect(screen.queryByLabelText('LinkedIn caption')).toBeNull();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
      });

      expect(onUiAction).toHaveBeenCalledWith(
        'confirm_publish_post',
        expect.objectContaining({
          scheduledAt: scheduledAt.toISOString(),
          sourceActionId: 'publish-card-ready',
          targets: [
            expect.objectContaining({ caption: 'Shared copy' }),
            expect.objectContaining({ caption: 'Short copy for X' }),
          ],
        }),
      );
    });

    it.each([
      ['account_times', undefined, 'Your next free posting time for LinkedIn.'],
      [
        'learned',
        24,
        'Posts around this time did best for you on LinkedIn (24 posts measured).',
      ],
      [
        'default',
        undefined,
        "A common time for LinkedIn. You don't have enough results yet for a better one.",
      ],
    ] as const)('says what a %s time is based on', (basis, postCount, text) => {
      render(
        <PublishPostCard
          action={makeReadyAction({
            timeSuggestion: {
              basis,
              platform: 'linkedin',
              postCount,
              scheduledAt: scheduledAt.toISOString(),
              timezone: 'UTC',
            },
          })}
        />,
      );

      expect(screen.getByText(text)).toBeInTheDocument();
    });

    it('drops the reason once the person picks another time', () => {
      render(<PublishPostCard action={makeReadyAction()} />);
      toggleEditor();

      fireEvent.change(screen.getByLabelText('Schedule for later'), {
        target: { value: '2099-07-18T09:00' },
      });

      expect(screen.queryByText(/A common time for LinkedIn/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Schedule' })).toBeEnabled();
    });

    it('asks for a new time when the suggested one has passed', () => {
      const past = '2020-01-01T10:00:00.000Z';
      render(
        <PublishPostCard action={makeReadyAction({ scheduledAt: past })} />,
      );

      expect(
        screen.getByText('That time has passed. Pick a new one.'),
      ).toBeInTheDocument();
      expect(screen.getByLabelText('Schedule for later')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Schedule' })).toBeDisabled();
    });

    it('keeps the reason a channel is blocked in view with the editor closed', () => {
      render(
        <PublishPostCard
          action={makeReadyAction({
            targets: [
              makeTarget({
                id: 'target-youtube',
                label: 'YouTube',
                platform: 'youtube',
                settingFields: [],
                settings: { madeForKids: false, privacyStatus: 'private' },
              }),
            ],
          })}
        />,
      );
      toggleEditor();

      expect(screen.queryByText('Cannot confirm this channel')).toBeNull();
      expect(
        screen.getByText('YouTube does not support image media.'),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Schedule' })).toBeDisabled();
    });

    it('says so when the post did not go through, and can be tried again', async () => {
      const onUiAction = vi.fn().mockResolvedValue(false);
      render(
        <PublishPostCard action={makeReadyAction()} onUiAction={onUiAction} />,
      );

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
      });

      expect(screen.getByRole('alert')).toHaveTextContent(
        "This post didn't go through. Try again.",
      );
      expect(screen.getByRole('button', { name: 'Schedule' })).toBeEnabled();
    });
  });
});
