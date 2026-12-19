import '@agent-tests/media-preview-mocks';
import { IngredientPickerCard } from '@genfeedai/agent/components/IngredientPickerCard';
import { ReviewGateCard } from '@genfeedai/agent/components/ReviewGateCard';
import { SchedulePostCard } from '@genfeedai/agent/components/SchedulePostCard';
import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { PostVisibility } from '@genfeedai/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { metaLineText } from '@ui/typography/meta-line.testing';
import * as navigation from 'next/navigation';
import { describe, expect, it, vi } from 'vitest';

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

function MockPostingSetPicker() {
  return null;
}

vi.mock('@ui/publisher/PostingSetPicker', () => ({
  default: MockPostingSetPicker,
}));

function MockPostingSignaturePicker() {
  return null;
}

vi.mock('@ui/publisher/PostingSignaturePicker', () => ({
  default: MockPostingSignaturePicker,
}));

describe('ReviewGateCard', () => {
  function makeAction(
    overrides: Partial<AgentUiActionOf<'review_gate_card'>> = {},
  ): AgentUiActionOf<'review_gate_card'> {
    return {
      description: 'Approve or reject the drafts below.',
      id: 'review-1',
      items: [
        { id: 'item-1', platform: 'instagram', title: 'Post A', type: 'post' },
        { id: 'item-2', title: 'Post B' },
      ],
      title: 'Review drafts',
      type: 'review_gate_card',
      ...overrides,
    } as AgentUiActionOf<'review_gate_card'>;
  }

  it('renders items and disables actions until a selection is made', () => {
    render(<ReviewGateCard action={makeAction()} />);

    expect(screen.getByText('Review drafts')).toBeInTheDocument();
    expect(screen.getByText('Post A')).toBeInTheDocument();
    expect(
      screen.getByText(metaLineText('post · instagram')),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /approve \(0\)/i }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /reject \(0\)/i }),
    ).toBeDisabled();
  });

  function makeApi(
    resolveReviewInboxItem = vi.fn().mockResolvedValue({ status: 'approved' }),
  ): AgentApiService {
    return { resolveReviewInboxItem } as unknown as AgentApiService;
  }

  it('approves the selected items through the review inbox', async () => {
    const api = makeApi();
    render(<ReviewGateCard action={makeAction()} apiService={api} />);

    fireEvent.click(screen.getAllByRole('checkbox')[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: /approve \(1\)/i }));

    expect(
      await screen.findByText(/review submitted for 1 item/i),
    ).toBeInTheDocument();
    expect(api.resolveReviewInboxItem).toHaveBeenCalledTimes(1);
    expect(api.resolveReviewInboxItem).toHaveBeenCalledWith(
      'item-1',
      'approve',
      expect.any(AbortSignal),
    );
  });

  it('select-all then reject submits every item id', async () => {
    const api = makeApi();
    render(<ReviewGateCard action={makeAction()} apiService={api} />);

    fireEvent.click(screen.getByRole('button', { name: /select all/i }));
    fireEvent.click(screen.getByRole('button', { name: /reject \(2\)/i }));

    expect(
      await screen.findByText(/review submitted for 2 items/i),
    ).toBeInTheDocument();
    expect(
      vi
        .mocked(api.resolveReviewInboxItem)
        .mock.calls.map((call) => [call[0], call[1]]),
    ).toEqual([
      ['item-1', 'reject'],
      ['item-2', 'reject'],
    ]);
  });

  it('stays open for pending items and counts decisions across batches', async () => {
    const api = makeApi();
    render(<ReviewGateCard action={makeAction()} apiService={api} />);

    fireEvent.click(screen.getAllByRole('checkbox')[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: /approve \(1\)/i }));

    expect(
      await screen.findByText(/review submitted for 1 item/i),
    ).toBeInTheDocument();
    expect(screen.getByText('Post B')).toBeInTheDocument();
    expect(screen.queryByText('Post A')).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('checkbox')[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: /reject \(1\)/i }));

    expect(
      await screen.findByText(/review submitted for 2 items/i),
    ).toBeInTheDocument();
    expect(screen.queryByText('Post B')).not.toBeInTheDocument();
    expect(api.resolveReviewInboxItem).toHaveBeenCalledTimes(2);
  });

  it('keeps unresolved items selectable when one decision fails', async () => {
    const api = makeApi(
      vi
        .fn()
        .mockResolvedValueOnce({ status: 'approved' })
        .mockRejectedValueOnce(new Error('Review gate was already resolved')),
    );
    render(<ReviewGateCard action={makeAction()} apiService={api} />);

    fireEvent.click(screen.getByRole('button', { name: /select all/i }));
    fireEvent.click(screen.getByRole('button', { name: /approve \(2\)/i }));

    expect(
      await screen.findByText(/1 item was resolved before the error/i),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText('Post A')).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Post B')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /approve \(1\)/i }),
    ).toBeEnabled();
    expect(screen.queryByText(/review submitted/i)).not.toBeInTheDocument();
  });

  it('stays read-only without a live API', () => {
    render(<ReviewGateCard action={makeAction()} />);

    expect(
      screen.getByText(/decisions are unavailable here/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /select all/i })).toBeDisabled();
  });

  it('toggling a selected item removes it again', () => {
    render(<ReviewGateCard action={makeAction()} apiService={makeApi()} />);

    const checkbox = screen.getAllByRole('checkbox')[0] as HTMLElement;
    fireEvent.click(checkbox);
    fireEvent.click(checkbox);

    expect(
      screen.getByRole('button', { name: /approve \(0\)/i }),
    ).toBeDisabled();
  });

  it('shows an empty state without items', () => {
    render(<ReviewGateCard action={makeAction({ items: [] })} />);

    expect(screen.getByText('No items to review')).toBeInTheDocument();
  });
});

describe('SchedulePostCard', () => {
  function makeAction(
    overrides: Partial<AgentUiActionOf<'schedule_post_card'>> = {},
  ): AgentUiActionOf<'schedule_post_card'> {
    return {
      creditEstimate: 12,
      description: 'Pick a time',
      id: 'schedule-1',
      platforms: ['instagram'],
      scheduledAt: '2026-04-01T10:00',
      title: 'Schedule launch post',
      type: 'schedule_post_card',
      ...overrides,
    } as AgentUiActionOf<'schedule_post_card'>;
  }

  it('renders suggested values and schedules with them', () => {
    const onSchedule = vi.fn();
    render(<SchedulePostCard action={makeAction()} onSchedule={onSchedule} />);

    expect(screen.getByText('Schedule launch post')).toBeInTheDocument();
    expect(screen.getByText(/estimated cost: 12 credits/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Schedule timezone')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /schedule/i }));

    expect(onSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        platforms: ['instagram'],
        timezone: expect.any(String),
      }),
    );
    expect(onSchedule.mock.calls[0]?.[0].scheduledAt).toEqual(
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    );
    expect(screen.getByText('Schedule launch post')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /schedule/i }),
    ).not.toBeInTheDocument();
  });

  it('opens the details of a scheduled post over the conversation', () => {
    const push = vi.fn();
    vi.spyOn(navigation, 'useRouter').mockReturnValue({
      push,
    } as unknown as ReturnType<typeof navigation.useRouter>);
    render(
      <SchedulePostCard
        action={makeAction({
          ctas: [{ href: '/publishing/posts', label: 'Open posts' }],
          id: 'scheduled-post-post-1',
          platforms: undefined,
          title: 'Post scheduled',
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Details' }));

    expect(push).toHaveBeenCalledWith('/?result=post%3Apost-1', {
      scroll: false,
    });
  });

  it('warns and links onward when the post was not scheduled', () => {
    render(
      <SchedulePostCard
        action={makeAction({
          ctas: [{ href: '/publishing/posts/post-1', label: 'Open post' }],
          id: 'schedule-post-failed-post-1',
          platforms: undefined,
          scheduledAt: undefined,
          title: 'Scheduling needs attention',
        })}
      />,
    );

    expect(screen.getByRole('link', { name: 'Open post' })).toHaveAttribute(
      'href',
      '/test-org/test-brand/publishing/posts/post-1',
    );
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();
  });

  it('toggles platforms before scheduling', () => {
    const onSchedule = vi.fn();
    render(
      <SchedulePostCard
        action={makeAction({ platforms: ['instagram', 'twitter'] })}
        onSchedule={onSchedule}
      />,
    );

    fireEvent.click(screen.getByLabelText(/instagram/i));
    fireEvent.click(screen.getByRole('button', { name: /schedule/i }));

    expect(onSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        platforms: ['twitter'],
      }),
    );
  });

  it('disables scheduling without a date or platforms', () => {
    render(
      <SchedulePostCard
        action={makeAction({
          platforms: ['linkedin'],
          scheduledAt: undefined,
        })}
      />,
    );

    expect(screen.getByRole('button', { name: /schedule/i })).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/date & time/i), {
      target: { value: '2026-04-02T09:00' },
    });
    expect(screen.getByRole('button', { name: /schedule/i })).toBeEnabled();
  });

  it('gives two accounts on the same platform distinct toggle names', () => {
    const target = {
      blockers: [],
      isSelected: true,
      label: 'LinkedIn',
      media: [{ id: 'ingredient-1', kind: 'image' }],
      platform: 'linkedin',
      settings: {},
      visibility: PostVisibility.PUBLIC,
      warnings: [],
    };
    render(
      <SchedulePostCard
        action={makeAction({
          contentId: 'ingredient-1',
          platforms: ['linkedin'],
          targets: [
            {
              ...target,
              credentialId: 'cred-linkedin-a',
              handle: 'studio-a',
              id: 'schedule-target-cred-linkedin-a',
            },
            {
              ...target,
              credentialId: 'cred-linkedin-b',
              handle: 'studio-b',
              id: 'schedule-target-cred-linkedin-b',
            },
          ],
        } as Partial<AgentUiActionOf<'schedule_post_card'>>)}
      />,
    );

    expect(
      screen.getByRole('button', { name: '@studio-a, LinkedIn' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '@studio-b, LinkedIn' }),
    ).toBeInTheDocument();
  });
});

describe('SchedulePostCard disconnected target', () => {
  it('shows the disconnected status next to the account it belongs to', () => {
    const target = {
      blockers: [],
      isSelected: true,
      label: 'LinkedIn',
      media: [{ id: 'ingredient-1', kind: 'image' }],
      platform: 'linkedin',
      settings: {},
      visibility: PostVisibility.PUBLIC,
      warnings: [],
    };
    render(
      <SchedulePostCard
        action={
          {
            contentId: 'ingredient-1',
            id: 'schedule-disconnected',
            platforms: ['linkedin'],
            scheduledAt: '2026-04-01T10:00',
            targets: [
              {
                ...target,
                credentialId: 'cred-linkedin-a',
                handle: 'studio-a',
                id: 'schedule-target-cred-linkedin-a',
                referenceState: 'expired',
              },
              {
                ...target,
                credentialId: 'cred-linkedin-b',
                handle: 'studio-b',
                id: 'schedule-target-cred-linkedin-b',
              },
            ],
            title: 'Schedule launch post',
            type: 'schedule_post_card',
          } as AgentUiActionOf<'schedule_post_card'>
        }
      />,
    );

    expect(
      screen.getByRole('button', { name: '@studio-a, LinkedIn, Disconnected' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Disconnected')).toHaveLength(2);
    expect(screen.getByText('@studio-b')).toBeInTheDocument();
  });
});

describe('IngredientPickerCard', () => {
  function makeAction(
    overrides: Partial<AgentUiActionOf<'ingredient_picker_card'>> = {},
  ): AgentUiActionOf<'ingredient_picker_card'> {
    return {
      description: 'Pick a base image',
      id: 'picker-1',
      ingredients: [
        {
          id: 'ing-1',
          thumbnailUrl: 'https://cdn.test/a-thumb.png',
          title: 'Sunset',
          type: 'image',
          url: 'https://cdn.test/a.png',
        },
        {
          id: 'ing-2',
          title: 'Waves',
          type: 'video',
          url: 'https://cdn.test/b.mp4',
        },
      ],
      title: 'Choose an ingredient',
      type: 'ingredient_picker_card',
      ...overrides,
    } as AgentUiActionOf<'ingredient_picker_card'>;
  }

  it('renders the grid with image and video thumbnails', () => {
    render(<IngredientPickerCard action={makeAction()} />);

    expect(screen.getByText('Choose an ingredient')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sunset' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Waves' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /use this ingredient/i }),
    ).not.toBeInTheDocument();
  });

  it('selects, confirms, and can change the selection', () => {
    const onSelect = vi.fn();
    render(<IngredientPickerCard action={makeAction()} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: 'Sunset' }));
    fireEvent.click(
      screen.getByRole('button', { name: /use this ingredient/i }),
    );

    expect(onSelect).toHaveBeenCalledWith({ id: 'ing-1', title: 'Sunset' });
    expect(screen.getByText('Sunset')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /change/i }));
    expect(screen.getByRole('button', { name: 'Sunset' })).toBeInTheDocument();
  });

  it('renders an empty state without ingredients', () => {
    render(<IngredientPickerCard action={makeAction({ ingredients: [] })} />);

    expect(screen.getByText('No ingredients available')).toBeInTheDocument();
  });
});
