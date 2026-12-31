import {
  catalogWorkflowProblems,
  loadCatalogWorkflowTemplates,
} from '@api/collections/workflows/templates/workflow-catalog';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { MCP_RUNNABLE_WORKFLOWS } from '@genfeedai/actions';
import {
  isOfferedCatalogWorkflow,
  type WorkflowCatalogWorkflow,
} from '@genfeedai/contracts/constants/workflow-catalog.constant';
import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import { describe, expect, it, vi } from 'vitest';

const WORKFLOW: WorkflowCatalogWorkflow = {
  category: 'generation',
  description: 'Makes one image.',
  edges: [{ id: 'e1', source: 'in', target: 'gen' }],
  key: 'one-image',
  label: 'One Image',
  nodes: [
    {
      data: {
        config: { inputName: 'prompt', inputType: 'text' },
        label: 'Prompt',
      },
      id: 'in',
      position: { x: 0, y: 0 },
      type: 'workflowInput',
    },
    {
      data: {
        config: { actionId: 'imageGen', parameters: {} },
        label: 'Image',
      },
      id: 'gen',
      position: { x: 300, y: 0 },
      type: 'genfeedAction',
    },
  ],
};

describe('pinned workflow catalog', () => {
  it('holds only workflows this build can run', () => {
    expect(WORKFLOW_CATALOG_DATA.length).toBeGreaterThan(0);
    for (const workflow of WORKFLOW_CATALOG_DATA) {
      expect(catalogWorkflowProblems(workflow), workflow.key).toEqual([]);
    }
  });

  it('reaches the template list under the key and label of each file', () => {
    for (const workflow of WORKFLOW_CATALOG_DATA) {
      if (!isOfferedCatalogWorkflow(workflow.key)) continue;
      expect(WORKFLOW_TEMPLATES[workflow.key]).toMatchObject({
        category: workflow.category,
        description: workflow.description,
        id: workflow.key,
        name: workflow.label,
        nodes: workflow.nodes,
      });
    }
  });

  it('keeps a workflow the catalog and the code do not both define', () => {
    const codeOwned = [
      'daily-brand-social-publishing',
      'daily-trends-digest',
      'research-to-content',
      'source-maintenance',
    ];
    for (const key of codeOwned) {
      expect(
        WORKFLOW_CATALOG_DATA.map((workflow) => workflow.key),
      ).not.toContain(key);
      expect(WORKFLOW_TEMPLATES[key]).toBeDefined();
    }
  });
});

describe('loadCatalogWorkflowTemplates', () => {
  it.each(['story-film-render', 'story-film-scenes', 'story-radio-play'])(
    'keeps %s pinned for the gift films but offers it nowhere',
    (key) => {
      expect(WORKFLOW_CATALOG_DATA.some((entry) => entry.key === key)).toBe(
        true,
      );
      expect(WORKFLOW_TEMPLATES).not.toHaveProperty(key);
      expect(MCP_RUNNABLE_WORKFLOWS).not.toHaveProperty(key);
      // Neither does a refreshed catalog bring it back.
      expect(
        loadCatalogWorkflowTemplates([{ ...WORKFLOW, key }, WORKFLOW]),
      ).not.toHaveProperty(key);
    },
  );

  it('turns key and label into the id and name of a template', () => {
    const { 'one-image': template } = loadCatalogWorkflowTemplates([WORKFLOW]);

    expect(template).toMatchObject({
      id: 'one-image',
      name: 'One Image',
      nodes: WORKFLOW.nodes,
    });
    expect(template).not.toHaveProperty('key');
    expect(template).not.toHaveProperty('label');
  });

  it('refuses a workflow with an unknown node type and loads the others', () => {
    const logger = { warn: vi.fn() };
    const broken = {
      ...WORKFLOW,
      key: 'broken',
      nodes: [{ ...WORKFLOW.nodes[0], type: 'teleport' }, WORKFLOW.nodes[1]],
    } as unknown as WorkflowCatalogWorkflow;

    const templates = loadCatalogWorkflowTemplates([broken, WORKFLOW], logger);

    expect(Object.keys(templates)).toEqual(['one-image']);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('unknown type "teleport"'),
    );
  });

  it('refuses a workflow that names an action the app does not know', () => {
    const logger = { warn: vi.fn() };
    const unknown: WorkflowCatalogWorkflow = {
      ...WORKFLOW,
      key: 'unknown-action',
      nodes: [
        WORKFLOW.nodes[0],
        {
          ...WORKFLOW.nodes[1],
          data: {
            ...WORKFLOW.nodes[1].data,
            config: { actionId: 'not-an-action', parameters: {} },
          },
        },
      ],
    };

    expect(loadCatalogWorkflowTemplates([unknown], logger)).toEqual({});
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('unknown action "not-an-action"'),
    );
  });

  it('refuses a workflow whose edge points at a missing node', () => {
    const dangling = {
      ...WORKFLOW,
      edges: [{ id: 'e1', source: 'in', target: 'nowhere' }],
    };

    expect(catalogWorkflowProblems(dangling)).toEqual([
      'edge "e1" points at the missing node "nowhere"',
    ]);
  });
});
