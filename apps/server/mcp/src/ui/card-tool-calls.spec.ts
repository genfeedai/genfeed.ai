import {
  resolveMcpCatalogCall,
  rewriteSeparateToolReferences,
  separateToolExecutes,
} from '@genfeedai/actions';
import {
  buildBriefGenerateOnePrompt,
  buildBriefGenerateVersionsPrompt,
} from '@genfeedai/contracts/constants';
import { cardMessage, cardToolCall } from '@mcp/ui/card-tool-calls';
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

describe('cardMessage', () => {
  it.each([
    buildBriefGenerateOnePrompt('brief_ab12'),
    buildBriefGenerateVersionsPrompt('brief_ab12', 3),
  ])('names the listed tools, as the server words it', (prompt) => {
    const message = cardMessage(prompt, true);

    expect(prompt).toContain('generate_media(');
    expect(message).not.toContain('generate_media');
    expect(message).toBe(rewriteSeparateToolReferences(prompt));
    expect(cardMessage(prompt, false)).toBe(prompt);
  });
});
