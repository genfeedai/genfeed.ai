import { ContentRunStatus } from '@genfeedai/contracts';
import {
  BrandRemixAdPlatform,
  BrandRemixOrganicPlatform,
  type BrandRemixRunView,
} from '@genfeedai/contracts/api-types/contracts';
import { Metadata } from '@genfeedai/models/content/metadata.model';
import { Video } from '@genfeedai/models/ingredients/video.model';
import { fireEvent, render, screen } from '@testing-library/react';
import { metaLineText } from '@ui/typography/meta-line.testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStoryboardAssets } from '@/features/studio/storyboard/hooks/use-storyboard-assets';
import StoryboardRunPanel from './StoryboardRunPanel';

vi.mock('@/features/studio/storyboard/hooks/use-storyboard-assets', () => ({
  useStoryboardAssets: vi.fn(() => ({})),
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ organizationId: 'org-1' }),
}));
vi.mock('@/hooks/data/ingredients/use-avatar-images/use-avatar-images', () => ({
  useAvatarImages: () => ({
    avatars: [
      { id: 'avatar-row-1', brandId: 'brand-1', metadataLabel: 'Presenter' },
    ],
  }),
}));
vi.mock('@/features/library/voices/hooks/use-voice-catalog', () => ({
  useVoiceCatalog: () => ({
    voices: [
      { id: 'voice-row-1', brandId: 'brand-1', metadataLabel: 'Narrator' },
    ],
  }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    activeHref: (path: string) => `/org-1/brand-1${path}`,
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const run = {
  brand: { contextMode: 'brand', id: 'brand-1', name: 'Northstar' },
  brandId: 'brand-1',
  contract: 'brand-remix-run',
  createdAt: '2026-08-20T10:00:00.000Z',
  draft: {
    identity: {},
    output: { aspectRatio: '9:16', count: 2, kind: 'video' },
    references: [
      { assetId: 'reference-1', role: 'product', source: 'brand_default' },
    ],
    target: { kind: 'organic', platform: BrandRemixOrganicPlatform.TIKTOK },
  },
  execution: {
    actualCount: 1,
    requestedCount: 2,
    variants: [
      {
        assetIds: ['video-1'],
        content: 'Lead with proof, then invite the audience to try Northstar.',
        id: 'variant-1',
        recipeRevision: 2,
        status: 'ready',
      },
      {
        assetIds: [],
        id: 'variant-2',
        recipeRevision: 2,
        status: 'processing',
      },
    ],
  },
  id: 'run-1',
  phase: 'partially_ready',
  readiness: { issues: [], state: 'ready' },
  recipeVersion: 1,
  revision: 2,
  status: ContentRunStatus.RUNNING,
  updatedAt: '2026-08-20T10:00:00.000Z',
  version: 1,
  sourceSnapshot: {
    // `selector` is required on the view contract and the panel reads
    // `sourceSnapshot.selector.kind` directly — omitting it only type-checked
    // because of the partial-fixture cast.
    pattern: { hook: 'Proof before promise' },
    selector: { kind: 'source_post', sourcePostId: 'source-post-1' },
    title: 'Proof-led TikTok hook',
  },
} as unknown as BrandRemixRunView;

describe('StoryboardRunPanel', () => {
  beforeEach(() => {
    vi.mocked(useStoryboardAssets).mockReturnValue({});
  });

  it.each([undefined, '', '   '])(
    'renders a contextual name for a real unnamed Video (%j)',
    (label) => {
      const asset = new Video({
        id: 'video-1',
        brandId: 'brand-1',
        ...(label === undefined ? {} : { metadata: new Metadata({ label }) }),
      });
      vi.mocked(useStoryboardAssets).mockReturnValue({
        'video:video-1': asset,
      });
      render(
        <StoryboardRunPanel
          error={null}
          isWorking={false}
          onReview={vi.fn()}
          onVary={vi.fn()}
          run={run}
        />,
      );
      expect(screen.getByText('Output 1 · Asset 1')).toBeVisible();
      expect(screen.queryByText('video-1')).toBeNull();
    },
  );

  it('shows durable recipe lineage and groups every variation under the run', () => {
    render(
      <StoryboardRunPanel
        error={null}
        isWorking={false}
        onReview={vi.fn()}
        onVary={vi.fn()}
        run={run}
      />,
    );

    expect(screen.getByText('Proof-led TikTok hook')).toBeVisible();
    expect(screen.getByText('Proof before promise')).toBeVisible();
    expect(screen.getByText('Recipe v1 · revision 2')).toBeVisible();
    expect(screen.getByText('Output 1')).toBeVisible();
    expect(screen.getByText('Output 2')).toBeVisible();
    expect(screen.getByText('1 of 2 outputs ready')).toBeVisible();
    expect(
      screen.getByText(
        'Lead with proof, then invite the audience to try Northstar.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(metaLineText('Product · Brand Default')),
    ).toBeVisible();
  });

  it('does not treat an empty identity object as a paired avatar and voice', () => {
    render(
      <StoryboardRunPanel
        error={null}
        isWorking={false}
        onReview={vi.fn()}
        onVary={vi.fn()}
        run={{
          ...run,
          draft: {
            ...run.draft,
            identity: {},
            output: {
              aspectRatio: '9:16',
              count: 2,
              kind: 'avatar',
            },
          },
        }}
      />,
    );

    expect(
      screen.queryByLabelText('Canonical identity'),
    ).not.toBeInTheDocument();
  });

  it('shows the canonical durable identity for an avatar remix', () => {
    render(
      <StoryboardRunPanel
        error={null}
        isWorking={false}
        onReview={vi.fn()}
        onVary={vi.fn()}
        run={{
          ...run,
          draft: {
            ...run.draft,
            identity: {
              avatarAssetId: 'avatar-row-1',
              speechVoiceId: 'voice-row-1',
            },
            output: {
              aspectRatio: '9:16',
              count: 2,
              kind: 'avatar',
            },
          },
        }}
      />,
    );

    expect(screen.getByText('Avatar · Presenter')).toBeVisible();
    expect(screen.getByText('Voice · Narrator')).toBeVisible();
  });

  it('varies the recipe and submits only ready variants for review', () => {
    const onReview = vi.fn();
    const onVary = vi.fn();
    render(
      <StoryboardRunPanel
        error={null}
        isWorking={false}
        onReview={onReview}
        onVary={onVary}
        run={run}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Vary recipe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 to Review' }));

    expect(onVary).toHaveBeenCalled();
    expect(onReview).toHaveBeenCalledWith(['variant-1']);
  });

  it('copies the grouped caption and assets of a ready variant', async () => {
    const { ClipboardService } = await import(
      '@genfeedai/services/core/clipboard.service'
    );
    const copyToClipboard = vi.fn();
    vi.spyOn(ClipboardService, 'getInstance').mockReturnValue({
      copyToClipboard,
    } as never);

    render(
      <StoryboardRunPanel
        error={null}
        isWorking={false}
        onReview={vi.fn()}
        onVary={vi.fn()}
        run={run}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy outputs' }));

    expect(copyToClipboard).toHaveBeenCalledTimes(1);
    expect(copyToClipboard).toHaveBeenCalledWith(
      expect.stringContaining('variant-1'),
    );
    expect(copyToClipboard).toHaveBeenCalledWith(
      expect.stringContaining(
        'Lead with proof, then invite the audience to try Northstar.',
      ),
    );
  });

  it('locks review submission once a batch exists and prepares a paused Meta draft after approval', () => {
    const onPreparePaidDraft = vi.fn();
    const paidRun = {
      ...run,
      draft: {
        ...run.draft,
        target: { kind: 'paid' as const, platform: BrandRemixAdPlatform.META },
      },
      phase: 'in_review' as const,
      sourceSnapshot: {
        ...run.sourceSnapshot,
        selector: {
          adAccountId: 'act-1',
          adId: 'ad-1',
          credentialId: 'credential-1',
          kind: 'connected_ad' as const,
          platform: BrandRemixAdPlatform.META,
        },
      },
      review: {
        approvedPostIds: [],
        turboRunId: 'batch-1',
        postIds: ['post-1'],
        workflowExecutionId: 'workflow-execution-1',
        workflowId: 'workflow-1',
      },
    };
    const { rerender } = render(
      <StoryboardRunPanel
        error={null}
        isWorking={false}
        onReview={vi.fn()}
        onPreparePaidDraft={onPreparePaidDraft}
        onVary={vi.fn()}
        run={paidRun}
      />,
    );

    expect(
      screen.queryByRole('button', { name: /Send .* to Review/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Meta handoff/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Review' })).toBeVisible();

    rerender(
      <StoryboardRunPanel
        error={null}
        isWorking={false}
        onReview={vi.fn()}
        onPreparePaidDraft={onPreparePaidDraft}
        onVary={vi.fn()}
        run={{
          ...paidRun,
          phase: 'approved',
          review: { ...paidRun.review, approvedPostIds: ['post-1'] },
        }}
      />,
    );

    const prepare = screen.getByRole('button', {
      name: 'Prepare paused Meta draft',
    });
    expect(prepare).toBeDisabled();

    fireEvent.click(
      screen.getByRole('combobox', { name: 'Special ad category' }),
    );
    fireEvent.click(screen.getByRole('option', { name: 'Housing' }));
    expect(onPreparePaidDraft).not.toHaveBeenCalled();

    fireEvent.click(prepare);
    expect(onPreparePaidDraft).toHaveBeenCalledExactlyOnceWith(['HOUSING']);
  });

  it('explains why an approved paid Meta run cannot hand off a non-Meta source', () => {
    render(
      <StoryboardRunPanel
        error={null}
        isWorking={false}
        onPreparePaidDraft={vi.fn()}
        onReview={vi.fn()}
        onVary={vi.fn()}
        run={{
          ...run,
          draft: {
            ...run.draft,
            target: { kind: 'paid', platform: BrandRemixAdPlatform.META },
          },
          phase: 'approved',
          review: {
            approvedPostIds: ['post-1'],
            turboRunId: 'batch-1',
            postIds: ['post-1'],
            workflowExecutionId: 'workflow-execution-1',
            workflowId: 'workflow-1',
          },
          sourceSnapshot: {
            ...run.sourceSnapshot,
            selector: {
              adAccountId: 'tiktok-account-1',
              adId: 'tiktok-ad-1',
              credentialId: 'credential-1',
              kind: 'connected_ad',
              platform: BrandRemixAdPlatform.TIKTOK,
            },
          },
        }}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Prepare paused Meta draft' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Paused Meta handoff requires a connected Meta ad source and an available Meta Ads connection.',
      ),
    ).toBeVisible();
  });

  it('links an approved organic run to its canonical Publishing drafts', () => {
    render(
      <StoryboardRunPanel
        error={null}
        isWorking={false}
        onReview={vi.fn()}
        onVary={vi.fn()}
        run={{
          ...run,
          phase: 'approved',
          review: {
            approvedPostIds: ['post-1'],
            turboRunId: 'batch-1',
            postIds: ['post-1'],
            workflowExecutionId: 'workflow-execution-1',
            workflowId: 'workflow-1',
          },
        }}
      />,
    );

    expect(
      screen.getByRole('link', { name: 'Open Publishing drafts' }),
    ).toHaveAttribute(
      'href',
      '/org-1/brand-1/publishing/posts?publicationState=not-posted',
    );
    expect(screen.getByRole('link', { name: 'Open Review' })).toBeVisible();
  });
});
