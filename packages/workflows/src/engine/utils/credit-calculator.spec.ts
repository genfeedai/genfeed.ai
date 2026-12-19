import { getActionDefinition } from '@genfeedai/actions';
import { describe, expect, it } from 'vitest';
import type { ExecutableNode } from '../types';
import { createExecutableActionNode } from './action-node';
import {
  DEFAULT_CREDIT_COSTS,
  filterByBudget,
  getNodeCreditCost,
} from './credit-calculator';

function makeNode(
  id: string,
  type: string,
  overrides: Partial<ExecutableNode> = {},
): ExecutableNode {
  if (getActionDefinition(type)) {
    return {
      ...createExecutableActionNode({
        actionId: type,
        id,
        label: id,
        parameters: overrides.config ?? {},
      }),
      ...overrides,
      config: {
        actionId: type,
        parameters: overrides.config ?? {},
      },
      type: 'genfeedAction',
    };
  }

  return {
    config: {},
    id,
    inputs: [],
    label: id,
    type,
    ...overrides,
  };
}

describe('getNodeCreditCost', () => {
  it('should return default cost for known node types', () => {
    expect(getNodeCreditCost('imageGen')).toBe(5);
    expect(getNodeCreditCost('videoGen')).toBe(10);
    expect(getNodeCreditCost('upscale')).toBe(2);
    expect(getNodeCreditCost('effect-captions')).toBe(0);
    expect(getNodeCreditCost('talkingHeadScript')).toBe(3);
  });

  it('should return 0 for unknown node types', () => {
    expect(getNodeCreditCost('unknownType')).toBe(0);
    expect(getNodeCreditCost('')).toBe(0);
  });

  it('should return 0 for free node types', () => {
    expect(getNodeCreditCost('output-webhook')).toBe(0);
    expect(getNodeCreditCost('control-branch')).toBe(0);
    expect(getNodeCreditCost('brand')).toBe(0);
    expect(getNodeCreditCost('publish')).toBe(0);
    expect(getNodeCreditCost('input-video')).toBe(0);
  });

  it('should use custom cost when provided', () => {
    expect(getNodeCreditCost('imageGen', { imageGen: 99 })).toBe(99);
  });

  it('should fall back to default if custom cost does not cover the type', () => {
    expect(getNodeCreditCost('imageGen', { upscale: 99 })).toBe(5);
  });
});

describe('filterByBudget', () => {
  it('should include all nodes when budget is sufficient', () => {
    const nodes = [
      makeNode('n1', 'effect-captions'),
      makeNode('n2', 'upscale'),
    ];
    const edges = [{ source: 'n1', target: 'n2' }];

    const result = filterByBudget(nodes, edges, 100);

    expect(result).toHaveLength(2);
    expect(result.map((n) => n.id)).toEqual(['n1', 'n2']);
  });

  it('should exclude nodes when budget is exceeded', () => {
    const nodes = [makeNode('n1', 'videoGen'), makeNode('n2', 'imageGen')];
    const edges = [{ source: 'n1', target: 'n2' }];

    // videoGen=10, only 10 credits => n1 fits but n2 (5) would make 15
    const result = filterByBudget(nodes, edges, 10);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('n1');
  });

  it('should return empty array when no nodes fit the budget', () => {
    const nodes = [makeNode('n1', 'videoGen')];

    const result = filterByBudget(nodes, [], 5);

    expect(result).toHaveLength(0);
  });

  it('should process nodes in topological order', () => {
    // n1->n2->n3, each costs 5
    const nodes = [
      makeNode('n1', 'imageGen'),
      makeNode('n2', 'imageGen'),
      makeNode('n3', 'imageGen'),
    ];
    const edges = [
      { source: 'n1', target: 'n2' },
      { source: 'n2', target: 'n3' },
    ];

    // Budget allows only 2 nodes (5+5=10)
    const result = filterByBudget(nodes, edges, 10);

    expect(result).toHaveLength(2);
    expect(result[0].id).toBe('n1');
    expect(result[1].id).toBe('n2');
  });

  it('should handle nodes with no edges', () => {
    const nodes = [
      makeNode('n1', 'effect-captions'),
      makeNode('n2', 'effect-captions'),
    ];

    const result = filterByBudget(nodes, [], 100);

    expect(result).toHaveLength(2);
  });

  it('should use custom costs', () => {
    const nodes = [makeNode('n1', 'effect-captions')];

    // Default caption = 1, custom = 200
    const result = filterByBudget(nodes, [], 50, { 'effect-captions': 200 });

    expect(result).toHaveLength(0);
  });
});

describe('DEFAULT_CREDIT_COSTS', () => {
  it('should have expected values for AI node types', () => {
    expect(DEFAULT_CREDIT_COSTS.imageGen).toBe(5);
    expect(DEFAULT_CREDIT_COSTS.videoGen).toBe(10);
    expect(DEFAULT_CREDIT_COSTS.talkingHeadScript).toBe(3);
  });

  it('should have zero cost for free node types', () => {
    expect(DEFAULT_CREDIT_COSTS.brand).toBe(0);
    expect(DEFAULT_CREDIT_COSTS.brandAsset).toBe(0);
    expect(DEFAULT_CREDIT_COSTS.brandContext).toBe(0);
    expect(DEFAULT_CREDIT_COSTS['control-branch']).toBe(0);
    expect(DEFAULT_CREDIT_COSTS.publish).toBe(0);
    expect(DEFAULT_CREDIT_COSTS['input-video']).toBe(0);
    expect(DEFAULT_CREDIT_COSTS['output-webhook']).toBe(0);
  });

  it('should have expected values for processing node types', () => {
    expect(DEFAULT_CREDIT_COSTS.upscale).toBe(2);
  });

  it.each([
    ['iterativeSeoRefine', 15],
    ['reframe', 3],
    ['talkingHeadScript', 3],
    ['textToSpeech', 3],
    ['effect-captions', 0],
    ['llm', 0],
    ['process-resize', 0],
    ['process-transform', 0],
    ['socialRead', 0],
    ['videoFrameExtract', 0],
    ['videoQa', 0],
    ['videoStitch', 0],
  ])('prices %s at what it charges: %i', (actionId, credits) => {
    expect(DEFAULT_CREDIT_COSTS[actionId]).toBe(credits);
  });
});
