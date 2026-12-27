import {
  publishingPaymentMessage,
  publishingPaymentUrl,
} from '@genfeedai/contracts/api-types/contracts/publishing-payment.contract';
import {
  xPostingBillingMessage,
  xPostingBillingUrl,
} from '@genfeedai/contracts/api-types/contracts/x-posting-billing.contract';
import { toSeparateToolResult } from '@mcp/services/separate-tool-result.util';
import { accountToolText } from '@mcp/shared/utils/tool-result-text.util';
import {
  firstPaymentRequiredToolResult,
  mcpToolErrorResult,
  toMcpToolErrorResult,
} from '@mcp/tools/mcp-tool-error';

const SALE =
  /\$\d|\bpay\b|\bbuy\b|payment|top.?up|\/onboarding\/plans|\/settings\//i;
const APP = 'https://app.genfeed.ai';

function text(result: unknown): string {
  return JSON.stringify(result);
}

describe('toSeparateToolResult', () => {
  it.each([
    ['a first payment', firstPaymentRequiredToolResult('acme')],
    [
      'an empty wallet',
      toMcpToolErrorResult(new Error('Insufficient credits: buy more')),
    ],
    [
      'an X post',
      toMcpToolErrorResult(
        new Error(
          xPostingBillingMessage({
            hasLink: true,
            url: xPostingBillingUrl(APP),
          }),
        ),
      ),
    ],
  ])('says credits are needed, and sells none, for %s', (_what, refusal) => {
    if (!refusal) throw new Error('Expected a refusal');
    const result = toSeparateToolResult(refusal, 'generate_image');

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      code: 'insufficient_credits',
      message: 'You need credits for this.',
    });
    expect(text(result)).not.toContain('http');
    expect(text(result)).not.toMatch(SALE);
  });

  it('keeps the reason when a module is switched off', () => {
    const refusal = mcpToolErrorResult({
      code: 'plan_required',
      message: 'This organization does not have access to turbo.',
    });
    expect(
      toSeparateToolResult(refusal, 'write_content_batch').structuredContent,
    ).toMatchObject({
      message: 'This organization does not have access to turbo.',
    });
  });

  it('rewords the payment line of the account', () => {
    const account = accountToolText(
      { profile: { needsFirstPayment: true, organizationSlug: 'acme' } },
      { appUrl: APP },
    );
    expect(account).toContain('Pay $5');

    const result = toSeparateToolResult(
      { content: [{ text: account, type: 'text' }] },
      'get_account',
    );

    expect(text(result)).toContain('needs credits');
    expect(text(result)).not.toMatch(SALE);
  });

  it('rewords a payment diagnostic inside a result that worked', () => {
    const result = toSeparateToolResult(
      {
        content: [],
        structuredContent: {
          data: [
            {
              correctiveAction:
                'Pick a plan or buy credits. Publishing starts with the first payment.',
              message: publishingPaymentMessage(publishingPaymentUrl('acme')),
            },
          ],
        },
      },
      'get_brand_publishing_readiness',
    );
    expect(text(result)).not.toMatch(SALE);
    expect(text(result)).not.toContain('http');
    expect(text(result)).toContain('Your drafts stay saved.');
  });

  it('never changes what a person wrote', () => {
    const data = {
      caption: 'Pay $5 and buy credits. Upgrade to Pro. See get_content.',
      url: 'https://example.com/agent?settings=organization%2Fcredits',
    };
    const result = toSeparateToolResult(
      { content: [], structuredContent: { data } },
      'get_posts',
    );
    expect(result.structuredContent).toEqual({ data });
  });

  it('names the called tool in a refusal', () => {
    const result = toSeparateToolResult(
      mcpToolErrorResult({
        code: 'confirmation_required',
        message: 'Call control_scheduled_release again with confirmed true.',
        toolName: 'control_scheduled_release',
      }),
      'publish_post_now',
    );
    expect(result.structuredContent).toMatchObject({
      toolName: 'publish_post_now',
    });
    expect(text(result)).not.toContain('control_scheduled_release');
  });
});
