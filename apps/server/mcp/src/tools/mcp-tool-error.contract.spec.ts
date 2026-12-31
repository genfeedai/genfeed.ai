import { McpToolInputError } from '@genfeedai/actions';
import {
  APP_ROUTES,
  getSettingsLandingPath,
} from '@genfeedai/contracts/constants';
import { getPublicAppUrl } from '@mcp/mcp/setup-page';
import { HttpException, HttpStatus } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  approvalPendingToolResult,
  classifyMcpToolFailure,
  confirmationRequiredToolResult,
  generateApprovalCostEstimate,
  isInsufficientCreditsFailure,
  isMcpToolRefusal,
  type McpToolError,
  McpUpstreamError,
  mcpJsonRpcError,
  toMcpToolErrorResult,
} from './mcp-tool-error';

function appUrl(path: string): string {
  return `${getPublicAppUrl()}${path}`;
}

describe('MCP tool error contract', () => {
  it.each([
    [
      'brand_policy_check_unavailable',
      'policy_check_unavailable',
      'Resume the existing release',
    ],
    ['brand_policy_held', 'publishing_held', 'member must review'],
    ['branded_receipt_held', 'publishing_held', 'member must review'],
  ])('returns sanitized guidance for %s', (domainCode, code, guidance) => {
    const result = toMcpToolErrorResult(
      new McpUpstreamError('Internal provider payload', {
        status: 409,
        body: {
          errors: [
            {
              detail: 'Internal provider payload',
              code: domainCode,
              status: '409',
            },
          ],
        },
      }),
    );

    expect(result).toMatchObject({
      isError: true,
      structuredContent: { code },
    });
    expect(result?.content[0].text).toContain(guidance);
    expect(JSON.stringify(result)).not.toContain('Internal provider payload');
  });

  const heldBody = (code: string, heldRelease: unknown) => ({
    errors: [
      { code, detail: 'Internal provider payload', meta: { heldRelease } },
    ],
  });
  const heldRelease = {
    brandSlug: 'second-brand',
    organizationSlug: 'acme',
    releaseId: 'release-1',
    targets: [
      {
        credentialId: 'cred-1',
        platform: 'twitter',
        reason: 'This post is too long for the brand Policy check to read.',
        rules: ['banned_topic: Names a rival.'],
        targetId: 'post-1',
      },
    ],
  };

  it.each([
    ['brand_policy_check_unavailable', 'policy_check_unavailable'],
    ['brand_policy_held', 'publishing_held'],
    ['member_approval_required', 'publishing_held'],
    ['branded_receipt_held', 'publishing_held'],
  ])(
    'names the release %s left paused, why, and where to review it (#15179)',
    (domainCode, code) => {
      const result = toMcpToolErrorResult(
        new McpUpstreamError('Held', {
          body: heldBody(domainCode, heldRelease),
          status: 409,
        }),
      );
      const reviewUrl = appUrl('/acme/second-brand/publishing/posts/post-1');

      expect(result?.structuredContent).toMatchObject({
        code,
        heldReleases: [
          {
            releaseId: 'release-1',
            targets: [
              {
                platform: 'twitter',
                reason: heldRelease.targets[0].reason,
                reviewUrl,
                rules: ['banned_topic: Names a rival.'],
                targetId: 'post-1',
              },
            ],
          },
        ],
        nextStepUrl: reviewUrl,
      });
      const text = result?.content[0].text ?? '';
      for (const part of [
        'release-1',
        'post-1',
        'too long for the brand Policy check',
        'Names a rival.',
        reviewUrl,
        'not create another release',
      ])
        expect(text).toContain(part);
      expect(text).not.toContain('Internal provider payload');
    },
  );

  it('makes no review link when the brand of the held release is unknown', () => {
    const result = toMcpToolErrorResult(
      new McpUpstreamError('Held', {
        body: heldBody('brand_policy_held', {
          ...heldRelease,
          brandSlug: null,
        }),
        status: 409,
      }),
    );

    expect(result?.structuredContent.heldReleases?.[0].releaseId).toBe(
      'release-1',
    );
    expect(JSON.stringify(result)).not.toContain('http');
  });

  it('sends a held publish to the post page and away from a second release', () => {
    const result = toMcpToolErrorResult(
      new McpUpstreamError('Held', {
        status: 409,
        body: {
          errors: [
            { code: 'brand_policy_held', detail: 'Held', status: '409' },
          ],
        },
      }),
    );

    const text = result?.content[0].text ?? '';
    expect(text).toContain('Needs you');
    expect(text).toContain('If the post is paused');
    expect(text).toContain('Approve and schedule');
    expect(text).toContain('If the post is back to a draft');
    expect(text).toContain('schedules it again');
    expect(text).toContain('Do not create another release');
  });

  it('turns schema validation errors into readable field guidance', () => {
    const parsed = z
      .object({ edits: z.object({ brief: z.string().min(1) }) })
      .safeParse({ edits: {} });
    if (parsed.success) throw new Error('Expected invalid input');
    const result = toMcpToolErrorResult(parsed.error);
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        code: 'validation_failed',
        errors: [{ field: 'edits.brief' }],
      },
    });
    expect(result?.content[0].text).not.toContain('"path"');
    expect(result?.content[0].text).not.toContain('"code"');
    expect(result?.content[0].text).toContain('string');
    expect(result?.content[0].text).toContain('edits.brief:');
  });
  it('returns unauthorized with the connect link', () => {
    const error = classifyMcpToolFailure({
      message:
        'Unauthorized. Authorize this client with Genfeed OAuth, or send a Genfeed API key as a bearer token.',
      status: 401,
    });

    expect(error).toEqual({
      code: 'unauthorized',
      message:
        'Unauthorized. Authorize this client with Genfeed OAuth, or send a Genfeed API key as a bearer token.',
      nextStepUrl: appUrl(
        getSettingsLandingPath('organization/agent-connections'),
      ),
    });
    expect(
      mcpJsonRpcError(null, -32001, error as McpToolError).error.data,
    ).toEqual(error);
  });

  it('returns plan_required for the existing paid-plan and billing gates', () => {
    expect(
      classifyMcpToolFailure({
        domainCode: 'PLAN_LIMIT_EXCEEDED',
        message:
          'Custom model training is available on paid plans. Upgrade to Scale to train brand models.',
        status: 403,
        title: 'Training requires a paid plan',
      }),
    ).toEqual({
      code: 'plan_required',
      message:
        'Custom model training is available on paid plans. Upgrade to Scale to train brand models.',
      nextStepUrl: appUrl(APP_ROUTES.SETTINGS.SUBSCRIPTION),
    });

    expect(
      classifyMcpToolFailure({
        message:
          'An active subscription is required to use this feature. Please subscribe to a plan.',
        status: 403,
        title: 'Active subscription required',
      })?.code,
    ).toBe('plan_required');

    expect(
      classifyMcpToolFailure({
        message:
          'Organization-wide memory listing requires organization billing.',
        status: 403,
      })?.nextStepUrl,
    ).toBe(appUrl(APP_ROUTES.SETTINGS.SUBSCRIPTION));
  });

  it.each(['Scale', 'Enterprise', 'Pro'])(
    'recognizes upgrade messages for %s',
    (plan) => {
      expect(
        classifyMcpToolFailure({
          message: `Upgrade to ${plan}`,
          status: 403,
        }),
      ).toMatchObject({
        code: 'plan_required',
        nextStepUrl: appUrl(APP_ROUTES.SETTINGS.SUBSCRIPTION),
      });
    },
  );

  it('recognizes the plan-required title without relying on a plan name', () => {
    expect(
      classifyMcpToolFailure({
        message: 'Choose an active plan',
        status: 403,
        title: 'Plan required',
      })?.code,
    ).toBe('plan_required');
  });

  it('returns the X posting refusal with the credits page as the next step', () => {
    expect(
      classifyMcpToolFailure({
        domainCode: 'x_posting_insufficient_credits',
        message: 'Not enough credits to post to X.',
        status: 402,
      }),
    ).toMatchObject({
      code: 'insufficient_credits',
      nextStepUrl: appUrl(APP_ROUTES.SETTINGS.CREDITS),
    });
  });

  it('sends a never-paid publish to the plans page of the organization the API refused', () => {
    expect(
      toMcpToolErrorResult(
        new McpUpstreamError('Request failed', {
          body: {
            errors: [
              {
                code: 'publishing_payment_required',
                detail:
                  'Publishing and scheduling start with your first payment.',
                meta: {
                  upgradeUrl:
                    'https://app.genfeed.ai/onboarding/plans?organization=acme',
                },
                status: '402',
              },
            ],
          },
          status: 402,
        }),
      )?.structuredContent,
    ).toMatchObject({
      code: 'plan_required',
      message: 'Publishing and scheduling start with your first payment.',
      nextStepUrl: 'https://app.genfeed.ai/onboarding/plans?organization=acme',
    });
  });

  it('returns insufficient_credits for the ledger exception', () => {
    const error = classifyMcpToolFailure({
      domainCode: 'INSUFFICIENT_CREDITS',
      message: 'Insufficient credits: 10 required, 3 available',
      status: 422,
    });

    expect(error).toEqual({
      code: 'insufficient_credits',
      message: 'Insufficient credits: 10 required, 3 available',
      nextStepUrl: appUrl(APP_ROUTES.SETTINGS.CREDITS),
    });
  });

  it.each([
    ['outputs does not apply to type video', ['outputs']],
    [
      'duration, videoReferences do not apply to type image',
      ['duration', 'videoReferences'],
    ],
  ] as const)(
    'explains how to correct %s in both result channels',
    (message, fields) => {
      const result = toMcpToolErrorResult(message);
      expect(result?.structuredContent.code).toBe('validation_failed');
      expect(
        result?.structuredContent.errors?.map(({ field }) => field),
      ).toEqual(fields);
      for (const field of fields) {
        expect(result?.content[0].text).toContain(`Remove ${field}`);
      }
      expect(result?.content[0].text).toContain(message.split(' ').at(-1));
    },
  );

  it.each([
    'Provider out of credit: Replicate reported insufficient credit for this request.',
    'Replicate rejected the request due to insufficient credit.',
    new McpUpstreamError('Upstream refused the request', {
      status: 502,
      body: {
        title: 'Provider out of credit',
        detail: 'Insufficient credits: internal details',
      },
    }),
    new HttpException(
      { title: 'Provider out of credit', detail: 'internal details' },
      402,
    ),
  ])(
    'keeps provider credit refusals separate from wallet payments (%#)',
    (error) => {
      const result = toMcpToolErrorResult(error);
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          code: 'provider_out_of_credit',
          message: expect.stringContaining('provider'),
        },
      });
      expect(result?.content[0].text).toBe(result?.structuredContent.message);
      expect(result?.content[0].text).toContain('Try another model');
      expect(result?.content[0].text).not.toMatch(/out of credit/i);
      expect(result?.structuredContent).not.toHaveProperty('nextStepUrl');
      expect(JSON.stringify(result)).not.toContain('internal details');
      expect(isInsufficientCreditsFailure(error)).toBe(false);
    },
  );

  it('sends nobody to check_job when the refused video will not finish', () => {
    const result = toMcpToolErrorResult(
      'fal reported insufficient credit for this request. The video job asset-1 failed and will not finish.',
    );
    expect(result?.structuredContent.code).toBe('provider_out_of_credit');
    expect(result?.content[0].text).not.toContain('check_job');
  });

  it('retains the check_job warning when the provider refusal left a persisted video', () => {
    const result = toMcpToolErrorResult(
      'Provider out of credit: Replicate reported insufficient credit for this request. The video job asset-1 was created and may still finish. Check it with check_job before retrying: a retry can create and bill a second job.',
    );
    expect(result?.structuredContent.message).toContain('asset-1');
    expect(result?.content[0].text).toContain('check_job');
    expect(result?.structuredContent).not.toHaveProperty('nextStepUrl');
  });

  it('returns rate_limited with retryAfterSeconds and no invented URL', () => {
    const error = classifyMcpToolFailure({
      message: 'Rate limit exceeded. Retry after 42s.',
      retryAfterSeconds: 42,
      status: 429,
    });

    expect(error).toEqual({
      code: 'rate_limited',
      message: 'Rate limit exceeded. Retry after 42s.',
      retryAfterSeconds: 42,
    });
    expect(error).not.toHaveProperty('nextStepUrl');
  });

  it('returns validation_failed with the REST validator field errors', () => {
    const upstream = new McpUpstreamError('Validation failed', {
      body: {
        errors: [
          {
            detail: 'prompt must be a string',
            source: { pointer: '/prompt' },
            title: 'Validation failed',
          },
          {
            detail: 'tone must be a valid tone',
            source: { pointer: '/tone' },
            title: 'Validation failed',
          },
        ],
      },
      status: 400,
    });

    const result = toMcpToolErrorResult(upstream);

    expect(result?.isError).toBe(true);
    expect(result?.structuredContent).toEqual({
      code: 'validation_failed',
      errors: [
        { field: 'prompt', message: 'prompt must be a string' },
        { field: 'tone', message: 'tone must be a valid tone' },
      ],
      message: 'Validation failed',
    });
    expect(result?.content[0]).toEqual({
      text: 'Validation failed\nprompt: prompt must be a string\ntone: tone must be a valid tone',
      type: 'text',
    });
    expect(result?.structuredContent).not.toHaveProperty('nextStepUrl');
  });

  it.each([
    {
      status: 401,
      title: 'Unauthorized',
      detail: 'Sign in again',
      code: 'unauthorized',
      route: getSettingsLandingPath('organization/agent-connections'),
    },
    {
      status: 403,
      title: 'Plan required',
      detail: 'Upgrade to Scale',
      code: 'plan_required',
      route: APP_ROUTES.SETTINGS.SUBSCRIPTION,
    },
    {
      status: 422,
      title: 'Insufficient credits',
      detail: 'Insufficient credits',
      code: 'insufficient_credits',
      route: APP_ROUTES.SETTINGS.CREDITS,
    },
    {
      status: 429,
      title: 'Too many requests',
      detail: 'Rate limit exceeded',
      code: 'rate_limited',
      route: undefined,
    },
  ])(
    'preserves $code when JSON:API source points at a request URL',
    ({ status, title, detail, code, route }) => {
      const result = toMcpToolErrorResult(
        new McpUpstreamError(detail, {
          body: {
            errors: [
              { title, detail, source: { pointer: '/v1/agent/tools/execute' } },
            ],
          },
          retryAfterSeconds: status === 429 ? 15 : undefined,
          status,
        }),
      );
      expect(result?.structuredContent.code).toBe(code);
      expect(result?.structuredContent.errors).toBeUndefined();
      expect(result?.structuredContent.nextStepUrl).toBe(
        route ? appUrl(route) : undefined,
      );
      expect(result?.structuredContent.retryAfterSeconds).toBe(
        status === 429 ? 15 : undefined,
      );
    },
  );

  it('returns approval_pending with the publishing approval queue', () => {
    const result = approvalPendingToolResult({
      id: 'apr-1',
      status: 'PENDING',
      toolName: 'create_post',
    });

    expect(result.isError).toBe(true);
    const inboxUrl = appUrl(
      `${APP_ROUTES.PUBLISHING.APPROVALS}?approval=mcp_approval%3Aapr-1`,
    );
    expect(result.structuredContent).toMatchObject({
      code: 'approval_pending',
      nextStepUrl: inboxUrl,
    });
    expect(result.structuredContent.message).toContain('requires approval');
    expect(result.structuredContent.approvalId).toBe('apr-1');
    expect(result.content[0].text).toContain(
      `Continue in Genfeed: ${inboxUrl}`,
    );
    expect(result.structuredContent).not.toHaveProperty('retryAfterSeconds');
    expect(result.structuredContent).not.toHaveProperty('estimatedCredits');
  });

  it('returns confirmation_required without queueing an approval', () => {
    const result = confirmationRequiredToolResult('create_scheduled_release');

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      code: 'confirmation_required',
      toolName: 'create_scheduled_release',
    });
    expect(result.structuredContent.message).toContain('Nothing was published');
    expect(result.structuredContent).not.toHaveProperty('approvalId');
    expect(result.structuredContent).not.toHaveProperty('nextStepUrl');
  });

  it('reports only the confirmed maximum in approval text', () => {
    const pricingSummary = 'Up to 174 credits. Unused credits are returned.';
    const approval = {
      id: 'apr-1',
      toolName: 'generate',
      status: 'PENDING' as const,
      generationQuote: {
        modelKey: 'model',
        isAvailable: true,
        credits: 174,
        maximumCredits: 174,
        pricingSummary,
      },
    };
    const result = approvalPendingToolResult(
      approval,
      generateApprovalCostEstimate(approval, { type: 'video' }),
    );
    expect(result.structuredContent).toMatchObject({
      maximumCredits: 174,
      pricingSummary,
    });
    expect(result.structuredContent.message).toContain(pricingSummary);
    expect(result.structuredContent.message).not.toContain('Estimated cost');
  });
  it('reports a zero estimate when the caller supplies one', () => {
    const result = approvalPendingToolResult(
      {
        id: 'apr-0',
        status: 'PENDING',
        toolName: 'transform_media',
      },
      { estimatedCredits: 0 },
    );

    expect(result.structuredContent.estimatedCredits).toBe(0);
    expect(result.structuredContent.message).toContain(
      'Estimated cost: 0 credits.',
    );
  });

  it('uses the pricing summary when the quote amount is not on the call', () => {
    const summary =
      'Cost comes from the approved quote_remix_generation quote.';
    const result = approvalPendingToolResult(
      {
        id: 'apr-q',
        status: 'PENDING',
        toolName: 'start_remix_generation',
      },
      { estimatedCredits: null, pricingSummary: summary },
    );

    expect(result.structuredContent).not.toHaveProperty('estimatedCredits');
    expect(result.structuredContent.pricingSummary).toBe(summary);
    expect(result.structuredContent.message).toContain(summary);
  });

  it('keeps ValidationPipe property errors and required arguments retryable', () => {
    const pipe = toMcpToolErrorResult(
      new HttpException(
        {
          errors: [
            {
              constraints: { isString: 'prompt must be a string' },
              property: 'prompt',
            },
          ],
          message: 'Validation failed',
        },
        HttpStatus.BAD_REQUEST,
      ),
    );

    expect(pipe?.structuredContent).toEqual({
      code: 'validation_failed',
      errors: [{ field: 'prompt', message: 'prompt must be a string' }],
      message: 'prompt must be a string',
    });
    expect(classifyMcpToolFailure({ message: 'videoId required' })).toEqual({
      code: 'validation_failed',
      errors: [{ field: 'videoId', message: 'videoId required' }],
      message: 'videoId required',
    });
  });

  it('reads Retry-After from an upstream 429 and ignores a generic 500', () => {
    expect(
      toMcpToolErrorResult({
        message: 'Too many requests',
        response: {
          data: {},
          headers: { get: () => '15' },
          status: 429,
        },
      })?.structuredContent,
    ).toMatchObject({
      code: 'rate_limited',
      retryAfterSeconds: 15,
    });
    expect(
      toMcpToolErrorResult(new Error('API down'))?.structuredContent,
    ).toBeUndefined();
    expect(
      classifyMcpToolFailure({ message: 'API down', status: 500 }),
    ).toBeNull();
  });

  it('answers a caller input mistake as a validation failure naming the field', () => {
    const result = toMcpToolErrorResult(
      new McpToolInputError('brandId applies only with articleId', 'brandId'),
    );

    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        code: 'validation_failed',
        errors: [
          { field: 'brandId', message: 'brandId applies only with articleId' },
        ],
      },
    });
    expect(result?.content[0].text).toBe(
      'brandId: brandId applies only with articleId',
    );
  });

  it.each([
    ['an input mistake', new McpToolInputError('bad', 'action'), true],
    [
      'an upstream 404',
      new McpUpstreamError('Failed to switch organization', { status: 404 }),
      true,
    ],
    [
      'an upstream 403',
      new McpUpstreamError('Failed to read', { status: 403 }),
      true,
    ],
    [
      'an upstream 500',
      new McpUpstreamError('Failed to read', { status: 500 }),
      false,
    ],
    ['an unexpected error', new Error('boom'), false],
  ])('treats %s as a refusal: %s', (_label, error, isRefusal) => {
    expect(isMcpToolRefusal(error)).toBe(isRefusal);
  });
});
