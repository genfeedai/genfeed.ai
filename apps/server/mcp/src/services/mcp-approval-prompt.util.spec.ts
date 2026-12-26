import {
  approvalPromptMessage,
  canPromptForApproval,
  createApprovalPromptCodec,
  promptForApproval,
  readApprovalPromptRound,
} from '@mcp/services/mcp-approval-prompt.util';
import { SCHEDULE_REVIEW_DIGEST_META_KEY } from '@mcp/ui/card-approval-proof';
import {
  CLIENT_CAPABILITIES_META_KEY,
  PROTOCOL_VERSION_META_KEY,
  type ServerContext,
} from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';

const SERVICE_KEY = 'service-key-shared-by-mcp-and-api';

function context(input: {
  envelope?: Record<string, unknown>;
  inputResponses?: Record<string, unknown>;
  state?: unknown;
}): ServerContext {
  return {
    mcpReq: {
      envelope: input.envelope,
      id: 1,
      inputResponses: input.inputResponses,
      method: 'tools/call',
      requestState: () => input.state,
    },
  } as unknown as ServerContext;
}

function modernEnvelope(capabilities: Record<string, unknown>) {
  return {
    [CLIENT_CAPABILITIES_META_KEY]: capabilities,
    [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
  };
}

const pendingResult = {
  content: [{ text: 'This action requires approval.', type: 'text' }],
  isError: true,
  structuredContent: {
    approvalId: 'apr-1',
    code: 'approval_pending',
    estimatedCredits: 100,
    toolName: 'generate',
  },
};

describe('canPromptForApproval', () => {
  it.each([
    [
      'form elicitation (empty object)',
      modernEnvelope({ elicitation: {} }),
      true,
    ],
    ['form elicitation', modernEnvelope({ elicitation: { form: {} } }), true],
    [
      'URL-only elicitation',
      modernEnvelope({ elicitation: { url: {} } }),
      false,
    ],
    ['no elicitation', modernEnvelope({}), false],
    ['a 2025-era request', undefined, false],
  ])('%s → %s', (_label, envelope, expected) => {
    expect(canPromptForApproval(context({ envelope }))).toBe(expected);
  });
});

describe('readApprovalPromptRound', () => {
  const state = { approvalId: 'apr-1', toolName: 'generate' };

  it.each([
    ['accept', { approval: { action: 'accept' } }, 'approve'],
    ['decline', { approval: { action: 'decline' } }, 'decline'],
    ['a cancelled prompt', { approval: { action: 'cancel' } }, 'cancel'],
    ['no answer', undefined, 'cancel'],
  ])('reads %s as %s', (_label, inputResponses, decision) => {
    const round = readApprovalPromptRound(
      context({ inputResponses, state }),
      'generate',
    );

    expect(round).toEqual({
      answer: { approvalId: 'apr-1', decision },
      wasPrompted: true,
    });
  });

  it('carries the digest of the reviewed posts into the answer (#13003)', () => {
    const round = readApprovalPromptRound(
      context({
        inputResponses: { approval: { action: 'accept' } },
        state: { ...state, reviewDigest: 'digest-1' },
      }),
      'generate',
    );

    expect(round.answer).toEqual({
      approvalId: 'apr-1',
      decision: 'approve',
      reviewDigest: 'digest-1',
    });
  });

  it('ignores state whose review digest is not a string', () => {
    expect(
      readApprovalPromptRound(
        context({
          inputResponses: { approval: { action: 'accept' } },
          state: { ...state, reviewDigest: 7 },
        }),
        'generate',
      ),
    ).toEqual({ wasPrompted: false });
  });

  it.each([
    ['state minted for another tool', state, 'create_post'],
    ['unsigned raw state', 'apr-1', 'generate'],
    ['no state', undefined, 'generate'],
  ])('ignores %s', (_label, roundState, toolName) => {
    expect(
      readApprovalPromptRound(
        context({
          inputResponses: { approval: { action: 'accept' } },
          state: roundState,
        }),
        toolName,
      ),
    ).toEqual({ wasPrompted: false });
  });
});

describe('approvalPromptMessage', () => {
  it('keeps the rate and duration qualification beside the estimated total', () => {
    const pricingSummary =
      '13 credits per second of avatar video. Final cost depends on rendered duration.';
    expect(
      approvalPromptMessage(
        { estimatedCredits: 392, pricingSummary, toolName: 'generate' },
        { type: 'avatar' },
      ),
    ).toContain(`It uses about 392 credits. ${pricingSummary}`);
  });
  it.each([
    [
      { estimatedCredits: 100, toolName: 'generate' },
      { model: 'nano-banana-pro', type: 'image' },
      [
        'Genfeed needs your approval. Generate an image with nano-banana-pro? It uses about 100 credits.',
        '- model: nano-banana-pro',
        '- type: image',
        'Accept to run it now, or decline to cancel it.',
      ].join('\n'),
    ],
    [
      { toolName: 'generate' },
      { organization: 'genfeedai', type: 'video' },
      [
        'Genfeed needs your approval. Generate a video?',
        '- organization: genfeedai',
        '- type: video',
        'Accept to run it now, or decline to cancel it.',
      ].join('\n'),
    ],
    [
      { toolName: 'some_unlisted_tool' },
      {
        platforms: ['instagram', 'tiktok'],
        scheduledAt: '2026-11-09T10:00:00Z',
        text: 'Launch   day\nis here',
      },
      [
        'Genfeed needs your approval. Run "some_unlisted_tool"?',
        '- platforms: ["instagram","tiktok"]',
        '- scheduledAt: 2026-11-09T10:00:00Z',
        '- text: "Launch   day\\nis here"',
        'Accept to run it now, or decline to cancel it.',
      ].join('\n'),
    ],
    [
      {
        pricingSummary: 'Avatar video costs up to 12 credits per second.',
        toolName: 'generate',
      },
      { type: 'avatar' },
      [
        'Genfeed needs your approval. Generate an avatar? Avatar video costs up to 12 credits per second.',
        '- type: avatar',
        'Accept to run it now, or decline to cancel it.',
      ].join('\n'),
    ],
    [
      { toolName: 'some_unlisted_tool' },
      {
        changes: {
          campaignId: null,
          caption: '',
          code: '42',
          labels: [],
          metadata: {},
          slots: [1, '1', null, 'a, b'],
          status: 'null',
        },
        releaseId: 'rel-1',
      },
      [
        'Genfeed needs your approval. Run "some_unlisted_tool"?',
        '- changes.campaignId: null',
        '- changes.caption: ""',
        '- changes.code: "42"',
        '- changes.labels: []',
        '- changes.metadata: {}',
        '- changes.slots: [1,"1",null,"a, b"]',
        '- changes.status: "null"',
        '- releaseId: rel-1',
        'Accept to run it now, or decline to cancel it.',
      ].join('\n'),
    ],
    [
      { toolName: 'some_unlisted_tool' },
      {},
      [
        'Genfeed needs your approval. Run "some_unlisted_tool"?',
        'Accept to run it now, or decline to cancel it.',
      ].join('\n'),
    ],
    [
      { toolName: 'some_unlisted_tool' },
      {
        idempotencyKey: 'launch-1',
        release: {
          content: { caption: '', text: 'A long caption '.repeat(20).trim() },
          scheduledDate: '2026-11-09T10:00:00Z',
          targets: [
            { credentialId: 'cred-ig', platform: 'instagram' },
            { credentialId: 'cred-tt', platform: 'tiktok' },
          ],
        },
      },
      [
        'Genfeed needs your approval. Run "some_unlisted_tool"?',
        '- idempotencyKey: launch-1',
        '- release.content.caption: ""',
        `- release.content.text: ${'A long caption '.repeat(20).trim()}`,
        '- release.scheduledDate: 2026-11-09T10:00:00Z',
        '- release.targets[0].credentialId: cred-ig',
        '- release.targets[0].platform: instagram',
        '- release.targets[1].credentialId: cred-tt',
        '- release.targets[1].platform: tiktok',
        'Accept to run it now, or decline to cancel it.',
      ].join('\n'),
    ],
  ])('words the prompt for %o', (pending, args, expected) => {
    expect(approvalPromptMessage(pending, args)).toBe(expected);
  });

  it.each([
    ['a value too long to show in full', { text: 'x'.repeat(2500) }],
    [
      'a value whose spacing makes it too long',
      { text: `a${' '.repeat(2500)}b` },
    ],
    [
      'more nested fields than fit',
      {
        targets: Array.from({ length: 25 }, () => ({ platform: 'instagram' })),
      },
    ],
  ])('cannot word the prompt for %s', (_label, args) => {
    expect(approvalPromptMessage({ toolName: 'generate' }, args)).toBeNull();
  });
});

describe('promptForApproval', () => {
  const ctx = context({ envelope: modernEnvelope({ elicitation: {} }) });

  it('shows the server maximum once in the client confirmation', async () => {
    const codec = createApprovalPromptCodec(SERVICE_KEY, 'caller-token');
    if (!codec) throw new Error('codec expected');
    const pricingSummary = 'Up to 174 credits. Unused credits are returned.';
    const prompt = await promptForApproval(
      codec,
      ctx,
      { args: { type: 'video' }, toolName: 'generate' },
      {
        ...pendingResult,
        structuredContent: {
          ...pendingResult.structuredContent,
          estimatedCredits: 174,
          maximumCredits: 174,
          pricingSummary,
        },
      },
    );
    const approval = prompt?.inputRequests?.approval;
    expect(approval).toMatchObject({
      params: { message: expect.stringContaining(pricingSummary) },
    });
    expect(JSON.stringify(approval)).not.toContain('uses about');
  });

  it('asks the person and signs the approval into the request state', async () => {
    const codec = createApprovalPromptCodec(SERVICE_KEY, 'caller-token');
    if (!codec) throw new Error('codec expected');

    const prompt = await promptForApproval(
      codec,
      ctx,
      {
        args: { model: 'nano-banana-pro', type: 'image' },
        toolName: 'generate',
      },
      pendingResult,
    );

    expect(prompt?.resultType).toBe('input_required');
    expect(prompt?.inputRequests?.approval).toMatchObject({
      method: 'elicitation/create',
      params: {
        message: expect.stringContaining(
          'Generate an image with nano-banana-pro? It uses about 100 credits.',
        ),
      },
    });
    await expect(
      codec.verify(prompt?.requestState ?? '', ctx),
    ).resolves.toEqual({ approvalId: 'apr-1', toolName: 'generate' });
  });

  it('signs the digest of the posts a scheduling review showed (#13003)', async () => {
    const codec = createApprovalPromptCodec(SERVICE_KEY, 'caller-token');
    if (!codec) throw new Error('codec expected');

    const prompt = await promptForApproval(
      codec,
      ctx,
      {
        args: { model: 'nano-banana-pro', type: 'image' },
        toolName: 'generate',
      },
      {
        ...pendingResult,
        _meta: { [SCHEDULE_REVIEW_DIGEST_META_KEY]: 'digest-1' },
      },
    );

    await expect(
      codec.verify(prompt?.requestState ?? '', ctx),
    ).resolves.toEqual({
      approvalId: 'apr-1',
      reviewDigest: 'digest-1',
      toolName: 'generate',
    });
  });

  it('signs state that another caller cannot replay', async () => {
    const codec = createApprovalPromptCodec(SERVICE_KEY, 'caller-token');
    const otherCaller = createApprovalPromptCodec(SERVICE_KEY, 'other-token');
    if (!codec || !otherCaller) throw new Error('codecs expected');

    const prompt = await promptForApproval(
      codec,
      ctx,
      { args: {}, toolName: 'generate' },
      pendingResult,
    );

    await expect(
      otherCaller.verify(prompt?.requestState ?? '', ctx),
    ).rejects.toThrow();
  });

  it('keeps the inbox link when the arguments cannot be shown in full', async () => {
    const codec = createApprovalPromptCodec(SERVICE_KEY, 'caller-token');
    if (!codec) throw new Error('codec expected');

    await expect(
      promptForApproval(
        codec,
        ctx,
        { args: { text: 'x'.repeat(2500) }, toolName: 'generate' },
        pendingResult,
      ),
    ).resolves.toBeNull();
  });

  it('leaves a result that is not a pending approval alone', async () => {
    const codec = createApprovalPromptCodec(SERVICE_KEY, 'caller-token');
    if (!codec) throw new Error('codec expected');

    await expect(
      promptForApproval(
        codec,
        ctx,
        { args: {}, toolName: 'generate' },
        { content: [{ text: 'done', type: 'text' }] },
      ),
    ).resolves.toBeNull();
  });

  it.each([
    ['no service key', undefined, 'caller-token'],
    ['no caller token', SERVICE_KEY, undefined],
  ])('is unavailable with %s', (_label, serviceKey, token) => {
    expect(createApprovalPromptCodec(serviceKey, token)).toBeNull();
  });
});

describe('batch approval prompt', () => {
  function batchOf(count: number, total = count) {
    return {
      invalid: [],
      isApprovableHere: total <= 50,
      posts: Array.from({ length: count }, (_, index) => ({
        accountHandle: 'brand',
        accountLabel: 'Brand account',
        error: null,
        index,
        isRemoved: false,
        media: [
          {
            assetId: 'asset-1',
            kind: 'image' as const,
            order: 0,
            url: 'https://cdn.example.com/a.jpg',
          },
          {
            assetId: 'asset-1',
            kind: 'image' as const,
            order: 1,
            url: 'https://cdn.example.com/b.jpg',
          },
        ],
        platform: 'instagram',
        releaseId: null,
        scheduledAt: `2026-11-1${5 + index}T08:00:00.000Z`,
        text: `Slide deck ${index + 1}`,
        timezone: 'UTC',
        title: `Post ${index + 1}`,
      })),
      total,
    };
  }

  it('reads every post of a batch the chat can approve, with its slides in order', () => {
    const message = approvalPromptMessage(
      { batch: batchOf(2), toolName: 'create_scheduled_release' },
      {},
    );

    expect(message).toBe(
      [
        'Genfeed needs your approval. Schedule 2 posts?',
        'Post 1: instagram on Brand account, 2026-11-15T08:00:00.000Z',
        '- text: Slide deck 1',
        '- media: 2 files in this order: 1. image https://cdn.example.com/a.jpg, 2. image https://cdn.example.com/b.jpg',
        'Post 2: instagram on Brand account, 2026-11-16T08:00:00.000Z',
        '- text: Slide deck 2',
        '- media: 2 files in this order: 1. image https://cdn.example.com/a.jpg, 2. image https://cdn.example.com/b.jpg',
        'Accept to schedule them now, or decline to cancel.',
      ].join('\n'),
    );
  });

  it('reads a larger batch one line per post, so every post is named before one Accept', () => {
    const message = approvalPromptMessage(
      { batch: batchOf(30), toolName: 'create_scheduled_release' },
      {},
    );

    expect(message).toContain('Schedule 30 posts?');
    expect(message).toContain('the approval card shows each post in full');
    for (let n = 1; n <= 30; n += 1) {
      expect(message).toContain(`\n${n}. instagram on Brand account, `);
    }
  });

  it('offers no approval when only some of the posts were previewed', () => {
    expect(
      approvalPromptMessage(
        { batch: batchOf(3, 42), toolName: 'create_scheduled_release' },
        {},
      ),
    ).toBeNull();
  });

  it('offers no approval when the posts could not be previewed', () => {
    expect(
      approvalPromptMessage(
        { batch: batchOf(0, 2), toolName: 'create_scheduled_release' },
        {},
      ),
    ).toBeNull();
  });
});
