import '@agent-tests/media-preview-mocks';
import {
  ContentPreviewCard,
  OAuthConnectCard,
} from '@genfeedai/agent/components/AgentChatMessageCards';
import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import type { KnowledgeReceipt } from '@genfeedai/contracts/interfaces';
import { testId } from '@genfeedai/helpers/testing/test-id.helper';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as navigation from 'next/navigation';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    organizationId: 'org-1',
    credentials: [],
    selectedBrand: { id: 'brand-1', organizationId: 'org-1', label: 'Genfeed' },
  }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: 'brand',
    href: (path: string) => `/acme/brand${path}`,
  }),
}));

const IMAGE_ID = testId('image');

const action = {
  id: 'connect-twitter',
  platform: 'twitter',
  type: 'oauth_connect_card',
} as AgentUiActionOf<'oauth_connect_card'>;

describe('OAuthConnectCard', () => {
  it('keeps the dedicated conversation action retryable after OAuth rejects', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockRejectedValue(new Error('OAuth unavailable'));
    render(<OAuthConnectCard action={action} onConnect={onConnect} />);

    const connectButton = screen.getByRole('button', {
      name: 'Connect X (Twitter)',
    });
    await user.click(connectButton);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not start the connection. Please try again.',
    );
    expect(connectButton).toBeEnabled();
  });
});

describe('ContentPreviewCard', () => {
  it.each([1, 3])('renders all %i independent social drafts', (count) => {
    const drafts = [
      'First independent draft',
      'Second independent draft',
      'Third independent draft',
    ].slice(0, count);
    render(
      <ContentPreviewCard
        action={{
          contentFormat: 'social_post',
          id: 'social-variants',
          platform: 'twitter',
          textContent: drafts[0],
          title: 'X posts',
          tweets: drafts,
          type: 'content_preview_card',
        }}
      />,
    );
    for (const draft of drafts) {
      expect(screen.getByText(draft)).toBeInTheDocument();
    }
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['ready', 'Written with your approved brand kit.'],
    [
      'needs_review',
      'Written in a provisional style until you approve your own brand kit.',
    ],
  ] as const)(
    'shows the brand receipt state %s with a link to the receipt',
    (state, message) => {
      render(
        <ContentPreviewCard
          action={{
            brandedReceipt: { id: 'receipt-1', state },
            id: 'content-gen-receipt-1',
            textContent: 'A branded draft',
            title: 'Branded draft',
            type: 'content_preview_card',
          }}
        />,
      );

      expect(screen.getByText(message, { exact: false })).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: 'View receipt' }),
      ).toHaveAttribute(
        'href',
        expect.stringContaining(
          'settings=brand%2Fagent%2Freceipts&receiptId=receipt-1',
        ),
      );
    },
  );

  it('shows no receipt line for a preview without a brand receipt', () => {
    render(
      <ContentPreviewCard
        action={{
          id: 'plain',
          textContent: 'A plain draft',
          title: 'Plain draft',
          type: 'content_preview_card',
        }}
      />,
    );

    expect(screen.queryByRole('link', { name: 'View receipt' })).toBeNull();
  });

  it('requests approval only when the user clicks the delivered draft action', () => {
    const onUiAction = vi.fn();
    render(
      <ContentPreviewCard
        onUiAction={onUiAction}
        action={{
          id: 'first-post',
          type: 'content_preview_card',
          title: 'Draft preview',
          tweets: ['A brand draft'],
          images: ['https://cdn.test/first-post.png'],
          ctas: [
            {
              label: 'Looks good',
              action: 'send_prompt',
              payload: {
                prompt: 'I approve this draft. Show the optional X connection.',
              },
            },
          ],
        }}
      />,
    );
    expect(onUiAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Looks good' }));
    expect(onUiAction).toHaveBeenCalledWith('send_prompt', {
      prompt: 'I approve this draft. Show the optional X connection.',
    });
  });

  it('lists the exact Knowledge versions that grounded a draft', () => {
    render(
      <ContentPreviewCard
        action={{
          id: 'grounded-post',
          knowledgeReceipts: [
            {
              excerpt: 'We ship every Thursday.',
              kind: 'TEXT',
              purpose: 'INSPIRATION',
              relevance: 0.4,
              sourceId: 'source-1',
              title: 'Brand facts',
              version: 2,
              versionId: 'version-2',
            },
            {
              excerpt: 'Build loud, ship louder.',
              kind: 'TEXT',
              purpose: 'INSPIRATION',
              relevance: 0.7,
              sourceId: 'source-1',
              title: 'Brand facts',
              version: 2,
              versionId: 'version-2',
            },
            {
              excerpt: 'Pricing starts at $29.',
              kind: 'URL',
              purpose: 'BRAND_TRUTH',
              relevance: 0.6,
              sourceId: 'source-2',
              title: 'Pricing page',
              url: 'https://example.com/pricing',
              version: 1,
              versionId: 'version-1',
            },
          ] as KnowledgeReceipt[],
          textContent: 'Thursday is ship day.',
          type: 'content_preview_card',
          title: 'Draft preview',
        }}
      />,
    );

    const receipts = screen.getByRole('region', { name: 'Knowledge sources' });
    expect(receipts).toHaveTextContent('Brand facts');
    expect(receipts).toHaveTextContent('Version 2');
    expect(receipts).toHaveTextContent('Build loud, ship louder.');
    expect(receipts).not.toHaveTextContent('We ship every Thursday.');
    expect(screen.getByRole('link', { name: 'Pricing page' })).toHaveAttribute(
      'href',
      'https://example.com/pricing',
    );
    expect(receipts).toHaveTextContent('Brand Truth');
  });

  it('does not enable draft actions in an inert preview', () => {
    render(
      <ContentPreviewCard
        action={{
          id: 'first-post',
          type: 'content_preview_card',
          title: 'Draft preview',
          tweets: ['A brand draft'],
          ctas: [{ label: 'Looks good', action: 'send_prompt' }],
        }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Looks good' })).toBeDisabled();
  });

  it.each([
    {
      kind: 'image',
      progress: 'Image generation in progress',
      initial: { status: 'PROCESSING', url: 'https://cdn.test/temp.png' },
      finalUrl: 'https://cdn.test/final.png',
    },
    {
      kind: 'video',
      progress: 'Video generation in progress',
      initial: { status: 'GENERATED' },
      finalUrl: 'https://cdn.test/final.mp4',
    },
  ] as const)(
    'keeps $kind progress until both generation and preview are ready',
    async ({ kind, progress, initial, finalUrl }) => {
      vi.useFakeTimers();
      const getGeneratedAsset = vi
        .fn()
        .mockResolvedValueOnce({ id: 'asset', ...initial })
        .mockResolvedValue({ id: 'asset', status: 'GENERATED', url: finalUrl });
      render(
        <ContentPreviewCard
          action={{
            assetId: 'asset',
            assetKind: kind,
            id: 'output-card',
            status: 'processing',
            title: 'Launch',
            type: 'content_preview_card',
          }}
          apiService={{ getGeneratedAsset }}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByLabelText(progress)).toBeVisible();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(screen.queryByLabelText(progress)).toBeNull();
      expect(screen.getByTestId(`masonry-${kind}`)).toHaveAttribute(
        'data-url',
        finalUrl,
      );
    },
  );

  it('reconciles an accepted image asset into the persisted conversation card', async () => {
    vi.useFakeTimers();
    const getGeneratedAsset = vi
      .fn()
      .mockResolvedValueOnce({ id: 'image-queued', status: 'PROCESSING' })
      .mockResolvedValue({
        id: 'image-queued',
        status: 'generated',
        url: 'https://cdn.test/image-queued.png',
      });

    render(
      <ContentPreviewCard
        action={{
          assetId: 'image-queued',
          assetKind: 'image',
          id: 'image-output',
          status: 'processing',
          title: 'Image generating',
          type: 'content_preview_card',
        }}
        apiService={{ getGeneratedAsset }}
      />,
    );

    expect(screen.getByLabelText('Image generation in progress')).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(
      screen.getByRole('button', {
        name: 'Image generated 1',
      }),
    ).toBeInTheDocument();
    expect(getGeneratedAsset).toHaveBeenCalledWith(
      'image-queued',
      expect.any(AbortSignal),
    );
  });

  it.each([
    {
      kind: 'image',
      saved: {
        description: 'Image is generating from: "A red bike"',
        title: 'Image generating',
      },
      asset: { status: 'GENERATED', url: 'https://cdn.test/final.png' },
      generating: 'Image is generating from: "A red bike"',
      settled: 'Image generated from: "A red bike"',
      button: 'Image generated 1',
    },
    {
      kind: 'video',
      saved: {
        description: 'Video is generating from: "A red bike"',
        title: 'Video generating',
      },
      asset: { status: 'GENERATED', url: 'https://cdn.test/final.mp4' },
      generating: 'Video is generating from: "A red bike"',
      settled: 'Video generated from: "A red bike"',
      button: 'Video generated 1',
    },
    {
      kind: 'image',
      saved: {
        description: 'Image is generating from: "A red bike"',
        title: 'Image generating',
      },
      asset: { status: 'FAILED' },
      generating: 'Image is generating from: "A red bike"',
      settled: 'Image failed to generate from: "A red bike"',
      button: undefined,
    },
    {
      kind: 'video',
      saved: {
        description: 'Video is generating from: "A red bike"',
        title: 'Video generating',
      },
      asset: { status: 'FAILED' },
      generating: 'Video is generating from: "A red bike"',
      settled: 'Video failed to generate from: "A red bike"',
      button: undefined,
    },
  ] as const)(
    'rewords a saved $kind card once the asset is $asset.status',
    async ({ asset, button, generating, kind, saved, settled }) => {
      render(
        <ContentPreviewCard
          action={{
            ...saved,
            assetId: 'asset',
            assetKind: kind,
            id: 'output-card',
            status: 'processing',
            type: 'content_preview_card',
          }}
          apiService={{
            getGeneratedAsset: vi
              .fn()
              .mockResolvedValue({ id: 'asset', ...asset }),
          }}
        />,
      );

      expect(screen.getByText(generating)).toBeVisible();
      expect(await screen.findByText(settled)).toBeVisible();
      expect(screen.queryByText(generating)).toBeNull();
      if (button) {
        expect(screen.getByRole('button', { name: button })).toBeVisible();
      }
    },
  );

  it('scopes canonical Publishing CTAs to the active org and brand', () => {
    render(
      <ContentPreviewCard
        action={{
          ctas: [
            { href: '/publishing/posts', label: 'Open Posts' },
            {
              href: '/publishing/posts?publicationState=posted',
              label: 'Open Published',
            },
          ],
          id: 'publishing-ctas',
          title: 'Publishing links',
          type: 'content_preview_card',
        }}
      />,
    );

    expect(screen.getByRole('link', { name: 'Open Posts' })).toHaveAttribute(
      'href',
      '/test-org/test-brand/publishing/posts',
    );
    expect(
      screen.getByRole('link', { name: 'Open Published' }),
    ).toHaveAttribute(
      'href',
      '/test-org/test-brand/publishing/posts?publicationState=posted',
    );
  });

  it('shows a terminal generation failure instead of an empty result card', async () => {
    const getGeneratedAsset = vi.fn().mockResolvedValue({
      id: 'image-failed',
      status: 'FAILED',
    });

    render(
      <ContentPreviewCard
        action={{
          assetId: 'image-failed',
          assetKind: 'image',
          ctas: [{ href: '/library/assets', label: 'View Library' }],
          id: 'image-failed-card',
          status: 'completed',
          type: 'content_preview_card',
          title: 'Draft preview',
        }}
        apiService={{ getGeneratedAsset }}
      />,
    );

    expect(
      await screen.findByLabelText('Image generation failed'),
    ).toHaveTextContent('No preview is available for this asset.');
    expect(screen.getByRole('link', { name: 'View Library' })).toHaveAttribute(
      'href',
      '/test-org/test-brand/library/assets?asset=image-failed',
    );
  });

  it('bounds reconciliation polling for an asset that never becomes readable', async () => {
    vi.useFakeTimers();
    const getGeneratedAsset = vi
      .fn()
      .mockRejectedValue(new Error('still unavailable'));

    render(
      <ContentPreviewCard
        action={{
          assetId: 'image-stuck',
          assetKind: 'image',
          id: 'image-stuck-card',
          status: 'processing',
          type: 'content_preview_card',
          title: 'Draft preview',
        }}
        apiService={{ getGeneratedAsset }}
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    });
    expect(getGeneratedAsset).toHaveBeenCalledTimes(150);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Unable to reconcile generated media. Please refresh and try again.',
    );
  });

  it('neither polls nor gives up on an asset while the tab is hidden', async () => {
    vi.useFakeTimers();
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden');
    const getGeneratedAsset = vi
      .fn()
      .mockRejectedValue(new Error('still unavailable'));

    render(
      <ContentPreviewCard
        action={{
          assetId: 'image-hidden',
          assetKind: 'image',
          id: 'image-hidden-card',
          status: 'processing',
          type: 'content_preview_card',
          title: 'Draft preview',
        }}
        apiService={{ getGeneratedAsset }}
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    });
    expect(getGeneratedAsset).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    visibility.mockReturnValue('visible');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(getGeneratedAsset).toHaveBeenCalledTimes(1);
    visibility.mockRestore();
  });

  it('keeps reconciling a healthy long-running video beyond the image horizon', async () => {
    vi.useFakeTimers();
    const getGeneratedAsset = vi
      .fn()
      .mockResolvedValue({ id: 'video-long', status: 'PROCESSING' });

    render(
      <ContentPreviewCard
        action={{
          assetId: 'video-long',
          assetKind: 'video',
          id: 'video-long-card',
          status: 'processing',
          type: 'content_preview_card',
          title: 'Draft preview',
        }}
        apiService={{ getGeneratedAsset }}
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    });
    expect(getGeneratedAsset.mock.calls.length).toBeGreaterThan(150);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens generated image variants from the conversation card', () => {
    render(
      <ContentPreviewCard
        action={{
          id: 'image-output',
          images: [
            'https://cdn.test/image-1.png',
            'https://cdn.test/image-2.png',
          ],
          title: 'Campaign image',
          type: 'content_preview_card',
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Campaign image 2',
      }),
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveAttribute('data-index', '1');
    expect(screen.getByRole('dialog')).toHaveAttribute(
      'data-url',
      'https://cdn.test/image-2.png',
    );
  });

  it('uses a stable fallback title when generated content has no title', () => {
    render(
      <ContentPreviewCard
        action={
          {
            id: 'untitled-output',
            images: ['https://cdn.test/untitled.png'],
            type: 'content_preview_card',
          } as AgentUiActionOf<'content_preview_card'>
        }
      />,
    );

    expect(
      screen.getByRole('button', {
        name: 'Generated content 1',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/undefined/u)).not.toBeInTheDocument();
  });

  it('does not scope a server-scoped Library asset link twice', () => {
    render(
      <ContentPreviewCard
        action={{
          assetId: IMAGE_ID,
          ctas: [
            {
              href: '/default/default/library/assets?type=image',
              label: 'View Library',
            },
          ],
          id: 'scoped-image-output',
          type: 'content_preview_card',
          title: 'Draft preview',
        }}
      />,
    );

    expect(screen.getByRole('link', { name: 'View Library' })).toHaveAttribute(
      'href',
      `/default/default/library/assets?type=image&asset=${IMAGE_ID}`,
    );
  });

  describe('follow-ups on a finished result', () => {
    const imageResult: AgentUiActionOf<'content_preview_card'> = {
      assetId: IMAGE_ID,
      assetKind: 'image',
      id: 'image-result',
      images: ['https://cdn.test/result.png'],
      status: 'completed',
      title: 'Image generated',
      type: 'content_preview_card',
    };

    it('opens the details of a finished image over the conversation', async () => {
      const push = vi.fn();
      vi.spyOn(navigation, 'useRouter').mockReturnValue({
        push,
      } as unknown as ReturnType<typeof navigation.useRouter>);
      render(<ContentPreviewCard action={imageResult} />);

      await userEvent.click(screen.getByRole('button', { name: 'Details' }));

      expect(push).toHaveBeenCalledWith(`/?result=media%3A${IMAGE_ID}`, {
        scroll: false,
      });
    });

    it.each([
      ['voice', 'https://cdn.test/voice.mp3'],
      ['music', 'https://cdn.test/music.mp3'],
    ] as const)(
      'opens the details of finished %s, once its sound is there',
      async (assetKind, url) => {
        const push = vi.fn();
        vi.spyOn(navigation, 'useRouter').mockReturnValue({
          push,
        } as unknown as ReturnType<typeof navigation.useRouter>);
        const action: AgentUiActionOf<'content_preview_card'> = {
          assetId: 'audio-1',
          assetKind,
          audio: [],
          id: 'audio-result',
          status: 'processing',
          title: 'Audio result',
          type: 'content_preview_card',
        };
        const { rerender } = render(<ContentPreviewCard action={action} />);
        expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();

        rerender(
          <ContentPreviewCard
            action={{ ...action, audio: [url], status: 'completed' }}
          />,
        );
        await userEvent.click(screen.getByRole('button', { name: 'Details' }));

        expect(push).toHaveBeenCalledWith('/?result=media%3Aaudio-1', {
          scroll: false,
        });
        // The follow-ups continue a picture or a video.
        expect(screen.queryByRole('button', { name: 'Use this' })).toBeNull();
      },
    );

    it.each([
      ['social_post', 1],
      ['article', 0],
      ['newsletter', 0],
    ] as const)(
      'offers post details for a saved %s: %i',
      async (contentFormat, count) => {
        const push = vi.fn();
        vi.spyOn(navigation, 'useRouter').mockReturnValue({
          push,
        } as unknown as ReturnType<typeof navigation.useRouter>);
        render(
          <ContentPreviewCard
            action={{
              contentFormat,
              id: 'saved-post-post-1',
              textContent: 'Hello',
              title: 'Draft saved',
              type: 'content_preview_card',
            }}
          />,
        );

        const details = screen.queryAllByRole('button', { name: 'Details' });
        expect(details).toHaveLength(count);
        for (const button of details) {
          await userEvent.click(button);
          expect(push).toHaveBeenCalledWith('/?result=post%3Apost-1', {
            scroll: false,
          });
        }
      },
    );

    it.each(['processing', 'failed'])(
      'offers no details while the image is %s',
      (status) => {
        render(<ContentPreviewCard action={{ ...imageResult, status }} />);

        expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();
      },
    );

    it('keeps review disabled for a processing asset with a placeholder image', () => {
      render(
        <ContentPreviewCard
          action={{ ...imageResult, status: 'processing' }}
          onUiAction={vi.fn()}
        />,
      );
      expect(screen.queryByRole('button', { name: 'Use this' })).toBeNull();
    });

    it('drops the previous preview when a variation switches to a new asset', async () => {
      const apiService = {
        getGeneratedAsset: vi
          .fn()
          .mockResolvedValueOnce({
            status: 'GENERATED',
            url: 'https://cdn.test/first.png',
          })
          .mockResolvedValue({ status: 'PROCESSING' }),
      };
      const pending = { ...imageResult, images: [], status: 'processing' };
      const { rerender } = render(
        <ContentPreviewCard action={pending} apiService={apiService} />,
      );
      expect(await screen.findByTestId('masonry-image')).toHaveAttribute(
        'data-url',
        'https://cdn.test/first.png',
      );
      rerender(
        <ContentPreviewCard
          action={{ ...pending, assetId: 'replacement' }}
          apiService={apiService}
        />,
      );
      expect(screen.queryByTestId('masonry-image')).toBeNull();
      expect(
        screen.getByLabelText('Image generation in progress'),
      ).toBeVisible();
    });

    it('unlocks review when the conversation supplies the finished image', () => {
      const { rerender } = render(
        <ContentPreviewCard
          action={{ ...imageResult, images: [], status: 'processing' }}
        />,
      );
      expect(
        screen.getByLabelText('Image generation in progress'),
      ).toBeVisible();
      rerender(
        <ContentPreviewCard action={imageResult} onUiAction={vi.fn()} />,
      );
      expect(screen.getByRole('button', { name: 'Use this' })).toBeEnabled();
    });

    it('offers the follow-ups under a finished image and sends one in the conversation', async () => {
      const user = userEvent.setup();
      const onUiAction = vi.fn();
      render(
        <ContentPreviewCard action={imageResult} onUiAction={onUiAction} />,
      );

      for (const label of [
        'Use this',
        'Make variations',
        'Animate',
        'Save draft',
      ]) {
        expect(screen.getByRole('button', { name: label })).toBeEnabled();
      }

      await user.click(screen.getByRole('button', { name: 'Use this' }));

      expect(onUiAction).toHaveBeenCalledWith('send_prompt', {
        prompt: expect.stringContaining('approval card'),
      });
      expect(onUiAction.mock.calls[0][1].prompt).toContain(IMAGE_ID);
    });

    it('does not offer to animate a finished video', () => {
      render(
        <ContentPreviewCard
          action={{
            assetId: IMAGE_ID,
            assetKind: 'video',
            id: 'video-result',
            title: 'Video generated',
            type: 'content_preview_card',
            videos: ['https://cdn.test/result.mp4'],
          }}
          onUiAction={vi.fn()}
        />,
      );

      expect(
        screen.getByRole('button', { name: 'Make variations' }),
      ).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Animate' })).toBeNull();
    });

    it('offers nothing while the image is still generating', () => {
      render(
        <ContentPreviewCard
          action={{
            ...imageResult,
            images: [],
            status: 'processing',
            title: 'Image generating',
          }}
          onUiAction={vi.fn()}
        />,
      );

      expect(screen.queryByRole('button', { name: 'Use this' })).toBeNull();
    });

    it('offers nothing under a written draft', () => {
      render(
        <ContentPreviewCard
          action={{
            id: 'text-result',
            textContent: 'A plain draft',
            title: 'Plain draft',
            type: 'content_preview_card',
          }}
          onUiAction={vi.fn()}
        />,
      );

      expect(screen.queryByRole('button', { name: 'Use this' })).toBeNull();
    });
  });
});
