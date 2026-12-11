import { z } from 'zod';
import type { OpenRouterChatCompletionResponse } from '../dto/openrouter.dto';

const responseSchema = z.object({
  id: z.string().min(1),
  model: z.string().optional(),
  status: z.enum(['completed', 'incomplete', 'failed']),
  output: z.array(
    z.object({
      type: z.string(),
      content: z
        .array(z.object({ type: z.string(), text: z.string().optional() }))
        .optional(),
    }),
  ),
  usage: z.object({
    input_tokens: z.number().nonnegative(),
    output_tokens: z.number().nonnegative(),
    total_tokens: z.number().nonnegative(),
    cost: z.number().nonnegative().optional(),
  }),
});

export function normalizeMediaResponse(
  raw: unknown,
): OpenRouterChatCompletionResponse {
  const response = responseSchema.parse(raw);
  const text = response.output
    .filter((item) => item.type === 'message')
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === 'output_text')
    .map((part) => part.text ?? '')
    .join('');
  return {
    id: response.id,
    model: response.model,
    choices: [
      {
        finish_reason:
          response.status === 'completed'
            ? 'stop'
            : response.status === 'incomplete'
              ? 'length'
              : 'error',
        message: {
          role: 'assistant',
          content: response.status === 'completed' ? text : null,
        },
      },
    ],
    usage: {
      prompt_tokens: response.usage.input_tokens,
      completion_tokens: response.usage.output_tokens,
      total_tokens: response.usage.total_tokens,
      ...(response.usage.cost === undefined
        ? {}
        : { cost: response.usage.cost }),
    },
  };
}
