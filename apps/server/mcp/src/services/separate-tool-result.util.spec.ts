import { McpApprovalStatus } from '@genfeedai/contracts';
import {
  publishingPaymentMessage,
  publishingPaymentUrl,
} from '@genfeedai/contracts/api-types/contracts/publishing-payment.contract';
import {
  xPostingBillingMessage,
  xPostingBillingUrl,
} from '@genfeedai/contracts/api-types/contracts/x-posting-billing.contract';
import { toSeparateToolResult } from '@mcp/services/separate-tool-result.util';
import type { McpApprovalResource } from '@mcp/shared/interfaces/approval.interface';
import { accountToolText } from '@mcp/shared/utils/tool-result-text.util';
import {
  approvalPendingToolResult,
  firstPaymentRequiredToolResult,
  mcpToolErrorResult,
  toMcpToolErrorResult,
} from '@mcp/tools/mcp-tool-error';
import { withApprovalCard } from '@mcp/ui/card-data';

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

  describe('an approval that waits for a person', () => {
    const pending = (status: McpApprovalStatus = McpApprovalStatus.PENDING) =>
      withApprovalCard(
        approvalPendingToolResult({
          id: 'approval-1',
          status,
          toolName: 'create_scheduled_release',
        } as McpApprovalResource),
      );

    it('is no error, so ChatGPT draws its card, and says nothing ran', () => {
      const result = toSeparateToolResult(pending(), 'schedule_post');

      expect(result.isError).toBeUndefined();
      expect(result.structuredContent).toMatchObject({
        approvalId: 'approval-1',
        code: 'approval_pending',
        genfeedCards: { isApproval: true },
        toolName: 'schedule_post',
      });
      const said = [
        (result.content[0] as { text: string }).text,
        (result.structuredContent as { message: string }).message,
      ];
      for (const words of said) {
        expect(words).toMatch(
          /^Not done yet: a person must approve this first\. Nothing has been scheduled, posted or charged\./,
        );
        expect(words).toContain('do not make this call again while it waits');
      }
    });

    it('keeps the posts on its card as the person wrote them', () => {
      const caption = 'New today. Upgrade to Pro now. See get_content.';
      const result = pending();
      const shown = toSeparateToolResult(
        {
          ...result,
          structuredContent: { ...result.structuredContent, batch: caption },
        },
        'schedule_post',
      );
      expect(shown.structuredContent).toMatchObject({ batch: caption });
    });

    it.each(['answer_approval', 'resolve_approval'])(
      'stays an error as the answer of %s, so the card never reads it as done',
      (toolName) => {
        expect(toSeparateToolResult(pending(), toolName).isError).toBe(true);
      },
    );

    it('stays an error when the approval no longer waits', () => {
      const result = pending(McpApprovalStatus.DECLINED);
      expect(toSeparateToolResult(result, 'schedule_post').isError).toBe(true);
    });
  });
});
