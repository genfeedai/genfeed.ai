import { YOUTUBE_APP_ONLY_MESSAGE } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import { toMcpTool } from '../../adapters/to-mcp-tool';
import { McpToolInputError } from '../mcp-tool-input-error';
import { getToolByName } from '../tool-registry';
import {
  assertInstallableWorkflow,
  MCP_INSTALLABLE_WORKFLOWS,
  MCP_RUNNABLE_WORKFLOWS,
  unlistedWorkflowKey,
} from './catalog-workflows';

/** The shape Prisma gives a saved workflow: `c` and 24 characters. */
const SAVED_ID = `cworkflow${'1'.padStart(16, '0')}`;

interface Choice {
  const?: string;
  description: string;
  pattern?: string;
}

function choices(action: string, field: string): Choice[] {
  const tool = getToolByName('manage_workflow');
  if (!tool) throw new Error('manage_workflow is not registered');
  const input = toMcpTool(tool).inputSchema.properties.input as {
    anyOf: Array<{
      properties: Record<string, { anyOf: Choice[] }>;
      title: string;
    }>;
  };
  const option = input.anyOf.find(({ title }) => title === action);
  if (!option) throw new Error(`manage_workflow has no ${action}`);
  return option.properties[field].anyOf;
}

const listed = (options: Choice[]): Record<string, string> =>
  Object.fromEntries(
    options.flatMap((option) =>
      option.const ? [[option.const, option.description]] : [],
    ),
  );

describe('catalog workflows manage_workflow can start', () => {
  it('lists each one with what it does', () => {
    const run = choices('execute', 'workflowId');
    expect(listed(run)).toEqual(MCP_RUNNABLE_WORKFLOWS);
    expect(listed(run)['daily-trends-digest']).toContain('email');
    expect(SAVED_ID).toMatch(new RegExp(run[0].pattern ?? '(?!)'));
    expect(listed(choices('install', 'canonicalId'))).toEqual(
      MCP_INSTALLABLE_WORKFLOWS,
    );
  });

  it.each(['daily-trends-digest', SAVED_ID, 'a'.repeat(24)])(
    'knows %s without asking the catalog',
    (workflowId) => {
      expect(
        unlistedWorkflowKey('execute_workflow', { workflowId }),
      ).toBeUndefined();
    },
  );

  it.each(['clipper-analyze', 'toString', `${SAVED_ID}\n`])(
    'has %j looked up in the catalog',
    (workflowId) => {
      expect(unlistedWorkflowKey('execute_workflow', { workflowId })).toBe(
        workflowId,
      );
      expect(
        unlistedWorkflowKey('create_post', { workflowId }),
      ).toBeUndefined();
    },
  );

  it('accepts a key newer than the build in the schema', () => {
    const accepts = choices('execute', 'workflowId').some(
      ({ pattern }) =>
        pattern && new RegExp(pattern).test('brand-new-workflow'),
    );
    expect(accepts).toBe(true);
  });

  it('installs only a listed system workflow', () => {
    const install = (canonicalId: string) => () =>
      assertInstallableWorkflow('install_system_workflow', { canonicalId });
    expect(install('daily-trends-digest')).not.toThrow();
    expect(install('clipper-analyze')).toThrow(McpToolInputError);
    expect(install('youtube-analytics-sync')).toThrow(YOUTUBE_APP_ONLY_MESSAGE);
  });
});
