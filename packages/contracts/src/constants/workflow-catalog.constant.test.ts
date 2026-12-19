import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import { describe, expect, it } from 'vitest';
import { UNIFIED_MODEL_CATALOG } from './model-catalog.constant';
import { workflowCatalogProblems } from './workflow-catalog.constant';

function reel(model: string) {
  return {
    category: 'video',
    description: 'Two clips that share a frame.',
    edges: [
      {
        id: 'edge-start',
        source: 'frame-1',
        sourceHandle: 'value',
        target: 'clip',
        targetHandle: 'image',
      },
      {
        id: 'edge-end',
        source: 'frame-2',
        sourceHandle: 'value',
        target: 'clip',
        targetHandle: 'lastFrame',
      },
    ],
    key: 'two-frame-clip',
    label: 'Two frame clip',
    nodes: [
      {
        data: {
          config: { inputName: 'frame1', inputType: 'image', required: true },
          label: 'Frame 1',
        },
        id: 'frame-1',
        position: { x: 0, y: 0 },
        type: 'workflowInput',
      },
      {
        data: {
          config: { inputName: 'frame2', inputType: 'image', required: true },
          label: 'Frame 2',
        },
        id: 'frame-2',
        position: { x: 0, y: 120 },
        type: 'workflowInput',
      },
      {
        data: {
          config: { actionId: 'videoGen', parameters: { model } },
          label: 'Clip',
        },
        id: 'clip',
        position: { x: 350, y: 60 },
        type: 'genfeedAction',
      },
    ],
  };
}

describe('workflowCatalogProblems end frames', () => {
  it('refuses a lastFrame edge into a model with no end-frame input', () => {
    expect(
      workflowCatalogProblems(
        reel(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH),
      ),
    ).toEqual([
      `edge "edge-end" sends an end frame to "clip", but ${MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH} has no end-frame input`,
    ]);
  });

  it('accepts a lastFrame edge into a model that has one', () => {
    expect(
      workflowCatalogProblems(reel(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4)),
    ).toEqual([]);
  });

  it('holds for every pinned catalog workflow', () => {
    const offenders = WORKFLOW_CATALOG_DATA.flatMap((workflow) =>
      workflowCatalogProblems(workflow)
        .filter((problem) => problem.includes('no end-frame input'))
        .map((problem) => `${workflow.key}: ${problem}`),
    );

    expect(offenders).toEqual([]);
  });
});

describe('pinned catalog workflow models', () => {
  it('names only models that are still offered', () => {
    const models = new Map(
      UNIFIED_MODEL_CATALOG.map((entry) => [entry.key, entry.lifecycle]),
    );
    const offenders = WORKFLOW_CATALOG_DATA.flatMap((workflow) =>
      workflowCatalogProblems(workflow, { models })
        .filter((problem) => problem.includes('names the retired model'))
        .map((problem) => `${workflow.key}: ${problem}`),
    );

    expect(offenders).toEqual([]);
  });
});
