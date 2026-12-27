import {
  resolveMcpCatalogCall,
  separateToolExecutes,
} from '@genfeedai/actions';
import { cardToolCall, replyFor } from '@mcp/ui/card-tool-calls';
import { jobStatusCall } from '@mcp/ui/use-card-media';

const calls = [
  jobStatusCall('job-1', 'acme'),
  {
    arguments: { action: 'posts', input: { postId: 'post-1' } },
    name: 'get_content',
  },
  {
    arguments: { action: 'organizations', organization: 'acme' },
    name: 'get_context',
  },
];

describe('cardToolCall', () => {
  it.each(calls)(
    'names the tool $name stands for where each operation is a tool',
    (call) => {
      const separate = cardToolCall(call, true);
      const { organization: _organization, ...merged } = call.arguments;

      expect(separateToolExecutes(separate.name)).toBe(
        resolveMcpCatalogCall(call.name, merged, () => false)?.executionName,
      );
      expect(separate.arguments).toEqual({
        ...('input' in call.arguments ? call.arguments.input : {}),
        ...(call.arguments.organization ? { organization: 'acme' } : {}),
      });
    },
  );

  it('keeps the merged call on the other endpoints', () => {
    expect(cardToolCall(calls[0], false)).toEqual(calls[0]);
  });

  it('keeps a call that has one name everywhere', () => {
    const answer = {
      arguments: { approvalId: 'approval-1', decision: 'approve' },
      name: 'answer_approval',
    };
    expect(cardToolCall(answer, true)).toEqual(answer);
  });
});

describe('replyFor', () => {
  const button = (label: string) =>
    ({ kind: 'follow_up', label, prompt: 'Tool text with asset-1' }) as const;

  it('gives a short sentence to type, never the tool text of the button', () => {
    expect(replyFor(button('Generate one'))).toBe(
      'Yes, make one version with Genfeed',
    );
    expect(replyFor(button('Save draft'), 'Version 2')).toBe(
      'Genfeed: save draft, Version 2',
    );
    // A model keeps the spelling of its name.
    expect(replyFor(button('Use Veo 3'))).toBe('Genfeed: use Veo 3');
    expect(
      replyFor(
        { brandId: 'brand-1', kind: 'select_brand', label: 'Select' },
        'Acme Labs',
      ),
    ).toBe('Use the brand Acme Labs');
  });
});
