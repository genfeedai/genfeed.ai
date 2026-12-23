import { listInstallableSystemWorkflowCatalog } from '@api/collections/workflows/system-workflow-catalog';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { isYoutubeWorkflow } from '@api/collections/workflows/utils/youtube-workflow.util';
import {
  MCP_INSTALLABLE_WORKFLOWS,
  MCP_RUNNABLE_WORKFLOWS,
} from '@genfeedai/actions';
import { describe, expect, it } from 'vitest';

/** Installable in the app only while YouTube stays there. */
const APP_ONLY_INSTALLABLE = ['youtube-analytics-sync'];

describe('catalog workflows the MCP tools list', () => {
  it('are the templates a key runs, in the same words', () => {
    expect(MCP_RUNNABLE_WORKFLOWS).toEqual(
      Object.fromEntries(
        Object.entries(WORKFLOW_TEMPLATES).map(
          ([key, { description, name }]) => [key, `${name}: ${description}`],
        ),
      ),
    );
  });

  it('are the system workflows an id installs, in the same words', () => {
    expect(MCP_INSTALLABLE_WORKFLOWS).toEqual(
      Object.fromEntries(
        listInstallableSystemWorkflowCatalog()
          .filter(
            ({ canonicalId }) => !APP_ONLY_INSTALLABLE.includes(canonicalId),
          )
          .map(({ canonicalId, description, label }) => [
            canonicalId,
            `${label}: ${description}`,
          ]),
      ),
    );
  });

  it('make files only, when their name says YouTube', () => {
    const named = [
      ...Object.entries(WORKFLOW_TEMPLATES).map(([id, { name, nodes }]) => ({
        id,
        name,
        nodes: nodes ?? [],
      })),
      ...listInstallableSystemWorkflowCatalog().map(
        ({ canonicalId, label, nodes }) => ({
          id: canonicalId,
          name: label,
          nodes,
        }),
      ),
    ].filter(({ id, name }) => /youtube/i.test(`${id} ${name}`));
    expect(named.length).toBeGreaterThan(APP_ONLY_INSTALLABLE.length);

    const usesYoutube = named.filter(({ nodes }) => {
      const steps = nodes.map(({ data }) => ({ config: data.config }));
      return (
        isYoutubeWorkflow({ nodes: steps }) ||
        steps.some(({ config }) => /youtube/i.test(String(config.actionId)))
      );
    });
    expect(usesYoutube.map(({ id }) => id)).toEqual(APP_ONLY_INSTALLABLE);
  });
});
