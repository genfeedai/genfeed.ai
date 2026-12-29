import { describe, expect, it } from 'vitest';
import { MODEL_KEYS } from './model-keys.constant';
import { WORKFLOW_CATALOG_DATA } from './workflow-catalog.generated';
import {
  estimateWorkflowTemplateCredits,
  searchWorkflowTemplates,
  summarizeWorkflowTemplate,
} from './workflow-template-summary.constant';

const template = (key: string) => {
  const found = WORKFLOW_CATALOG_DATA.find((workflow) => workflow.key === key);
  if (!found) throw new Error(`catalog workflow ${key} is missing`);
  return found;
};

describe('summarizeWorkflowTemplate', () => {
  it('never selects standard Kling 4.0 on a template run', () => {
    const offenders = WORKFLOW_CATALOG_DATA.filter((workflow) =>
      summarizeWorkflowTemplate(workflow).mediaNodes.some(
        (node) => node.model === MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
      ),
    ).map((workflow) => workflow.key);

    expect(offenders).toEqual([]);
  });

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
        model: 'alibaba/happywan',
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

  it('is not free when only a step outside the media list spends credits', () => {
    const none = { mediaNodes: [], variations: 1 };

    expect(
      estimateWorkflowTemplateCredits(none, () => null, [
        { credits: null, nodeId: 'lip-sync' },
      ]),
    ).toEqual({
      credits: null,
      status: 'unavailable',
      unpricedNodeIds: ['lip-sync'],
    });
    expect(
      estimateWorkflowTemplateCredits(none, () => null, [
        { credits: 3, nodeId: 'write' },
      ]),
    ).toMatchObject({ credits: 3, status: 'quoted' });
  });

  it('adds the other paid steps to the media steps, per variation too', () => {
    expect(
      estimateWorkflowTemplateCredits(summary, () => 4, [
        { credits: 2, nodeId: 'write' },
        { credits: 1, nodeId: 'edit-two', variationIndex: 2 },
      ]),
    ).toMatchObject({ credits: 15, oneVariationCredits: 6, status: 'quoted' });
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

describe('searchWorkflowTemplates', () => {
  const read = (workflow: (typeof WORKFLOW_CATALOG_DATA)[number]) => ({
    category: workflow.category,
    description: workflow.description,
    key: workflow.key,
    name: workflow.label,
  });
  const search = (query: string | undefined) =>
    searchWorkflowTemplates(WORKFLOW_CATALOG_DATA, query, read).map(
      (workflow) => workflow.key,
    );

  it('finds the thumbnail workflow from "youtube thumbnail", ahead of the other thumbnail workflows', () => {
    const keys = search('youtube thumbnail');

    expect(keys[0]).toBe('youtube-thumbnail-script');
    expect(keys).toEqual(
      expect.arrayContaining([
        'youtube-livestream-thumbnail',
        'youtube-recap-thumbnail',
      ]),
    );
  });

  it('finds the staged UGC demo first for "ugc video", ahead of the avatar lip-sync workflows', () => {
    expect(search('ugc video')[0]).toBe('ugc-product-demo');
    expect(search('ugc video ad')).toEqual([
      'ugc-product-demo',
      'ugc-talking-video',
    ]);
  });

  it('finds the singular catalog word from a plural query', () => {
    expect(search('youtube thumbnails')[0]).toBe('youtube-thumbnail-script');
  });

  it('needs every word of the query to match', () => {
    expect(search('youtube thumbnail xylophone')).toEqual([]);
  });

  it('ignores case and punctuation', () => {
    expect(search('  YouTube, Thumbnail! ')[0]).toBe(
      'youtube-thumbnail-script',
    );
  });

  it('keeps the whole catalog for an empty query', () => {
    expect(search(undefined)).toHaveLength(WORKFLOW_CATALOG_DATA.length);
    expect(search('   ')).toHaveLength(WORKFLOW_CATALOG_DATA.length);
  });
});
