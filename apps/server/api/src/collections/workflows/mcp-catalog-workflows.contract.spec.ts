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

  it('neither read from nor publish to YouTube', () => {
    const offenders = Object.keys(MCP_RUNNABLE_WORKFLOWS).filter((key) =>
      isYoutubeWorkflow({ nodes: WORKFLOW_TEMPLATES[key]?.nodes ?? [] }),
    );
    expect(offenders).toEqual([]);
  });
});
