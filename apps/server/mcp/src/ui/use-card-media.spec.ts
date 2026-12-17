import type { McpCard } from '@mcp/shared/interfaces/mcp-app.interface';
import { mergeFresh } from '@mcp/ui/use-card-media';
import { describe, expect, it } from 'vitest';

describe('mergeFresh', () => {
  const baseCard: McpCard = {
    date: '',
    description: 'Approved campaign hero',
    id: 'img-1',
    isPending: true,
    kind: 'image',
    platform: '',
    promptFacts: [
      { label: 'Intent', value: 'Show marketer confidence' },
      { label: 'Subject', value: 'Composed woman in a charcoal blazer' },
    ],
    status: 'PROCESSING',
    title: 'Marketer portrait',
  };

  it('preserves structured promptFacts and merges descriptions when a polled job finishes', () => {
    const fresh: McpCard = {
      date: '',
      description: 'Final render ready',
      id: 'img-1',
      isPending: false,
      kind: 'image',
      platform: '',
      status: 'GENERATED',
      title: 'Image',
      url: 'https://cdn.genfeed.ai/img-1.png',
    };

    const merged = mergeFresh(baseCard, baseCard, fresh);

    expect(merged.promptFacts).toEqual(baseCard.promptFacts);
    expect(merged.description).toBe(
      'Approved campaign hero\nFinal render ready',
    );
    expect(merged.url).toBe('https://cdn.genfeed.ai/img-1.png');
  });
});
