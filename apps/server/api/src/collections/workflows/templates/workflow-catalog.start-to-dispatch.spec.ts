import type { CreateWorkflowDto } from '@api/collections/workflows/dto/create-workflow.dto';
import { createCatalogRunWorld } from '@api/collections/workflows/templates/catalog-run.world.testing';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { assertCatalogWorkflowHasBrand } from '@api/collections/workflows/utils/catalog-workflow-brand.util';
import { STORY_INNER_WORKFLOWS } from '@api/collections/workflows/utils/inner-workflow-steps.util';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const MEDIA_ACTIONS = new Set(['imageGen', 'motionControl', 'videoGen']);

/** The steps of a run that a provider makes; the sample story has two scenes. */
function listMediaSteps(key: string): string[] {
  return (WORKFLOW_TEMPLATES[key].nodes ?? []).flatMap(({ data, id }) => {
    const { actionId, parameters } = data?.config ?? {};
    if (MEDIA_ACTIONS.has(String(actionId))) return [id];
    const inner = String(readRecord(parameters).childWorkflowId);
    return STORY_INNER_WORKFLOWS.has(inner) && actionId === 'workflow.for-each'
      ? listMediaSteps(inner).flatMap((step) =>
          [1, 2].map((scene) => `${id}__${scene}__${step}`),
        )
      : [];
  });
}

describe('every ready-made workflow, from start to its providers', () => {
  let world: Awaited<ReturnType<typeof createCatalogRunWorld>>;
  beforeAll(async () => {
    world = await createCatalogRunWorld();
  });

  describe.each(['library', 'uploaded', 'form', 'key'] as const)(
    'started from: %s',
    (from) => {
      it.each(Object.keys(WORKFLOW_TEMPLATES))('%s', async (key) => {
        const run = await world.start(key, { from });

        expect(run.errors).toEqual([]);
        expect(run.status).toBe('completed');
        expect(run.jobs.map(({ nodeId }) => nodeId).sort()).toEqual(
          listMediaSteps(key).sort(),
        );
        const { edges = [], nodes = [] } = WORKFLOW_TEMPLATES[key];
        for (const { input, nodeId } of run.jobs) {
          const sent = JSON.stringify(input);
          expect(sent, nodeId).not.toMatch(/\$\{|\{\{/);
          // The customer's own file goes to the step it is connected to.
          for (const { source, target } of edges) {
            const { inputName = source } =
              nodes.find(({ id }) => id === source)?.data?.config ?? {};
            const files = run.assets[String(inputName)];
            if (target !== nodeId || !files) continue;
            expect(
              files.some((file) => sent.includes(file)),
              `${nodeId} is sent ${String(inputName)}: ${sent}`,
            ).toBe(true);
          }
        }
        for (const { data, id } of nodes)
          if (data?.config?.actionId === 'workflow.collect-output')
            expect(Object.values(run.outputs[id] ?? {}), id).not.toEqual([]);
      });
    },
  );

  it.each(['16:9', '9:16'])(
    'films both clips of the Camera Motion Test in the chosen format: %s',
    async (aspectRatio) => {
      const run = await world.start('camera-motion-test', {
        from: 'form',
        inputs: { aspectRatio },
      });

      expect(run.errors).toEqual([]);
      expect(run.jobs).toHaveLength(2);
      for (const { input } of run.jobs)
        expect(JSON.stringify(input)).toContain(`"${aspectRatio}"`);
    },
  );

  // Adding a workflow without a brand is refused up front by the same rule.
  it.each(Object.keys(WORKFLOW_TEMPLATES))(
    'needs a brand to run only when adding it asks for one: %s',
    async (key) => {
      const isBrandAsked = WORKFLOW_TEMPLATES[key].inputVariables?.some(
        (input) => input.key === 'brandId' && input.required,
      );
      const isRunnable =
        !isBrandAsked &&
        (await world
          .start(key, { brandId: null, from: 'key' })
          .then(({ errors, status }) => {
            expect(errors).toEqual([]);
            return status === 'completed';
          })
          .catch((error: Error) => {
            if (error.message === 'Workflow generation brand is unavailable')
              return false;
            throw error;
          }));
      const add = () =>
        assertCatalogWorkflowHasBrand(
          { templateId: key } as CreateWorkflowDto,
          null,
        );

      if (isRunnable) expect(add).not.toThrow();
      else expect(add).toThrow('Choose a brand to add this workflow to');
    },
  );
});
