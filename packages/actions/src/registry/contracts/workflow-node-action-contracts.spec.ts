import { describe, expect, it } from 'vitest';
import { getWorkflowNodeActionContract } from './workflow-node-action-contracts';

function inputProperty(actionId: string, field: string): unknown {
  const schema = getWorkflowNodeActionContract(actionId)?.inputSchema as
    | { properties?: Record<string, unknown> }
    | undefined;
  return schema?.properties?.[field];
}

describe('workflow node action contracts', () => {
  it.each([
    ['publish', 'addWatermark'],
    ['publish', 'monetization'],
    ['effect-captions', 'generateChapters'],
    ['effect-captions', 'includeHashtags'],
    ['videoQa', 'isContactSheetEnabled'],
  ])('%s.%s is a plain boolean, not the end card switch', (actionId, field) => {
    expect(inputProperty(actionId, field)).toEqual({ type: 'boolean' });
  });

  it('accepts both aspect ratio spellings on videoGen', () => {
    // Catalog workflows author the provider field name; the contract rejects
    // undeclared fields, so a missing entry fails every run of them.
    expect(inputProperty('videoGen', 'aspect_ratio')).toBeDefined();
    expect(inputProperty('videoGen', 'aspectRatio')).toBeDefined();
  });

  it('keeps the brand end card switch on videoStitch, on by default', () => {
    expect(inputProperty('videoStitch', 'isEndCardEnabled')).toMatchObject({
      default: true,
      title: 'Brand end card',
      type: 'boolean',
    });
  });

  it('gives postReply an Auto-send switch, on by default', () => {
    expect(inputProperty('postReply', 'isAutoSendEnabled')).toMatchObject({
      default: true,
      description: expect.stringContaining(
        'YouTube replies always wait in the Inbox for approval.',
      ),
      title: 'Auto-send',
      type: 'boolean',
    });
  });

  it('reports whether postReply sent, drafted or skipped the reply', () => {
    const output = getWorkflowNodeActionContract('postReply')?.outputSchema as {
      properties?: Record<string, unknown>;
    };

    expect(output.properties?.status).toMatchObject({
      enum: ['drafted', 'sent', 'skipped'],
    });
    // A drafted or skipped reply says why; the output allows no unknown fields.
    expect(output.properties?.reason).toEqual({ type: 'string' });
  });
});
