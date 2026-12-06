import { describe, expect, it, vi } from 'vitest';

vi.mock('chalk', () => {
  const identity = (text: string) => text;
  return {
    default: { bold: identity, cyan: identity, dim: identity, hex: () => identity },
  };
});

const APP = 'https://app.genfeed.ai';

describe('shell/card-block', () => {
  it('prints a generation result with its status, the file and the link to the library', async () => {
    const { renderCardBlock } = await import('../../src/shell/card-block');

    const block = renderCardBlock(
      {
        assetId: 'asset-1',
        ctas: [{ href: '/acme/main/library/images/asset-1', label: 'View Library' }],
        description: 'Image generated from: "a red bike"',
        id: 'image-gen-asset-1',
        images: ['https://cdn.genfeed.ai/asset-1.png'],
        status: 'completed',
        title: 'Image generated',
        type: 'content_preview_card',
      },
      APP
    ).join('\n');

    expect(block).toContain('Image generated [completed] (content_preview_card)');
    expect(block).toContain('Image generated from: "a red bike"');
    expect(block).toContain('Images: https://cdn.genfeed.ai/asset-1.png');
    expect(block).toContain(
      'View Library: https://app.genfeed.ai/acme/main/library/images/asset-1'
    );
  });

  it('prints a saved draft with its text and the link that opens it', async () => {
    const { renderCardBlock } = await import('../../src/shell/card-block');

    const block = renderCardBlock(
      {
        contentFormat: 'social_post',
        ctas: [{ href: 'https://app.genfeed.ai/acme/main/posts/post-1', label: 'Open draft' }],
        description: 'Saved as an unpublished draft.',
        id: 'saved-post-post-1',
        textContent: 'Three ways to cut your editing time in half.',
        title: 'Draft saved',
        type: 'content_preview_card',
      },
      APP
    ).join('\n');

    expect(block).toContain('Draft saved (content_preview_card)');
    expect(block).toContain('Saved as an unpublished draft.');
    expect(block).toContain('Text: Three ways to cut your editing time in half.');
    expect(block).toContain('Open draft: https://app.genfeed.ai/acme/main/posts/post-1');
  });

  it('prints an approval request with what will run and the link to review it', async () => {
    const { renderCardBlock } = await import('../../src/shell/card-block');

    const block = renderCardBlock(
      {
        ctas: [{ href: '/acme/main/publishing/approvals', label: 'Review in Genfeed' }],
        data: {
          approvalId: 'approval-1',
          expiresAt: '2026-12-07T10:00:00.000Z',
          items: [
            { label: 'Channel', value: 'Instagram' },
            { label: 'When', value: 'Mon 9:00' },
          ],
          status: 'pending',
          summary: 'Schedule 1 post',
        },
        id: 'approval-card-1',
        title: 'Approve this post',
        type: 'mutation_approval_card',
      },
      APP
    ).join('\n');

    expect(block).toContain('Approve this post (mutation_approval_card)');
    expect(block).toContain('Action: Schedule 1 post');
    expect(block).toContain('Channel: Instagram');
    expect(block).toContain('When: Mon 9:00');
    expect(block).toContain('Approval: pending');
    expect(block).toContain(
      'Review in Genfeed: https://app.genfeed.ai/acme/main/publishing/approvals'
    );
  });

  it('drops a link that is not http or https', async () => {
    const { renderCardBlock } = await import('../../src/shell/card-block');

    const block = renderCardBlock(
      {
        ctas: [{ href: 'javascript:alert(1)', label: 'Open' }],
        title: 'Card',
        type: 'content_preview_card',
      },
      APP
    ).join('\n');

    expect(block).not.toContain('javascript:');
  });

  it('prints a card with only a type as its type', async () => {
    const { renderCardBlock } = await import('../../src/shell/card-block');

    expect(renderCardBlock({ type: 'credits_balance_card' }, APP)[0]).toContain(
      'credits_balance_card (credits_balance_card)'
    );
  });
});
