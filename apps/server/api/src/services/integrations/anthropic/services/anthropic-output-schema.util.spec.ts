import { toAnthropicOutputSchema } from '@api/services/integrations/anthropic/services/anthropic-output-schema.util';
import { describe, expect, it } from 'vitest';

describe('toAnthropicOutputSchema', () => {
  it('drops the constraints Claude structured outputs reject, at every depth', () => {
    const schema = {
      properties: {
        claims: {
          items: {
            properties: {
              reasons: { minLength: 1, type: 'string' },
              score: { maximum: 1, minimum: 0, type: 'number' },
            },
            required: ['reasons', 'score'],
            type: 'object',
          },
          minItems: 1,
          type: 'array',
        },
      },
      required: ['claims'],
      type: 'object',
    };

    expect(toAnthropicOutputSchema(schema)).toEqual({
      additionalProperties: false,
      properties: {
        claims: {
          items: {
            additionalProperties: false,
            properties: {
              reasons: { type: 'string' },
              score: { type: 'number' },
            },
            required: ['reasons', 'score'],
            type: 'object',
          },
          type: 'array',
        },
      },
      required: ['claims'],
      type: 'object',
    });
  });

  it('keeps a property whose name is a constraint keyword', () => {
    const result = toAnthropicOutputSchema({
      properties: { pattern: { type: 'string' } },
      type: 'object',
    });

    expect(result).toEqual({
      additionalProperties: false,
      properties: { pattern: { type: 'string' } },
      type: 'object',
    });
  });
});
