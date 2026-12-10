import { describe, expect, it } from 'vitest';
import { normalizeMediaResponse } from './media-response.util';

const response = {
  id: 'media-call',
  model: 'judge-version',
  status: 'completed',
  usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30, cost: 0.01 },
  output: [
    {
      type: 'reasoning',
      content: [{ type: 'text', text: 'private reasoning' }],
    },
    {
      type: 'message',
      content: [{ type: 'output_text', text: '{"score":7}' }],
    },
  ],
};
describe('native media response boundary', () => {
  it('preserves actual usage and the served model without mixing reasoning into the answer', () => {
    const result = normalizeMediaResponse(response);
    expect(result.choices[0].message.content).toBe('{"score":7}');
    expect(result.model).toBe('judge-version');
    expect(result.usage).toEqual({
      prompt_tokens: 10,
      completion_tokens: 20,
      total_tokens: 30,
      cost: 0.01,
    });
  });
  it('cannot accept a complete-looking JSON answer from a truncated response', () => {
    expect(
      normalizeMediaResponse({ ...response, status: 'incomplete' }).choices[0]
        .message.content,
    ).toBeNull();
  });
  it('rejects missing usage instead of claiming a free successful call', () => {
    expect(() =>
      normalizeMediaResponse({ ...response, usage: undefined }),
    ).toThrow();
  });
});
