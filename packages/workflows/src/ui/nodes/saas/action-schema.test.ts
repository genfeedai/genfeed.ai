import type { GenfeedActionDefinition } from '@genfeedai/actions';
import { describe, expect, it } from 'vitest';
import {
  createActionVisualDefinition,
  readActionObjectSchema,
  selectOnNodeProperties,
} from './action-schema';

const action: GenfeedActionDefinition = {
  approval: 'none',
  authorization: 'user',
  completionMode: 'synchronous',
  credits: { amount: 1, mode: 'fixed' },
  description: 'Creates one media result.',
  id: 'test.action',
  idempotency: 'run-node',
  inputSchema: {
    properties: {
      durationSeconds: { type: 'number' },
      prompt: { type: 'string' },
      referenceImages: { items: { type: 'string' }, type: 'array' },
    },
    required: ['prompt'],
    type: 'object',
  },
  label: 'Test Action',
  outputSchema: {
    properties: {
      imageUrl: { type: 'string' },
      score: { type: 'number' },
    },
    type: 'object',
  },
  visibility: 'workflow',
  workflowCategory: 'ai',
  workflowIcon: 'Sparkles',
};

describe('action schema visual adapter', () => {
  it('derives action-specific handles and presentation from the catalog', () => {
    expect(createActionVisualDefinition(action)).toEqual({
      category: 'ai',
      icon: 'Sparkles',
      inputs: [
        {
          id: 'prompt',
          label: 'Prompt',
          multiple: false,
          optional: false,
          required: true,
          type: 'text',
        },
        {
          id: 'referenceImages',
          label: 'Reference Images',
          multiple: true,
          optional: true,
          required: false,
          type: 'image',
        },
      ],
      label: 'Test Action',
      outputs: [
        {
          id: 'imageUrl',
          label: 'Image Url',
          multiple: false,
          optional: false,
          required: false,
          type: 'image',
        },
      ],
    });
  });

  it('collapses fat object outputs to one typed port', () => {
    const definition = createActionVisualDefinition({
      ...action,
      inputSchema: {
        properties: { state: { type: 'object' } },
        required: ['state'],
        type: 'object',
      },
      outputSchema: {
        properties: {
          accountLabel: { type: 'string' },
          credentialId: { type: 'string' },
          outcome: { type: 'string' },
          platform: { type: 'string' },
          postId: { type: 'string' },
          score: { type: 'number' },
          slotKey: { type: 'string' },
        },
        required: ['credentialId', 'platform', 'accountLabel', 'slotKey'],
        type: 'object',
      },
    });

    expect(definition.inputs.map((handle) => handle.id)).toEqual(['state']);
    expect(definition.outputs).toEqual([
      {
        id: 'output',
        label: 'Output',
        multiple: false,
        optional: false,
        required: false,
        type: 'object',
      },
    ]);
  });

  it('unwraps nullable action properties without losing the field', () => {
    const schema = readActionObjectSchema({
      properties: {
        topic: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      },
      type: 'object',
    });

    expect(schema.properties.topic).toEqual({
      anyOf: [{ type: 'string' }, { type: 'null' }],
    });
  });

  it('does not expose brandId as a connectable input handle', () => {
    const definition = createActionVisualDefinition({
      ...action,
      inputSchema: {
        properties: { brandId: { type: 'string' } },
        required: ['brandId'],
        type: 'object',
      },
      outputSchema: {
        properties: {
          brandId: { type: 'string' },
          label: { type: 'string' },
        },
        type: 'object',
      },
    });

    expect(definition.inputs).toEqual([]);
    expect(definition.outputs.map((handle) => handle.id)).toEqual(['brandId']);
  });

  it('keeps content-loop analytics, trend, brand, and publish ports', () => {
    const trend = createActionVisualDefinition({
      ...action,
      inputSchema: {
        properties: {
          checkFrequency: { type: 'string' },
          keywords: { items: { type: 'string' }, type: 'array' },
          minViralScore: { type: 'number' },
          platform: { type: 'string' },
          topic: { type: 'string' },
        },
        type: 'object',
      },
      outputSchema: {
        properties: {
          topic: { type: 'string' },
          videoUrl: { type: 'string' },
          viralScore: { type: 'number' },
        },
        type: 'object',
      },
    });
    const publish = createActionVisualDefinition({
      ...action,
      inputSchema: {
        properties: {
          brand: { type: 'string' },
          caption: { type: 'string' },
          media: { type: 'string' },
          schedule: { type: 'object' },
        },
        type: 'object',
      },
      outputSchema: {
        properties: { status: { type: 'string' } },
        type: 'object',
      },
    });

    expect(trend.inputs.map((handle) => handle.id)).toEqual([
      'keywords',
      'platform',
      'topic',
    ]);
    expect(trend.outputs.map((handle) => handle.id)).toEqual([
      'topic',
      'videoUrl',
    ]);
    expect(publish.inputs.map((handle) => handle.id)).toEqual([
      'brand',
      'caption',
      'media',
      'schedule',
    ]);
  });

  it('keeps the ids a comment trigger hands to reply and DM steps connectable', () => {
    const reply = createActionVisualDefinition({
      ...action,
      inputSchema: {
        properties: {
          brandId: { type: 'string' },
          conversationId: { type: 'string' },
          credentialId: { type: 'string' },
          isAutoSendEnabled: { type: 'boolean' },
          platform: { type: 'string' },
          postId: { type: 'string' },
          text: { type: 'string' },
        },
        type: 'object',
      },
    });
    const dm = createActionVisualDefinition({
      ...action,
      inputSchema: {
        properties: {
          conversationId: { type: 'string' },
          platform: { type: 'string' },
          recipientId: { type: 'string' },
          text: { type: 'string' },
        },
        type: 'object',
      },
    });

    expect(reply.inputs.map((handle) => handle.id)).toEqual([
      'conversationId',
      'platform',
      'postId',
      'text',
    ]);
    expect(dm.inputs.map((handle) => handle.id)).toEqual([
      'conversationId',
      'platform',
      'recipientId',
      'text',
    ]);
  });

  it('picks a compact set of on-node fields and skips identity or media', () => {
    expect(
      Object.keys(
        selectOnNodeProperties({
          properties: {
            brandId: { type: 'string' },
            credentialId: { type: 'string' },
            image: { type: 'string' },
            limit: { type: 'integer' },
            platform: { type: 'string' },
            query: { type: 'string' },
            username: { type: 'string' },
          },
          type: 'object',
        }),
      ),
    ).toEqual(['query', 'username', 'platform', 'limit']);
  });
});
