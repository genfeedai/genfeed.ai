import { extractThreadOutputs } from '@genfeedai/agent/utils/extract-thread-outputs';
import { describe, expect, it } from 'vitest';

describe('extractThreadOutputs', () => {
  it('groups image and text variants under their originating ui action', () => {
    const outputs = extractThreadOutputs([
      {
        content: 'assistant',
        createdAt: '2026-03-20T10:00:00.000Z',
        id: 'message-1',
        metadata: {
          uiActions: [
            {
              description: 'Created variants for review',
              id: 'action-1',
              images: ['https://cdn.test/output-1.png'],
              title: 'Launch variants',
              tweets: ['Variant A copy'],
              type: 'content_preview_card',
            },
          ],
        },
        role: 'assistant',
        threadId: 'thread-1',
      },
    ]);

    expect(outputs).toHaveLength(1);
    expect(outputs[0]).toMatchObject({
      description: 'Created variants for review',
      id: 'message-1:action-1',
      title: 'Launch variants',
    });
    expect(outputs[0].variants).toHaveLength(2);
    expect(outputs[0].variants.map((variant) => variant.kind)).toEqual([
      'image',
      'text',
    ]);
  });

  it('names a finished output saved while it was generating', () => {
    const [output] = extractThreadOutputs([
      {
        content: 'assistant',
        createdAt: '2026-03-20T10:00:00.000Z',
        id: 'message-1',
        metadata: {
          uiActions: [
            {
              assetId: 'asset',
              assetKind: 'image',
              description: 'Image is generating from: "A red bike"',
              id: 'action-1',
              images: ['https://cdn.test/output-1.png'],
              status: 'processing',
              title: 'Image generating',
              type: 'content_preview_card',
            },
          ],
        },
        role: 'assistant',
        threadId: 'thread-1',
      },
    ]);

    expect(output).toMatchObject({
      description: 'Image generated from: "A red bike"',
      title: 'Image generated',
      variants: [{ title: 'Image generated' }],
    });
  });

  it('preserves ingredient title and thumbnail on picked video outputs', () => {
    const outputs = extractThreadOutputs([
      {
        id: 'message',
        content: 'Assistant',
        role: 'assistant',
        threadId: 'thread',
        createdAt: '2026-09-30T00:00:00Z',
        metadata: {
          uiActions: [
            {
              id: 'action',
              type: 'ingredient_picker_card',
              title: 'Group',
              ingredients: [
                {
                  id: 'clip',
                  type: 'video',
                  url: 'https://cdn.test/clip.mp4',
                  thumbnailUrl: 'https://cdn.test/poster.png',
                  title: 'Product reveal',
                },
              ],
            },
          ],
        },
      },
    ]);
    expect(outputs[0].variants[0]).toMatchObject({
      kind: 'video',
      url: 'https://cdn.test/clip.mp4',
      thumbnailUrl: 'https://cdn.test/poster.png',
      title: 'Product reveal',
    });
  });

  it('creates a fallback output group from message-level media URLs', () => {
    const outputs = extractThreadOutputs([
      {
        content: 'assistant',
        createdAt: '2026-03-20T10:00:00.000Z',
        id: 'message-2',
        metadata: {
          mediaUrl: 'https://cdn.test/output-2.mp4',
        },
        role: 'assistant',
        threadId: 'thread-1',
      },
    ]);

    expect(outputs).toHaveLength(1);
    expect(outputs[0].title).toBe('Generated media');
    expect(outputs[0].variants[0]).toMatchObject({
      kind: 'video',
      url: 'https://cdn.test/output-2.mp4',
    });
  });

  it('preserves format metadata for newsletter and social preview renderers', () => {
    const outputs = extractThreadOutputs([
      {
        content: 'assistant',
        createdAt: '2026-08-05T10:00:00.000Z',
        id: 'message-3',
        metadata: {
          uiActions: [
            {
              contentFormat: 'newsletter',
              id: 'newsletter-1',
              platform: 'newsletter',
              preheader: 'Three useful signals',
              subject: 'The weekly briefing',
              textContent: 'Newsletter body',
              title: 'Newsletter draft',
              type: 'content_preview_card',
            },
          ],
        },
        role: 'assistant',
        threadId: 'thread-1',
      },
    ]);

    expect(outputs[0].variants[0]).toMatchObject({
      contentFormat: 'newsletter',
      platform: 'newsletter',
      preheader: 'Three useful signals',
      subject: 'The weekly briefing',
    });
  });

  it('preserves a thread as one output variant with all segments', () => {
    const outputs = extractThreadOutputs([
      {
        content: 'assistant',
        createdAt: '2026-08-05T10:00:00.000Z',
        id: 'message-thread',
        metadata: {
          uiActions: [
            {
              contentFormat: 'thread',
              id: 'thread-preview',
              platform: 'twitter',
              textContent: 'Hook',
              title: 'X thread',
              tweets: ['Hook', 'Proof', 'Close'],
              type: 'content_preview_card',
            },
          ],
        },
        role: 'assistant',
        threadId: 'thread-1',
      },
    ]);

    expect(outputs[0].variants).toHaveLength(1);
    expect(outputs[0].variants[0]).toMatchObject({
      contentFormat: 'thread',
      textContent: 'Hook',
      threadSegments: ['Hook', 'Proof', 'Close'],
    });
  });

  it('uses completion summary output variants only when detailed outputs are absent', () => {
    const outputs = extractThreadOutputs([
      {
        content: 'assistant',
        createdAt: '2026-08-05T10:00:00.000Z',
        id: 'message-4',
        metadata: {
          uiActions: [
            {
              id: 'summary-1',
              outputVariants: [
                {
                  id: 'summary-image',
                  kind: 'image',
                  url: 'https://cdn.test/summary.png',
                },
              ],
              summaryText: 'Done.',
              title: 'Done',
              type: 'completion_summary_card',
            },
          ],
        },
        role: 'assistant',
        threadId: 'thread-1',
      },
    ]);

    expect(outputs).toHaveLength(1);
    expect(outputs[0].variants[0]).toMatchObject({
      kind: 'image',
      url: 'https://cdn.test/summary.png',
    });
  });

  it('extracts markdown images and media links from assistant messages without duplicating structured outputs', () => {
    const outputs = extractThreadOutputs([
      {
        content: [
          'Here are your assets:',
          '![Hero visual](https://cdn.test/hero.png?sig=abc)',
          '[Launch reel](https://cdn.test/reel.mp4?token=123)',
          '[Voiceover](https://cdn.test/vo.mp3)',
          '[Docs](https://docs.genfeed.ai/guide)',
          '![Already structured](https://cdn.test/existing.png)',
          '![Unsafe](javascript:alert(1))',
        ].join('\n'),
        createdAt: '2026-12-05T10:00:00.000Z',
        id: 'message-local-cli',
        metadata: {
          uiActions: [
            {
              id: 'card-1',
              images: ['https://cdn.test/existing.png'],
              title: 'Existing card',
              type: 'content_preview_card',
            },
          ],
        },
        role: 'assistant',
        threadId: 'thread-1',
      },
      {
        content: '![User upload](https://cdn.test/user-only.png)',
        createdAt: '2026-12-05T09:59:00.000Z',
        id: 'message-user',
        role: 'user',
        threadId: 'thread-1',
      },
    ]);

    expect(outputs).toHaveLength(2);
    expect(outputs[1]).toMatchObject({
      id: 'message-local-cli:markdown-media',
      title: 'Generated outputs',
    });
    expect(outputs[1].variants).toEqual([
      {
        id: 'message-local-cli:markdown-media:0',
        kind: 'image',
        messageId: 'message-local-cli',
        title: 'Hero visual',
        url: 'https://cdn.test/hero.png?sig=abc',
      },
      {
        id: 'message-local-cli:markdown-media:1',
        kind: 'video',
        messageId: 'message-local-cli',
        title: 'Launch reel',
        url: 'https://cdn.test/reel.mp4?token=123',
      },
      {
        id: 'message-local-cli:markdown-media:2',
        kind: 'audio',
        messageId: 'message-local-cli',
        title: 'Voiceover',
        url: 'https://cdn.test/vo.mp3',
      },
    ]);
  });

  it('tracks versionNumber and formatCategory across iterative turns for the same content family', () => {
    const outputs = extractThreadOutputs([
      {
        content: 'v1',
        createdAt: '2026-12-05T10:00:00.000Z',
        id: 'm1',
        metadata: {
          uiActions: [
            {
              id: 'a1',
              images: ['https://cdn.test/hero-v1.png'],
              title: 'Hero visuals',
              type: 'content_preview_card',
            },
          ],
        },
        role: 'assistant',
        threadId: 'thread-1',
      },
      {
        content: 'v2',
        createdAt: '2026-12-05T10:01:00.000Z',
        id: 'm2',
        metadata: {
          uiActions: [
            {
              id: 'a2',
              images: ['https://cdn.test/hero-v2.png'],
              title: 'Hero visuals',
              type: 'content_preview_card',
            },
          ],
        },
        role: 'assistant',
        threadId: 'thread-1',
      },
    ]);

    expect(outputs).toHaveLength(2);
    expect(outputs[0]).toMatchObject({
      formatCategory: 'visual',
      versionNumber: 1,
    });
    expect(outputs[1]).toMatchObject({
      formatCategory: 'visual',
      versionNumber: 2,
    });
  });
});
