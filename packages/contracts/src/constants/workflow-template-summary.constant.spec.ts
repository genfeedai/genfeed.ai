import { describe, expect, it } from 'vitest';
import { WORKFLOW_CATALOG_DATA } from './workflow-catalog.generated';
import {
  estimateWorkflowTemplateCredits,
  summarizeWorkflowTemplate,
} from './workflow-template-summary.constant';

const template = (key: string) => {
  const found = WORKFLOW_CATALOG_DATA.find((workflow) => workflow.key === key);
  if (!found) throw new Error(`catalog workflow ${key} is missing`);
  return found;
};

describe('summarizeWorkflowTemplate', () => {
  it('lists the inputs, the output and the priced step of image-to-video', () => {
    const summary = summarizeWorkflowTemplate(template('image-to-video'));

    expect(summary.key).toBe('image-to-video');
    expect(summary.inputs.map((input) => input.key)).toEqual([
      'startImage',
      'endImage',
      'motionPrompt',
    ]);
    expect(summary.inputs[0]).toMatchObject({
      accepts: 'library-asset-id-or-url',
      required: true,
      type: 'image',
    });
    expect(summary.inputs[2]).not.toHaveProperty('accepts');
    expect(summary.inputs[2]?.defaultValue).toBe(
      'Smooth cinematic transition with subtle camera movement',
    );
    expect(summary.outputs).toEqual(['video']);
    expect(summary.mediaNodes).toEqual([
      {
        actionId: 'videoGen',
        aspectRatio: '16:9',
        duration: 8,
        model: 'veo-3.1-fast',
        nodeId: 'video-gen',
        resolution: '1080p',
      },
    ]);
    expect(summary.variations).toBe(1);
  });

  it('stays compact for every catalog workflow', () => {
    const size = WORKFLOW_CATALOG_DATA.map((workflow) =>
      JSON.stringify(summarizeWorkflowTemplate(workflow)),
    ).reduce((total, json) => total + json.length, 0);

    expect(size / WORKFLOW_CATALOG_DATA.length).toBeLessThan(1500);
  });

  it('counts variation branches', () => {
    const summary = summarizeWorkflowTemplate({
      key: 'three-covers',
      nodes: [1, 2, 3].map((index) => ({
        data: {
          config: {
            actionId: 'imageGen',
            parameters: { model: 'm' },
            variationIndex: index,
          },
        },
        id: `image-${index}`,
      })),
    });

    expect(summary.variations).toBe(3);
    expect(summary.mediaNodes.map((node) => node.variationIndex)).toEqual([
      1, 2, 3,
    ]);
  });
});

describe('estimateWorkflowTemplateCredits', () => {
  const summary = {
    mediaNodes: [
      { actionId: 'imageGen', model: 'a', nodeId: 'one', variationIndex: 1 },
      { actionId: 'imageGen', model: 'a', nodeId: 'two', variationIndex: 2 },
      { actionId: 'imageGen', model: 'a', nodeId: 'three', variationIndex: 3 },
    ],
    variations: 3,
  };

  it('adds up the priced steps and prices one variation', () => {
    expect(estimateWorkflowTemplateCredits(summary, () => 4)).toEqual({
      credits: 12,
      oneVariationCredits: 4,
      status: 'quoted',
      unpricedNodeIds: [],
    });
  });

  it('reports a partial price when a step cannot be priced', () => {
    const estimate = estimateWorkflowTemplateCredits(summary, (node) =>
      node.nodeId === 'two' ? null : 5,
    );

    expect(estimate).toMatchObject({
      credits: 10,
      status: 'partial',
      unpricedNodeIds: ['two'],
    });
  });

  it('never prices a step that has no model', () => {
    const estimate = estimateWorkflowTemplateCredits(
      {
        mediaNodes: [{ actionId: 'imageGen', nodeId: 'x' }],
        variations: 1,
      },
      () => 9,
    );

    expect(estimate).toEqual({
      credits: null,
      status: 'unavailable',
      unpricedNodeIds: ['x'],
    });
  });

  it('is free when no step spends credits', () => {
    expect(
      estimateWorkflowTemplateCredits(
        { mediaNodes: [], variations: 1 },
        () => 1,
      ),
    ).toEqual({ credits: 0, status: 'free', unpricedNodeIds: [] });
  });
});
